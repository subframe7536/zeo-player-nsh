//! CUE sheet splitting: parses `.cue` (auto-detecting encoding) and expands "image + CUE"
//! into virtual tracks. A virtual track path is `<cue path>#<track number>` (e.g.
//! `/music/album.cue#3`): same directory and prefix, so folder view, moves, and record deletion
//! work by prefix as usual; low-level tag, decode, cover, and fingerprint entry points detect
//! virtual paths via [`split`] and redirect to the referenced audio file.
//!
//! Only expands `FILE` groups with two or more tracks (single-image sheets); one-track-per-file
//! CUE sheets are not expanded, and those audio files are indexed normally.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Condvar, Mutex, OnceLock};

use crate::{MetaInfo, ReplayGain, file_stamp};

/// Error message when attempting to rename a virtual track.
pub const READ_ONLY: &str = "CUE split tracks cannot be renamed";

/// Writable scope of a tag field for a CUE split track.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CueFieldScope {
    /// Track-level field (writes only to the current `TRACK` block).
    Track,
    /// Album-level field (writes to file header, affecting all tracks in the same `.cue`).
    Album,
    /// Not writable in CUE format.
    ReadOnly,
}

/// Determine the writable scope of a field for a CUE split track.
pub fn field_scope(field: crate::write::TagField) -> CueFieldScope {
    use crate::write::TagField;
    match field {
        TagField::Title
        | TagField::Artist
        | TagField::Composer
        | TagField::TrackGain
        | TagField::TrackPeak => CueFieldScope::Track,
        TagField::Album
        | TagField::AlbumArtist
        | TagField::Genre
        | TagField::Year
        | TagField::Disc
        | TagField::DiscTotal
        | TagField::Comment
        | TagField::AlbumGain
        | TagField::AlbumPeak => CueFieldScope::Album,
        TagField::Track
        | TagField::TrackTotal
        | TagField::Lyrics
        | TagField::Conductor
        | TagField::Lyricist
        | TagField::Publisher
        | TagField::Copyright
        | TagField::Rating => CueFieldScope::ReadOnly,
    }
}

/// Whether a field is writable for a CUE split track.
pub fn is_field_editable(field: crate::write::TagField) -> bool {
    field_scope(field) != CueFieldScope::ReadOnly
}

/// Whether a field is album-level for a CUE split track (editing affects all tracks in the same `.cue`).
pub fn is_album_field(field: crate::write::TagField) -> bool {
    field_scope(field) == CueFieldScope::Album
}

/// Frames per second in CUE timecodes (`mm:ss:ff`).
const CUE_FPS: f64 = 75.0;

/// Fallback extensions when the referenced audio file is missing (EAC often writes `.wav` in CUE
/// even after converting to FLAC).
const FALLBACK_EXTS: &[&str] = &[
    "flac", "ape", "wv", "wav", "m4a", "mp3", "ogg", "opus", "aiff", "aif",
];

/// A parsed CUE sheet.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CueSheet {
    pub title: String,
    pub performer: String,
    pub songwriter: String,
    pub genre: String,
    pub date: String,
    pub comment: String,
    pub disc: Option<u32>,
    pub disc_total: Option<u32>,
    pub album_gain: Option<f32>,
    pub album_peak: Option<f32>,
    pub files: Vec<CueFile>,
}

/// A `FILE` group in a CUE sheet (resolved to an absolute path).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CueFile {
    pub path: PathBuf,
    pub tracks: Vec<CueTrack>,
}

/// A single track.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CueTrack {
    pub number: u32,
    pub title: String,
    pub performer: String,
    pub songwriter: String,
    /// Position of `INDEX 01` (seconds).
    pub start: f64,
    pub track_gain: Option<f32>,
    pub track_peak: Option<f32>,
}

impl CueSheet {
    /// `FILE` groups that should be expanded: two or more tracks (single-image sheet).
    pub fn split_files(&self) -> impl Iterator<Item = &CueFile> {
        self.files.iter().filter(|f| f.tracks.len() >= 2)
    }

    /// Total number of expandable tracks (`track_total`).
    fn split_track_count(&self) -> u32 {
        self.split_files().map(|f| f.tracks.len() as u32).sum()
    }
}

