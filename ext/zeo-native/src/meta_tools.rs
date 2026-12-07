//! Batch tools for the Metadata page: tri-state batch editing, mojibake
//! encoding fix, template/single-track renaming, technical info, and file
//! pickers. UI lives in `src/views/metadata/`; values read from the library
//! index (refreshed via `refresh_paths` after writes).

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

/// Text fields covered by mojibake fix (values read from the library index).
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

/// Fields that must be read from disk for full text during mojibake fix (`Edit::Redecode`).
const ENCODING_FILE_FIELDS: [TagField; 2] = [TagField::Lyrics, TagField::Comment];

/// Tag fields available as rename template placeholders.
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

/// A single preview line (`bad` = red text).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PreviewLine {
    /// Line text (used when `kind` is `None`).
    pub text: String,
    /// Error / conflict (red text).
    pub bad: bool,
    /// Optional localization key (`"more"`, `"unchanged"`, `"encoding_diff"`, `"rename_err"`, `"rename_conflict"`, `"export_original"`, `"convert_same"`).
    pub kind: Option<String>,
    /// Arguments for `kind`.
    pub args: Vec<String>,
}

impl PreviewLine {
    fn ok(text: impl Into<String>) -> Self {
        Self {
            text: text.into(),
            bad: false,
            kind: None,
            args: Vec::new(),
        }
    }
    fn kind_ok(kind: &str, args: Vec<String>) -> Self {
        Self {
            text: String::new(),
            bad: false,
            kind: Some(kind.to_owned()),
            args,
        }
    }
    fn kind_bad(kind: &str, args: Vec<String>) -> Self {
        Self {
            text: String::new(),
            bad: true,
            kind: Some(kind.to_owned()),
            args,
        }
    }
}

fn rename_err_token(e: &rename::RenameError) -> String {
    match e.code() {
        (code, Some(arg)) => format!("rename_err:{code}:{arg}"),
        (code, None) => format!("rename_err:{code}"),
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

/// Appends "... N tracks total" when only a sample was previewed.
fn more_note(mut lines: Vec<PreviewLine>, total: usize, seen: usize) -> Vec<PreviewLine> {
    if !lines.is_empty() && total > seen {
        lines.push(PreviewLine::kind_ok("more", vec![total.to_string()]));
    }
    lines
}

/// Single-line preview: first non-empty line, truncated to 30 chars.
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

// --- Batch edit -----------------------------------------------------------------

/// Field edit mode.
#[derive(Debug, Clone, Copy, PartialEq, Deserialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum Tri {
    Keep,
    Set,
    Existing,
    Clear,
}

/// Tri-state fields (title, artist, album, genre, year, disc, composer, publisher, etc.).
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

/// Batch cover edit mode.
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

/// Converts batch edits into per-track `TagEdits` (pure): expands tri-state
/// modes per field, then applies mojibake fix on untouched fields (fields set
/// by tri-state are not redecoded); skips tracks with no edits.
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

/// Batch edit draft (JSON): `modes` / `values` keyed by field id; `cover` is
/// `"keep"` / `"remove"` / image path.
#[derive(Debug, Default, Deserialize)]
struct BatchDraftJs {
    #[serde(default)]
    modes: HashMap<String, Tri>,
    #[serde(default)]
    values: HashMap<String, String>,
    #[serde(default)]
    cover: Option<String>,
}

/// Initial info for a tri-state row.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TriInfo {
    /// Input placeholder: shared value if all tracks match, otherwise `None`.
    pub placeholder: Option<String>,
    /// Deduplicated non-empty existing values across selected tracks (in selection order).
    pub existing: Vec<String>,
}

/// Condenses a failure list into one line (up to 3 entries).
fn brief(failures: &[String]) -> String {
    failures
        .iter()
        .take(3)
        .map(String::as_str)
        .collect::<Vec<_>>()
        .join("; ")
}

/// Structured failure summary for a batch write.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct BatchFailureJs {
    /// True when no tracks needed changes (e.g. no mojibake detected).
    pub empty: bool,
    /// Number of failed tracks.
    pub count: u32,
    /// Up to 3 `"name: error"` lines.
    pub lines: Vec<String>,
}

