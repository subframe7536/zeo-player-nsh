//! TSX bindings for tag reading/writing: reading all fields of a track,
//! validation, single/batch writes (releasing the decoder for the playing track
//! and reloading afterwards; coalescing writes to the same `.cue` into one
//! atomic write; snapshotting before writes into tag history), history lookup
//! and restore, and context-menu genre tagging.

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use nsh_core::prelude::*;
use serde::Deserialize;
use zeo_library::config::library_store;
use zeo_metadata::MetaCache;
use zeo_metadata::write::{self, CoverEdit, Edit, TagEdits, TagField};

fn player() -> &'static zeo_engine::Player {
    zeo_engine::Player::global()
}

// --- JS representation of edits ----------------------------------------------------

/// A field edit: `{ "set": "value" }`, `"clear"`, `"keep"`, or `"redecode"` (mojibake fix).
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "lowercase")]
enum EditJs {
    Keep,
    Clear,
    Redecode,
    Set(String),
}

/// Cover edit: `{ "kind": "remove" }` or `{ "kind": "replace", "src": "local image path" }`.
#[derive(Debug, Clone, Deserialize)]
struct CoverJs {
    kind: String,
    #[serde(default)]
    src: Option<String>,
}

/// Edits for one track (JSON): `fields` is a list of `[fieldId, edit]` pairs
/// (field ids match `TagField::id`, e.g. `"Title"`); `cover` / `coverFile` /
/// `lrc` are optional.
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditsJs {
    #[serde(default)]
    fields: Vec<(String, EditJs)>,
    #[serde(default)]
    cover: Option<CoverJs>,
    #[serde(default)]
    cover_file: Option<CoverJs>,
    #[serde(default)]
    lrc: Option<EditJs>,
}

fn edit_of(e: EditJs) -> Edit {
    match e {
        EditJs::Keep => Edit::Keep,
        EditJs::Clear => Edit::Clear,
        EditJs::Redecode => Edit::Redecode,
        EditJs::Set(v) => Edit::Set(v),
    }
}

fn cover_of(c: CoverJs) -> Result<CoverEdit, String> {
    match c.kind.as_str() {
        "remove" => Ok(CoverEdit::Remove),
        _ => {
            let src = c.src.ok_or_else(|| "missing_cover".to_owned())?;
            let mime =
                write::cover_mime(Path::new(&src)).ok_or_else(|| "unsupported_image".to_owned())?;
            let data = std::fs::read(&src).map_err(|e| format!("read_image:{e}"))?;
            Ok(CoverEdit::Replace { data, mime })
        }
    }
}

fn edits_of(json: &str) -> Result<TagEdits, String> {
    let js: EditsJs = serde_json::from_str(json).map_err(|e| e.to_string())?;
    Ok(TagEdits {
        fields: js
            .fields
            .into_iter()
            .filter_map(|(id, e)| TagField::from_id(&id).map(|f| (f, edit_of(e))))
            .collect(),
        cover: js.cover.map(cover_of).transpose()?,
        cover_file: js.cover_file.map(cover_of).transpose()?,
        lrc: js.lrc.map(edit_of),
    })
}

// --- Writing --------------------------------------------------------------------

/// Expands refresh paths: for CUE virtual tracks, includes all sibling tracks from the same `.cue`.
fn expand_refresh_paths(paths: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for p in paths {
        if seen.insert(p.clone()) {
            out.push(p.clone());
        }
        if let Some((cue_path, _)) = zeo_metadata::cue::split(Path::new(p)) {
            for sibling in zeo_metadata::cue::expand(&cue_path).0 {
                if seen.insert(sibling.clone()) {
                    out.push(sibling);
                }
            }
        }
    }
    out
}

/// Summarizes which fields were touched by a batch of edits (for the history list).
fn edits_summary<'a>(edits: impl IntoIterator<Item = &'a TagEdits>) -> String {
    let mut fields: Vec<TagField> = Vec::new();
    let mut cover = false;
    for e in edits {
        cover |= e.cover.is_some() || e.cover_file.is_some();
        for (field, edit) in &e.fields {
            if *edit != Edit::Keep && !fields.contains(field) {
                fields.push(*field);
            }
        }
    }
    fields.sort();
    let ids: Vec<String> = fields.iter().map(|f| f.id()).collect();
    if ids.is_empty() && !cover {
        String::new()
    } else {
        format!("{}:{}", ids.join(","), u8::from(cover))
    }
}

