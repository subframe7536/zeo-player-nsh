//! Local file source: root persistence, directory traversal to build the index
//! (with progress), and `watcher` to monitor root folders and trigger rescans.

pub mod watcher;

use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::Ordering;

use crate::config::{
    LibraryConfig, LibraryStore, ProviderId, TrackEntry, TrackShared, split_artists, split_genres,
};
use zeo_metadata::{CacheEntry, MetaCache};

/// Supported audio file extensions (excluding .mp4, which may be video).
pub const AUDIO_EXTENSIONS: &[&str] = &[
    "mp3", "flac", "wav", "m4a", "aac", "ogg", "oga", "opus", "wv", "ape", "aif", "aiff",
];

/// Build initial index from cached DB metadata so the UI has a library
/// immediately; subsequent scans only re-read modified files.
pub(crate) fn initial_index(config: &LibraryConfig) -> Vec<TrackEntry> {
    let mut tracks: Vec<TrackEntry> = MetaCache::global()
        .entries()
        .into_iter()
        .filter(|(path, _)| {
            config
                .roots
                .iter()
                .any(|root| Path::new(path).starts_with(root))
        })
        .filter(|(_, entry)| passes(entry.value.duration, entry.size, config))
        .map(|(path, entry)| track_entry(path, &entry, config))
        .collect();
    sort_tracks(&mut tracks);
    tracks
}

/// Collect all subdirectories under initial roots.
pub(crate) fn initial_dirs(roots: &[String]) -> Vec<String> {
    let mut dirs = Vec::new();
    for root in roots {
        let root_path = Path::new(root);
        for entry in walkdir::WalkDir::new(root_path)
            .follow_links(false)
            .into_iter()
            .filter_map(|e| e.ok())
        {
            if entry.file_type().is_dir() && entry.path() != root_path {
                dirs.push(entry.path().to_string_lossy().into_owned());
            }
        }
    }
    dirs.sort_unstable();
    dirs.dedup();
    dirs
}

/// Scan all roots and rebuild the index: first walk directories to get total
/// count, then read tags, advancing `store.progress()`.
pub(crate) fn scan(store: &LibraryStore) -> usize {
    if store.scanning.swap(true, Ordering::AcqRel) {
        return store.tracks().len();
    }
    store.done.store(0, Ordering::Relaxed);
    store.total.store(0, Ordering::Relaxed);
    let config = store.config();
    let mut files: Vec<(PathBuf, Option<std::fs::Metadata>)> = Vec::new();
    let mut dirs: Vec<String> = Vec::new();
    let mut cues: Vec<PathBuf> = Vec::new();
    for root in &config.roots {
        (*store.current.lock().unwrap()).clone_from(root);
        collect_audio_and_dirs(Path::new(root), &mut files, &mut dirs, &mut cues);
    }
    apply_cue_sheets(&mut files, cues);
    dirs.sort_unstable();
    dirs.dedup();
    store.set_dirs(dirs);
    store.total.store(files.len(), Ordering::Relaxed);
    let cache = MetaCache::global();
    cache.begin_batch();

    let workers = std::thread::available_parallelism()
        .map_or(2, |n| n.get())
        .clamp(1, 4)
        .min(files.len().max(1));
    let next_idx = std::sync::atomic::AtomicUsize::new(0);
    let collected: std::sync::Mutex<Vec<TrackEntry>> =
        std::sync::Mutex::new(Vec::with_capacity(files.len()));
    let files_ref = &files;
    let config_ref = &config;

    std::thread::scope(|scope| {
        for _ in 0..workers {
            scope.spawn(|| {
                let mut local_entries = Vec::new();
                loop {
                    let i = next_idx.fetch_add(1, Ordering::Relaxed);
                    if i >= files_ref.len() {
                        break;
                    }
                    let (path, meta) = &files_ref[i];
                    if i % 8 == 0
                        && let Some(name) = path.file_name()
                    {
                        *store.current.lock().unwrap() = name.to_string_lossy().into_owned();
                    }
                    if let Some(entry) = read_entry_with_meta(path, meta.clone(), config_ref)
                        && passes(entry.duration, entry.size_bytes, config_ref)
                    {
                        local_entries.push(entry);
                    }
                    store.done.fetch_add(1, Ordering::Relaxed);
                }
                if !local_entries.is_empty() {
                    collected.lock().unwrap().extend(local_entries);
                }
            });
        }
    });

    let mut entries = collected.into_inner().unwrap();
    cache.end_batch();
    // Drop missing files from cache and DB; keep metadata for filtered-out
    // tracks so lowering thresholds doesn't require re-reading tags.
    let keep: std::collections::HashSet<String> = files
        .iter()
        .map(|(p, _)| p.to_string_lossy().into_owned())
        .collect();
    cache.retain(&keep);
    sort_tracks(&mut entries);
    let count = entries.len();
    // Reconcile "Recently Added": record added_at only on first sight, drop missing paths.
    let paths: Vec<String> = entries.iter().map(|t| t.path.clone()).collect();
    let now = crate::config::unix_now();
    zeo_db::later(move || zeo_db::reconcile_added(&paths, now));
    zeo_db::optimize();
    *store.tracks.write().unwrap() = Arc::new(entries);
    store.current.lock().unwrap().clear();
    store.scanning.store(false, Ordering::Release);
    count
}

