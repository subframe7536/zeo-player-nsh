//! Folder watcher: monitors all root directories when enabled (FSEvents on macOS).
//! Paired renames/moves update only paths in the index and records (without
//! re-reading tags); additions/deletions trigger a rescan after [`QUIET`],
//! reusing cached tags by mtime and only re-reading changed files.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::mpsc::{RecvTimeoutError, Sender, channel};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use notify::event::{CreateKind, ModifyKind, RemoveKind, RenameMode};
use notify::{EventKind, RecommendedWatcher, RecursiveMode, Watcher};

use super::AUDIO_EXTENSIONS;
use crate::config::{LibraryStore, TrackEntry, library_store};

/// How long to wait after the last change before rescanning.
pub const QUIET: Duration = Duration::from_millis(1500);

/// Watcher status (displayed on the Settings page).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct WatchStatus {
    /// Number of watched root folders.
    pub roots: usize,
    /// Timestamp of the last automatic rescan (Unix seconds).
    pub last_rescan: Option<u64>,
    /// Number of changes detected before the last automatic rescan.
    pub last_changes: usize,
    /// Reason why watching failed.
    pub error: Option<String>,
}

/// Typestate wrapper holding shared rescan history across watcher lifecycle phases.
struct WatchState<S> {
    state: S,
    last_rescan: Option<u64>,
    last_changes: usize,
}

struct Stopped;

struct Watching {
    _watcher: RecommendedWatcher,
    roots: Vec<String>,
    ok: usize,
    error: Option<String>,
}

struct Failed {
    error: String,
}

impl<S> WatchState<S> {
    fn into_phase<T>(self, state: T) -> WatchState<T> {
        WatchState {
            state,
            last_rescan: self.last_rescan,
            last_changes: self.last_changes,
        }
    }

    fn stop(self) -> WatchState<Stopped> {
        self.into_phase(Stopped)
    }

    fn start(
        self,
        watcher: RecommendedWatcher,
        roots: Vec<String>,
        ok: usize,
        error: Option<String>,
    ) -> WatchState<Watching> {
        self.into_phase(Watching {
            _watcher: watcher,
            roots,
            ok,
            error,
        })
    }

    fn fail(self, error: String) -> WatchState<Failed> {
        self.into_phase(Failed { error })
    }
}

enum WatchMachine {
    Stopped(WatchState<Stopped>),
    Watching(WatchState<Watching>),
    Failed(WatchState<Failed>),
    Transitioning,
}

impl WatchMachine {
    fn new() -> Self {
        Self::Stopped(WatchState {
            state: Stopped,
            last_rescan: None,
            last_changes: 0,
        })
    }

    fn record_rescan(&mut self, at: u64, changes: usize) {
        match self {
            Self::Stopped(s) => {
                s.last_rescan = Some(at);
                s.last_changes = changes;
            }
            Self::Watching(s) => {
                s.last_rescan = Some(at);
                s.last_changes = changes;
            }
            Self::Failed(s) => {
                s.last_rescan = Some(at);
                s.last_changes = changes;
            }
            Self::Transitioning => unreachable!("WatchMachine::Transitioning"),
        }
    }

    fn status(&self) -> WatchStatus {
        match self {
            Self::Stopped(s) => WatchStatus {
                roots: 0,
                last_rescan: s.last_rescan,
                last_changes: s.last_changes,
                error: None,
            },
            Self::Watching(s) => WatchStatus {
                roots: s.state.ok,
                last_rescan: s.last_rescan,
                last_changes: s.last_changes,
                error: s.state.error.clone(),
            },
            Self::Failed(s) => WatchStatus {
                roots: 0,
                last_rescan: s.last_rescan,
                last_changes: s.last_changes,
                error: Some(s.state.error.clone()),
            },
            Self::Transitioning => unreachable!("WatchMachine::Transitioning"),
        }
    }

    fn stop(&mut self) {
        let cur = std::mem::replace(self, Self::Transitioning);
        *self = Self::Stopped(match cur {
            Self::Stopped(s) => s,
            Self::Watching(s) => s.stop(),
            Self::Failed(s) => s.stop(),
            Self::Transitioning => unreachable!("WatchMachine::Transitioning"),
        });
    }