/// Whether the path is a `.cue` file (case-insensitive).
pub fn is_cue_file(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("cue"))
}

/// Virtual track path: `<cue>#<track_number>`.
pub fn virtual_path(cue: &Path, number: u32) -> String {
    format!("{}#{number}", cue.to_string_lossy())
}

/// Split a virtual track path into `(cue_path, track_number)`; `None` for normal paths.
pub fn split(path: &Path) -> Option<(PathBuf, u32)> {
    let s = path.to_str()?;
    let (cue, num) = s.rsplit_once('#')?;
    if num.is_empty() || !num.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let cue = Path::new(cue);
    if !is_cue_file(cue) {
        return None;
    }
    Some((cue.to_path_buf(), num.parse().ok()?))
}

/// Whether the path is a CUE virtual track path.
pub fn is_virtual(path: &Path) -> bool {
    split(path).is_some()
}

/// Real backing path for existence checks and filesystem attributes: `.cue` for virtual tracks,
/// original path otherwise.
pub fn backing_path(path: &Path) -> PathBuf {
    split(path).map_or_else(|| path.to_path_buf(), |(cue, _)| cue)
}

/// Whether a track (normal file or virtual track) exists: virtual tracks require the CUE to
/// exist and still resolve to the track and its audio file.
pub fn exists(path: &Path) -> bool {
    if is_virtual(path) {
        resolve(path).is_some_and(|r| r.audio.is_file())
    } else {
        path.is_file()
    }
}

/// Track fingerprint and modification time (Unix seconds): normal files use themselves; virtual
/// tracks combine CUE and audio file fingerprints so a change to either invalidates the cache.
pub fn stamp(path: &Path) -> Option<(u64, u64)> {
    let secs = |m: &std::fs::Metadata| {
        m.modified()
            .ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_secs())
    };
    match split(path) {
        None => {
            let m = std::fs::metadata(path).ok()?;
            Some((file_stamp(&m), secs(&m)))
        }
        Some((cue, _)) => {
            let cue_meta = std::fs::metadata(&cue).ok()?;
            let r = resolve(path)?;
            let audio_meta = std::fs::metadata(&r.audio).ok()?;
            Some((
                file_stamp(&cue_meta) ^ file_stamp(&audio_meta).rotate_left(17),
                secs(&cue_meta).max(secs(&audio_meta)),
            ))
        }
    }
}

/// A resolved virtual track.
#[derive(Debug, Clone)]
pub struct Resolved {
    pub sheet: Arc<CueSheet>,
    /// Referenced audio file.
    pub audio: PathBuf,
    pub track: CueTrack,
    /// Start position (seconds).
    pub start: f64,
    /// End position (seconds); `None` for the last track (until end of file).
    pub end: Option<f64>,
}

/// Resolve a virtual track path; returns `None` if CUE is unreadable, track is missing, or its
/// `FILE` is not expanded (single-track).
pub fn resolve(path: &Path) -> Option<Resolved> {
    let (cue, number) = split(path)?;
    let sheet = load(&cue)?;
    let (file, idx) = sheet.split_files().find_map(|f| {
        f.tracks
            .iter()
            .position(|t| t.number == number)
            .map(|i| (f, i))
    })?;
    let track = file.tracks[idx].clone();
    let end = file.tracks.get(idx + 1).map(|t| t.start);
    Some(Resolved {
        audio: file.path.clone(),
        start: track.start,
        end,
        track,
        sheet: sheet.clone(),
    })
}

type CueCache = Mutex<HashMap<PathBuf, (u64, Arc<CueSheet>)>>;

