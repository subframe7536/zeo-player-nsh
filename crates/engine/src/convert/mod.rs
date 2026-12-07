//! Format conversion: all formats are converted via the ffmpeg CLI (reads source
//! files directly; CUE tracks use `-ss` / `-t` to slice the image file). Tags
//! and embedded covers are copied afterward via `zeo_metadata::write` (CUE tracks
//! use CUE fields).
//!
//! Output is written to a hidden temp file `.<stem>.zeo-part.<ext>` in the same
//! directory and renamed on success—failures/cancellations leave no partial files,
//! and the watcher ignores dotfiles.

mod ffmpeg;
#[cfg(test)]
mod tests;

pub use ffmpeg::{FfmpegInfo, find_in_path, locate as locate_ffmpeg, probe};

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

/// Target format.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub enum Format {
    Flac,
    Wav,
    Aiff,
    Alac,
    Mp3,
    Aac,
    Opus,
    Vorbis,
}

impl Format {
    pub const ALL: [Format; 8] = [
        Format::Flac,
        Format::Alac,
        Format::Wav,
        Format::Aiff,
        Format::Mp3,
        Format::Aac,
        Format::Opus,
        Format::Vorbis,
    ];

    pub fn label(self) -> &'static str {
        match self {
            Format::Flac => "FLAC",
            Format::Wav => "WAV",
            Format::Aiff => "AIFF",
            Format::Alac => "ALAC (M4A)",
            Format::Mp3 => "MP3",
            Format::Aac => "AAC (M4A)",
            Format::Opus => "Opus",
            Format::Vorbis => "Ogg Vorbis",
        }
    }

    pub fn ext(self) -> &'static str {
        match self {
            Format::Flac => "flac",
            Format::Wav => "wav",
            Format::Aiff => "aiff",
            Format::Alac | Format::Aac => "m4a",
            Format::Mp3 => "mp3",
            Format::Opus => "opus",
            Format::Vorbis => "ogg",
        }
    }

    /// Lossy format (select bitrate); lossless selects bit depth.
    pub fn lossy(self) -> bool {
        matches!(
            self,
            Format::Mp3 | Format::Aac | Format::Opus | Format::Vorbis
        )
    }

    /// Bitrate options (kbps) and default for lossy formats.
    pub fn bitrates(self) -> &'static [u32] {
        match self {
            Format::Opus => &[96, 128, 160, 192, 256],
            Format::Mp3 | Format::Aac | Format::Vorbis => &[128, 192, 256, 320],
            _ => &[],
        }
    }

    pub fn default_bitrate(self) -> u32 {
        match self {
            Format::Opus => 160,
            _ => 320,
        }
    }
}

/// Bit depth for lossless targets.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum BitDepth {
    /// Match source (16-bit for lossy or <=16-bit sources, 24-bit for higher).
    #[default]
    Source,
    B16,
    B24,
}

impl BitDepth {
    pub const ALL: [BitDepth; 3] = [BitDepth::Source, BitDepth::B16, BitDepth::B24];

    pub fn label(self) -> &'static str {
        match self {
            BitDepth::Source => "Follow source",
            BitDepth::B16 => "16-bit",
            BitDepth::B24 => "24-bit",
        }
    }

    fn resolve(self, source_bits: Option<u32>) -> u16 {
        match self {
            BitDepth::B16 => 16,
            BitDepth::B24 => 24,
            BitDepth::Source => {
                if source_bits.unwrap_or(16) > 16 {
                    24
                } else {
                    16
                }
            }
        }
    }
}

/// Options for a conversion job.
#[derive(Debug, Clone, PartialEq)]
pub struct Options {
    pub format: Format,
    /// Bitrate (kbps) for lossy formats.
    pub bitrate_kbps: u32,
    pub bit_depth: BitDepth,
    /// Output directory; `None` writes next to the source file.
    pub out_dir: Option<PathBuf>,
    /// Overwrite if destination exists (otherwise skip).
    pub overwrite: bool,
    /// Copy tags and embedded cover.
    pub copy_tags: bool,
}

impl Default for Options {
    fn default() -> Self {
        Self {
            format: Format::Flac,
            bitrate_kbps: Format::Flac.default_bitrate(),
            bit_depth: BitDepth::Source,
            out_dir: None,
            overwrite: false,
            copy_tags: true,
        }
    }
}

/// Locate ffmpeg per settings (re-probes when `refresh` is true).
pub fn ffmpeg(refresh: bool) -> Result<FfmpegInfo, String> {
    let config = zeo_library::config::library_store().config();
    ffmpeg::locate(config.ffmpeg_path.as_deref(), refresh)
}