    fn fail(&mut self, error: String) {
        let cur = std::mem::replace(self, Self::Transitioning);
        *self = Self::Failed(match cur {
            Self::Stopped(s) => s.fail(error),
            Self::Watching(s) => s.fail(error),
            Self::Failed(s) => s.fail(error),
            Self::Transitioning => unreachable!("WatchMachine::Transitioning"),
        });
    }

    fn start(
        &mut self,
        watcher: RecommendedWatcher,
        roots: Vec<String>,
        ok: usize,
        error: Option<String>,
    ) {
        let cur = std::mem::replace(self, Self::Transitioning);
        *self = Self::Watching(match cur {
            Self::Stopped(s) => s.start(watcher, roots, ok, error),
            Self::Watching(s) => s.start(watcher, roots, ok, error),
            Self::Failed(s) => s.start(watcher, roots, ok, error),
            Self::Transitioning => unreachable!("WatchMachine::Transitioning"),
        });
    }
}

fn state() -> &'static Mutex<WatchMachine> {
    static STATE: OnceLock<Mutex<WatchMachine>> = OnceLock::new();
    STATE.get_or_init(|| Mutex::new(WatchMachine::new()))
}

/// Forward change events to the debounce thread.
fn events() -> &'static Mutex<Sender<notify::Event>> {
    static TX: OnceLock<Mutex<Sender<notify::Event>>> = OnceLock::new();
    TX.get_or_init(|| {
        let (tx, rx) = channel::<notify::Event>();
        std::thread::Builder::new()
            .name("zeo-player-watch".into())
            .spawn(move || {
                loop {
                    // Wait for the first change batch.
                    let Ok(first) = rx.recv() else { return };
                    const MAX_DEBOUNCE: Duration = Duration::from_secs(10);
                    let mut batch = vec![first];
                    let started = Instant::now();
                    let mut last = started;
                    // Collect until changes quiet down, capped by MAX_DEBOUNCE so continuous
                    // writes don't starve processing indefinitely.
                    loop {
                        let remain_quiet = QUIET.saturating_sub(last.elapsed());
                        let remain_max = MAX_DEBOUNCE.saturating_sub(started.elapsed());
                        if remain_max.is_zero() {
                            break;
                        }
                        match rx.recv_timeout(remain_quiet.min(remain_max)) {
                            Ok(event) => {
                                batch.push(event);
                                last = Instant::now();
                            }
                            Err(RecvTimeoutError::Timeout) => break,
                            Err(RecvTimeoutError::Disconnected) => return,
                        }
                    }
                    // If a scan (manual or previous) is in progress, wait for it to finish
                    // so changes occurring during the scan are covered.
                    let lib = library_store();
                    while lib.is_scanning() {
                        std::thread::sleep(Duration::from_millis(200));
                    }
                    if !lib.watching() {
                        continue;
                    }
                    let changes = reconcile(&batch, lib);
                    state()
                        .lock()
                        .unwrap()
                        .record_rescan(crate::config::unix_now(), changes);
                }
            })
            .expect("spawn watcher thread");
        Mutex::new(tx)
    })
}

/// Whether a change at this path requires rescanning: audio files, `.cue`, or
/// extensionless paths (folder add/delete/rename); dotfiles (`.DS_Store`, temp
/// files) are ignored.
pub fn relevant(path: &Path) -> bool {
    let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
        return false;
    };
    if name.starts_with('.') {
        return false;
    }
    match path.extension().and_then(|e| e.to_str()) {
        Some(ext) => {
            let ext = ext.to_ascii_lowercase();
            ext == "cue" || AUDIO_EXTENSIONS.contains(&ext.as_str())
        }
        None => true,
    }
}

fn on_event(result: notify::Result<notify::Event>) {
    let Ok(event) = result else { return };
    if matches!(event.kind, EventKind::Access(_)) {
        return;
    }
    if event.paths.iter().any(|p| relevant(p)) {
        let _ = events().lock().unwrap().send(event);
    }
}