/// Error summary for a batch write (`null` if all succeeded).
fn failure_note(saved: &BatchSaved) -> Option<BatchFailureJs> {
    if saved.errors.is_empty() {
        return None;
    }
    let lines: Vec<String> = saved
        .failed
        .iter()
        .zip(&saved.errors)
        .take(3)
        .map(|(p, e)| format!("{}: {e}", crate::folders::last_segment(p)))
        .collect();
    Some(BatchFailureJs {
        empty: false,
        count: saved.errors.len() as u32,
        lines,
    })
}

/// Result of FFmpeg detection in Settings -> Other.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct FfmpegFoundJs {
    /// Whether the user's configured override path was used.
    pub overridden: bool,
    /// Detected FFmpeg version string.
    pub version: String,
    /// Resolved executable path.
    pub path: String,
}

/// Result of an export run.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ExportResultJs {
    /// True for lyrics export, false for cover export.
    pub lyrics: bool,
    /// Exported file count.
    pub written: u32,
    /// Skipped existing file count.
    pub skipped: u32,
    /// Tracks without embedded lyrics/cover.
    pub no_data: u32,
    /// Failure messages (up to 2 shown in summary).
    pub failed: Vec<String>,
    /// Validation/parse error token, if any.
    pub error: Option<String>,
}

// --- Renaming -------------------------------------------------------------------

fn effective_fields(path: &str) -> HashMap<TagField, String> {
    TEMPLATE_FIELDS
        .iter()
        .map(|f| (*f, value_of(path, *f)))
        .collect()
}

/// Rename plan: tracks to rename and skip reasons.
#[derive(Debug, Clone, Default, PartialEq)]
struct RenamePlan {
    renames: Vec<rename::Planned>,
    skipped: Vec<String>,
}

/// Grouped skip reason and track count.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct SkipReasonJs {
    /// Error/reason token (e.g. `"rename_err:fileExists"`).
    pub reason: String,
    /// Track count skipped for this reason.
    pub count: u32,
}

impl RenamePlan {
    fn skipped_reasons(&self) -> Vec<SkipReasonJs> {
        let mut groups: Vec<SkipReasonJs> = Vec::new();
        for why in &self.skipped {
            match groups.iter_mut().find(|g| &g.reason == why) {
                Some(g) => g.count += 1,
                None => groups.push(SkipReasonJs {
                    reason: why.clone(),
                    count: 1,
                }),
            }
        }
        groups
    }
}

fn plan_renames(
    tpl: &str,
    inputs: &[(String, HashMap<TagField, String>)],
) -> Result<RenamePlan, String> {
    if tpl.trim().is_empty() {
        return Ok(RenamePlan::default());
    }
    let template = rename::Template::parse(tpl).map_err(|e| rename_err_token(&e))?;
    let mut plan = RenamePlan::default();
    for p in rename::plan(inputs, &template) {
        match &p.status {
            Status::Ok => plan.renames.push(p),
            Status::Unchanged => {}
            Status::Conflict(why) | Status::Invalid(why) => {
                plan.skipped.push(rename_err_token(why));
            }
        }
    }
    Ok(plan)
}

use crate::folders::move_refs;

/// Summary of a template rename plan.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct RenameSummary {
    /// Number of tracks to rename.
    pub count: u32,
    /// Total number of skipped tracks.
    pub skipped_total: u32,
    /// Grouped skip reasons.
    pub skipped_reasons: Vec<SkipReasonJs>,
    /// Template parse error token.
    pub error: Option<String>,
}

/// Result of executing a rename.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct RenameResult {
    /// Failure messages.
    pub failures: Vec<String>,
    /// Moved `[old, new]` audio file paths.
    pub moved: Vec<Vec<String>>,
}

/// Pre-check result for single-track rename.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct NameCheck {
    /// `"ok"` / `"unchanged"` / `"error"`.
    pub status: String,
    /// Error message.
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
            message: Some(rename_err_token(m)),
        },
    }
}

/// A single row of technical metadata.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TechLine {
    /// Localization key (`"quality"`, `"codec"`, `"sampleRate"`, etc.).
    pub key: String,
    /// Value.
    pub value: String,
}

/// Quality label: Lossless + high-res -> Hi-Res; Lossless -> SQ; Lossy >= 320 -> HQ; otherwise codec name.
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

use crate::library::format_time;

// --- Export & conversion --------------------------------------------------------