/// Output file stem: original stem for regular files; `"<track> - <title>"` for
/// CUE tracks (since they share the `.cue` stem and would otherwise collide).
fn output_stem(src: &Path) -> String {
    if zeo_metadata::cue::is_virtual(src) {
        let meta = zeo_metadata::read_meta(src).unwrap_or_default();
        let n = meta.track.unwrap_or(0);
        let title = meta.title.trim();
        let name = if title.is_empty() {
            format!("{n:02} - Track {n:02}")
        } else {
            format!("{n:02} - {title}")
        };
        return zeo_metadata::rename::sanitize(&name);
    }
    src.file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| "output".to_owned())
}

/// Output path after converting `src`.
pub fn output_path(src: &Path, opts: &Options) -> PathBuf {
    let backing = zeo_metadata::cue::backing_path(src);
    let dir = opts
        .out_dir
        .clone()
        .or_else(|| backing.parent().map(Path::to_path_buf))
        .unwrap_or_default();
    dir.join(format!("{}.{}", output_stem(src), opts.format.ext()))
}

/// Outcome for a single track.
#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// Converted; `warning` holds non-fatal issues (e.g., failed to copy tags).
    Done {
        warning: Option<String>,
    },
    /// Skipped (destination already exists / same as source).
    Skipped(String),
    Failed(String),
    Cancelled,
}

/// Summary for a batch.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Summary {
    pub converted: usize,
    pub skipped: usize,
    /// `(source_path, reason)`
    pub failed: Vec<(String, String)>,
    pub warnings: Vec<(String, String)>,
    pub cancelled: bool,
    /// Output files written.
    pub outputs: Vec<PathBuf>,
}

impl Summary {
    /// One-line summary for the UI.
    pub fn describe(&self) -> String {
        let mut parts = vec![format!("Converted {}", self.converted)];
        if self.skipped > 0 {
            parts.push(format!("skipped {} (already exists)", self.skipped));
        }
        if !self.failed.is_empty() {
            let (path, why) = &self.failed[0];
            let name = Path::new(path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            parts.push(format!("failed {} ({name}: {why})", self.failed.len()));
        }
        if !self.warnings.is_empty() {
            parts.push(format!("{} failed to copy tags", self.warnings.len()));
        }
        if self.cancelled {
            parts.push("cancelled".to_owned());
        }
        parts.join(", ")
    }
}

/// Progress callback: `(done, total, current_filename)`.
pub type Progress<'a> = &'a (dyn Fn(usize, usize, &str) + Sync);

/// Convert a batch of tracks in parallel (up to 4 ffmpeg processes). Once `cancel`
/// is set, no new jobs start and in-flight ones stop promptly and clean up temp files.
pub fn convert_files(
    paths: &[String],
    opts: &Options,
    cancel: &AtomicBool,
    progress: Progress<'_>,
) -> Summary {
    let ff = ffmpeg(false).ok().map(|f| f.path);
    let total = paths.len();
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let summary = Mutex::new(Summary::default());
    let workers = std::thread::available_parallelism()
        .map_or(2, |n| n.get())
        .clamp(1, 4)
        .min(total.max(1));
    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                loop {
                    let i = next.fetch_add(1, Ordering::Relaxed);
                    if i >= total {
                        break;
                    }
                    let src = Path::new(&paths[i]);
                    let name = src
                        .file_name()
                        .map(|n| n.to_string_lossy().into_owned())
                        .unwrap_or_default();
                    progress(done.load(Ordering::Relaxed), total, &name);
                    let dest = output_path(src, opts);
                    let outcome = if cancel.load(Ordering::Relaxed) {
                        Outcome::Cancelled
                    } else {
                        convert_one(src, &dest, opts, ff.as_deref(), cancel)
                    };
                    let mut s = summary.lock().unwrap();
                    match outcome {
                        Outcome::Done { warning } => {
                            s.converted += 1;
                            s.outputs.push(dest);
                            if let Some(w) = warning {
                                s.warnings.push((paths[i].clone(), w));
                            }
                        }
                        Outcome::Skipped(_) => s.skipped += 1,
                        Outcome::Failed(why) => s.failed.push((paths[i].clone(), why)),
                        Outcome::Cancelled => s.cancelled = true,
                    }
                    drop(s);
                    let n = done.fetch_add(1, Ordering::Relaxed) + 1;
                    progress(n, total, &name);
                }
            });
        }
    });
    let mut s = summary.into_inner().unwrap();
    s.cancelled |= cancel.load(Ordering::Relaxed);
    s
}

/// Hidden temp file: same directory and extension (ffmpeg selects muxer by extension).
fn part_path(dest: &Path) -> PathBuf {
    let stem = dest
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    let ext = dest
        .extension()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default();
    dest.with_file_name(format!(".{stem}.zeo-part.{ext}"))
}