/// Snapshots old values before writing: only includes touched fields, and only reads old cover if cover is edited.
fn snapshot_before(path: &str, edits: &TagEdits) -> Option<zeo_db::TagSnapshot> {
    let touched: Vec<_> = edits
        .fields
        .iter()
        .filter(|(_, e)| *e != Edit::Keep)
        .map(|(f, _)| *f)
        .collect();
    if touched.is_empty() && edits.cover.is_none() {
        return None;
    }
    let current = write::read_fields(Path::new(path)).ok()?;
    Some(zeo_db::TagSnapshot {
        path: path.to_owned(),
        fields: touched
            .iter()
            .map(|f| (f.id(), current.get(f).cloned().unwrap_or_default()))
            .collect(),
        cover: edits.cover.as_ref().map(|_| {
            zeo_metadata::read_artwork(Path::new(path))
                .map(|(data, mime)| (data, mime.unwrap_or_else(|| "image/jpeg".to_owned())))
        }),
    })
}

fn record_history(kind: &str, summary: &str, snapshots: Vec<zeo_db::TagSnapshot>) {
    let text = format!("zeo:v1:{kind}:{summary}");
    zeo_db::add_tag_batch(&text, zeo_types::config::unix_now(), &snapshots);
}

/// Result of a batch write.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct BatchSaved {
    /// Paths actually written (including sibling tracks of the same `.cue`).
    pub written: Vec<String>,
    /// Failed paths.
    pub failed: Vec<String>,
    /// Corresponding error messages.
    pub errors: Vec<String>,
}

/// After writing: re-requests previously requested covers at their original sizes (cache keys include file stamp).
fn after_write(refreshed: &[String]) {
    if !refreshed.is_empty() {
        library_store().refresh_paths(refreshed);
        crate::covers::rerequest(refreshed);
    }
}

/// Single-track write (called on a background thread): releases the decoder for
/// a playing regular audio file before replacing, then reloads.
pub(crate) fn save_one(path: &str, edits: &TagEdits) -> Result<(), String> {
    let current = player().state().track.path.clone();
    let is_cue = zeo_metadata::cue::is_virtual(Path::new(path));
    let is_current = current.as_deref() == Some(path);
    let (position, playing) = if is_current && !is_cue {
        player().release_current()
    } else {
        (0.0, false)
    };
    let snapshot = snapshot_before(path, edits);
    let result = write::write_tags(Path::new(path), edits);
    if result.is_ok() {
        record_history(
            "edit_meta",
            &edits_summary([edits]),
            snapshot.into_iter().collect(),
        );
        after_write(&expand_refresh_paths(&[path.to_owned()]));
    }
    if is_current && !is_cue {
        player().reload_current(position, playing);
    }
    result
}