/// Rebuild: discard tag cache and extracted covers, and re-read all tracks from disk.
pub(crate) fn rebuild(store: &LibraryStore) -> usize {
    if store.is_scanning() {
        return store.tracks().len();
    }
    MetaCache::global().clear();
    zeo_metadata::covers::clear_cache();
    scan(store)
}

/// Incrementally reconcile specific audio file paths (created, modified, or deleted)
/// into the current library index without walking or re-sorting unchanged directories.
pub(crate) fn reconcile_files(store: &LibraryStore, paths: &[PathBuf]) {
    use std::collections::{HashMap, HashSet};

    if paths.is_empty() || store.is_scanning() {
        return;
    }
    let config = store.config();
    let prev = store.tracks();
    let prev_by_path: HashMap<&str, &TrackEntry> =
        prev.iter().map(|t| (t.path.as_str(), t)).collect();

    let mut upserts: HashMap<String, TrackEntry> = HashMap::new();
    let mut removals: HashSet<String> = HashSet::new();
    let mut deleted: Vec<String> = Vec::new();
    let mut newly_added: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::with_capacity(paths.len());

    for path in paths {
        let key = path.to_string_lossy().into_owned();
        if !seen.insert(key.clone()) {
            continue;
        }
        match std::fs::metadata(path) {
            Ok(meta) if meta.is_file() => {
                if let Some(entry) = read_entry_with_meta(path, Some(meta), &config)
                    && passes(entry.duration, entry.size_bytes, &config)
                {
                    if let Some(old) = prev_by_path.get(key.as_str()) {
                        if old.stamp != entry.stamp && old.has_art {
                            zeo_metadata::covers::evict_with_stamp(path, old.stamp);
                        }
                    } else {
                        newly_added.push(key.clone());
                    }
                    upserts.insert(key, entry);
                } else {
                    if let Some(old) = prev_by_path.get(key.as_str())
                        && old.has_art
                    {
                        zeo_metadata::covers::evict_with_stamp(path, old.stamp);
                    }
                    removals.insert(key);
                }
            }
            _ => {
                if let Some(old) = prev_by_path.get(key.as_str())
                    && old.has_art
                {
                    zeo_metadata::covers::evict_with_stamp(path, old.stamp);
                }
                removals.insert(key.clone());
                deleted.push(key);
            }
        }
    }

    let index_changed = !upserts.is_empty() || prev.iter().any(|t| removals.contains(&t.path));
    if index_changed {
        let mut entries: Vec<TrackEntry> = prev
            .iter()
            .filter(|t| !removals.contains(&t.path) && !upserts.contains_key(&t.path))
            .cloned()
            .collect();
        entries.extend(upserts.into_values());
        sort_tracks(&mut entries);
        *store.tracks.write().unwrap() = Arc::new(entries);
    }

    if !deleted.is_empty() {
        MetaCache::global().remove_batch(&deleted);
        let db_deleted = deleted.clone();
        zeo_db::later(move || zeo_db::remove_meta_batch(&db_deleted));
    }
    if !newly_added.is_empty() || !deleted.is_empty() {
        let now = crate::config::unix_now();
        zeo_db::later(move || zeo_db::update_added(&newly_added, &deleted, now));
    }
}