fn cue_cache() -> &'static CueCache {
    static CACHE: OnceLock<CueCache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Invalidate the in-memory parse cache immediately after writing `.cue` (prevents same-second
/// same-byte-count edits from hitting stale cache).
pub(crate) fn invalidate_cache(cue: &Path) {
    cue_cache().lock().unwrap().remove(cue);
}

/// Read and parse `.cue` (cached by file fingerprint: every virtual track queries this on scan).
pub fn load(cue: &Path) -> Option<Arc<CueSheet>> {
    let cache = cue_cache();
    let stamp = file_stamp(&std::fs::metadata(cue).ok()?);
    if let Some((s, sheet)) = cache.lock().unwrap().get(cue)
        && *s == stamp
    {
        return Some(sheet.clone());
    }
    let bytes = std::fs::read(cue).ok()?;
    let text = crate::export::decode_text_file(&bytes);
    let sheet = Arc::new(parse(&text, cue.parent().unwrap_or(Path::new(""))));
    let mut map = cache.lock().unwrap();
    if map.len() >= 256 {
        map.clear();
    }
    map.insert(cue.to_path_buf(), (stamp, sheet.clone()));
    Some(sheet)
}

/// Expand virtual track paths from a CUE sheet, plus the audio files they supersede (excluded from
/// standalone indexing). Groups whose audio file does not exist are skipped.
pub fn expand(cue: &Path) -> (Vec<String>, Vec<PathBuf>) {
    let Some(sheet) = load(cue) else {
        return (Vec::new(), Vec::new());
    };
    let mut tracks = Vec::new();
    let mut audio = Vec::new();
    for file in sheet.split_files() {
        if !file.path.is_file() {
            continue;
        }
        tracks.extend(file.tracks.iter().map(|t| virtual_path(cue, t.number)));
        audio.push(file.path.clone());
    }
    (tracks, audio)
}

type BackingKey = (PathBuf, u64);
type BackingResult = Result<Arc<MetaInfo>, String>;
type BackingWaiter = Arc<(Mutex<Option<BackingResult>>, Condvar)>;

enum BackingSlot {
    Loading(BackingWaiter),
    Ready(Arc<MetaInfo>),
}

fn backing_cache() -> &'static Mutex<HashMap<BackingKey, BackingSlot>> {
    static CACHE: OnceLock<Mutex<HashMap<BackingKey, BackingSlot>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

#[cfg(test)]
fn backing_read_counts() -> &'static Mutex<HashMap<PathBuf, usize>> {
    static COUNTS: OnceLock<Mutex<HashMap<PathBuf, usize>>> = OnceLock::new();
    COUNTS.get_or_init(|| Mutex::new(HashMap::new()))
}

/// Drop ready backing-file metadata entries (called after scan batches and on hide-to-tray).
pub(crate) fn clear_backing_cache() {
    backing_cache()
        .lock()
        .unwrap()
        .retain(|_, v| matches!(v, BackingSlot::Loading(_)));
}

/// Read backing audio metadata once per `(audio_path, file_stamp)` across serial and concurrent
/// virtual-track reads, coalescing in-flight parses for the same backing file.
fn backing_meta(audio: &Path) -> BackingResult {
    let meta =
        std::fs::metadata(audio).map_err(|_| "CUE: track or audio file not found".to_owned())?;
    let key = (audio.to_path_buf(), file_stamp(&meta));
    let waiter = {
        let mut map = backing_cache().lock().unwrap();
        match map.get(&key) {
            Some(BackingSlot::Ready(info)) => return Ok(info.clone()),
            Some(BackingSlot::Loading(w)) => {
                let w = w.clone();
                drop(map);
                let mut guard = w.0.lock().unwrap();
                while guard.is_none() {
                    guard = w.1.wait(guard).unwrap();
                }
                return guard
                    .clone()
                    .unwrap_or_else(|| Err("CUE backing metadata read failed".to_owned()));
            }
            None => {
                if map.len() >= 128 {
                    map.retain(|_, v| matches!(v, BackingSlot::Loading(_)));
                }
                let w: BackingWaiter = Arc::new((Mutex::new(None), Condvar::new()));
                map.insert(key.clone(), BackingSlot::Loading(w.clone()));
                w
            }
        }
    };

    struct Guard<'a> {
        key: &'a BackingKey,
        waiter: &'a BackingWaiter,
        armed: bool,
    }
    impl Drop for Guard<'_> {
        fn drop(&mut self) {
            if self.armed {
                backing_cache().lock().unwrap().remove(self.key);
                *self.waiter.0.lock().unwrap() =
                    Some(Err("CUE backing metadata read panicked".to_owned()));
                self.waiter.1.notify_all();
            }
        }
    }
    let mut guard = Guard {
        key: &key,
        waiter: &waiter,
        armed: true,
    };

    #[cfg(test)]
    {
        *backing_read_counts()
            .lock()
            .unwrap()
            .entry(audio.to_path_buf())
            .or_insert(0) += 1;
    }
    let res = crate::read::read_meta(audio).map(Arc::new);
    {
        let mut map = backing_cache().lock().unwrap();
        match &res {
            Ok(info) => {
                map.insert(key.clone(), BackingSlot::Ready(info.clone()));
            }
            Err(_) => {
                map.remove(&key);
            }
        }
    }
    guard.armed = false;
    *waiter.0.lock().unwrap() = Some(res.clone());
    waiter.1.notify_all();
    res
}