/// Whether `path` is strictly inside `dir`.
fn is_under(path: &str, dir: &str) -> bool {
    let sep = std::path::MAIN_SEPARATOR;
    path.len() > dir.len() && path.starts_with(dir) && path.as_bytes()[dir.len()] == sep as u8
}

/// Whether `p` is the moved file for track `t`: size + mtime match (rename/mv
/// preserves both; ctime/inode changes don't matter).
fn same_track_file(t: &TrackEntry, p: &Path) -> bool {
    let Ok(meta) = std::fs::metadata(p) else {
        return false;
    };
    meta.is_file()
        && meta.len() == t.size_bytes
        && meta
            .modified()
            .ok()
            .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
            .is_some_and(|d| d.as_secs() == t.modified)
}

/// Find the move destination for a missing `from` in `presents`: if `from` is
/// an indexed file, match by (size, mtime); if an ancestor of indexed tracks,
/// all children must match at the same relative paths under the candidate dir.
/// Only pairs on a unique match (multiple identical-stamp candidates are left to
/// rescan). Already-claimed destinations are skipped.
fn find_dest(
    from: &str,
    presents: &[String],
    taken: &[(String, String)],
    tracks: &[TrackEntry],
) -> Option<String> {
    let free = |p: &&String| !taken.iter().any(|(_, t)| p.as_str() == t || is_under(p, t));
    if let Some(t) = tracks.iter().find(|t| t.path == from) {
        let mut hit = presents
            .iter()
            .filter(|p| free(p) && same_track_file(t, Path::new(p)));
        let only = hit.next()?;
        return hit.next().is_none().then(|| only.clone());
    }
    let sep = std::path::MAIN_SEPARATOR;
    let under = format!("{from}{sep}");
    let children: Vec<&TrackEntry> = tracks
        .iter()
        .filter(|t| t.path.starts_with(&under))
        .collect();
    if children.is_empty() {
        return None;
    }
    let mut hit = presents.iter().filter(|p| {
        free(p)
            && Path::new(p).is_dir()
            && children.iter().all(|t| {
                let rel = &t.path[under.len()..];
                same_track_file(t, &Path::new(p).join(rel))
            })
    });
    let only = hit.next()?;
    hit.next().is_none().then(|| only.clone())
}

const MAX_INCREMENTAL_FILES: usize = 256;

fn is_audio_path(path: &Path) -> bool {
    path.extension()
        .and_then(|e| e.to_str())
        .is_some_and(|ext| AUDIO_EXTENSIONS.contains(&ext.to_ascii_lowercase().as_str()))
}

fn under_any_root(path: &str, roots: &[String]) -> bool {
    let sep = std::path::MAIN_SEPARATOR;
    roots.iter().any(|r| {
        let root = r.trim_end_matches(sep);
        path == root || is_under(path, root)
    })
}

fn dir_has_cue(dir: &Path, tracks: &[TrackEntry], cache: &mut HashMap<PathBuf, bool>) -> bool {
    if let Some(&has) = cache.get(dir) {
        return has;
    }
    let has_virtual = tracks.iter().any(|t| {
        let p = Path::new(&t.path);
        zeo_metadata::cue::is_virtual(p)
            && zeo_metadata::cue::split(p).is_some_and(|(cue, _)| cue.parent() == Some(dir))
    });
    let has_file = !has_virtual
        && std::fs::read_dir(dir).is_ok_and(|entries| {
            entries.flatten().any(|e| {
                e.path()
                    .extension()
                    .and_then(|ext| ext.to_str())
                    .is_some_and(|ext| ext.eq_ignore_ascii_case("cue"))
            })
        });
    let has = has_virtual || has_file;
    cache.insert(dir.to_path_buf(), has);
    has
}

fn is_safe_incremental_audio(
    path: &Path,
    roots: &[String],
    tracks: &[TrackEntry],
    cue_dirs: &mut HashMap<PathBuf, bool>,
) -> bool {
    if !is_audio_path(path) || path.is_dir() {
        return false;
    }
    let path_str = path.to_string_lossy();
    if !under_any_root(&path_str, roots) || tracks.iter().any(|t| is_under(&t.path, &path_str)) {
        return false;
    }
    path.parent()
        .is_some_and(|dir| !dir_has_cue(dir, tracks, cue_dirs))
}