/// Expand CUE sheets into virtual tracks (`<cue>#<track_num>`) and remove the
/// single-image audio files they replace. When multiple CUEs reference the same
/// audio file, claim it once (preferring same-stem CUE, then path order) to avoid
/// duplicate tracks.
fn apply_cue_sheets(files: &mut Vec<(PathBuf, Option<std::fs::Metadata>)>, mut cues: Vec<PathBuf>) {
    if cues.is_empty() {
        return;
    }
    cues.sort_unstable();
    cues.dedup();
    let mut sheets: Vec<(Vec<String>, Vec<PathBuf>, bool)> = cues
        .iter()
        .map(|cue| {
            let (tracks, audio) = zeo_metadata::cue::expand(cue);
            let named = audio
                .iter()
                .any(|a| a.file_stem().is_some_and(|s| Some(s) == cue.file_stem()));
            (tracks, audio, named)
        })
        .collect();
    sheets.sort_by_key(|(_, _, named)| !named);
    let mut claimed: std::collections::HashSet<PathBuf> = std::collections::HashSet::new();
    let mut virtuals: Vec<(PathBuf, Option<std::fs::Metadata>)> = Vec::new();
    for (tracks, audio, _) in sheets {
        if tracks.is_empty() || audio.iter().any(|a| claimed.contains(a)) {
            continue;
        }
        claimed.extend(audio);
        virtuals.extend(tracks.into_iter().map(|t| (PathBuf::from(t), None)));
    }
    if claimed.is_empty() {
        return;
    }
    files.retain(|(p, _)| !claimed.contains(p));
    files.extend(virtuals);
}

fn collect_audio_and_dirs(
    root: &Path,
    files: &mut Vec<(PathBuf, Option<std::fs::Metadata>)>,
    dirs: &mut Vec<String>,
    cues: &mut Vec<PathBuf>,
) {
    for entry in walkdir::WalkDir::new(root)
        .follow_links(false)
        .into_iter()
        .filter_map(|e| e.ok())
    {
        if entry.file_type().is_dir() {
            if entry.path() != root {
                dirs.push(entry.path().to_string_lossy().into_owned());
            }
            continue;
        }
        if !entry.file_type().is_file() {
            continue;
        }
        let ext = entry
            .path()
            .extension()
            .and_then(|e| e.to_str())
            .map(|e| e.to_ascii_lowercase());
        let Some(ext) = ext else {
            continue;
        };
        if AUDIO_EXTENSIONS.contains(&ext.as_str()) {
            let meta = entry.path().symlink_metadata().ok();
            files.push((entry.into_path(), meta));
        } else if ext == "cue" {
            cues.push(entry.into_path());
        }
    }
}

/// Only audio within duration/size thresholds enters the index (`0` = no filter).
fn passes(duration: f64, size_bytes: u64, config: &LibraryConfig) -> bool {
    duration >= f64::from(config.min_duration_secs)
        && size_bytes >= u64::from(config.min_size_kb) * 1024
}