/// Metadata for a virtual track: audio technical specs + CUE track info; second item is
/// this track's fraction of total file duration (used to estimate file size).
pub(crate) fn read_meta(path: &Path) -> Result<(MetaInfo, f64), String> {
    let r = resolve(path).ok_or_else(|| "CUE: track or audio file not found".to_owned())?;
    let base = backing_meta(&r.audio)?;
    let total = base.duration;
    let end = r.end.unwrap_or(total).min(total.max(r.start));
    let duration = (end - r.start).max(0.0);
    let sheet = &r.sheet;
    let t = &r.track;
    let pick = |a: &str, b: &str| {
        if !a.trim().is_empty() {
            a.trim().to_owned()
        } else {
            b.trim().to_owned()
        }
    };
    let album_artist = pick(&sheet.performer, &base.album_artist);
    let songwriter = pick(&t.songwriter, &sheet.songwriter);
    let info = MetaInfo {
        title: t.title.trim().to_owned(),
        artist: pick(&t.performer, &pick(&sheet.performer, &base.artist)),
        album: pick(&sheet.title, &base.album),
        album_artists: if album_artist.is_empty() {
            Vec::new()
        } else {
            vec![album_artist.clone()]
        },
        album_artist,
        duration,
        genres: if sheet.genre.trim().is_empty() {
            base.genres.clone()
        } else {
            vec![sheet.genre.trim().to_owned()]
        },
        year: parse_year(&sheet.date).or(base.year),
        track: Some(t.number),
        track_total: Some(sheet.split_track_count()),
        disk: sheet.disc.or(base.disk),
        disk_total: sheet.disc_total.or(base.disk_total),
        composers: if songwriter.is_empty() {
            Vec::new()
        } else {
            vec![songwriter]
        },
        comment: (!sheet.comment.trim().is_empty())
            .then(|| sheet.comment.trim().to_owned())
            .or(base.comment.clone()),
        // Whole-disc image lyrics do not match individual tracks.
        lyrics: None,
        replaygain: ReplayGain {
            track_gain: t.track_gain,
            track_peak: t.track_peak,
            album_gain: sheet.album_gain.or(base.replaygain.album_gain),
            album_peak: sheet.album_peak.or(base.replaygain.album_peak),
        },
        ..(*base).clone()
    };
    let fraction = if total > 0.0 {
        (duration / total).clamp(0.0, 1.0)
    } else {
        0.0
    };
    Ok((info, fraction))
}

fn parse_year(s: &str) -> Option<u32> {
    let digits: String = s.trim().chars().take(4).collect();
    (digits.len() == 4).then(|| digits.parse().ok()).flatten()
}

/// `mm:ss:ff` -> seconds.
fn parse_time(s: &str) -> Option<f64> {
    let mut parts = s.trim().split(':');
    let m: f64 = parts.next()?.trim().parse().ok()?;
    let sec: f64 = parts.next()?.trim().parse().ok()?;
    let f: f64 = parts.next().map_or(Some(0.0), |p| p.trim().parse().ok())?;
    Some(m * 60.0 + sec + f / CUE_FPS)
}

/// Split a line into tokens: double-quoted text is a single token (runs to EOL if unclosed).
pub(crate) fn tokens(line: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut chars = line.chars().peekable();
    while let Some(&c) = chars.peek() {
        if c.is_whitespace() {
            chars.next();
            continue;
        }
        let mut word = String::new();
        if c == '"' {
            chars.next();
            for c in chars.by_ref() {
                if c == '"' {
                    break;
                }
                word.push(c);
            }
        } else {
            while let Some(&c) = chars.peek() {
                if c.is_whitespace() {
                    break;
                }
                word.push(c);
                chars.next();
            }
        }
        out.push(word);
    }
    out
}

