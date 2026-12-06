//! 「元数据」页的批量工具（原 ui-view-metadata 的 panel 逻辑部分）：批量修改的
//! 三态改动、乱码修复、模板重命名与单首改名、技术参数、文件选择。界面在
//! `src/views/metadata/`；值一律取曲库索引条目（写回后 `refresh_paths` 换新）。

use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};

use nsh_core::prelude::*;
use serde::Deserialize;
use zeo_engine::convert::{BitDepth, Format, Options, output_path};
use zeo_library::config::library_store;
use zeo_metadata::export::{
    CoverFormat, ExportKind, LyricsFormat, export_files, fix_mojibake, format_lyrics,
};
use zeo_metadata::rename::{self, Status};
use zeo_metadata::write::{CoverEdit, Edit, TagEdits, TagField};

use crate::library::index;
use crate::meta_table::entry_field_of;
use crate::tags::{BatchSaved, save_batch};

/// 乱码修复覆盖的文本字段（值取自曲库索引）。
const ENCODING_FIELDS: [TagField; 10] = [
    TagField::Title,
    TagField::Artist,
    TagField::Album,
    TagField::AlbumArtist,
    TagField::Genre,
    TagField::Composer,
    TagField::Conductor,
    TagField::Lyricist,
    TagField::Publisher,
    TagField::Copyright,
];

/// 乱码修复里要读文件才有完整文本的字段（`Edit::Redecode`）。
const ENCODING_FILE_FIELDS: [TagField; 2] = [TagField::Lyrics, TagField::Comment];

/// 模板占位符能取到的标签字段。
const TEMPLATE_FIELDS: [TagField; 14] = [
    TagField::Title,
    TagField::Artist,
    TagField::Album,
    TagField::AlbumArtist,
    TagField::Genre,
    TagField::Year,
    TagField::Track,
    TagField::TrackTotal,
    TagField::Disc,
    TagField::DiscTotal,
    TagField::Composer,
    TagField::Conductor,
    TagField::Lyricist,
    TagField::Publisher,
];

/// 预览里的一行（`bad` = 红字）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PreviewLine {
    /// 文字。
    pub text: String,
    /// 报错 / 冲突（红字）。
    pub bad: bool,
}

impl PreviewLine {
    fn ok(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            bad: false,
        }
    }
    fn bad(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            bad: true,
        }
    }
}

fn value_of(path: &str, field: TagField) -> String {
    index()
        .get(path)
        .map(|t| entry_field_of(t, field))
        .unwrap_or_default()
}

fn file_name(path: &str) -> String {
    Path::new(path)
        .file_name()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// 给预览行数追加「… 共 N 首」（只看了样本时的说明）。
fn more_note(mut lines: Vec<PreviewLine>, total: usize, seen: usize) -> Vec<PreviewLine> {
    if !lines.is_empty() && total > seen {
        lines.push(PreviewLine::ok(if zeo_types::prefs::is_zh() {
            format!("… 共 {total} 首")
        } else {
            format!("… {total} tracks total")
        }));
    }
    lines
}

/// 预览里的一行文字：多行文本只取第一条非空行、截到 30 字。
fn one_line(text: &str) -> String {
    let line = text
        .lines()
        .map(str::trim)
        .find(|l| !l.is_empty())
        .unwrap_or("");
    let short: String = line.chars().take(30).collect();
    if short.len() < line.len() {
        format!("{short}…")
    } else {
        short
    }
}

// --- 批量修改 -------------------------------------------------------------------

/// 字段修改模式。
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Tri {
    Keep,
    Set,
    Existing,
    Clear,
}

/// 三态字段（标题、艺术家、专辑、流派、年份、碟号、作曲、发行商等）。
pub(crate) const TRI_FIELDS: &[TagField] = &[
    TagField::Title,
    TagField::Artist,
    TagField::Album,
    TagField::AlbumArtist,
    TagField::Genre,
    TagField::Year,
    TagField::TrackTotal,
    TagField::Disc,
    TagField::DiscTotal,
    TagField::Composer,
    TagField::Conductor,
    TagField::Lyricist,
    TagField::Publisher,
    TagField::Copyright,
    TagField::Comment,
    TagField::Rating,
];

/// 批量封面改动。
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) enum CoverMode {
    #[default]
    Keep,
    Replace {
        data: Vec<u8>,
        mime: String,
    },
    Remove,
}

fn put_edit(fields: &mut Vec<(TagField, Edit)>, field: TagField, edit: Edit) {
    match fields.iter_mut().find(|(k, _)| *k == field) {
        Some(slot) => slot.1 = edit,
        None => fields.push((field, edit)),
    }
}