/// Read one file's index entry; skip files whose tags/properties fail to read.
pub(crate) fn read_entry(path: &Path, config: &LibraryConfig) -> Option<TrackEntry> {
    let entry = MetaCache::global().entry(path).ok()?;
    Some(track_entry(
        path.to_string_lossy().into_owned(),
        &entry,
        config,
    ))
}

pub(crate) fn read_entry_with_meta(
    path: &Path,
    meta: Option<std::fs::Metadata>,
    config: &LibraryConfig,
) -> Option<TrackEntry> {
    let entry = MetaCache::global().entry_with_meta(path, meta).ok()?;
    Some(track_entry(
        path.to_string_lossy().into_owned(),
        &entry,
        config,
    ))
}

/// Cache entry -> index entry: `Arc` tags are shared with metadata cache without copying strings.
fn track_entry(path: String, entry: &CacheEntry, config: &LibraryConfig) -> TrackEntry {
    let meta = &entry.value;
    TrackEntry(Arc::new(TrackShared {
        provider: ProviderId::Local,
        file_name: Path::new(&path)
            .file_name()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_default(),
        path,
        album_artist: {
            let aa = meta.album_artist.trim();
            if aa.is_empty() {
                let art = meta.artist.trim();
                if art.is_empty() {
                    "Unknown Artist".to_owned()
                } else {
                    art.to_owned()
                }
            } else {
                aa.to_owned()
            }
        },
        genres: split_genres(&meta.genres, &config.genre_separators),
        artists: split_artists(&meta.artist, &config.artist_separators),
        size_bytes: entry.size,
        modified: entry.modified,
        stamp: entry.stamp,
        meta: meta.clone(),
    }))
}

/// Default index sort order: artist, album, disc, track, title.
pub(crate) fn sort_tracks(entries: &mut [TrackEntry]) {
    entries.sort_by(|a, b| {
        a.display_artist()
            .cmp(b.display_artist())
            .then_with(|| a.display_album().cmp(b.display_album()))
            .then_with(|| a.disk.cmp(&b.disk))
            .then_with(|| a.track.cmp(&b.track))
            .then_with(|| a.display_title().cmp(b.display_title()))
    });
}

/// Move `path` to OS trash, or delete permanently when `permanent` is true.
/// Runs on the caller's worker thread (trash APIs can be slow).
pub fn delete_file(path: &Path, permanent: bool) -> std::io::Result<()> {
    if permanent {
        std::fs::remove_file(path)
    } else {
        trash_one(path)
    }
}

/// Move directory (and all contents) to OS trash, or delete permanently when
/// `permanent` is true. Runs on the caller's worker thread.
pub fn delete_dir(path: &Path, permanent: bool) -> std::io::Result<()> {
    if permanent {
        std::fs::remove_dir_all(path)
    } else {
        trash_one(path)
    }
}

/// Trash one item on macOS using `NSFileManager.trashItemAtURL`, avoiding
/// `trash`'s default osascript/Finder path (requires Accessibility permission,
/// spawns a subprocess, plays sound). Trade-off: Finder "Put Back" is unavailable
/// on some systems.
#[cfg(target_os = "macos")]
fn trash_one(path: &Path) -> std::io::Result<()> {
    use trash::macos::{DeleteMethod, TrashContextExtMacos};
    let mut ctx = trash::TrashContext::new();
    ctx.set_delete_method(DeleteMethod::NsFileManager);
    ctx.delete(path)
        .map_err(|e| std::io::Error::other(e.to_string()))
}

