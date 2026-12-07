//! Domain layer for the Folders view: directory tree of library roots
//! (folders only), tracks and stats for the selected folder, condition
//! filtering, and file operations (create / rename / delete folders, rename
//! files, drag-and-drop moves, external drop to add to library). UI state
//! (selection, expand, drag, dialogs) lives in TS (`src/store/folders.ts`).

#[cfg(test)]
mod tests;
mod tree;

use std::collections::BTreeSet;
use std::path::Path;
use std::time::Duration;

use crate::rule::Condition;
use nsh_core::prelude::*;
use zeo_library::config::library_store;
use zeo_types::config::TrackEntry;

pub(crate) use tree::*;

use crate::ids;
use crate::library::index;

/// Path separator: library paths come from the filesystem (`\` on Windows).
pub(crate) const SEP: char = std::path::MAIN_SEPARATOR;

pub(crate) fn compare(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase().cmp(&b.to_lowercase())
}

pub(crate) fn by_disc_track(a: &TrackEntry, b: &TrackEntry) -> std::cmp::Ordering {
    (a.disk.unwrap_or(0), a.track.unwrap_or(0))
        .cmp(&(b.disk.unwrap_or(0), b.track.unwrap_or(0)))
        .then_with(|| compare(&a.title, &b.title))
}

/// Last path segment (folder name); drive roots like `C:\` return themselves.
pub(crate) fn last_segment(path: &str) -> &str {
    path.rsplit(['/', '\\'])
        .find(|s| !s.is_empty())
        .unwrap_or(path)
}

// --- Names & paths --------------------------------------------------------------

/// Target name for create / rename: non-empty, no path separators, not `.` or `..`.
pub(crate) fn valid_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err("empty".into());
    }
    if name == "." || name == ".." || name.contains('/') || name.contains('\\') {
        return Err("separator".into());
    }
    Ok(name)
}

/// Parent directory of `path` (after trimming trailing separator); `None` for root paths.
pub(crate) fn parent_dir(path: &str, sep: char) -> Option<String> {
    let trimmed = path.trim_end_matches(sep);
    trimmed.rfind(sep).map(|i| {
        let parent = &trimmed[..i];
        if parent.is_empty() {
            sep.to_string()
        } else if parent.len() == 2 && parent.ends_with(':') {
            format!("{parent}{sep}")
        } else {
            parent.to_owned()
        }
    })
}

/// Default value for rename input: full name for folders, file stem for files.
pub(crate) fn rename_default(path: &str, dir: bool) -> String {
    let file = last_segment(path);
    if dir {
        return file.to_owned();
    }
    Path::new(file)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| file.to_owned())
}

/// Target path for rename: replaces full name for folders; replaces only the
/// stem for files and keeps the extension (without duplicating if already present).
pub(crate) fn rename_dest(path: &str, dir: bool, name: &str, sep: char) -> Result<String, String> {
    let name = valid_name(name)?;
    let Some(parent) = parent_dir(path, sep) else {
        return Err("drive_root".into());
    };
    let file_name = if dir {
        name.to_owned()
    } else {
        let ext = Path::new(path.trim_end_matches(sep))
            .extension()
            .map(|e| e.to_string_lossy().into_owned())
            .unwrap_or_default();
        if ext.is_empty()
            || name
                .to_lowercase()
                .ends_with(&format!(".{}", ext.to_lowercase()))
        {
            name.to_owned()
        } else {
            format!("{name}.{ext}")
        }
    };
    Ok(format!("{}{sep}{file_name}", parent.trim_end_matches(sep)))
}

/// Whether `source` can be dropped into `target`: rejects dropping onto itself
/// or its current parent (no-op), and rejects dropping a folder into itself or
/// its subtree.
pub(crate) fn drop_ok(source: &str, dir: bool, target: &str, sep: char) -> bool {
    let src = source.trim_end_matches(sep);
    let dst = target.trim_end_matches(sep);
    if dst.is_empty() || src == dst {
        return false;
    }
    let parent = src.rfind(sep).map(|i| &src[..i]).unwrap_or("");
    if parent == dst {
        return false;
    }
    if dir && dst.starts_with(&format!("{src}{sep}")) {
        return false;
    }
    true
}