/// Pair single-path rename events: source missing, destination present, matched
/// by (size, mtime) against the index. Returns `(paired_moves, unpaired_gones, unpaired_presents)`.
fn pair_moves_detailed(
    gones: &mut Vec<String>,
    presents: &[String],
    tracks: &[TrackEntry],
) -> (Vec<(String, String)>, Vec<String>, Vec<String>) {
    gones.sort();
    gones.dedup();
    // Pre-build path index and (size, modified) table for arriving files: stat
    // each present once to avoid O(G * P) stat storms and O(G * T) scans on batch renames.
    let track_by_path: HashMap<&str, &TrackEntry> =
        tracks.iter().map(|t| (t.path.as_str(), t)).collect();
    let mut file_presents: HashMap<(u64, u64), Vec<&String>> = HashMap::new();
    let mut dir_presents: Vec<&String> = Vec::new();
    for p in presents {
        let Ok(meta) = std::fs::metadata(p) else {
            continue;
        };
        if meta.is_file() {
            let modified = meta
                .modified()
                .ok()
                .and_then(|m| m.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_secs());
            file_presents
                .entry((meta.len(), modified))
                .or_default()
                .push(p);
        } else if meta.is_dir() {
            dir_presents.push(p);
        }
    }

    let mut pairs: Vec<(String, String)> = Vec::new();
    let mut taken_exact: std::collections::HashSet<String> = std::collections::HashSet::new();
    let mut taken_dirs: Vec<String> = Vec::new();
    let mut unpaired_gones: Vec<String> = Vec::new();

    for from in gones.iter() {
        if pairs.iter().any(|(f, _)| is_under(from, f)) {
            continue;
        }
        let matched = if let Some(t) = track_by_path.get(from.as_str()) {
            file_presents
                .get(&(t.size_bytes, t.modified))
                .and_then(|cands| {
                    let mut hit = cands.iter().filter(|p| {
                        !taken_exact.contains(p.as_str())
                            && !taken_dirs.iter().any(|d| is_under(p, d))
                    });
                    let only = hit.next()?;
                    hit.next().is_none().then(|| (*only).clone())
                })
        } else if !dir_presents.is_empty() {
            find_dest(from, presents, &pairs, tracks)
        } else {
            None
        };
        match matched {
            Some(to) => {
                if !track_by_path.contains_key(from.as_str()) {
                    taken_dirs.push(to.clone());
                }
                taken_exact.insert(to.clone());
                pairs.push((from.clone(), to));
            }
            None => unpaired_gones.push(from.clone()),
        }
    }
    let unpaired_presents: Vec<String> = presents
        .iter()
        .filter(|p| !taken_exact.contains(p.as_str()) && !taken_dirs.iter().any(|d| is_under(p, d)))
        .cloned()
        .collect();
    (pairs, unpaired_gones, unpaired_presents)
}

#[cfg(test)]
fn pair_moves(
    gones: &mut Vec<String>,
    presents: &[String],
    tracks: &[TrackEntry],
) -> (Vec<(String, String)>, bool) {
    let (pairs, unpaired_gones, unpaired_presents) = pair_moves_detailed(gones, presents, tracks);
    let dirty = !unpaired_gones.is_empty() || !unpaired_presents.is_empty();
    (pairs, dirty)
}