/// Trash one item (Windows): `trash` uses native `IFileOperation` by default.
#[cfg(not(target_os = "macos"))]
fn trash_one(path: &Path) -> std::io::Result<()> {
    trash::delete(path).map_err(|e| std::io::Error::other(e.to_string()))
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::config::LibraryConfig;

    #[test]
    fn filter_thresholds() {
        let cfg = LibraryConfig::default(); // 10s / 100 KB
        assert!(passes(30.0, 500_000, &cfg));
        assert!(
            !passes(5.0, 500_000, &cfg),
            "shorter than duration threshold"
        );
        assert!(!passes(30.0, 50_000, &cfg), "smaller than size threshold");
        assert!(!passes(5.0, 50_000, &cfg));
        assert!(passes(10.0, 100 * 1024, &cfg), "exact threshold passes");
        let mut open = cfg;
        open.min_duration_secs = 0;
        open.min_size_kb = 0;
        assert!(passes(0.1, 1, &open), "0 threshold allows all");
    }

    #[test]
    fn cue_sheets_replace_images() {
        let dir = std::env::temp_dir().join(format!("zeo-cue-scan-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        for name in ["Album.flac", "Single.mp3", "One.flac"] {
            std::fs::write(dir.join(name), b"x").unwrap();
        }
        let two = "FILE \"Album.flac\" WAVE\nTRACK 01 AUDIO\nINDEX 01 00:00:00\n\
TRACK 02 AUDIO\nINDEX 01 01:00:00\n";
        std::fs::write(dir.join("Album.cue"), two).unwrap();
        // Second CUE referencing the same image is not indexed twice.
        std::fs::write(dir.join("Album (copy).cue"), two).unwrap();
        // Single-track CUE is not expanded; audio file is indexed normally.
        std::fs::write(
            dir.join("One.cue"),
            "FILE \"One.flac\" WAVE\nTRACK 01 AUDIO\nINDEX 01 00:00:00\n",
        )
        .unwrap();
        let mut files = Vec::new();
        let mut cues = Vec::new();
        collect_audio_and_dirs(&dir, &mut files, &mut Vec::new(), &mut cues);
        assert_eq!(cues.len(), 3);
        apply_cue_sheets(&mut files, cues);
        let mut names: Vec<String> = files
            .iter()
            .map(|(p, _)| p.file_name().unwrap().to_string_lossy().into_owned())
            .collect();
        names.sort();
        assert_eq!(
            names,
            ["Album.cue#1", "Album.cue#2", "One.flac", "Single.mp3"]
        );
        let _ = std::fs::remove_dir_all(&dir);
    }
}

#[cfg(test)]
mod real_library {
    use crate::config::library_store;

    /// `cargo test -- --ignored scan_reports_progress`: verify progress updates against real ~/Music.
    #[test]
    #[ignore = "reads the real ~/Music library"]
    fn scan_reports_progress() {
        let music = dirs::audio_dir().expect("~/Music");
        // SAFETY(test): only this test reads/writes this env var.
        unsafe { std::env::set_var("ZEO_PLAYER_DATA_DIR", "/tmp/zeo-player-test-data-progress") };
        let _ = std::fs::remove_dir_all("/tmp/zeo-player-test-data-progress");
        let store = library_store();
        store.add_root(&music.to_string_lossy()).unwrap();
        let worker = std::thread::spawn(|| library_store().scan());
        let mut seen = Vec::new();
        while !worker.is_finished() {
            let p = store.progress();
            if p.scanning && p.total > 0 {
                seen.push(p.done);
            }
            std::thread::sleep(std::time::Duration::from_millis(2));
        }
        let count = worker.join().unwrap();
        let p = store.progress();
        assert!(
            !p.scanning && p.done == p.total && p.total >= count,
            "{p:?} count={count}"
        );
        assert!(
            seen.windows(2).all(|w| w[0] <= w[1]) && seen.len() >= 2,
            "progress advances monotonically: {} samples",
            seen.len()
        );
        let started = std::time::Instant::now();
        assert_eq!(
            store.rebuild(),
            count,
            "track count unchanged after rebuild"
        );
        eprintln!(
            "{count} tracks, {} progress samples, first {:?} last {:?}, rebuild {:?}",
            seen.len(),
            seen.first(),
            seen.last(),
            started.elapsed()
        );
        store.set_separators(&["/".into()]);
        assert_eq!(store.config().genre_separators, vec!["/"]);
    }
}