/// Everything after the keyword: quoted content if quoted, otherwise remaining text.
fn rest_value(tokens: &[String], skip: usize) -> String {
    tokens[skip.min(tokens.len())..].join(" ")
}

/// Filename in `FILE` -> actual path: if missing as-is, try same stem with common audio extensions.
fn resolve_audio(dir: &Path, name: &str) -> PathBuf {
    // CUE files generated on Windows may use backslashes.
    let name = name.replace(['\\', '/'], std::path::MAIN_SEPARATOR_STR);
    let direct = dir.join(&name);
    if direct.is_file() {
        return direct;
    }
    let stem = Path::new(&name).with_extension("");
    for ext in FALLBACK_EXTS {
        for e in [ext.to_string(), ext.to_ascii_uppercase()] {
            let candidate = dir.join(stem.with_extension(&e));
            if candidate.is_file() {
                return candidate;
            }
        }
    }
    direct
}

/// Parse CUE text; `dir` is the CUE's directory (`FILE` paths are relative to it).
pub fn parse(text: &str, dir: &Path) -> CueSheet {
    let mut sheet = CueSheet::default();
    let mut track: Option<CueTrack> = None;
    let mut track_is_audio = true;
    let mut index00: Option<f64> = None;
    let finish = |sheet: &mut CueSheet,
                  track: &mut Option<CueTrack>,
                  audio: bool,
                  index00: &mut Option<f64>| {
        if let Some(mut t) = track.take() {
            // Fall back to INDEX 00 when INDEX 01 is absent.
            if t.start < 0.0 {
                t.start = index00.unwrap_or(0.0);
            }
            if audio && let Some(file) = sheet.files.last_mut() {
                file.tracks.push(t);
            }
        }
        *index00 = None;
    };
    for raw in text.trim_start_matches('\u{feff}').lines() {
        let toks = tokens(raw);
        let Some(key) = toks.first() else { continue };
        let key = key.to_ascii_uppercase();
        let value = || rest_value(&toks, 1);
        match key.as_str() {
            "FILE" => {
                finish(&mut sheet, &mut track, track_is_audio, &mut index00);
                // FILE "name" TYPE: type may be omitted.
                let name = if toks.len() >= 3 {
                    toks[1..toks.len() - 1].join(" ")
                } else {
                    value()
                };
                sheet.files.push(CueFile {
                    path: resolve_audio(dir, &name),
                    tracks: Vec::new(),
                });
            }
            "TRACK" => {
                finish(&mut sheet, &mut track, track_is_audio, &mut index00);
                track_is_audio = toks.get(2).is_none_or(|t| t.eq_ignore_ascii_case("AUDIO"));
                let number = toks.get(1).and_then(|n| n.parse().ok()).unwrap_or(0);
                track = Some(CueTrack {
                    number,
                    start: -1.0,
                    ..CueTrack::default()
                });
            }
            "INDEX" => {
                if let Some(t) = track.as_mut() {
                    let n: u32 = toks.get(1).and_then(|n| n.parse().ok()).unwrap_or(1);
                    if let Some(at) = toks.get(2).and_then(|s| parse_time(s)) {
                        match n {
                            0 => index00 = Some(at),
                            1 => t.start = at,
                            _ => {}
                        }
                    }
                }
            }
            "TITLE" | "PERFORMER" | "SONGWRITER" => {
                let v = value();
                let slot = match (track.as_mut(), key.as_str()) {
                    (Some(t), "TITLE") => &mut t.title,
                    (Some(t), "PERFORMER") => &mut t.performer,
                    (Some(t), _) => &mut t.songwriter,
                    (None, "TITLE") => &mut sheet.title,
                    (None, "PERFORMER") => &mut sheet.performer,
                    (None, _) => &mut sheet.songwriter,
                };
                *slot = v;
            }
            "REM" => {
                let sub = toks
                    .get(1)
                    .map(|s| s.to_ascii_uppercase())
                    .unwrap_or_default();
                let v = rest_value(&toks, 2);
                let gain = || crate::read::parse_gain(&v);
                let peak = || crate::read::parse_peak(&v);
                match (sub.as_str(), track.as_mut()) {
                    ("REPLAYGAIN_TRACK_GAIN", Some(t)) => t.track_gain = gain(),
                    ("REPLAYGAIN_TRACK_PEAK", Some(t)) => t.track_peak = peak(),
                    ("REPLAYGAIN_ALBUM_GAIN", _) => sheet.album_gain = gain(),
                    ("REPLAYGAIN_ALBUM_PEAK", _) => sheet.album_peak = peak(),
                    (_, Some(_)) => {}
                    ("GENRE", None) => sheet.genre = v,
                    ("DATE", None) => sheet.date = v,
                    ("COMMENT", None) => sheet.comment = v,
                    ("DISCNUMBER", None) => sheet.disc = v.trim().parse().ok(),
                    ("TOTALDISCS", None) => sheet.disc_total = v.trim().parse().ok(),
                    _ => {}
                }
            }
            _ => {}
        }
    }
    finish(&mut sheet, &mut track, track_is_audio, &mut index00);
    for file in &mut sheet.files {
        file.tracks.sort_by(|a, b| a.start.total_cmp(&b.start));
        file.tracks.dedup_by_key(|t| t.number);
    }
    sheet
}