/// 批量改动 → 每首一份 `TagEdits`（纯函数）：三态按字段展开，乱码修复在其后覆盖
/// 同名字段（三态已定值的字段不做乱码修复）；全空的跳过。
pub(crate) fn batch_edits(
    paths: &[String],
    modes: &HashMap<TagField, Tri>,
    values: &HashMap<TagField, String>,
    fix_encoding: bool,
    cover: &CoverMode,
    field_of: impl Fn(&str, TagField) -> String,
) -> Vec<(String, TagEdits)> {
    paths
        .iter()
        .filter_map(|path| {
            let mut fields: Vec<(TagField, Edit)> = TRI_FIELDS
                .iter()
                .map(|f| {
                    (
                        *f,
                        match modes.get(f).copied().unwrap_or(Tri::Keep) {
                            Tri::Keep => Edit::Keep,
                            Tri::Set => Edit::Set(values.get(f).cloned().unwrap_or_default()),
                            Tri::Existing => match values.get(f).filter(|v| !v.is_empty()) {
                                Some(v) => Edit::Set(v.clone()),
                                None => Edit::Keep,
                            },
                            Tri::Clear => Edit::Clear,
                        },
                    )
                })
                .collect();
            if fix_encoding {
                for f in ENCODING_FIELDS {
                    if fields.iter().any(|(k, e)| *k == f && *e != Edit::Keep) {
                        continue;
                    }
                    if let Some(fixed) = fix_mojibake(&field_of(path, f)) {
                        put_edit(&mut fields, f, Edit::Set(fixed));
                    }
                }
                for f in ENCODING_FILE_FIELDS {
                    if !fields.iter().any(|(k, e)| *k == f && *e != Edit::Keep) {
                        put_edit(&mut fields, f, Edit::Redecode);
                    }
                }
            }
            let is_cue = zeo_metadata::cue::is_virtual(Path::new(path));
            let cover = match cover {
                CoverMode::Keep => None,
                CoverMode::Replace { data, mime } => Some(CoverEdit::Replace {
                    data: data.clone(),
                    mime: mime.clone(),
                }),
                CoverMode::Remove => Some(CoverEdit::Remove),
            };
            let edits = TagEdits {
                fields,
                cover: if is_cue { None } else { cover.clone() },
                cover_file: if is_cue { cover } else { None },
                lrc: None,
            };
            (!edits.is_empty()).then(|| (path.clone(), edits))
        })
        .collect()
}

/// 批量修改的草稿（JSON）：`modes` / `values` 以字段 id 为键，`cover` 为
/// `"keep"` / `"remove"` / 图片路径。
#[derive(Debug, Default, Deserialize)]
struct BatchDraftJs {
    #[serde(default)]
    modes: HashMap<String, Tri>,
    #[serde(default)]
    values: HashMap<String, String>,
    #[serde(default)]
    cover: Option<String>,
}

/// 三态行的初始信息。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TriInfo {
    /// 输入框占位：全部同值显示它，否则「多个值」。
    pub placeholder: String,
    /// 所选曲目在该字段上去重的非空已有值（保持所选顺序）。
    pub existing: Vec<String>,
}

/// 失败清单缩成一句（最多 3 条）。
fn brief(failures: &[String]) -> String {
    failures
        .iter()
        .take(3)
        .map(String::as_str)
        .collect::<Vec<_>>()
        .join("；")
}

/// 写回结果的报错说明（全部成功为 `null`）。
fn failure_note(saved: &BatchSaved) -> Option<String> {
    if saved.errors.is_empty() {
        return None;
    }
    let lines: Vec<String> = saved
        .failed
        .iter()
        .zip(&saved.errors)
        .map(|(p, e)| {
            let seg = crate::folders::last_segment(p);
            if zeo_types::prefs::is_zh() {
                format!("{seg}：{e}")
            } else {
                format!("{seg}: {e}")
            }
        })
        .collect();
    Some(if zeo_types::prefs::is_zh() {
        format!("{} 首失败：{}", saved.errors.len(), brief(&lines))
    } else {
        format!("{} failed: {}", saved.errors.len(), brief(&lines))
    })
}

// --- 改名 -----------------------------------------------------------------------

fn effective_fields(path: &str) -> HashMap<TagField, String> {
    TEMPLATE_FIELDS
        .iter()
        .map(|f| (*f, value_of(path, *f)))
        .collect()
}

/// 改名计划：真要改名的，与跳过的原因。
#[derive(Debug, Clone, Default, PartialEq)]
struct RenamePlan {
    renames: Vec<rename::Planned>,
    skipped: Vec<String>,
}

impl RenamePlan {
    fn skipped_summary(&self) -> Option<String> {
        if self.skipped.is_empty() {
            return None;
        }
        let mut groups: Vec<(&str, usize)> = Vec::new();
        for why in &self.skipped {
            match groups.iter_mut().find(|(w, _)| *w == why.as_str()) {
                Some((_, n)) => *n += 1,
                None => groups.push((why.as_str(), 1)),
            }
        }
        let parts: Vec<String> = groups
            .iter()
            .map(|(why, n)| {
                if zeo_types::prefs::is_zh() {
                    format!("{why} {n} 首")
                } else {
                    format!("{why} ({n})")
                }
            })
            .collect();
        Some(if zeo_types::prefs::is_zh() {
            format!("将跳过 {} 首：{}", self.skipped.len(), parts.join("；"))
        } else {
            format!(
                "Will skip {} tracks: {}",
                self.skipped.len(),
                parts.join("; ")
            )
        })
    }
}

fn plan_renames(
    tpl: &str,
    inputs: &[(String, HashMap<TagField, String>)],
) -> Result<RenamePlan, String> {
    if tpl.trim().is_empty() {
        return Ok(RenamePlan::default());
    }
    let template = rename::Template::parse(tpl)?;
    let mut plan = RenamePlan::default();
    for p in rename::plan(inputs, &template) {
        match &p.status {
            Status::Ok => plan.renames.push(p),
            Status::Unchanged => {}
            Status::Conflict(why) | Status::Invalid(why) => plan.skipped.push(why.clone()),
        }
    }
    Ok(plan)
}

/// 改名后修引用：曲库索引与歌单。
fn move_refs(src: &str, dest: &str) {
    library_store().move_path(src, dest);
    zeo_db::playlists_move_path(src, dest);
}

/// 模板改名的计划摘要。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct RenameSummary {
    /// 真要改名的首数。
    pub count: u32,
    /// 跳过的说明。
    pub skipped: Option<String>,
    /// 模板报错。
    pub error: Option<String>,
}

/// 改名的执行结果。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct RenameResult {
    /// 失败原因。
    pub failures: Vec<String>,
    /// 已移走的 `[旧, 新]` 路径（音频本身）。
    pub moved: Vec<Vec<String>>,
}