/// Moves `source` into `target`, returning the new path; errors on name
/// collision or filesystem refusal (e.g. cross-volume rename).
pub(crate) fn move_into(source: &str, target: &str, sep: char) -> Result<String, String> {
    let name = last_segment(source);
    let dest = format!("{}{sep}{name}", target.trim_end_matches(sep));
    if Path::new(&dest).exists() {
        return Err(format!("move_exists:{name}\t{target}"));
    }
    std::fs::rename(source, &dest).map_err(|e| format!("move_failed:{name}\t{e}"))?;
    Ok(dest)
}

/// Updates path prefixes across library roots, track index, tag cache / DB, and
/// manual playlists after moving/renaming `src` to `dest`—content is
/// unchanged so tags are not re-read and no rescan is needed.
pub(crate) fn move_refs(src: &str, dest: &str) {
    let (src, dest) = (src.trim_end_matches(SEP), dest.trim_end_matches(SEP));
    library_store().move_path(src, dest);
    zeo_db::playlists_move_path(src, dest);
}

/// Removes library roots, index/metadata records, and playlist entries under `path` (inclusive).
pub(crate) fn remove_refs_under(path: &str) {
    let trimmed = path.trim_end_matches(SEP);
    let under = format!("{trimmed}{SEP}");
    let lib = library_store();
    for root in lib.roots() {
        let r = root.trim_end_matches(SEP);
        if r == trimmed || r.starts_with(&under) {
            lib.remove_root(&root);
        }
    }
    zeo_db::playlists_remove_under(trimmed);
    lib.remove_under(trimmed);
}

/// Stops playback if the playing track is under `path` (inclusive): files about
/// to be moved or deleted may be locked by the decoder on Windows.
pub(crate) fn stop_if_playing_under(path: &str) {
    let trimmed = path.trim_end_matches(SEP);
    let under = format!("{trimmed}{SEP}");
    let player = zeo_engine::Player::global();
    if player
        .state()
        .track
        .path
        .as_deref()
        .is_some_and(|p| p == trimmed || p.starts_with(&under))
    {
        player.stop();
    }
}

/// Removes library records for `paths` (index, metadata cache/DB, cover cache,
/// manual playlists including Favorites) without touching files on disk. Stops
/// playback if any of them is currently playing.
pub(crate) fn remove_records(paths: &[String]) {
    if paths.is_empty() {
        return;
    }
    let player = zeo_engine::Player::global();
    if player
        .state()
        .track
        .path
        .as_deref()
        .is_some_and(|p| paths.iter().any(|x| x == p))
    {
        player.stop();
    }
    for p in paths {
        zeo_metadata::covers::evict(Path::new(p));
    }
    zeo_metadata::MetaCache::global().remove_batch(paths);
    let db_paths = paths.to_vec();
    zeo_db::later(move || zeo_db::remove_meta_batch(&db_paths));
    zeo_db::playlists_remove_paths(paths);
    library_store().remove_tracks(paths);
}

/// Whether `dir` is inside any library root (inclusive).
pub(crate) fn under_root(dir: &str, roots: &[String]) -> bool {
    roots.iter().any(|r| {
        let root = r.trim_end_matches(SEP);
        dir == root || dir.starts_with(&format!("{root}{SEP}"))
    })
}

/// Converts a `file://` URL to a local path (percent-decoded). Strips the
/// leading `/` before Windows drive letters (`file:///C:/Music`) and converts `/` to `\`.
pub(crate) fn url_to_path(uri: &str) -> String {
    let rest = uri.strip_prefix("file://").unwrap_or(uri);
    let rest = rest.strip_prefix("localhost").unwrap_or(rest);
    let bytes = rest.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |b: u8| (b as char).to_digit(16);
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2]))
        {
            out.push((hi * 16 + lo) as u8);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    let path = String::from_utf8_lossy(&out).into_owned();
    let b = path.as_bytes();
    if b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' {
        return path[1..].replace('/', "\\");
    }
    path
}

// --- TSX bindings ---------------------------------------------------------------