/// Batch write (called on a background thread): coalesces same-`.cue` edits into
/// one atomic write and filters unsupported fields for CUE tracks.
pub(crate) fn save_batch(items: Vec<(String, TagEdits)>, label: &str) -> BatchSaved {
    let current = player().state().track.path.clone();
    let released = current
        .as_ref()
        .filter(|cur| !zeo_metadata::cue::is_virtual(Path::new(cur)))
        .is_some_and(|cur| items.iter().any(|(p, _)| p == cur))
        .then(|| player().release_current());
    let mut ok_paths = Vec::new();
    let mut errors: Vec<(String, String)> = Vec::new();
    let mut snapshots = Vec::new();
    let mut summarized = Vec::new();
    type CueEntry = (String, u32, TagEdits);
    let mut cue_groups: BTreeMap<PathBuf, Vec<CueEntry>> = BTreeMap::new();
    for (path, mut edits) in items {
        if let Err(error) = write::resolve_redecode(Path::new(&path), &mut edits) {
            errors.push((path, error));
            continue;
        }
        if let Some((cue_path, track_no)) = zeo_metadata::cue::split(Path::new(&path)) {
            let filtered = edits.filter_for_cue();
            if filtered.is_empty() {
                continue;
            }
            let key = std::fs::canonicalize(&cue_path).unwrap_or(cue_path);
            cue_groups
                .entry(key)
                .or_default()
                .push((path, track_no, filtered));
            continue;
        }
        if edits.is_empty() {
            continue;
        }
        let snapshot = snapshot_before(&path, &edits);
        summarized.push(TagEdits {
            fields: edits.fields.clone(),
            cover: edits.cover.as_ref().map(|_| CoverEdit::Remove),
            ..Default::default()
        });
        match write::write_tags(Path::new(&path), &edits) {
            Ok(()) => {
                snapshots.extend(snapshot);
                ok_paths.push(path);
            }
            Err(error) => errors.push((path, error)),
        }
    }
    for (cue_path, entries) in cue_groups {
        let group_snaps: Vec<_> = entries
            .iter()
            .filter_map(|(path, _, edits)| snapshot_before(path, edits))
            .collect();
        let args: Vec<(u32, &TagEdits)> = entries.iter().map(|(_, n, e)| (*n, e)).collect();
        match write::write_cue_batch(&cue_path, &args) {
            Ok(()) => {
                for (path, _, edits) in entries {
                    summarized.push(TagEdits {
                        fields: edits.fields,
                        cover_file: edits.cover_file.as_ref().map(|_| CoverEdit::Remove),
                        ..Default::default()
                    });
                    ok_paths.push(path);
                }
                snapshots.extend(group_snaps);
            }
            Err(error) => {
                for (path, _, _) in entries {
                    errors.push((path, error.clone()));
                }
            }
        }
    }
    record_history(label, &edits_summary(&summarized), snapshots);
    if let Some((position, playing)) = released {
        player().reload_current(position, playing);
    }
    let refreshed = expand_refresh_paths(&ok_paths);
    after_write(&refreshed);
    BatchSaved {
        written: refreshed,
        failed: errors.iter().map(|(p, _)| p.clone()).collect(),
        errors: errors.into_iter().map(|(_, e)| e).collect(),
    }
}

/// Joiner used when writing genres back: first configured separator (with trailing space for `;` / `,`).
fn tag_joiner(separators: &[String]) -> String {
    match separators.first().map(String::as_str) {
        None | Some(";") => "; ".to_owned(),
        Some(",") => ", ".to_owned(),
        Some(sep) => sep.to_owned(),
    }
}

/// Adds or removes `tag` on a track's genre list (case-insensitive); returns `None` if unchanged.
fn toggle_tag(current: &[String], tag: &str, on: bool) -> Option<Vec<String>> {
    let key = tag.to_lowercase();
    let has = current.iter().any(|g| g.to_lowercase() == key);
    match (on, has) {
        (true, false) => {
            let mut next = current.to_vec();
            next.push(tag.to_owned());
            Some(next)
        }
        (false, true) => Some(
            current
                .iter()
                .filter(|g| g.to_lowercase() != key)
                .cloned()
                .collect(),
        ),
        _ => None,
    }
}

// --- Reading --------------------------------------------------------------------

/// All tag fields of a track (single-selection panel).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct FullRow {
    /// Field ids (`"Title"`, ...) aligned with `values`, including empty values.
    pub ids: Vec<String>,
    /// Field values aligned with `ids`.
    pub values: Vec<String>,
    /// Source tag format (`null` if no tags).
    pub tag_type: Option<String>,
    /// Added timestamp (Unix seconds).
    pub added_at: Option<f64>,
}

/// A tag write history batch.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HistoryBatch {
    /// Batch id.
    pub id: f64,
    /// Timestamp (Unix seconds).
    pub created_at: f64,
    /// Summary (e.g. "Edit metadata: Title, Artist").
    pub summary: String,
    /// Old values per track.
    pub snapshots: Vec<HistorySnapshot>,
}