/// 单首改名的预检。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct NameCheck {
    /// `"ok"` / `"unchanged"` / `"error"`。
    pub status: String,
    /// 报错。
    pub message: Option<String>,
}

fn check_of(p: &rename::Planned) -> NameCheck {
    match &p.status {
        Status::Ok => NameCheck {
            status: "ok".into(),
            message: None,
        },
        Status::Unchanged => NameCheck {
            status: "unchanged".into(),
            message: None,
        },
        Status::Invalid(m) | Status::Conflict(m) => NameCheck {
            status: "error".into(),
            message: Some(m.clone()),
        },
    }
}

/// 技术参数的一行。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TechLine {
    /// 标签。
    pub label: String,
    /// 值。
    pub value: String,
}

/// 品质：Lossless + 高采样 → Hi-Res；Lossless → SQ；Lossy ≥320 → HQ；其余回落编码名。
fn quality_label(m: &zeo_metadata::MetaInfo) -> String {
    match m.quality.as_deref() {
        Some("Lossless")
            if m.bit_depth.is_some_and(|d| d > 16) || m.sample_rate.is_some_and(|r| r > 48000) =>
        {
            "Hi-Res".to_owned()
        }
        Some("Lossless") => "SQ".to_owned(),
        Some("Lossy") if m.bit_rate.is_some_and(|b| b >= 320) => "HQ".to_owned(),
        _ => m
            .codec
            .clone()
            .or_else(|| m.quality.clone())
            .unwrap_or_default(),
    }
}

fn format_time(secs: f64) -> String {
    let s = if secs.is_finite() && secs > 0.0 {
        secs as u64
    } else {
        0
    };
    format!("{}:{:02}", s / 60, s % 60)
}

// --- 导出与转换 -------------------------------------------------------------------

/// 导出弹窗的选项（JSON）。
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct ExportOptsJs {
    what: String,
    to_folder: bool,
    folder: String,
    template: String,
    overwrite: bool,
    txt: bool,
    strip_timestamps: bool,
    remove_blank_lines: bool,
    cover_format: String,
}

impl ExportOptsJs {
    fn lyrics(&self) -> bool {
        self.what == "lyrics"
    }
    fn cover_format(&self) -> CoverFormat {
        match self.cover_format.as_str() {
            "jpeg" => CoverFormat::Jpeg,
            "png" => CoverFormat::Png,
            "webp" => CoverFormat::Webp,
            _ => CoverFormat::Original,
        }
    }
    fn lyrics_format(&self) -> LyricsFormat {
        LyricsFormat {
            strip_timestamps: self.strip_timestamps,
            remove_blank_lines: self.remove_blank_lines,
        }
    }
    fn kind(&self) -> ExportKind {
        if self.lyrics() {
            ExportKind::Lyrics {
                ext: if self.txt { "txt" } else { "lrc" },
                format: self.lyrics_format(),
            }
        } else {
            ExportKind::Cover(self.cover_format())
        }
    }
    fn folder_error(&self) -> Option<String> {
        if !self.to_folder {
            return None;
        }
        if self.folder.trim().is_empty() {
            return Some(
                zeo_types::prefs::tr("请先选择导出文件夹", "Please select an export folder")
                    .to_owned(),
            );
        }
        if !self.template.trim().is_empty()
            && let Err(e) = rename::Template::parse(&self.template)
        {
            return Some(e);
        }
        self.template.trim().is_empty().then(|| {
            zeo_types::prefs::tr("文件名模板不能为空", "Filename template cannot be empty")
                .to_owned()
        })
    }
}

fn stem_of(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// 转换的运行状态（全局：关掉弹窗照常在后台跑，再打开能看到进度 / 结果）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ConvertStatus {
    /// 正在转换。
    pub running: bool,
    /// 已完成数。
    pub done: u32,
    /// 总数。
    pub total: u32,
    /// 当前文件名。
    pub name: String,
    /// 上次的结果。
    pub result: Option<String>,
    /// 写进了曲库文件夹（要重扫，调用方读到后清掉）。
    pub rescan: bool,
}

static CONVERT: Mutex<ConvertStatus> = Mutex::new(ConvertStatus {
    running: false,
    done: 0,
    total: 0,
    name: String::new(),
    result: None,
    rescan: false,
});
static CONVERT_CANCEL: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

/// 转换选项（JSON）。
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct ConvertOptsJs {
    format: String,
    bitrate_kbps: u32,
    bit_depth: String,
    to_folder: bool,
    folder: String,
    overwrite: bool,
    copy_tags: bool,
}

fn format_of(id: &str) -> Format {
    Format::ALL
        .into_iter()
        .find(|f| format!("{f:?}") == id)
        .unwrap_or(Format::Flac)
}

fn depth_of(id: &str) -> BitDepth {
    BitDepth::ALL
        .into_iter()
        .find(|d| format!("{d:?}") == id)
        .unwrap_or(BitDepth::Source)
}

impl ConvertOptsJs {
    fn options(&self) -> Options {
        Options {
            format: format_of(&self.format),
            bitrate_kbps: self.bitrate_kbps,
            bit_depth: depth_of(&self.bit_depth),
            out_dir: self
                .to_folder
                .then(|| PathBuf::from(self.folder.trim()))
                .filter(|p| !p.as_os_str().is_empty()),
            overwrite: self.overwrite,
            copy_tags: self.copy_tags,
        }
    }
}

/// 一个目标格式。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct FormatInfo {
    /// 稳定 id（`"Flac"` …）。
    pub id: String,
    /// 显示名。
    pub label: String,
    /// 有损（选码率；无损选位深）。
    pub lossy: bool,
    /// 码率选项（kbps）。
    pub bitrates: Vec<u32>,
    /// 默认码率。
    pub default_bitrate: u32,
}