/// A visible row in the folder tree.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TreeRowJs {
    /// Folder path.
    pub path: String,
    /// Folder name.
    pub name: String,
    /// Depth in tree (0 for roots).
    pub depth: u32,
    /// Whether the folder has child folders.
    pub has_children: bool,
    /// Whether the folder is expanded.
    pub open: bool,
    /// Subtree track count.
    pub count: u32,
}

/// Right-hand pane location (falls back to the first root if selection is stale or unset).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PlaceJs {
    /// Displayed folder path (`null` if no roots exist).
    pub path: Option<String>,
    /// Title (folder name).
    pub title: String,
    /// Breadcrumb trail from root (`root / child / grandchild`).
    pub trail: String,
    /// Direct child folder count.
    pub folders: u32,
    /// Subtree track count.
    pub tracks: u32,
    /// Subtree byte size.
    pub bytes: f64,
    /// All tracks in the subtree (subfolders first).
    pub ids: Vec<u32>,
}

/// Result of a drag-and-drop move.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct MoveResult {
    /// Number of items moved successfully.
    pub moved: u32,
    /// Destination path of the last moved item.
    pub last_dest: Option<String>,
    /// Last failure reason.
    pub error: Option<String>,
}

/// Structured status note for one dropped item.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct DropNote {
    /// `"added"` | `"already_in_library"` | `"drive_root"` | `"not_dir"` | `"access_error"` | `"error"`.
    pub kind: String,
    /// Relevant path.
    pub path: String,
    /// Optional OS error detail.
    pub detail: String,
}

/// Result of an external file/folder drop.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct DropResult {
    /// One status note per dropped item.
    pub notes: Vec<DropNote>,
    /// First navigable directory.
    pub dir: Option<String>,
    /// Whether a new root was added (triggers a rescan).
    pub added: bool,
}

fn tree_now(extra: &[String]) -> Vec<Folder> {
    let lib = library_store();
    let roots = lib.config().roots.clone();
    let ix = index();
    let mut dirs: BTreeSet<String> = lib.dirs().iter().cloned().collect();
    for d in extra {
        if Path::new(d).is_dir() {
            dirs.insert(d.clone());
        }
    }
    let dirs: Vec<String> = dirs.into_iter().collect();
    build_tree(&roots, &ix.tracks, &dirs)
}

fn ids_of_indices(indices: &[usize]) -> Vec<u32> {
    let ix = index();
    ids::ids_of(
        indices
            .iter()
            .filter_map(|&i| ix.tracks.get(i))
            .map(|t| t.path.as_str()),
    )
}

/// Directory tree, filtering, and file operations for the Folders view.
#[module]
pub struct Folders;

#[module]
impl Folders {
    /// Visible tree rows: folders in `expanded` are opened; `extra` holds empty
    /// folders created in this session (skipping any no longer on disk).
    pub fn rows(expanded: Vec<String>, extra: Vec<String>) -> Vec<TreeRowJs> {
        let tree = tree_now(&extra);
        let expanded: BTreeSet<String> = expanded.into_iter().collect();
        flatten_with(&tree, &expanded)
            .into_iter()
            .map(|r| TreeRowJs {
                path: r.path,
                name: r.name,
                depth: r.depth as u32,
                has_children: r.has_children,
                open: r.open,
                count: r.count as u32,
            })
            .collect()
    }

    /// Right-hand pane location (`at` is the selected folder).
    pub fn place(at: Option<String>, extra: Vec<String>) -> PlaceJs {
        let tree = tree_now(&extra);
        let p = place(&tree, at.as_deref());
        PlaceJs {
            path: p.path,
            title: p.title,
            trail: p.trail,
            folders: p.folders as u32,
            tracks: p.tracks as u32,
            bytes: p.bytes as f64,
            ids: ids_of_indices(&p.all),
        }
    }

    /// Expands all ancestors of `path`: returns the updated expanded set (including `path`).
    pub fn expand_to(expanded: Vec<String>, path: String) -> Vec<String> {
        let mut set: BTreeSet<String> = expanded.into_iter().collect();
        set.insert(path.clone());
        expand_ancestors(&mut set, &path, SEP);
        set.into_iter().collect()
    }