/// Old values of a track before a batch write.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HistorySnapshot {
    /// File path.
    pub path: String,
    /// Modified field ids.
    pub fields: Vec<String>,
    /// Old values aligned with `fields`.
    pub values: Vec<String>,
    /// Whether the cover was modified.
    pub cover_touched: bool,
    /// Whether the track had a cover before writing.
    pub had_cover: bool,
}

/// Tag reading/writing, history, and restore.
#[module]
pub struct Tags;

#[module]
impl Tags {
    /// Reads all tag fields of a track from disk (background).
    pub async fn read_row(path: String) -> FullRow {
        blocking(move || {
            let (fields, tag_type) = write::read_row(Path::new(&path)).unwrap_or_default();
            let added = zeo_db::added_at(&path);
            let mut out = FullRow {
                tag_type: tag_type.map(str::to_owned),
                added_at: added.map(|a| a as f64),
                ..Default::default()
            };
            for f in TagField::ALL {
                out.ids.push(f.id());
                out.values.push(fields.get(&f).cloned().unwrap_or_default());
            }
            out
        })
        .await
        .unwrap_or_default()
    }

    /// Validates a field value (year, numbers > 0, rating 1-5, gain/peak format; empty = clear, always valid).
    pub fn valid(id: String, value: String) -> bool {
        let Some(f) = TagField::from_id(&id) else {
            return true;
        };
        let v = value.trim();
        if v.is_empty() {
            return true;
        }
        match f {
            TagField::Year => v.parse::<u16>().is_ok(),
            TagField::Track | TagField::TrackTotal | TagField::Disc | TagField::DiscTotal => {
                v.parse::<u32>().is_ok_and(|n| n > 0)
            }
            TagField::Rating => matches!(v.parse::<u8>(), Ok(1..=5)),
            TagField::TrackGain | TagField::AlbumGain => zeo_metadata::parse_gain(v).is_some(),
            TagField::TrackPeak | TagField::AlbumPeak => zeo_metadata::parse_peak(v).is_some(),
            _ => true,
        }
    }

    /// Whether a field can be edited on CUE tracks (`.cue` writes are limited to `field_scope`).
    pub fn cue_editable(id: String) -> bool {
        TagField::from_id(&id).is_some_and(zeo_metadata::cue::is_field_editable)
    }

    /// Whether `path` is a CUE virtual track (`<cue>#<trackNo>`).
    pub fn is_cue(path: String) -> bool {
        zeo_metadata::cue::is_virtual(Path::new(&path))
    }

    /// Writes tags for one track (`edits` JSON; background). Returns an error on failure.
    pub async fn save(path: String, edits: String) -> Result<(), String> {
        let edits = edits_of(&edits)?;
        blocking(move || save_one(&path, &edits))
            .await
            .map_err(|e| e.to_string())?
    }

    /// Batch writes tags (`items` is a JSON array of `[path, edits]`; `label` goes into history; background).
    pub async fn save_batch(items: String, label: String) -> Result<BatchSaved, String> {
        let raw: Vec<(String, serde_json::Value)> =
            serde_json::from_str(&items).map_err(|e| e.to_string())?;
        let mut parsed = Vec::with_capacity(raw.len());
        for (path, v) in raw {
            parsed.push((path, edits_of(&v.to_string())?));
        }
        blocking(move || save_batch(parsed, &label))
            .await
            .map_err(|e| e.to_string())
    }

    /// Adds (`on = true`) or removes (`on = false`) a genre tag on the given tracks and writes back (recorded in history).
    pub async fn set_tag(paths: Vec<String>, tag: String, on: bool) -> BatchSaved {
        let tag = tag.trim().to_owned();
        if tag.is_empty() || paths.is_empty() {
            return BatchSaved::default();
        }
        let joiner = tag_joiner(&library_store().config().genre_separators);
        let ix = crate::library::index();
        let items: Vec<(String, TagEdits)> = paths
            .iter()
            .filter_map(|p| {
                let t = ix.get(p)?;
                let next = toggle_tag(&t.genres, &tag, on)?;
                let edit = if next.is_empty() {
                    Edit::Clear
                } else {
                    Edit::Set(next.join(&joiner))
                };
                Some((
                    p.clone(),
                    TagEdits {
                        fields: vec![(TagField::Genre, edit)],
                        ..Default::default()
                    },
                ))
            })
            .collect();
        if items.is_empty() {
            return BatchSaved::default();
        }
        let label = if on { "add_genre" } else { "remove_genre" };
        blocking(move || save_batch(items, label))
            .await
            .unwrap_or_default()
    }

