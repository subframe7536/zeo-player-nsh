//! CUE 分轨：解析 `.cue`（编码自动识别），把「整轨镜像 + CUE」展开成
//! 虚拟曲目。虚拟曲目的路径是 `<cue 路径>#<音轨号>`（如
//! `/音乐/专辑.cue#3`）：同目录、同前缀，文件夹视图 / 移动 / 删记录按前缀
//! 处理都照常工作；读标签、解码、封面、指纹等底层入口经 [`split`] 认出
//! 虚拟路径后转到被引用的音频文件。
//!
//! 只展开一个 FILE 下有两条及以上音轨的分组（整轨镜像）；一曲一文件的
//! CUE 不展开，那些音频文件照常作为普通曲目入库。

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};

use crate::{MetaInfo, ReplayGain, file_stamp};

/// 对虚拟曲目写标签 / 改名时的报错。
pub const READ_ONLY: &str = "CUE 分轨曲目只读：请直接编辑 .cue 文件";

/// CUE 时间码每秒的帧数（`mm:ss:ff`）。
const CUE_FPS: f64 = 75.0;

/// 引用的音频文件不在时按同名换这些扩展名找（EAC 生成的 CUE 常写
/// `.wav`，转成 FLAC 后没改）。
const FALLBACK_EXTS: &[&str] = &[
    "flac", "ape", "wv", "wav", "m4a", "mp3", "ogg", "opus", "aiff", "aif",
];

/// 一份解析好的 CUE。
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

/// CUE 里的一个 FILE 分组（已解析成绝对路径）。
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CueFile {
    pub path: PathBuf,
    pub tracks: Vec<CueTrack>,
}

/// 一条音轨。
#[derive(Debug, Clone, Default, PartialEq)]
pub struct CueTrack {
    pub number: u32,
    pub title: String,
    pub performer: String,
    pub songwriter: String,
    /// `INDEX 01` 的位置（秒）。
    pub start: f64,
    pub track_gain: Option<f32>,
    pub track_peak: Option<f32>,
}

impl CueSheet {
    /// 需要展开的 FILE 分组：两条及以上音轨（整轨镜像）。
    pub fn split_files(&self) -> impl Iterator<Item = &CueFile> {
        self.files.iter().filter(|f| f.tracks.len() >= 2)
    }

    /// 全部可展开的音轨数（`track_total`）。
    fn split_track_count(&self) -> u32 {
        self.split_files().map(|f| f.tracks.len() as u32).sum()
    }
}

/// 是否 `.cue` 文件路径（大小写不敏感）。
pub fn is_cue_file(path: &Path) -> bool {
    path.extension()
        .is_some_and(|e| e.eq_ignore_ascii_case("cue"))
}

/// 虚拟曲目路径：`<cue>#<音轨号>`。
pub fn virtual_path(cue: &Path, number: u32) -> String {
    format!("{}#{number}", cue.to_string_lossy())
}

/// 拆虚拟曲目路径：`(cue 路径, 音轨号)`；普通路径为 `None`。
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

/// 是否 CUE 虚拟曲目路径。
pub fn is_virtual(path: &Path) -> bool {
    split(path).is_some()
}

/// 判断「文件在不在」、取文件系统属性时用的真实路径：虚拟曲目用它的
/// `.cue`，普通路径原样返回。
pub fn backing_path(path: &Path) -> PathBuf {
    split(path).map_or_else(|| path.to_path_buf(), |(cue, _)| cue)
}

/// 曲目（普通文件或虚拟曲目）在不在：虚拟曲目要求 CUE 还在且仍能
/// 解析到这条音轨与它的音频文件。
pub fn exists(path: &Path) -> bool {
    if is_virtual(path) {
        resolve(path).is_some_and(|r| r.audio.is_file())
    } else {
        path.is_file()
    }
}

/// 曲目指纹与修改时间（Unix 秒）：普通文件取自身；虚拟曲目把 CUE 与
/// 音频文件两份指纹混在一起——任一改动都会失效。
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

/// 解析后的一条虚拟曲目。
#[derive(Debug, Clone)]
pub struct Resolved {
    pub sheet: Arc<CueSheet>,
    /// 被引用的音频文件。
    pub audio: PathBuf,
    pub track: CueTrack,
    /// 起点（秒）。
    pub start: f64,
    /// 终点（秒）；最后一轨为 `None`（到文件结尾）。
    pub end: Option<f64>,
}

/// 解析虚拟曲目路径；CUE 读不到、没有这条音轨、或它所在的 FILE 不
/// 展开（单轨）时为 `None`。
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