/// Process a batch of file events: paired renames/moves update paths in the index
/// and records directly; unambiguous audio file changes reconcile incrementally;
/// directories, `.cue` sheets, and ambiguous/large batches trigger a full rescan.
/// Returns the number of relevant changes (for status display).
fn reconcile(events: &[notify::Event], lib: &LibraryStore) -> usize {
    let mut changes = 0usize;
    let mut gones: Vec<String> = Vec::new();
    let mut presents: Vec<String> = Vec::new();
    let mut moves: Vec<(String, String)> = Vec::new();
    let mut touched: Vec<PathBuf> = Vec::new();
    let mut dirty = false;
    let roots = lib.roots();
    let tracks = lib.tracks();
    let mut cue_dirs: HashMap<PathBuf, bool> = HashMap::new();

    for event in events {
        let paths: Vec<String> = event
            .paths
            .iter()
            .filter(|p| relevant(p))
            .map(|p| p.to_string_lossy().into_owned())
            .collect();
        if paths.is_empty() {
            continue;
        }
        changes += paths.len();
        match event.kind {
            // Paired by OS (Linux inotify move cookie).
            EventKind::Modify(ModifyKind::Name(RenameMode::Both)) if paths.len() >= 2 => {
                moves.push((paths[0].clone(), paths[1].clone()));
            }
            // Split into From (old) and To (new) on Windows.
            EventKind::Modify(ModifyKind::Name(RenameMode::From)) => gones.extend(paths),
            EventKind::Modify(ModifyKind::Name(RenameMode::To)) => presents.extend(paths),
            // macOS FSEvents cannot correlate rename sides: emit Any for each side,
            // classify by existence at handling time, then pair by stamp.
            EventKind::Modify(ModifyKind::Name(RenameMode::Any)) => {
                for p in paths {
                    if Path::new(&p).exists() {
                        presents.push(p);
                    } else {
                        gones.push(p);
                    }
                }
            }
            EventKind::Create(CreateKind::File | CreateKind::Any)
            | EventKind::Modify(ModifyKind::Data(_) | ModifyKind::Metadata(_) | ModifyKind::Any)
            | EventKind::Remove(RemoveKind::File | RemoveKind::Any) => {
                for p in paths {
                    let path = Path::new(&p);
                    if is_safe_incremental_audio(path, &roots, &tracks, &mut cue_dirs) {
                        touched.push(path.to_path_buf());
                    } else {
                        dirty = true;
                    }
                }
            }
            _ => dirty = true,
        }
    }
    if !moves.is_empty() {
        lib.move_paths(&moves);
    }
    let tracks_after_moves = if moves.is_empty() {
        tracks
    } else {
        lib.tracks()
    };
    let (pairs, unpaired_gones, unpaired_presents) =
        pair_moves_detailed(&mut gones, &presents, &tracks_after_moves);
    if !pairs.is_empty() {
        lib.move_paths(&pairs);
    }
    let tracks_after_pairs = if pairs.is_empty() {
        tracks_after_moves
    } else {
        lib.tracks()
    };
    for p in unpaired_gones.into_iter().chain(unpaired_presents) {
        let path = Path::new(&p);
        if is_safe_incremental_audio(path, &roots, &tracks_after_pairs, &mut cue_dirs) {
            touched.push(path.to_path_buf());
        } else {
            dirty = true;
        }
    }
    touched.sort();
    touched.dedup();
    if touched.len() > MAX_INCREMENTAL_FILES {
        dirty = true;
    }
    if dirty {
        lib.scan();
    } else if !touched.is_empty() {
        lib.reconcile_files(&touched);
    }
    changes
}

/// Toggle watching and update watched root folders per current config.
pub fn sync() {
    let lib = library_store();
    let want: Vec<String> = if lib.watching() {
        lib.roots()
    } else {
        Vec::new()
    };
    let mut st = state().lock().unwrap();
    if want.is_empty() {
        st.stop();
        return;
    }
    if let WatchMachine::Watching(active) = &*st
        && active.state.roots == want
    {
        return;
    }
    st.stop();
    let mut watcher = match notify::recommended_watcher(on_event) {
        Ok(w) => w,
        Err(error) => {
            st.fail(format!("{error}"));
            return;
        }
    };
    let mut ok = 0;
    let mut errors = Vec::new();
    for root in &want {
        match watcher.watch(&PathBuf::from(root), RecursiveMode::Recursive) {
            Ok(()) => ok += 1,
            Err(error) => errors.push(format!("{root}: {error}")),
        }
    }
    let error = (!errors.is_empty()).then(|| errors.join("\n"));
    st.start(watcher, want, ok, error);
}

pub fn status() -> WatchStatus {
    state().lock().unwrap().status()
}

#[cfg(test)]
mod tests;
