use super::{MAX_NAME_BYTES, RenameError, Template, sanitize, truncate_bytes};
use crate::write::TagField;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};

/// Status of a single rename plan.
#[derive(Debug, Clone, PartialEq)]
pub enum Status {
    /// Ready to rename.
    Ok,
    /// Target matches source; nothing to do.
    Unchanged,
    /// Target name collides (exists on disk / duplicate in batch / sidecar target occupied).
    Conflict(RenameError),
    /// Rendered name is unusable (e.g. empty).
    Invalid(RenameError),
}

/// A rename plan: `src` -> `dest` (same parent directory).
#[derive(Debug, Clone, PartialEq)]
pub struct Planned {
    pub src: String,
    pub dest: String,
    pub status: Status,
}

/// Plan renames for a batch of tracks: targets always stay in the source's parent directory,
/// extensions are preserved as-is; statuses include in-batch and on-disk conflict prechecks.
pub fn plan(items: &[(String, HashMap<TagField, String>)], template: &Template) -> Vec<Planned> {
    let mut planned: Vec<Planned> = items
        .iter()
        .map(|(src, fields)| {
            let stem = Path::new(src)
                .file_stem()
                .map(|s| s.to_string_lossy().into_owned())
                .unwrap_or_default();
            let name = template.render(fields, &stem);
            plan_item(src, &name)
        })
        .collect();
    // In-batch conflicts: two plans with the same target name (case-insensitive) -> mark both Conflict;
    // preserve more specific errors on already-errored items.
    // Bucket by lowercase target name in a linear pass (must not be O(n^2) for thousands of tracks).
    let mut first_of: HashMap<String, usize> = HashMap::new();
    for i in 0..planned.len() {
        let Some(&j) = first_of.get(&planned[i].dest.to_lowercase()) else {
            first_of.insert(planned[i].dest.to_lowercase(), i);
            continue;
        };
        for k in [j, i] {
            if planned[k].status == Status::Ok {
                planned[k].status = Status::Conflict(RenameError::BatchConflict);
            }
        }
    }
    planned
}

/// Direct new filename stem -> single plan (for single-select "Filename" row, bypassing template):
/// reject path separators first, strip trailing `.original_ext` if typed (case-insensitive),
/// sanitize, then pass to [`plan_item`] for truncation, placement, and status checks.
pub fn plan_name(src: &str, new_stem: &str) -> Planned {
    if new_stem.contains('/') || new_stem.contains('\\') {
        return Planned {
            src: src.to_owned(),
            dest: src.to_owned(),
            status: Status::Invalid(RenameError::Separator),
        };
    }
    let ext = Path::new(src)
        .extension()
        .map(|e| e.to_string_lossy().into_owned());
    let trimmed = new_stem.trim();
    let stem = match &ext {
        Some(e) => {
            // Only strip if it matches the original extension (`name.flac` -> `name`; others like `x.y`
            // are valid characters in the new name).
            let suffix = format!(".{}", e.to_lowercase());
            if trimmed.to_lowercase().ends_with(&suffix) {
                trimmed[..trimmed.len() - suffix.len()]
                    .trim_end()
                    .to_owned()
            } else {
                trimmed.to_owned()
            }
        }
        None => trimmed.to_owned(),
    };
    plan_item(src, &sanitize(&stem))
}