/// 一个下拉选项。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct OptionJs {
    /// 稳定 id。
    pub id: String,
    /// 显示名。
    pub label: String,
}

/// 「编辑元数据」弹窗打开时读的东西。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct EditInfoJs {
    /// 字段 id（`TagField::ALL` 顺序）。
    pub ids: Vec<String>,
    /// 与 `ids` 对齐的当前标签值（读不出为空）。
    pub values: Vec<String>,
    /// 同名 `.lrc` 的内容（没有为 `null`）。
    pub lrc: Option<String>,
    /// 同名图片文件（侧车封面）。
    pub sidecar: Option<String>,
    /// 内嵌封面的缩略图文件（没有内嵌封面为 `null`）。
    pub embedded: Option<String>,
    /// 有内嵌封面。
    pub has_art: bool,
    /// 文件名。
    pub name: String,
    /// 所在目录。
    pub dir: String,
    /// 技术参数：`FLAC · 44.1 kHz · 16 bit · 3:45 · 29.2 MB`。
    pub tech: String,
}

/// 「元数据」页的批量工具。
#[module]
pub struct MetaTools;

#[module]
impl MetaTools {
    /// 三态行的占位与已有值。
    pub fn tri_info(paths: Vec<String>, field: String) -> TriInfo {
        let Some(f) = TagField::from_id(&field) else {
            return TriInfo::default();
        };
        let values: Vec<String> = paths.iter().map(|p| value_of(p, f)).collect();
        let mut seen = HashSet::new();
        let existing = values
            .iter()
            .map(|v| v.trim())
            .filter(|v| !v.is_empty() && seen.insert(v.to_string()))
            .map(str::to_owned)
            .collect();
        let mut it = values.iter();
        let placeholder = match it.next() {
            Some(first) if it.all(|v| v == first) && !first.is_empty() => first.clone(),
            _ => zeo_types::prefs::tr("多个值", "Multiple values").to_owned(),
        };
        TriInfo {
            placeholder,
            existing,
        }
    }

    /// 批量面板显示的三态字段 id（全是 CUE 分轨时隐藏 CUE 不支持的）。
    pub fn tri_fields(all_cue: bool) -> Vec<String> {
        TRI_FIELDS
            .iter()
            .filter(|f| !all_cue || zeo_metadata::cue::is_field_editable(**f))
            .map(|f| f.id())
            .collect()
    }

    /// 「应用到 N 首」（后台）：按显示序生成每首的改动写回；返回失败说明（全部成功为 `null`）。
    pub async fn batch_apply(paths: Vec<String>, draft: String) -> Result<Option<String>, String> {
        let d: BatchDraftJs = serde_json::from_str(&draft).map_err(|e| e.to_string())?;
        let modes: HashMap<TagField, Tri> = d
            .modes
            .into_iter()
            .filter_map(|(k, v)| TagField::from_id(&k).map(|f| (f, v)))
            .collect();
        let values: HashMap<TagField, String> = d
            .values
            .into_iter()
            .filter_map(|(k, v)| TagField::from_id(&k).map(|f| (f, v)))
            .collect();
        let cover = match d.cover.as_deref() {
            None | Some("keep") => CoverMode::Keep,
            Some("remove") => CoverMode::Remove,
            Some(src) => {
                let mime = zeo_metadata::write::cover_mime(Path::new(src)).ok_or_else(|| {
                    zeo_types::prefs::tr("不支持的图片格式", "Unsupported image format").to_owned()
                })?;
                let data = std::fs::read(src).map_err(|e| {
                    if zeo_types::prefs::is_zh() {
                        format!("读取图片失败: {e}")
                    } else {
                        format!("Failed to read image: {e}")
                    }
                })?;
                CoverMode::Replace { data, mime }
            }
        };
        let items = batch_edits(&paths, &modes, &values, false, &cover, value_of);
        if items.is_empty() {
            return Ok(None);
        }
        let saved =
            blocking(move || save_batch(items, zeo_types::prefs::tr("批量修改", "Batch edit")))
                .await
                .map_err(|e| e.to_string())?;
        Ok(failure_note(&saved))
    }

    /// 乱码修复预览（样本的完整歌词 / 注释从文件读；后台）。`total` 为所选总数。
    pub async fn encoding_preview(sample: Vec<String>, total: u32) -> Vec<PreviewLine> {
        blocking(move || {
            let n = sample.len();
            let lines = sample
                .iter()
                .map(|path| {
                    let texts =
                        zeo_metadata::write::read_fields(Path::new(path)).unwrap_or_default();
                    let line = ENCODING_FIELDS
                        .iter()
                        .chain(ENCODING_FILE_FIELDS.iter())
                        .find_map(|f| {
                            let old = if ENCODING_FILE_FIELDS.contains(f) {
                                texts.get(f).cloned()?
                            } else {
                                value_of(path, *f)
                            };
                            fix_mojibake(&old).map(|new| {
                                format!("{}：{} → {}", f.label(), one_line(&old), one_line(&new))
                            })
                        });
                    PreviewLine::ok(line.unwrap_or_else(|| {
                        let name = index()
                            .get(path)
                            .map(|t| t.file_name.clone())
                            .unwrap_or_else(|| file_name(path));
                        if zeo_types::prefs::is_zh() {
                            format!("{name}（无变化）")
                        } else {
                            format!("{name} (unchanged)")
                        }
                    }))
                })
                .collect();
            more_note(lines, total as usize, n)
        })
        .await
        .unwrap_or_default()
    }