/// Export dialog options (JSON).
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
            return Some("select_folder".to_owned());
        }
        if !self.template.trim().is_empty()
            && let Err(e) = rename::Template::parse(&self.template)
        {
            return Some(rename_err_token(&e));
        }
        self.template
            .trim()
            .is_empty()
            .then(|| "empty_template".to_owned())
    }
}

fn stem_of(path: &str) -> String {
    Path::new(path)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_default()
}

/// Running conversion state (global: continues in the background after closing
/// the dialog and shows progress/result when reopened).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ConvertStatus {
    /// Whether conversion is running.
    pub running: bool,
    /// Completed count.
    pub done: u32,
    /// Total count.
    pub total: u32,
    /// Current file name.
    pub name: String,
    /// Summary of the last run.
    pub result: Option<String>,
    /// Wrote into a library folder (triggers a rescan; cleared once read).
    pub rescan: bool,
}

struct ConvertIdle;

struct ConvertRunning {
    done: u32,
    total: u32,
    name: String,
    cancel: Arc<AtomicBool>,
}

struct ConvertFinished {
    done: u32,
    total: u32,
    name: String,
    result: String,
    rescan: bool,
}

struct ConvertJob<S>(S);

impl ConvertJob<ConvertIdle> {
    fn start(self, total: u32) -> (ConvertJob<ConvertRunning>, Arc<AtomicBool>) {
        let cancel = Arc::new(AtomicBool::new(false));
        let job = ConvertJob(ConvertRunning {
            done: 0,
            total,
            name: String::new(),
            cancel: cancel.clone(),
        });
        (job, cancel)
    }
}

impl ConvertJob<ConvertRunning> {
    fn progress(&mut self, done: u32, total: u32, name: &str) {
        self.0.done = done;
        self.0.total = total;
        name.clone_into(&mut self.0.name);
    }

    fn cancel(&self) {
        self.0.cancel.store(true, Ordering::Relaxed);
    }

    fn finish(self, result: String, rescan: bool) -> ConvertJob<ConvertFinished> {
        ConvertJob(ConvertFinished {
            done: self.0.done,
            total: self.0.total,
            name: self.0.name,
            result,
            rescan,
        })
    }
}

impl ConvertJob<ConvertFinished> {
    fn restart(self, total: u32) -> (ConvertJob<ConvertRunning>, Arc<AtomicBool>) {
        ConvertJob(ConvertIdle).start(total)
    }

    fn take_status(&mut self) -> ConvertStatus {
        let rescan = std::mem::take(&mut self.0.rescan);
        ConvertStatus {
            running: false,
            done: self.0.done,
            total: self.0.total,
            name: self.0.name.clone(),
            result: Some(self.0.result.clone()),
            rescan,
        }
    }
}

enum ConvertMachine {
    Idle(ConvertJob<ConvertIdle>),
    Running(ConvertJob<ConvertRunning>),
    Finished(ConvertJob<ConvertFinished>),
    Transitioning,
}

impl ConvertMachine {
    fn try_start(&mut self, total: u32) -> Option<Arc<AtomicBool>> {
        let cur = std::mem::replace(self, Self::Transitioning);
        match cur {
            Self::Idle(job) => {
                let (running, cancel) = job.start(total);
                *self = Self::Running(running);
                Some(cancel)
            }
            Self::Finished(job) => {
                let (running, cancel) = job.restart(total);
                *self = Self::Running(running);
                Some(cancel)
            }
            Self::Running(job) => {
                *self = Self::Running(job);
                None
            }
            Self::Transitioning => unreachable!("ConvertMachine::Transitioning"),
        }
    }

    fn finish(&mut self, result: String, rescan: bool) {
        let cur = std::mem::replace(self, Self::Transitioning);
        *self = match cur {
            Self::Running(job) => Self::Finished(job.finish(result, rescan)),
            other => other,
        };
    }

    fn take_status(&mut self) -> ConvertStatus {
        match self {
            Self::Idle(_) => ConvertStatus::default(),
            Self::Running(job) => ConvertStatus {
                running: true,
                done: job.0.done,
                total: job.0.total,
                name: job.0.name.clone(),
                result: None,
                rescan: false,
            },
            Self::Finished(job) => job.take_status(),
            Self::Transitioning => unreachable!("ConvertMachine::Transitioning"),
        }
    }
}