#[cfg(test)]
mod tests {
    use super::*;

    const SAMPLE: &str = "\u{feff}REM GENRE \"Pop\"\r\n\
REM DATE 1999\r\n\
REM DISCNUMBER 2\r\n\
REM REPLAYGAIN_ALBUM_GAIN -7.50 dB\r\n\
PERFORMER \"Various\"\r\n\
TITLE \"Best Of\"\r\n\
FILE \"Best Of.wav\" WAVE\r\n\
  TRACK 01 AUDIO\r\n\
    TITLE \"First\"\r\n\
    PERFORMER \"Alice\"\r\n\
    REM REPLAYGAIN_TRACK_GAIN -6.00 dB\r\n\
    INDEX 01 00:00:00\r\n\
  TRACK 02 AUDIO\r\n\
    TITLE \"Second Song\"\r\n\
    INDEX 00 03:10:00\r\n\
    INDEX 01 03:12:37\r\n\
  TRACK 03 AUDIO\r\n\
    TITLE Third\r\n\
    INDEX 01 07:00:00\r\n";

    #[test]
    fn parses_sheet() {
        let sheet = parse(SAMPLE, Path::new("/m"));
        assert_eq!(sheet.title, "Best Of");
        assert_eq!(sheet.performer, "Various");
        assert_eq!(sheet.genre, "Pop");
        assert_eq!(sheet.date, "1999");
        assert_eq!(sheet.disc, Some(2));
        assert_eq!(sheet.album_gain, Some(-7.5));
        assert_eq!(sheet.files.len(), 1);
        let f = &sheet.files[0];
        assert!(f.path.ends_with("Best Of.wav"));
        assert_eq!(f.tracks.len(), 3);
        assert_eq!(f.tracks[0].performer, "Alice");
        assert_eq!(f.tracks[0].track_gain, Some(-6.0));
        assert_eq!(f.tracks[1].title, "Second Song");
        assert!((f.tracks[1].start - (192.0 + 37.0 / 75.0)).abs() < 1e-9);
        assert_eq!(f.tracks[2].title, "Third");
        assert_eq!(f.tracks[2].start, 420.0);
        assert_eq!(sheet.split_track_count(), 3);
    }

    #[test]
    fn single_track_files_not_split() {
        let text = "FILE \"a.flac\" WAVE\nTRACK 01 AUDIO\nINDEX 01 00:00:00\n\
FILE \"b.flac\" WAVE\nTRACK 02 AUDIO\nINDEX 01 00:00:00\n";
        let sheet = parse(text, Path::new("/m"));
        assert_eq!(sheet.files.len(), 2);
        assert_eq!(sheet.split_files().count(), 0);
    }