/// Convert one track to `dest` (fails immediately if `ffmpeg` is `None`).
pub fn convert_one(
    src: &Path,
    dest: &Path,
    opts: &Options,
    ffmpeg: Option<&Path>,
    cancel: &AtomicBool,
) -> Outcome {
    if dest == zeo_metadata::cue::backing_path(src) {
        return Outcome::Skipped("Destination is same as source".to_owned());
    }
    if dest.exists() && !opts.overwrite {
        return Outcome::Skipped("Destination already exists".to_owned());
    }
    let Some(ff) = ffmpeg else {
        return Outcome::Failed("ffmpeg not found".to_owned());
    };
    if let Some(dir) = dest.parent()
        && let Err(e) = std::fs::create_dir_all(dir)
    {
        return Outcome::Failed(format!("Failed to create directory: {e}"));
    }
    let part = part_path(dest);
    if let Err(e) = encode(ff, src, &part, opts, cancel) {
        let _ = std::fs::remove_file(&part);
        return if cancel.load(Ordering::Relaxed) {
            Outcome::Cancelled
        } else {
            Outcome::Failed(e)
        };
    }
    let warning = if opts.copy_tags {
        copy_tags(src, &part).err()
    } else {
        None
    };
    if let Err(e) = std::fs::rename(&part, dest) {
        let _ = std::fs::remove_file(&part);
        return Outcome::Failed(format!("Failed to save: {e}"));
    }
    Outcome::Done { warning }
}

/// Transcode source to `out` via ffmpeg (CUE tracks slice the image with `-ss` / `-t`).
fn encode(
    ff: &Path,
    src: &Path,
    out: &Path,
    opts: &Options,
    cancel: &AtomicBool,
) -> Result<(), String> {
    let source_bits = zeo_metadata::MetaCache::global()
        .get(src)
        .ok()
        .and_then(|m| m.bit_depth);
    let bits = opts.bit_depth.resolve(source_bits);
    let mut cmd = ffmpeg::command(ff);
    cmd.args(["-hide_banner", "-loglevel", "error", "-nostdin", "-y"]);
    let input = match zeo_metadata::cue::resolve(src) {
        Some(r) => {
            cmd.args(["-ss", &format!("{:.6}", r.start)]);
            if let Some(end) = r.end {
                cmd.args(["-t", &format!("{:.6}", (end - r.start).max(0.0))]);
            }
            r.audio
        }
        None if zeo_metadata::cue::is_virtual(src) => {
            return Err("CUE: track or audio file not found".to_owned());
        }
        None => src.to_path_buf(),
    };
    cmd.arg("-i").arg(&input);
    // Keep only the first audio stream; tags and cover are copied separately (CUE uses CUE fields).
    cmd.args(["-map", "0:a:0", "-map_metadata", "-1"]);
    cmd.args(codec_args(opts, bits));
    cmd.arg(out);
    ffmpeg::Running::spawn(cmd)?.wait(cancel)
}

/// ffmpeg encoding arguments for each target format.
fn codec_args(opts: &Options, bits: u16) -> Vec<String> {
    let rate = format!("{}k", opts.bitrate_kbps.max(32));
    let deep = bits > 16;
    let v: Vec<&str> = match opts.format {
        Format::Mp3 => vec!["-c:a", "libmp3lame", "-b:a", &rate],
        Format::Aac => vec!["-c:a", "aac", "-b:a", &rate],
        Format::Opus => vec!["-c:a", "libopus", "-b:a", &rate],
        Format::Vorbis => vec!["-c:a", "libvorbis", "-b:a", &rate],
        Format::Alac => vec![
            "-c:a",
            "alac",
            "-sample_fmt",
            if deep { "s32p" } else { "s16p" },
        ],
        Format::Flac => {
            if deep {
                vec![
                    "-c:a",
                    "flac",
                    "-sample_fmt",
                    "s32",
                    "-bits_per_raw_sample",
                    "24",
                ]
            } else {
                vec!["-c:a", "flac", "-sample_fmt", "s16"]
            }
        }
        Format::Wav => vec!["-c:a", if deep { "pcm_s24le" } else { "pcm_s16le" }],
        Format::Aiff => vec!["-c:a", if deep { "pcm_s24be" } else { "pcm_s16be" }],
    };
    let mut args: Vec<String> = v.into_iter().map(str::to_owned).collect();
    args.push("-vn".to_owned());
    args
}

/// Copy tags and embedded cover from `src` to `dest` (CUE tracks use synthesized CUE fields).
fn copy_tags(src: &Path, dest: &Path) -> Result<(), String> {
    use zeo_metadata::write::{CoverEdit, Edit, TagEdits, read_fields, write_tags};
    let mut fields: Vec<_> = read_fields(src)?
        .into_iter()
        .filter(|(_, v)| !v.trim().is_empty())
        .map(|(f, v)| (f, Edit::Set(v)))
        .collect();
    fields.sort_by_key(|(f, _)| *f);
    let cover = zeo_metadata::read_artwork(src).map(|(data, mime)| CoverEdit::Replace {
        data,
        mime: mime.unwrap_or_else(|| "image/jpeg".to_owned()),
    });
    let edits = TagEdits {
        fields,
        cover,
        cover_file: None,
        lrc: None,
    };
    if edits.is_empty() {
        return Ok(());
    }
    write_tags(dest, &edits)
}