    /// Recent tag write batches with per-track old value snapshots (newest first; background DB read).
    pub async fn history() -> Vec<HistoryBatch> {
        blocking(zeo_db::tag_batch_details)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|b| HistoryBatch {
                id: b.id as f64,
                created_at: b.created_at as f64,
                summary: b.summary,
                snapshots: b
                    .snapshots
                    .into_iter()
                    .map(|s| HistorySnapshot {
                        path: s.path,
                        fields: s.fields.iter().map(|(f, _)| f.clone()).collect(),
                        values: s.fields.into_iter().map(|(_, v)| v).collect(),
                        cover_touched: s.cover_touched,
                        had_cover: s.had_cover,
                    })
                    .collect(),
            })
            .collect()
    }

    /// Restores files in `only` from a history batch to their pre-write values (the restore itself is recorded as a new batch).
    pub async fn restore(batch: f64, only: Vec<String>) -> BatchSaved {
        let only: HashSet<String> = only.into_iter().collect();
        if only.is_empty() {
            return BatchSaved::default();
        }
        blocking(move || {
            let items: Vec<(String, TagEdits)> = zeo_db::tag_snapshots(batch as i64, &only)
                .into_iter()
                .map(|snap| {
                    let fields = snap
                        .fields
                        .into_iter()
                        .filter_map(|(id, old)| {
                            let field = TagField::from_id(&id)?;
                            let edit = if old.trim().is_empty() {
                                Edit::Clear
                            } else {
                                Edit::Set(old)
                            };
                            Some((field, edit))
                        })
                        .collect();
                    let cover = snap.cover.map(|old| match old {
                        Some((data, mime)) => CoverEdit::Replace { data, mime },
                        None => CoverEdit::Remove,
                    });
                    (
                        snap.path,
                        TagEdits {
                            fields,
                            cover,
                            ..TagEdits::default()
                        },
                    )
                })
                .collect();
            if items.is_empty() {
                BatchSaved::default()
            } else {
                save_batch(items, "restore")
            }
        })
        .await
        .unwrap_or_default()
    }

    /// Refreshes the metadata cache entry for a track (used to reload after writing).
    pub fn refresh_meta(path: String) {
        let _ = MetaCache::global().get(Path::new(&path));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn toggle_adds_and_removes_case_insensitively() {
        let cur = v(&["Rock", "Indie"]);
        assert_eq!(
            toggle_tag(&cur, "Pop", true),
            Some(v(&["Rock", "Indie", "Pop"]))
        );
        assert_eq!(toggle_tag(&cur, "rock", true), None);
        assert_eq!(toggle_tag(&cur, "ROCK", false), Some(v(&["Indie"])));
        assert_eq!(toggle_tag(&cur, "Pop", false), None);
        assert_eq!(toggle_tag(&[], "Pop", true), Some(v(&["Pop"])));
    }

    #[test]
    fn joiner_follows_first_separator() {
        assert_eq!(tag_joiner(&[]), "; ");
        assert_eq!(tag_joiner(&v(&[";", "/"])), "; ");
        assert_eq!(tag_joiner(&v(&[",", ";"])), ", ");
        assert_eq!(tag_joiner(&v(&["/"])), "/");
    }

    #[test]
    fn edits_parse_from_json() {
        let e = edits_of(r#"{"fields":[["Title",{"set":"A"}],["Artist","clear"],["Nope","keep"]],"cover":{"kind":"remove"}}"#).unwrap();
        assert_eq!(
            e.fields,
            vec![
                (TagField::Title, Edit::Set("A".into())),
                (TagField::Artist, Edit::Clear)
            ]
        );
        assert_eq!(e.cover, Some(CoverEdit::Remove));
    }
}