    /// 乱码修复（后台）：`Ok(null)` 全部成功，`Ok("…")` 是要留在弹窗里的说明。
    pub async fn encoding_apply(paths: Vec<String>) -> Option<String> {
        let items = batch_edits(
            &paths,
            &HashMap::new(),
            &HashMap::new(),
            true,
            &CoverMode::Keep,
            value_of,
        );
        if items.is_empty() {
            return Some(zeo_types::prefs::tr("没有检测到乱码", "No mojibake detected").to_owned());
        }
        let saved =
            blocking(move || save_batch(items, zeo_types::prefs::tr("乱码修复", "Fix encoding")))
                .await
                .unwrap_or_default();
        failure_note(&saved)
    }

    /// 重命名模板的报错（空模板不算错）。
    pub fn template_error(tpl: String) -> Option<String> {
        if tpl.trim().is_empty() {
            return None;
        }
        rename::Template::parse(&tpl).err()
    }

    /// 改名预览：`旧文件名 → 新文件名`，冲突 / 不可用标红。
    pub fn rename_preview(tpl: String, sample: Vec<String>, total: u32) -> Vec<PreviewLine> {
        if tpl.trim().is_empty() {
            return Vec::new();
        }
        let template = match rename::Template::parse(&tpl) {
            Ok(t) => t,
            Err(message) => return vec![PreviewLine::bad(message)],
        };
        let inputs: Vec<(String, HashMap<TagField, String>)> = sample
            .iter()
            .map(|p| (p.clone(), effective_fields(p)))
            .collect();
        let lines = rename::plan(&inputs, &template)
            .iter()
            .map(|p| {
                let (old, new) = (file_name(&p.src), file_name(&p.dest));
                match &p.status {
                    Status::Ok => PreviewLine::ok(format!("{old} → {new}")),
                    Status::Unchanged => PreviewLine::ok(if zeo_types::prefs::is_zh() {
                        format!("{old}（无变化）")
                    } else {
                        format!("{old} (unchanged)")
                    }),
                    Status::Conflict(why) | Status::Invalid(why) => {
                        PreviewLine::bad(if zeo_types::prefs::is_zh() {
                            format!("{old} → {new}（{why}）")
                        } else {
                            format!("{old} → {new} ({why})")
                        })
                    }
                }
            })
            .collect();
        more_note(lines, total as usize, sample.len())
    }

    /// 全部所选的改名计划摘要（后台：要查目标文件是否已存在）。
    pub async fn rename_plan(tpl: String, paths: Vec<String>) -> RenameSummary {
        let inputs: Vec<_> = paths
            .iter()
            .filter(|p| index().get(p).is_some())
            .map(|p| (p.clone(), effective_fields(p)))
            .collect();
        blocking(move || match plan_renames(&tpl, &inputs) {
            Ok(plan) => RenameSummary {
                count: plan.renames.len() as u32,
                skipped: plan.skipped_summary(),
                error: None,
            },
            Err(e) => RenameSummary {
                error: Some(e),
                ..Default::default()
            },
        })
        .await
        .unwrap_or_default()
    }

    /// 按模板改名（后台；正播放的先停，含同名侧车）：移走的音频修索引与歌单引用。
    pub async fn rename_apply(tpl: String, paths: Vec<String>) -> RenameResult {
        let inputs: Vec<_> = paths
            .iter()
            .filter(|p| index().get(p).is_some())
            .map(|p| (p.clone(), effective_fields(p)))
            .collect();
        blocking(move || {
            let planned = match plan_renames(&tpl, &inputs) {
                Ok(plan) => plan.renames,
                Err(message) => {
                    return RenameResult {
                        failures: vec![message],
                        moved: Vec::new(),
                    };
                }
            };
            let mut out = RenameResult::default();
            for item in &planned {
                crate::folders::stop_if_playing_under(&item.src);
                let (moves, error) = rename::apply(item);
                if let Some(e) = error {
                    out.failures.push(e);
                }
                if moves.iter().any(|(o, n)| o == &item.src && n == &item.dest) {
                    move_refs(&item.src, &item.dest);
                    out.moved.push(vec![item.src.clone(), item.dest.clone()]);
                }
            }
            out
        })
        .await
        .unwrap_or_default()
    }

    /// 失败清单缩成一句。
    pub fn brief(failures: Vec<String>) -> String {
        brief(&failures)
    }

    /// 单首改名的预检（顶栏改名模式）。
    pub fn check_name(path: String, stem: String) -> NameCheck {
        check_of(&rename::plan_name(&path, &stem))
    }