    /// Filters tracks by `conditions` (`Condition` JSON array; incomplete
    /// conditions are ignored, and if all are incomplete `ids` is returned unchanged).
    pub fn filter(ids: Vec<u32>, conditions: String, match_all: bool) -> Vec<u32> {
        let Ok(conditions) = serde_json::from_str::<Vec<Condition>>(&conditions) else {
            return ids;
        };
        let active: Vec<Condition> = conditions.into_iter().filter(|c| c.is_complete()).collect();
        if active.is_empty() {
            return ids;
        }
        let now = zeo_types::config::unix_now();
        let ix = index();
        ids.into_iter()
            .filter(|&id| {
                crate::ids::path_of(id)
                    .and_then(|p| ix.get(&p).cloned())
                    .is_some_and(|t| {
                        if match_all {
                            active.iter().all(|c| c.matches(&t, now))
                        } else {
                            active.iter().any(|c| c.matches(&t, now))
                        }
                    })
            })
            .collect()
    }

    /// Default value for the rename input (full name for folders, stem for files).
    pub fn rename_default(path: String, dir: bool) -> String {
        rename_default(&path, dir)
    }

    /// Whether `source` can be dropped into `target`.
    pub fn drop_ok(source: String, dir: bool, target: String) -> bool {
        drop_ok(&source, dir, &target, SEP)
    }

    /// Creates a subfolder: validates name, creates directory, and returns the new path or error message.
    pub fn create_dir(parent: String, name: String) -> Result<String, String> {
        let name = valid_name(&name)?.to_owned();
        let path = format!("{}{SEP}{name}", parent.trim_end_matches(SEP));
        if Path::new(&path).exists() {
            return Err("exists".into());
        }
        std::fs::create_dir(&path).map_err(|e| format!("create_failed:{e}"))?;
        Ok(path)
    }

    /// Computes the target path for rename (validates name; returns original
    /// path if unchanged); errors if destination exists.
    pub fn rename_target(path: String, dir: bool, name: String) -> Result<String, String> {
        let dest = rename_dest(&path, dir, &name, SEP)?;
        if dest != path.trim_end_matches(SEP) && Path::new(&dest).exists() {
            return Err("exists".into());
        }
        Ok(dest)
    }