static CONVERT: Mutex<ConvertMachine> = Mutex::new(ConvertMachine::Idle(ConvertJob(ConvertIdle)));

/// Conversion options (JSON).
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

/// Target audio format.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct FormatInfo {
    /// Stable id (`"Flac"`, ...).
    pub id: String,
    /// Display label.
    pub label: String,
    /// Lossy format (select bitrate; lossless selects bit depth).
    pub lossy: bool,
    /// Available bitrates (kbps).
    pub bitrates: Vec<u32>,
    /// Default bitrate.
    pub default_bitrate: u32,
}

/// A dropdown option.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct OptionJs {
    /// Stable id.
    pub id: String,
    /// Display label.
    pub label: String,
}

/// Initial data loaded when opening the "Edit Metadata" dialog.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct EditInfoJs {
    /// Field ids (in `TagField::ALL` order).
    pub ids: Vec<String>,
    /// Current tag values aligned with `ids` (empty if unreadable).
    pub values: Vec<String>,
    /// Contents of sidecar `.lrc` (`null` if absent).
    pub lrc: Option<String>,
    /// Sidecar cover image path.
    pub sidecar: Option<String>,
    /// Cached thumbnail file for embedded cover (`null` if none).
    pub embedded: Option<String>,
    /// Whether embedded artwork is present.
    pub has_art: bool,
    /// File name.
    pub name: String,
    /// Containing directory.
    pub dir: String,
    /// Technical summary: `FLAC · 44.1 kHz · 16 bit · 3:45 · 29.2 MB`.
    pub tech: String,
}

/// Batch tools for the Metadata page.
#[module]
pub struct MetaTools;