    /// 单首改名（后台；正播放的先停、含同名侧车）：成功返回新路径。
    pub async fn rename_one(path: String, stem: String) -> Result<String, String> {
        let planned = rename::plan_name(&path, &stem);
        match &planned.status {
            Status::Invalid(m) | Status::Conflict(m) => return Err(m.clone()),
            Status::Unchanged => return Ok(path),
            Status::Ok => {}
        }
        blocking(move || {
            crate::folders::stop_if_playing_under(&planned.src);
            let (moves, error) = rename::apply(&planned);
            let moved = moves
                .iter()
                .any(|(o, n)| o == &planned.src && n == &planned.dest);
            if moved {
                move_refs(&planned.src, &planned.dest);
            }
            match error {
                Some(e) => Err(e),
                None => Ok(planned.dest.clone()),
            }
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// 「音频参数」节里的静态行（品质、编码、采样率……；标签类型与入库时间由调用方补）。
    pub fn tech(path: String) -> Vec<TechLine> {
        let Ok(entry) = zeo_metadata::MetaCache::global().entry(Path::new(&path)) else {
            return Vec::new();
        };
        let m = &*entry.value;
        let line = |label: &str, value: String| TechLine {
            label: label.to_owned(),
            value,
        };
        let tr = zeo_types::prefs::tr;
        vec![
            line(tr("品质", "Quality"), quality_label(m)),
            line(tr("编码", "Codec"), m.codec.clone().unwrap_or_default()),
            line(
                tr("采样率", "Sample Rate"),
                m.sample_rate
                    .map(|r| format!("{:.1} kHz", r as f64 / 1000.0))
                    .unwrap_or_default(),
            ),
            line(
                tr("位深", "Bit Depth"),
                m.bit_depth.map(|d| format!("{d} bit")).unwrap_or_default(),
            ),
            line(
                tr("比特率", "Bitrate"),
                m.bit_rate.map(|b| format!("{b} kbps")).unwrap_or_default(),
            ),
            line(
                tr("声道", "Channels"),
                m.channels.map(|c| c.to_string()).unwrap_or_default(),
            ),
            line(tr("时长", "Duration"), format_time(m.duration)),
            line(
                tr("大小", "Size"),
                format!("{:.1} MB", entry.size as f64 / 1_048_576.0),
            ),
            line(
                tr("修改时间", "Modified"),
                if entry.modified == 0 {
                    String::new()
                } else {
                    zeo_types::config::format_local_datetime(entry.modified)
                },
            ),
        ]
    }

    /// 本地时间的 `YYYY-MM-DD HH:MM`。
    pub fn format_datetime(secs: f64) -> String {
        zeo_types::config::format_local_datetime(secs.max(0.0) as u64)
    }

    /// 系统文件选择器选一个文件（`exts` 为扩展名，不含点）；取消为 `null`。
    pub async fn pick_file(title: String, filter: String, exts: Vec<String>) -> Option<String> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            blocking(move || {
                let dialog = rfd::FileDialog::new().set_title(&title);
                let dialog = if exts.is_empty() {
                    dialog
                } else {
                    dialog.add_filter(&filter, &exts)
                };
                dialog.pick_file().map(|p| p.to_string_lossy().into_owned())
            })
            .await
            .ok()
            .flatten()
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = (title, filter, exts);
            None
        }
    }

    /// 系统文件夹选择器选一个文件夹；取消为 `null`。
    pub async fn pick_dir(title: String) -> Option<String> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            blocking(move || {
                rfd::FileDialog::new()
                    .set_title(&title)
                    .pick_folder()
                    .map(|p| p.to_string_lossy().into_owned())
            })
            .await
            .ok()
            .flatten()
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = title;
            None
        }
    }

    /// 读一个文本文件（自动识别 UTF-8 / BOM / GBK 等编码，`\r\n` 换成 `\n`）。
    pub fn read_text_file(path: String) -> Result<String, String> {
        let bytes = std::fs::read(&path).map_err(|e| {
            if zeo_types::prefs::is_zh() {
                format!("读取歌词文件失败: {e}")
            } else {
                format!("Failed to read lyrics file: {e}")
            }
        })?;
        Ok(zeo_metadata::export::decode_text_file(&bytes).replace("\r\n", "\n"))
    }

    /// 「编辑元数据」弹窗的初值（打开时读一次）。
    pub fn edit_info(path: String) -> EditInfoJs {
        let p = Path::new(&path);
        let fields = zeo_metadata::write::read_fields(p).unwrap_or_default();
        let meta = zeo_metadata::read_meta(p).ok();
        let has_art = meta.as_ref().is_some_and(|m| m.has_art);
        let mut tech = Vec::new();
        if let Some(m) = &meta {
            if let Some(codec) = &m.codec {
                tech.push(codec.clone());
            }
            if let Some(rate) = m.sample_rate {
                tech.push(format!("{:.1} kHz", rate as f64 / 1000.0));
            }
            if let Some(depth) = m.bit_depth {
                tech.push(format!("{depth} bit"));
            }
            if m.duration > 0.0 {
                tech.push(format_time(m.duration));
            }
        }
        if let Ok(md) = std::fs::metadata(p) {
            tech.push(format!("{:.1} MB", md.len() as f64 / 1_048_576.0));
        }
        let is_cue = zeo_metadata::cue::is_virtual(p);
        EditInfoJs {
            ids: TagField::ALL.iter().map(|f| f.id()).collect(),
            values: TagField::ALL
                .iter()
                .map(|f| fields.get(f).cloned().unwrap_or_default())
                .collect(),
            lrc: (!is_cue)
                .then(|| zeo_engine::Meta::external_lrc(path.clone()))
                .flatten()
                .map(|l| std::fs::read_to_string(l).unwrap_or_default()),
            sidecar: zeo_metadata::covers::find_sidecar(p)
                .map(|s| s.to_string_lossy().into_owned()),
            embedded: has_art
                .then(|| {
                    zeo_metadata::covers::embedded_cover_file(p, zeo_metadata::covers::THUMB)
                        .map(|f| f.to_string_lossy().into_owned())
                })
                .flatten(),
            has_art,
            name: p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| path.clone()),
            dir: p
                .parent()
                .map(|d| d.to_string_lossy().into_owned())
                .unwrap_or_default(),
            tech: tech.join(" · "),
        }
    }

    /// 图片能当封面（PNG / JPEG / WebP / BMP / GIF）。
    pub fn cover_ok(path: String) -> bool {
        zeo_metadata::write::cover_mime(Path::new(&path)).is_some()
    }

    /// 导出预览：前几首导出后的文件名；歌词再附第一首的整理效果（`firstLyrics`）。
    pub fn export_preview(
        opts: String,
        sample: Vec<String>,
        first_lyrics: Option<String>,
    ) -> Vec<PreviewLine> {
        let Ok(o) = serde_json::from_str::<ExportOptsJs>(&opts) else {
            return Vec::new();
        };
        let ext = if o.lyrics() {
            if o.txt { "txt" } else { "lrc" }.to_owned()
        } else {
            match o.cover_format() {
                CoverFormat::Original => {
                    zeo_types::prefs::tr("（原格式）", "(original)").to_owned()
                }
                CoverFormat::Jpeg => "jpg".to_owned(),
                CoverFormat::Png => "png".to_owned(),
                CoverFormat::Webp => "webp".to_owned(),
            }
        };
        let template = if o.to_folder {
            match rename::Template::parse(&o.template) {
                Ok(t) => Some(t),
                Err(message) => return vec![PreviewLine::bad(message)],
            }
        } else {
            None
        };
        let ix = index();
        let mut lines: Vec<PreviewLine> = sample
            .iter()
            .map(|p| {
                let stem = match &template {
                    Some(tpl) => tpl.render(&effective_fields(p), &stem_of(p)),
                    None => stem_of(p),
                };
                let name = ix
                    .get(p)
                    .map(|t| t.file_name.clone())
                    .unwrap_or_else(|| file_name(p));
                PreviewLine::ok(format!("{name} → {stem}.{ext}"))
            })
            .collect();
        if o.lyrics()
            && let Some(raw) = first_lyrics
        {
            let formatted = format_lyrics(&raw, o.lyrics_format());
            lines.extend(
                formatted
                    .lines()
                    .take(4)
                    .map(|l| PreviewLine::ok(format!("  {l}"))),
            );
        }
        lines
    }

    /// 一首的内嵌歌词（导出预览的样本；后台读）。
    pub async fn read_lyrics(path: String) -> Option<String> {
        blocking(move || zeo_metadata::read_lyrics(Path::new(&path)))
            .await
            .ok()
            .flatten()
    }

    /// 导出另存模式的校验（`null` 可以开始）。
    pub fn export_error(opts: String) -> Option<String> {
        serde_json::from_str::<ExportOptsJs>(&opts)
            .map_err(|e| e.to_string())
            .map_or_else(Some, |o| o.folder_error())
    }

    /// 导出（后台）：返回一句话汇总。
    pub async fn export_run(opts: String, paths: Vec<String>) -> String {
        let o: ExportOptsJs = match serde_json::from_str(&opts) {
            Ok(o) => o,
            Err(e) => return e.to_string(),
        };
        if let Some(message) = o.folder_error() {
            return message;
        }
        let jobs: Vec<(String, String)> = if o.to_folder {
            let Ok(template) = rename::Template::parse(&o.template) else {
                return String::new();
            };
            paths
                .iter()
                .map(|p| {
                    (
                        p.clone(),
                        template.render(&effective_fields(p), &stem_of(p)),
                    )
                })
                .collect()
        } else {
            paths.iter().map(|p| (p.clone(), String::new())).collect()
        };
        let noun = if o.lyrics() {
            zeo_types::prefs::tr("歌词", "lyrics")
        } else {
            zeo_types::prefs::tr("封面", "covers")
        };
        blocking(move || {
            export_files(
                o.kind(),
                o.to_folder.then(|| Path::new(&o.folder)),
                o.overwrite,
                &jobs,
            )
            .describe(noun)
        })
        .await
        .unwrap_or_default()
    }

    /// 封面导出的图片格式。
    pub fn cover_formats() -> Vec<OptionJs> {
        CoverFormat::ALL
            .into_iter()
            .map(|f| OptionJs {
                id: format!("{f:?}").to_lowercase(),
                label: f.label().to_owned(),
            })
            .collect()
    }

    /// 转换的目标格式。
    pub fn convert_formats() -> Vec<FormatInfo> {
        Format::ALL
            .into_iter()
            .map(|f| FormatInfo {
                id: format!("{f:?}"),
                label: f.label().to_owned(),
                lossy: f.lossy(),
                bitrates: f.bitrates().to_vec(),
                default_bitrate: f.default_bitrate(),
            })
            .collect()
    }

    /// 无损目标的位深选项。
    pub fn bit_depths() -> Vec<OptionJs> {
        BitDepth::ALL
            .into_iter()
            .map(|d| OptionJs {
                id: format!("{d:?}"),
                label: d.label().to_owned(),
            })
            .collect()
    }

    /// 设置 →「其他」→ FFmpeg 的检测（后台，强制重测）：`path` 为空自动查找。成功为
    /// 「已找到 / 使用 ffmpeg 版本：路径」，失败为原因。
    pub async fn locate_ffmpeg(path: String) -> Result<String, String> {
        blocking(move || {
            let over = (!path.trim().is_empty()).then_some(path);
            zeo_engine::convert::locate_ffmpeg(over.as_deref(), true).map(|info| {
                let prefix = if info.overridden {
                    zeo_types::prefs::tr("使用 ", "Using ")
                } else {
                    zeo_types::prefs::tr("已找到 ", "Found ")
                };
                if zeo_types::prefs::is_zh() {
                    format!("{prefix}ffmpeg {}：{}", info.version, info.path.display())
                } else {
                    format!("{prefix}ffmpeg {}: {}", info.version, info.path.display())
                }
            })
        })
        .await
        .unwrap_or_else(|_| Err(zeo_types::prefs::tr("检测失败", "Detection failed").to_owned()))
    }

    /// 检测 ffmpeg（后台；按设置路径缓存）：成功为版本说明，失败为原因。
    pub async fn ffmpeg() -> Result<String, String> {
        blocking(|| zeo_engine::convert::ffmpeg(false).map(|i| i.version))
            .await
            .unwrap_or_else(|_| {
                Err(zeo_types::prefs::tr("检测 ffmpeg 失败", "Failed to detect ffmpeg").to_owned())
            })
    }

    /// 转换预览：前几首的输出文件名。
    pub fn convert_preview(opts: String, sample: Vec<String>) -> Vec<PreviewLine> {
        let Ok(o) = serde_json::from_str::<ConvertOptsJs>(&opts) else {
            return Vec::new();
        };
        let opts = o.options();
        let ix = index();
        sample
            .iter()
            .map(|p| {
                let out = output_path(Path::new(p), &opts);
                let name = out
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_default();
                let src = ix
                    .get(p)
                    .map(|t| t.file_name.clone())
                    .unwrap_or_else(|| file_name(p));
                if out == zeo_metadata::cue::backing_path(Path::new(p)) {
                    PreviewLine::bad(if zeo_types::prefs::is_zh() {
                        format!("{src} → 与源文件相同，将跳过")
                    } else {
                        format!("{src} → same as source, will skip")
                    })
                } else {
                    PreviewLine::ok(format!("{src} → {name}"))
                }
            })
            .collect()
    }

    /// 开始转换（后台线程；进度经 `convertStatus` 读）。已在跑时忽略。
    pub fn convert_start(paths: Vec<String>, opts: String) {
        let Ok(o) = serde_json::from_str::<ConvertOptsJs>(&opts) else {
            return;
        };
        {
            let mut st = CONVERT.lock().unwrap();
            if st.running {
                return;
            }
            *st = ConvertStatus {
                running: true,
                total: paths.len() as u32,
                ..Default::default()
            };
        }
        let cancel = Arc::new(AtomicBool::new(false));
        *CONVERT_CANCEL.lock().unwrap() = Some(cancel.clone());
        let opts = o.options();
        std::thread::spawn(move || {
            let summary = zeo_engine::convert::convert_files(&paths, &opts, &cancel, &|d, t, n| {
                let mut st = CONVERT.lock().unwrap();
                if st.running {
                    st.done = d as u32;
                    st.total = t as u32;
                    n.clone_into(&mut st.name);
                }
            });
            let roots = library_store().roots();
            let in_library = summary
                .outputs
                .iter()
                .any(|p| roots.iter().any(|r| p.starts_with(r)));
            let mut st = CONVERT.lock().unwrap();
            st.running = false;
            st.result = Some(summary.describe());
            st.rescan = in_library;
            *CONVERT_CANCEL.lock().unwrap() = None;
        });
    }

    /// 转换的运行状态（读到 `rescan` 后清掉它）。
    pub fn convert_status() -> ConvertStatus {
        let mut st = CONVERT.lock().unwrap();
        let out = st.clone();
        st.rescan = false;
        out
    }

    /// 取消正在跑的转换。
    pub fn convert_cancel() {
        if let Some(flag) = CONVERT_CANCEL.lock().unwrap().as_ref() {
            flag.store(true, Ordering::Relaxed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn batch_edits_tri_and_encoding() {
        let paths = vec!["/m/a.mp3".to_owned()];
        let mut modes = HashMap::new();
        modes.insert(TagField::Title, Tri::Set);
        modes.insert(TagField::Album, Tri::Clear);
        modes.insert(TagField::Artist, Tri::Existing);
        let mut values = HashMap::new();
        values.insert(TagField::Title, "T".to_owned());
        let out = batch_edits(&paths, &modes, &values, false, &CoverMode::Keep, |_, _| {
            String::new()
        });
        let fields = &out[0].1.fields;
        assert!(fields.contains(&(TagField::Title, Edit::Set("T".into()))));
        assert!(fields.contains(&(TagField::Album, Edit::Clear)));
        // 「用已有值」没选值：不动。
        assert!(fields.contains(&(TagField::Artist, Edit::Keep)));
        // 全保持：没有改动。
        let none = batch_edits(
            &paths,
            &HashMap::new(),
            &HashMap::new(),
            false,
            &CoverMode::Keep,
            |_, _| String::new(),
        );
        assert!(none.is_empty());
        // 乱码修复：歌词 / 注释留给写回时读文件。
        let enc = batch_edits(
            &paths,
            &HashMap::new(),
            &HashMap::new(),
            true,
            &CoverMode::Keep,
            |_, _| String::new(),
        );
        assert!(
            enc[0]
                .1
                .fields
                .contains(&(TagField::Lyrics, Edit::Redecode))
        );
    }

    /// CUE 分轨的封面改动走同名外部图片（`cover_file`），不写内嵌封面。
    #[test]
    fn cue_cover_edits_route_to_sidecar() {
        let paths = vec![
            "/music/album.cue#1".to_owned(),
            "/music/normal.flac".to_owned(),
        ];
        let mode = CoverMode::Replace {
            data: vec![1, 2, 3],
            mime: "image/png".to_owned(),
        };
        let replace = CoverEdit::Replace {
            data: vec![1, 2, 3],
            mime: "image/png".to_owned(),
        };
        let batch = batch_edits(
            &paths,
            &HashMap::new(),
            &HashMap::new(),
            false,
            &mode,
            |_, _| String::new(),
        );
        assert_eq!(batch.len(), 2);
        assert!(batch[0].1.cover.is_none());
        assert_eq!(batch[0].1.cover_file, Some(replace.clone()));
        assert_eq!(batch[1].1.cover, Some(replace));
        assert!(batch[1].1.cover_file.is_none());
    }

    #[test]
    fn skipped_summary_groups_reasons() {
        let plan = RenamePlan {
            renames: Vec::new(),
            skipped: vec!["A".into(), "B".into(), "A".into()],
        };
        assert_eq!(
            plan.skipped_summary().unwrap(),
            "将跳过 3 首：A 2 首；B 1 首"
        );
        assert_eq!(RenamePlan::default().skipped_summary(), None);
    }

    #[test]
    fn one_line_truncates() {
        assert_eq!(one_line("\n  hi\nthere"), "hi");
        let long = "字".repeat(40);
        assert!(one_line(&long).ends_with('…'));
    }
}