    #[test]
    fn skips_data_tracks() {
        let text = "FILE \"a.bin\" BINARY\nTRACK 01 MODE1/2352\nINDEX 01 00:00:00\n\
FILE \"a.flac\" WAVE\nTRACK 02 AUDIO\nINDEX 01 00:00:00\nTRACK 03 AUDIO\nINDEX 01 01:00:00\n";
        let sheet = parse(text, Path::new("/m"));
        assert!(sheet.files[0].tracks.is_empty());
        assert_eq!(sheet.files[1].tracks.len(), 2);
    }

    #[test]
    fn virtual_paths() {
        let p = virtual_path(Path::new("/m/a #1.CUE"), 12);
        assert_eq!(p, "/m/a #1.CUE#12");
        assert_eq!(
            split(Path::new(&p)),
            Some((PathBuf::from("/m/a #1.CUE"), 12))
        );
        assert_eq!(split(Path::new("/m/a.flac#3")), None);
        assert_eq!(split(Path::new("/m/a.cue#")), None);
        assert_eq!(split(Path::new("/m/a.cue")), None);
        assert_eq!(backing_path(Path::new(&p)), PathBuf::from("/m/a #1.CUE"));
        // Sidecar covers/folders look up by stem/parent: stem strips `.cue#N`.
        assert_eq!(Path::new("/m/Album.cue#3").file_stem().unwrap(), "Album");
    }

    #[test]
    fn time_codes() {
        assert_eq!(parse_time("01:02:00"), Some(62.0));
        assert_eq!(parse_time("00:00:75"), Some(1.0));
        assert_eq!(parse_time("x"), None);
    }

    #[test]
    fn backing_meta_reuses_and_coalesces_reads() {
        let corpus = Path::new(concat!(
            env!("CARGO_MANIFEST_DIR"),
            "/../../.nsh/tmp/zeo-player-test-music/sine.flac"
        ));
        if !corpus.is_file() {
            return;
        }
        let dir = std::env::temp_dir().join(format!("zeo-cue-coalesce-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let audio = dir.join("image.flac");
        std::fs::copy(corpus, &audio).unwrap();
        let cue = dir.join("image.cue");
        let cue_text = "TITLE \"Test Disc\"\nPERFORMER \"Album Artist\"\nFILE \"image.flac\" WAVE\n\
            TRACK 01 AUDIO\nTITLE \"Track 1\"\nINDEX 01 00:00:00\n\
            TRACK 02 AUDIO\nTITLE \"Track 2\"\nINDEX 01 00:02:00\n\
            TRACK 03 AUDIO\nTITLE \"Track 3\"\nINDEX 01 00:04:00\n\
            TRACK 04 AUDIO\nTITLE \"Track 4\"\nINDEX 01 00:06:00\n";
        std::fs::write(&cue, cue_text).unwrap();

        let paths: Vec<PathBuf> = (1..=4)
            .map(|n| PathBuf::from(virtual_path(&cue, n)))
            .collect();

        // Concurrent reads across 4 threads coalesce into a single backing parse.
        let results: Vec<(MetaInfo, f64)> = std::thread::scope(|s| {
            let handles: Vec<_> = paths
                .iter()
                .map(|p| s.spawn(|| read_meta(p).unwrap()))
                .collect();
            handles.into_iter().map(|h| h.join().unwrap()).collect()
        });
        assert_eq!(
            backing_read_counts().lock().unwrap().get(&audio).copied(),
            Some(1),
            "concurrent virtual track reads should parse backing audio once"
        );
        for (i, (info, _)) in results.iter().enumerate() {
            assert_eq!(info.title, format!("Track {}", i + 1));
            assert_eq!(info.album, "Test Disc");
        }

        // Serial re-reads hit Ready cache without another parse.
        for (i, p) in paths.iter().enumerate() {
            let (serial, _) = read_meta(p).unwrap();
            assert_eq!(serial, results[i].0);
        }
        assert_eq!(
            backing_read_counts().lock().unwrap().get(&audio).copied(),
            Some(1)
        );

        // Clearing the backing cache forces a fresh parse on the next read.
        clear_backing_cache();
        let (after_clear, _) = read_meta(&paths[0]).unwrap();
        assert_eq!(after_clear, results[0].0);
        assert_eq!(
            backing_read_counts().lock().unwrap().get(&audio).copied(),
            Some(2)
        );

        let _ = std::fs::remove_dir_all(&dir);
    }
}