#[module]
impl MetaTools {
    /// Placeholder and existing values for a tri-state row.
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
            Some(first) if it.all(|v| v == first) && !first.is_empty() => Some(first.clone()),
            _ => None,
        };
        TriInfo {
            placeholder,
            existing,
        }
    }

    /// Tri-state field ids shown in the batch panel (omits CUE-unsupported fields when all tracks are CUE).
    pub fn tri_fields(all_cue: bool) -> Vec<String> {
        TRI_FIELDS
            .iter()
            .filter(|f| !all_cue || zeo_metadata::cue::is_field_editable(**f))
            .map(|f| f.id())
            .collect()
    }

    /// "Apply to N tracks" (background): builds per-track edits in display
    /// order and writes them back; returns failure summary (`null` if all succeeded).
    pub async fn batch_apply(
        paths: Vec<String>,
        draft: String,
    ) -> Result<Option<BatchFailureJs>, String> {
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
                let mime = zeo_metadata::write::cover_mime(Path::new(src))
                    .ok_or_else(|| "unsupported_image".to_owned())?;
                let data = std::fs::read(src).map_err(|e| format!("read_image:{e}"))?;
                CoverMode::Replace { data, mime }
            }
        };
        let items = batch_edits(&paths, &modes, &values, false, &cover, value_of);
        if items.is_empty() {
            return Ok(None);
        }
        let saved = blocking(move || save_batch(items, "batch_edit"))
            .await
            .map_err(|e| e.to_string())?;
        Ok(failure_note(&saved))
    }

    /// Mojibake fix preview (reads full lyrics/comments from disk for sample;
    /// background). `total` is the total selected count.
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
                                PreviewLine::kind_ok(
                                    "encoding_diff",
                                    vec![f.id(), one_line(&old), one_line(&new)],
                                )
                            })
                        });
                    line.unwrap_or_else(|| {
                        let name = index()
                            .get(path)
                            .map(|t| t.file_name.clone())
                            .unwrap_or_else(|| file_name(path));
                        PreviewLine::kind_ok("unchanged", vec![name])
                    })
                })
                .collect();
            more_note(lines, total as usize, n)
        })
        .await
        .unwrap_or_default()
    }

    /// Applies mojibake fix (background): `null` if all succeeded, otherwise a failure/empty summary.
    pub async fn encoding_apply(paths: Vec<String>) -> Option<BatchFailureJs> {
        let items = batch_edits(
            &paths,
            &HashMap::new(),
            &HashMap::new(),
            true,
            &CoverMode::Keep,
            value_of,
        );
        if items.is_empty() {
            return Some(BatchFailureJs {
                empty: true,
                count: 0,
                lines: Vec::new(),
            });
        }
        let saved = blocking(move || save_batch(items, "fix_encoding"))
            .await
            .unwrap_or_default();
        failure_note(&saved)
    }

    /// Parse error token for a rename template (empty template is valid).
    pub fn template_error(tpl: String) -> Option<String> {
        if tpl.trim().is_empty() {
            return None;
        }
        rename::Template::parse(&tpl)
            .err()
            .map(|e| rename_err_token(&e))
    }

    /// Rename preview: `old -> new`, marking conflicts/invalid names as bad.
    pub fn rename_preview(tpl: String, sample: Vec<String>, total: u32) -> Vec<PreviewLine> {
        if tpl.trim().is_empty() {
            return Vec::new();
        }
        let template = match rename::Template::parse(&tpl) {
            Ok(t) => t,
            Err(e) => {
                return vec![PreviewLine::kind_bad(
                    "rename_err",
                    vec![rename_err_token(&e)],
                )];
            }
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
                    Status::Unchanged => PreviewLine::kind_ok("unchanged", vec![old]),
                    Status::Conflict(why) | Status::Invalid(why) => PreviewLine::kind_bad(
                        "rename_conflict",
                        vec![old, new, rename_err_token(why)],
                    ),
                }
            })
            .collect();
        more_note(lines, total as usize, sample.len())
    }

    /// Summary of a full rename plan (background: checks whether destination files already exist).
    pub async fn rename_plan(tpl: String, paths: Vec<String>) -> RenameSummary {
        let inputs: Vec<_> = paths
            .iter()
            .filter(|p| index().get(p).is_some())
            .map(|p| (p.clone(), effective_fields(p)))
            .collect();
        blocking(move || match plan_renames(&tpl, &inputs) {
            Ok(plan) => RenameSummary {
                count: plan.renames.len() as u32,
                skipped_total: plan.skipped.len() as u32,
                skipped_reasons: plan.skipped_reasons(),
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

    /// Renames tracks by template (background; stops playback if active, includes
    /// sidecar files) and updates library and playlist references.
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

    /// Condenses a failure list into one line.
    pub fn brief(failures: Vec<String>) -> String {
        brief(&failures)
    }

    /// Pre-check for single-track rename (header rename mode).
    pub fn check_name(path: String, stem: String) -> NameCheck {
        check_of(&rename::plan_name(&path, &stem))
    }

    /// Single-track rename (background; stops playback if active, includes
    /// sidecar files): returns the new path on success.
    pub async fn rename_one(path: String, stem: String) -> Result<String, String> {
        let planned = rename::plan_name(&path, &stem);
        match &planned.status {
            Status::Invalid(m) | Status::Conflict(m) => return Err(rename_err_token(m)),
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

    /// Static rows for the "Audio Info" section (quality, codec, sample rate,
    /// etc.; tag type and added time are appended by the caller).
    pub fn tech(path: String) -> Vec<TechLine> {
        let Ok(entry) = zeo_metadata::MetaCache::global().entry(Path::new(&path)) else {
            return Vec::new();
        };
        let m = &*entry.value;
        let line = |key: &str, value: String| TechLine {
            key: key.to_owned(),
            value,
        };
        vec![
            line("quality", quality_label(m)),
            line("codec", m.codec.clone().unwrap_or_default()),
            line(
                "sampleRate",
                m.sample_rate
                    .map(|r| format!("{:.1} kHz", r as f64 / 1000.0))
                    .unwrap_or_default(),
            ),
            line(
                "bitDepth",
                m.bit_depth.map(|d| format!("{d} bit")).unwrap_or_default(),
            ),
            line(
                "bitrate",
                m.bit_rate.map(|b| format!("{b} kbps")).unwrap_or_default(),
            ),
            line(
                "channels",
                m.channels.map(|c| c.to_string()).unwrap_or_default(),
            ),
            line("duration", format_time(m.duration)),
            line("size", format!("{:.1} MB", entry.size as f64 / 1_048_576.0)),
            line(
                "modified",
                if entry.modified == 0 {
                    String::new()
                } else {
                    zeo_types::config::format_local_datetime(entry.modified)
                },
            ),
        ]
    }

    /// Local datetime formatted as `YYYY-MM-DD HH:MM`.
    pub fn format_datetime(secs: f64) -> String {
        zeo_types::config::format_local_datetime(secs.max(0.0) as u64)
    }

    /// Opens the system file picker for a single file (`exts` without dots); `null` if cancelled.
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

    /// Opens the system folder picker for a single folder; `null` if cancelled.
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

    /// Reads a text file (auto-detects UTF-8 / BOM / GBK, normalizes `\r\n` to `\n`).
    pub fn read_text_file(path: String) -> Result<String, String> {
        let bytes = std::fs::read(&path).map_err(|e| format!("read_lyrics:{e}"))?;
        Ok(zeo_metadata::export::decode_text_file(&bytes).replace("\r\n", "\n"))
    }

    /// Initial values for the "Edit Metadata" dialog (read once on open).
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

    /// Whether an image file can be used as cover art (PNG / JPEG / WebP / BMP / GIF).
    pub fn cover_ok(path: String) -> bool {
        zeo_metadata::write::cover_mime(Path::new(&path)).is_some()
    }

    /// Export preview: output file names for sample tracks, plus formatted lines
    /// of the first track's lyrics (`firstLyrics`).
    pub fn export_preview(
        opts: String,
        sample: Vec<String>,
        first_lyrics: Option<String>,
    ) -> Vec<PreviewLine> {
        let Ok(o) = serde_json::from_str::<ExportOptsJs>(&opts) else {
            return Vec::new();
        };
        let ext = if o.lyrics() {
            Some(if o.txt { "txt" } else { "lrc" }.to_owned())
        } else {
            match o.cover_format() {
                CoverFormat::Original => None,
                CoverFormat::Jpeg => Some("jpg".to_owned()),
                CoverFormat::Png => Some("png".to_owned()),
                CoverFormat::Webp => Some("webp".to_owned()),
            }
        };
        let template = if o.to_folder {
            match rename::Template::parse(&o.template) {
                Ok(t) => Some(t),
                Err(e) => {
                    return vec![PreviewLine::kind_bad(
                        "rename_err",
                        vec![rename_err_token(&e)],
                    )];
                }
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
                match &ext {
                    Some(e) => PreviewLine::ok(format!("{name} → {stem}.{e}")),
                    None => PreviewLine::kind_ok("export_original", vec![name, stem]),
                }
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

    /// Embedded lyrics of a track (used as preview sample; read in background).
    pub async fn read_lyrics(path: String) -> Option<String> {
        blocking(move || zeo_metadata::read_lyrics(Path::new(&path)))
            .await
            .ok()
            .flatten()
    }

    /// Validates export-to-folder options (`null` means ready to start).
    pub fn export_error(opts: String) -> Option<String> {
        serde_json::from_str::<ExportOptsJs>(&opts)
            .map_err(|e| e.to_string())
            .map_or_else(Some, |o| o.folder_error())
    }

    /// Runs export (background): returns structured counts / error.
    pub async fn export_run(opts: String, paths: Vec<String>) -> ExportResultJs {
        let o: ExportOptsJs = match serde_json::from_str(&opts) {
            Ok(o) => o,
            Err(e) => {
                return ExportResultJs {
                    error: Some(e.to_string()),
                    ..Default::default()
                };
            }
        };
        if let Some(message) = o.folder_error() {
            return ExportResultJs {
                error: Some(message),
                ..Default::default()
            };
        }
        let jobs: Vec<(String, String)> = if o.to_folder {
            let Ok(template) = rename::Template::parse(&o.template) else {
                return ExportResultJs::default();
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
        let lyrics = o.lyrics();
        blocking(move || {
            let s = export_files(
                o.kind(),
                o.to_folder.then(|| Path::new(&o.folder)),
                o.overwrite,
                &jobs,
            );
            ExportResultJs {
                lyrics,
                written: s.written as u32,
                skipped: s.skipped as u32,
                no_data: s.no_data as u32,
                failed: s.failed,
                error: None,
            }
        })
        .await
        .unwrap_or_default()
    }

    /// Available image formats for cover export.
    pub fn cover_formats() -> Vec<OptionJs> {
        CoverFormat::ALL
            .into_iter()
            .map(|f| {
                let id = format!("{f:?}").to_lowercase();
                let label = match f {
                    CoverFormat::Original => "Keep original".to_owned(),
                    CoverFormat::Jpeg => "JPEG".to_owned(),
                    CoverFormat::Png => "PNG".to_owned(),
                    CoverFormat::Webp => "WebP (Lossless)".to_owned(),
                };
                OptionJs { id, label }
            })
            .collect()
    }

    /// Available target formats for audio conversion.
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

    /// Available bit depth options for lossless targets.
    pub fn bit_depths() -> Vec<OptionJs> {
        BitDepth::ALL
            .into_iter()
            .map(|d| OptionJs {
                id: format!("{d:?}"),
                label: d.label().to_owned(),
            })
            .collect()
    }

    /// Detects FFmpeg in Settings -> Other (background, forced re-probe): empty
    /// `path` searches automatically. Returns `{ overridden, version, path }`
    /// on success, or the failure reason.
    pub async fn locate_ffmpeg(path: String) -> Result<FfmpegFoundJs, String> {
        blocking(move || {
            let over = (!path.trim().is_empty()).then_some(path);
            zeo_engine::convert::locate_ffmpeg(over.as_deref(), true).map(|info| FfmpegFoundJs {
                overridden: info.overridden,
                version: info.version,
                path: info.path.display().to_string(),
            })
        })
        .await
        .unwrap_or_else(|_| Err("detect_failed".to_owned()))
    }

    /// Detects ffmpeg (background; cached by configured path): returns version string or error.
    pub async fn ffmpeg() -> Result<String, String> {
        blocking(|| zeo_engine::convert::ffmpeg(false).map(|i| i.version))
            .await
            .unwrap_or_else(|_| Err("detect_failed".to_owned()))
    }

    /// Conversion preview: output file names for sample tracks.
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
                    PreviewLine::kind_bad("convert_same", vec![src])
                } else {
                    PreviewLine::ok(format!("{src} → {name}"))
                }
            })
            .collect()
    }

    /// Starts conversion (background thread; progress via `convertStatus`). Ignored if already running.
    pub fn convert_start(paths: Vec<String>, opts: String) {
        let Ok(o) = serde_json::from_str::<ConvertOptsJs>(&opts) else {
            return;
        };
        let Some(cancel) = CONVERT.lock().unwrap().try_start(paths.len() as u32) else {
            return;
        };
        let opts = o.options();
        std::thread::spawn(move || {
            let summary = zeo_engine::convert::convert_files(&paths, &opts, &cancel, &|d, t, n| {
                if let ConvertMachine::Running(job) = &mut *CONVERT.lock().unwrap() {
                    job.progress(d as u32, t as u32, n);
                }
            });
            let roots = library_store().roots();
            let in_library = summary
                .outputs
                .iter()
                .any(|p| roots.iter().any(|r| p.starts_with(r)));
            CONVERT
                .lock()
                .unwrap()
                .finish(summary.describe(), in_library);
        });
    }

    /// Current conversion status (clears `rescan` once read).
    pub fn convert_status() -> ConvertStatus {
        CONVERT.lock().unwrap().take_status()
    }

    /// Cancels the running conversion.
    pub fn convert_cancel() {
        if let ConvertMachine::Running(job) = &*CONVERT.lock().unwrap() {
            job.cancel();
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
        // "Existing" with no value selected: keep unchanged.
        assert!(fields.contains(&(TagField::Artist, Edit::Keep)));
        // All Keep: no edits generated.
        let none = batch_edits(
            &paths,
            &HashMap::new(),
            &HashMap::new(),
            false,
            &CoverMode::Keep,
            |_, _| String::new(),
        );
        assert!(none.is_empty());
        // Mojibake fix: lyrics / comment are deferred to file read at write time.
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

    /// CUE track cover edits go to the sidecar image (`cover_file`), never embedded cover.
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
    fn skipped_reasons_groups_reasons() {
        let plan = RenamePlan {
            renames: Vec::new(),
            skipped: vec!["A".into(), "B".into(), "A".into()],
        };
        assert_eq!(
            plan.skipped_reasons(),
            vec![
                SkipReasonJs {
                    reason: "A".into(),
                    count: 2
                },
                SkipReasonJs {
                    reason: "B".into(),
                    count: 1
                },
            ]
        );
        assert!(RenamePlan::default().skipped_reasons().is_empty());
    }

    #[test]
    fn one_line_truncates() {
        assert_eq!(one_line("\n  hi\nthere"), "hi");
        let long = "字".repeat(40);
        assert!(one_line(&long).ends_with('…'));
    }
}