    /// Renames a file or folder (background): stops playback if active, retries
    /// in case the decoder still holds the file (Windows), and updates library
    /// and playlist references on success. Returns whether it succeeded.
    pub async fn rename(src: String, dest: String) -> bool {
        blocking(move || {
            stop_if_playing_under(&src);
            if !Path::new(&src).exists() {
                return false;
            }
            for _ in 0..10 {
                if std::fs::rename(&src, &dest).is_ok() {
                    move_refs(&src, &dest);
                    return true;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            false
        })
        .await
        .unwrap_or(false)
    }

    /// Deletes a folder (background; trash or permanent per setting): removes
    /// contained library roots, track records, and playlist entries on success.
    /// Returns whether it succeeded.
    pub async fn delete_dir(path: String) -> bool {
        blocking(move || {
            stop_if_playing_under(&path);
            let permanent = library_store().delete_permanently();
            let dir = Path::new(&path);
            let mut gone = !dir.exists();
            for _ in 0..10 {
                if gone {
                    break;
                }
                if zeo_library::provider::local::delete_dir(dir, permanent).is_ok() {
                    gone = true;
                } else {
                    std::thread::sleep(Duration::from_millis(150));
                }
            }
            if gone {
                remove_refs_under(&path);
            }
            gone
        })
        .await
        .unwrap_or(false)
    }

    /// Moves files/folders into `target` (drag drop): stops playback if active and
    /// updates references for successful moves.
    pub fn move_into(sources: Vec<String>, target: String) -> MoveResult {
        let mut out = MoveResult::default();
        for src in &sources {
            stop_if_playing_under(src);
            match move_into(src, &target, SEP) {
                Ok(dest) => {
                    move_refs(src, &dest);
                    out.last_dest = Some(dest);
                    out.moved += 1;
                }
                Err(e) => out.error = Some(e),
            }
        }
        out
    }

    /// Removes a folder from the library (drops config and records only; leaves
    /// files on disk and keeps playlist entries).
    pub fn remove_root(path: String) {
        library_store().remove_root(&path);
        library_store().remove_under(&path);
    }

    /// Adds externally dropped files/folders to the library: navigates to
    /// items already under a root, otherwise adds the folder (or parent folder)
    /// as a new root; drive roots are skipped. Does not rescan (caller rescans when `added`).
    pub fn add_dropped(uris: Vec<String>) -> DropResult {
        let mut out = DropResult::default();
        let lib = library_store();
        for uri in uris {
            let raw = url_to_path(&uri);
            let trimmed = raw.trim().trim_end_matches(['/', '\\']).to_owned();
            let canonical = match dunce::canonicalize(&trimmed) {
                Ok(c) => c,
                Err(error) => {
                    out.notes.push(DropNote {
                        kind: "access_error".into(),
                        path: trimmed,
                        detail: error.to_string(),
                    });
                    continue;
                }
            };
            let dir = if canonical.is_dir() {
                canonical
            } else {
                match canonical.parent() {
                    Some(p) => p.to_path_buf(),
                    None => {
                        out.notes.push(DropNote {
                            kind: "not_dir".into(),
                            path: trimmed,
                            detail: String::new(),
                        });
                        continue;
                    }
                }
            };
            let dir = dir.to_string_lossy().into_owned();
            if under_root(&dir, &lib.roots()) {
                out.notes.push(DropNote {
                    kind: "already_in_library".into(),
                    path: dir.clone(),
                    detail: String::new(),
                });
                out.dir.get_or_insert(dir);
                continue;
            }
            if Path::new(&dir).parent().is_none() {
                out.notes.push(DropNote {
                    kind: "drive_root".into(),
                    path: dir,
                    detail: String::new(),
                });
                continue;
            }
            match lib.add_root(&dir) {
                Ok(_) => {
                    out.notes.push(DropNote {
                        kind: "added".into(),
                        path: dir.clone(),
                        detail: String::new(),
                    });
                    out.added = true;
                    out.dir.get_or_insert(dir);
                }
                Err(error) => out.notes.push(DropNote {
                    kind: "error".into(),
                    path: dir,
                    detail: error,
                }),
            }
        }
        out
    }

    /// Removes track records from the library (leaves files on disk).
    pub fn remove_records(paths: Vec<String>) {
        remove_records(&paths);
    }

    /// Deletes files (background; trash or permanent per setting): stops
    /// playback if active, retries if the decoder still holds the file (Windows),
    /// and removes library records for deleted files. Returns the deleted count.
    pub async fn delete_files(paths: Vec<String>) -> u32 {
        blocking(move || {
            let permanent = library_store().delete_permanently();
            let player = zeo_engine::Player::global();
            if player
                .state()
                .track
                .path
                .as_deref()
                .is_some_and(|p| paths.iter().any(|x| x == p))
            {
                player.stop();
            }
            let mut gone_paths = Vec::new();
            for p in &paths {
                let path = Path::new(p);
                // Evict cover cache before deleting (cache_key won't match once deleted).
                zeo_metadata::covers::evict(path);
                let mut gone = !path.exists();
                for _ in 0..10 {
                    if gone {
                        break;
                    }
                    if zeo_library::provider::local::delete_file(path, permanent).is_ok() {
                        gone = true;
                    } else {
                        std::thread::sleep(Duration::from_millis(150));
                    }
                }
                if gone {
                    gone_paths.push(p.clone());
                }
            }
            remove_records(&gone_paths);
            gone_paths.len() as u32
        })
        .await
        .unwrap_or(0)
    }

    /// Parent directory (`null` for root paths).
    pub fn parent(path: String) -> Option<String> {
        parent_dir(&path, SEP)
    }

    /// Last path segment.
    pub fn name_of(path: String) -> String {
        last_segment(&path).to_owned()
    }

    /// "Delete files permanently" setting (skip trash).
    pub fn delete_permanently() -> bool {
        library_store().delete_permanently()
    }
}