/// 读并解析 `.cue`（按文件指纹缓存：扫描时每条虚拟曲目都要查一次）。
pub fn load(cue: &Path) -> Option<Arc<CueSheet>> {
    type Cache = Mutex<HashMap<PathBuf, (u64, Arc<CueSheet>)>>;
    static CACHE: OnceLock<Cache> = OnceLock::new();
    let cache = CACHE.get_or_init(|| Mutex::new(HashMap::new()));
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

/// 一份 CUE 展开出的虚拟曲目路径，以及被它们取代（不再单独入库）的
/// 音频文件。音频文件不存在的分组跳过。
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

/// 虚拟曲目的元数据：音频文件的技术参数 + CUE 的曲目信息；第二项为
/// 本轨占整个文件时长的比例（估算大小用）。
pub(crate) fn read_meta(path: &Path) -> Result<(MetaInfo, f64), String> {
    let r = resolve(path).ok_or_else(|| "CUE: 找不到音轨或音频文件".to_owned())?;
    let base = crate::read::read_meta(&r.audio)?;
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
        // 整轨文件的歌词对不上单轨。
        lyrics: None,
        replaygain: ReplayGain {
            track_gain: t.track_gain,
            track_peak: t.track_peak,
            album_gain: sheet.album_gain.or(base.replaygain.album_gain),
            album_peak: sheet.album_peak.or(base.replaygain.album_peak),
        },
        ..base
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

/// `mm:ss:ff` → 秒。
fn parse_time(s: &str) -> Option<f64> {
    let mut parts = s.trim().split(':');
    let m: f64 = parts.next()?.trim().parse().ok()?;
    let sec: f64 = parts.next()?.trim().parse().ok()?;
    let f: f64 = parts.next().map_or(Some(0.0), |p| p.trim().parse().ok())?;
    Some(m * 60.0 + sec + f / CUE_FPS)
}

/// 一行切成词：双引号内为一个词（引号不闭合时取到行尾）。
fn tokens(line: &str) -> Vec<String> {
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

/// 「关键字之后的全部内容」：带引号的取引号内，否则取剩余原文。
fn rest_value(tokens: &[String], skip: usize) -> String {
    tokens[skip.min(tokens.len())..].join(" ")
}

/// FILE 里的文件名 → 实际路径：原样不在时按同名换常见音频扩展名找。
fn resolve_audio(dir: &Path, name: &str) -> PathBuf {
    // CUE 在 Windows 上生成时可能用反斜杠。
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

/// 解析 CUE 文本；`dir` 是 CUE 所在目录（FILE 相对它）。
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
            // 没有 INDEX 01 时退用 INDEX 00。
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
                // FILE "name" TYPE：类型可省略。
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
        // 侧车封面 / 文件夹按 stem、parent 找：stem 去掉的是「.cue#N」。
        assert_eq!(Path::new("/m/Album.cue#3").file_stem().unwrap(), "Album");
    }

    /// 写一个 `secs` 秒的 16-bit 单声道 PCM WAV：第 n 秒的样本值都是 n（便于验证区段）。
    fn write_wav(path: &Path, rate: u32, secs: u32) {
        let frames = rate * secs;
        let mut bytes = Vec::new();
        let data_len = frames * 2;
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&rate.to_le_bytes());
        bytes.extend_from_slice(&(rate * 2).to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        for i in 0..frames {
            let v = ((i / rate + 1) * 1000) as i16;
            bytes.extend_from_slice(&v.to_le_bytes());
        }
        std::fs::write(path, bytes).unwrap();
    }

    #[test]
    fn decodes_virtual_tracks() {
        let dir = std::env::temp_dir().join(format!("zeo-cue-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let rate = 8000;
        // CUE 写的是 .wav 以外的名字也能按同名找到（这里故意写 .flac）。
        write_wav(&dir.join("Album.wav"), rate, 6);
        let cue = dir.join("Album.cue");
        std::fs::write(
            &cue,
            "PERFORMER \"Band\"\nTITLE \"Album\"\nREM DATE 2001\nFILE \"Album.flac\" WAVE\n\
TRACK 01 AUDIO\nTITLE \"One\"\nINDEX 01 00:00:00\n\
TRACK 02 AUDIO\nTITLE \"Two\"\nINDEX 01 00:02:00\n\
TRACK 03 AUDIO\nTITLE \"Three\"\nPERFORMER \"Guest\"\nINDEX 01 00:05:00\n",
        )
        .unwrap();

        let (tracks, audio) = expand(&cue);
        assert_eq!(tracks.len(), 3);
        assert_eq!(audio, vec![dir.join("Album.wav")]);

        let two = Path::new(&tracks[1]);
        assert!(exists(two));
        let meta = crate::read_meta(two).unwrap();
        assert_eq!(meta.title, "Two");
        assert_eq!(meta.artist, "Band");
        assert_eq!(meta.album, "Album");
        assert_eq!(meta.year, Some(2001));
        assert_eq!(meta.track, Some(2));
        assert_eq!(meta.track_total, Some(3));
        assert!((meta.duration - 3.0).abs() < 0.01, "{}", meta.duration);
        let three = crate::read_meta(Path::new(&tracks[2])).unwrap();
        assert_eq!(three.artist, "Guest");
        assert!((three.duration - 1.0).abs() < 0.01, "{}", three.duration);

        // 解码只出本轨区段：第 3..5 秒，样本值 3000 / 4000 / 5000。
        let mut src = crate::codec::Source::open(two).unwrap();
        let mut samples = Vec::new();
        while let Some(block) = src.next_block().unwrap() {
            samples.extend_from_slice(block);
        }
        assert_eq!(samples.len(), (rate * 3) as usize);
        let level = |s: f32| (s * 32768.0).round() as i32;
        assert_eq!(level(samples[0]), 3000);
        assert_eq!(level(*samples.last().unwrap()), 5000);

        // seek 相对音轨起点。
        let at = src.seek(1.5).unwrap();
        assert!((0.0..=1.5).contains(&at) && at > 1.0, "{at}");
        let block = src.next_block().unwrap().unwrap();
        assert_eq!(level(block[0]), 4000);

        let entry = crate::MetaCache::global().entry(two).unwrap();
        assert!(entry.size > 0);
        assert!(crate::waveform::waveform(two).is_ok());

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn time_codes() {
        assert_eq!(parse_time("01:02:00"), Some(62.0));
        assert_eq!(parse_time("00:00:75"), Some(1.0));
        assert_eq!(parse_time("x"), None);
    }
}