/// Build a plan from a sanitized new stem: truncate stem to leave room for `"." + ext` within
/// [`MAX_NAME_BYTES`], re-attach original extension, place in original parent directory, and
/// compute status via [`status_of`]. Shared by template rendering ([`plan`]) and direct input ([`plan_name`]).
fn plan_item(src: &str, new_stem: &str) -> Planned {
    let src_path = Path::new(src);
    if crate::cue::is_virtual(src_path) {
        return Planned {
            src: src.to_owned(),
            dest: src.to_owned(),
            status: Status::Invalid(RenameError::CueReadOnly),
        };
    }
    let ext = src_path
        .extension()
        .map(|e| e.to_string_lossy().into_owned());
    // Truncate leaving room for `"." + ext` within 255 bytes.
    let limit = MAX_NAME_BYTES.saturating_sub(ext.as_ref().map_or(0, |e| e.len() + 1));
    let name = truncate_bytes(new_stem, limit)
        .trim_end_matches(|c: char| c == '.' || c.is_whitespace())
        .to_owned();
    let file_name = match &ext {
        Some(e) if !e.is_empty() => format!("{name}.{e}"),
        _ => name.clone(),
    };
    let dest = src_path
        .parent()
        .map(|dir| dir.join(&file_name))
        .unwrap_or_else(|| PathBuf::from(&file_name))
        .to_string_lossy()
        .into_owned();
    Planned {
        src: src.to_owned(),
        status: status_of(src, &dest, &name),
        dest,
    }
}

/// Status of a single plan: empty name -> Invalid; same path -> Unchanged; disk collision ->
/// Conflict; case-only in-place rename (`same_file` hit) and brand-new names -> Ok.
fn status_of(src: &str, dest: &str, name: &str) -> Status {
    if name.is_empty() {
        return Status::Invalid(RenameError::EmptyFilename);
    }
    if dest == src {
        return Status::Unchanged;
    }
    let src_path = Path::new(src);
    let dest_path = Path::new(dest);
    if same_file(dest_path, src_path) {
        // Case-only difference (or alias to same file): allow, filesystem treats as in-place rename.
        return Status::Ok;
    }
    if dest_path.exists() {
        return Status::Conflict(RenameError::FileExists);
    }
    if sidecar_conflict(src_path, dest_path) {
        return Status::Conflict(RenameError::SidecarExists);
    }
    Status::Ok
}

/// Whether two paths refer to the same file: compare paths directly, then canonical paths
/// (on case-insensitive filesystems, case variants resolve to the same canonical path).
fn same_file(a: &Path, b: &Path) -> bool {
    if a == b {
        return true;
    }
    match (fs::canonicalize(a), fs::canonicalize(b)) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    }
}

/// Whether a sidecar target needed by the rename is already occupied (by something other than
/// the sidecar being renamed; `same_file` excludes case variants hitting itself).
fn sidecar_conflict(src: &Path, dest: &Path) -> bool {
    let (Some(dir), Some(new_stem)) = (dest.parent(), dest.file_stem()) else {
        return false;
    };
    let new_stem = new_stem.to_string_lossy();
    for sidecar in sidecars_of(src) {
        let Some(ext) = sidecar
            .extension()
            .map(|e| e.to_string_lossy().into_owned())
        else {
            continue;
        };
        let target = dir.join(format!("{new_stem}.{ext}"));
        if target.exists() && !same_file(&target, &sidecar) {
            return true;
        }
    }
    false
}

/// Sidecar list for an audio file: same-stem `.lrc` / `.LRC` (same candidates as `write_lrc_sidecar`
/// in write.rs) plus same-name image sidecars; deduplicated by canonical path when case variants
/// point to the same file (matching `covers::sidecar_files`).
pub(crate) fn sidecars_of(audio: &Path) -> Vec<PathBuf> {
    let mut all = Vec::new();
    if let (Some(dir), Some(stem)) = (audio.parent(), audio.file_stem()) {
        let stem = stem.to_string_lossy();
        for ext in ["lrc", "LRC"] {
            let path = dir.join(format!("{stem}.{ext}"));
            if path.is_file() {
                all.push(path);
            }
        }
    }
    all.extend(crate::covers::sidecar_files(audio));
    let mut seen: Vec<PathBuf> = Vec::new();
    all.retain(|path| {
        let canon = fs::canonicalize(path).unwrap_or_else(|_| path.clone());
        if seen.contains(&canon) {
            false
        } else {
            seen.push(canon);
            true
        }
    });
    all
}
