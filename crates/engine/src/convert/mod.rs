//! 格式转换：所有格式都由 ffmpeg 命令行转（直接读源文件；CUE 分轨用
//! `-ss` / `-t` 从整轨文件里截取）。转完把标签与内嵌封面复制过去
//! （`zeo_metadata::write`；CUE 分轨取 CUE 的字段）。
//!
//! 输出先写同目录的隐藏临时文件 `.<名>.zeo-part.<扩展名>`，成功后改名——
//! 失败 / 取消不会留下半截文件，监视器也不会把临时文件当新曲目。

mod ffmpeg;
#[cfg(test)]
mod tests;

pub use ffmpeg::{FfmpegInfo, find_in_path, locate as locate_ffmpeg, probe};

use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};

/// 目标格式。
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
            Format::Alac => "ALAC（M4A）",
            Format::Mp3 => "MP3",
            Format::Aac => "AAC（M4A）",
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

    /// 有损格式（选码率）；无损选位深。
    pub fn lossy(self) -> bool {
        matches!(
            self,
            Format::Mp3 | Format::Aac | Format::Opus | Format::Vorbis
        )
    }

    /// 有损格式的码率选项（kbps）与默认值。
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

/// 无损目标的位深。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Default)]
pub enum BitDepth {
    /// 跟源文件（有损源、≤16 位为 16 位，更高为 24 位）。
    #[default]
    Source,
    B16,
    B24,
}

impl BitDepth {
    pub const ALL: [BitDepth; 3] = [BitDepth::Source, BitDepth::B16, BitDepth::B24];

    pub fn label(self) -> &'static str {
        match self {
            BitDepth::Source => "跟随源文件",
            BitDepth::B16 => "16 位",
            BitDepth::B24 => "24 位",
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

/// 一次转换的选项。
#[derive(Debug, Clone, PartialEq)]
pub struct Options {
    pub format: Format,
    /// 有损格式的码率（kbps）。
    pub bitrate_kbps: u32,
    pub bit_depth: BitDepth,
    /// 输出文件夹；`None` 写在源文件旁边。
    pub out_dir: Option<PathBuf>,
    /// 目标已存在时覆盖（否则跳过）。
    pub overwrite: bool,
    /// 复制标签与内嵌封面。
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

/// 按设置定位 ffmpeg（`refresh` 时重新检测）。
pub fn ffmpeg(refresh: bool) -> Result<FfmpegInfo, String> {
    let config = zeo_library::config::library_store().config();
    ffmpeg::locate(config.ffmpeg_path.as_deref(), refresh)
}

/// 输出文件主名：普通文件用原主名；CUE 分轨用「音轨号 - 标题」（它们
/// 共用 `.cue` 的主名，不区分会撞名）。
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

/// `src` 转换后的输出路径。
pub fn output_path(src: &Path, opts: &Options) -> PathBuf {
    let backing = zeo_metadata::cue::backing_path(src);
    let dir = opts
        .out_dir
        .clone()
        .or_else(|| backing.parent().map(Path::to_path_buf))
        .unwrap_or_default();
    dir.join(format!("{}.{}", output_stem(src), opts.format.ext()))
}

/// 一首的结果。
#[derive(Debug, Clone, PartialEq)]
pub enum Outcome {
    /// 转好了；`warning` 是非致命问题（如标签没复制上）。
    Done {
        warning: Option<String>,
    },
    /// 跳过（目标已存在 / 与源相同）。
    Skipped(String),
    Failed(String),
    Cancelled,
}

/// 一批的汇总。
#[derive(Debug, Clone, Default, PartialEq)]
pub struct Summary {
    pub converted: usize,
    pub skipped: usize,
    /// （源路径, 原因）
    pub failed: Vec<(String, String)>,
    pub warnings: Vec<(String, String)>,
    pub cancelled: bool,
    /// 写出的文件。
    pub outputs: Vec<PathBuf>,
}

impl Summary {
    /// 给界面的一句话结果。
    pub fn describe(&self) -> String {
        let mut parts = vec![format!("已转换 {} 首", self.converted)];
        if self.skipped > 0 {
            parts.push(format!("跳过 {} 首（目标已存在）", self.skipped));
        }
        if !self.failed.is_empty() {
            let (path, why) = &self.failed[0];
            let name = Path::new(path)
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            parts.push(format!("失败 {} 首（{name}：{why}）", self.failed.len()));
        }
        if !self.warnings.is_empty() {
            parts.push(format!("{} 首未能复制标签", self.warnings.len()));
        }
        if self.cancelled {
            parts.push("已取消".to_owned());
        }
        parts.join("，")
    }
}

/// 进度回调：（已完成, 总数, 正在处理的文件名）。
pub type Progress<'a> = &'a (dyn Fn(usize, usize, &str) + Sync);

/// 转换一批曲目（并行，最多 4 个 ffmpeg 进程）。`cancel` 置位后不再开始新的，进行中
/// 的尽快停下并删掉临时文件。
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

/// 隐藏临时文件：与目标同目录、扩展名不变（ffmpeg 按扩展名选封装）。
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

/// 转换一首到 `dest`（`ffmpeg` 为 `None` 时直接失败：所有格式都由它转）。
pub fn convert_one(
    src: &Path,
    dest: &Path,
    opts: &Options,
    ffmpeg: Option<&Path>,
    cancel: &AtomicBool,
) -> Outcome {
    if dest == zeo_metadata::cue::backing_path(src) {
        return Outcome::Skipped("目标与源文件相同".to_owned());
    }
    if dest.exists() && !opts.overwrite {
        return Outcome::Skipped("目标已存在".to_owned());
    }
    let Some(ff) = ffmpeg else {
        return Outcome::Failed("没有找到 ffmpeg".to_owned());
    };
    if let Some(dir) = dest.parent()
        && let Err(e) = std::fs::create_dir_all(dir)
    {
        return Outcome::Failed(format!("无法创建文件夹：{e}"));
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
        return Outcome::Failed(format!("无法保存：{e}"));
    }
    Outcome::Done { warning }
}

/// ffmpeg 读源文件转码到 `out`（CUE 分轨用 `-ss` / `-t` 截取整轨文件）。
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
            return Err("CUE: 找不到音轨或音频文件".to_owned());
        }
        None => src.to_path_buf(),
    };
    cmd.arg("-i").arg(&input);
    // 只要第一条音轨；标签与封面由我们自己复制（CUE 分轨要用 CUE 的字段）。
    cmd.args(["-map", "0:a:0", "-map_metadata", "-1"]);
    cmd.args(codec_args(opts, bits));
    cmd.arg(out);
    ffmpeg::Running::spawn(cmd)?.wait(cancel)
}

/// 各目标格式的 ffmpeg 编码参数。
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

/// 把 `src` 的标签与内嵌封面写进 `dest`（CUE 分轨取 CUE 合成的字段）。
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
