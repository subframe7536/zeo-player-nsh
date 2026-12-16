use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, SystemTime};

use super::{cache_dir, cover_hash, find_sidecar, fnv};
use crate::MetaCache;

// Serialize extraction across the player, the editor and the UI workers without
// retaining a lock per track. Cache-only reads never wait for extraction.
static LOCKS: [Mutex<()>; 128] = [const { Mutex::new(()) }; 128];

const CACHE_EXTS: &[&str] = &["jpg", "png", "webp", "gif", "bmp", "img"];

struct Embedded {
    dir: PathBuf,
    stem: String,
    lock: &'static Mutex<()>,
}

impl Embedded {
    fn new(audio: &Path, stamp: u64) -> Self {
        let id = fnv(audio.to_string_lossy().as_bytes());
        let hash = cover_hash(id, stamp);
        Self {
            dir: cache_dir(),
            stem: format!("{hash:016x}"),
            lock: &LOCKS[hash as usize % LOCKS.len()],
        }
    }

    fn cached(&self) -> Option<PathBuf> {
        CACHE_EXTS
            .iter()
            .map(|ext| self.dir.join(format!("{}.{ext}", self.stem)))
            .find(|p| p.is_file())
    }

    // The versioned name also invalidates the renderer's path-based image cache.
    fn write(&self, bytes: &[u8]) -> Option<PathBuf> {
        let ext = image::guess_format(bytes)
            .ok()
            .and_then(|f| f.extensions_str().first().copied())
            .filter(|e| CACHE_EXTS.contains(e))
            .unwrap_or("img");
        fs::create_dir_all(&self.dir).ok()?;
        let out = self.dir.join(format!("{}.{ext}", self.stem));
        let tmp = self.dir.join(format!(".writing-{}", self.stem));
        if fs::write(&tmp, bytes)
            .and_then(|_| fs::rename(&tmp, &out))
            .is_err()
        {
            let _ = fs::remove_file(tmp);
            return None;
        }
        Some(out)
    }

    fn remove(&self) {
        for ext in CACHE_EXTS {
            let path = self.dir.join(format!("{}.{ext}", self.stem));
            if path.is_file() {
                let _ = fs::remove_file(path);
            }
        }
    }
}

pub(super) fn parse_flat_cover(name: &str) -> Option<u64> {
    let (hash_hex, ext) = name.split_once('.')?;
    if hash_hex.len() != 16 || ext.is_empty() {
        return None;
    }
    u64::from_str_radix(hash_hex, 16).ok()
}

/// Drop only the extracted image, never a user's sidecar.
pub fn evict(path: &Path) {
    let resolved = crate::cue::resolve(path);
    let audio = resolved.as_ref().map_or(path, |r| r.audio.as_path());
    let Some((stamp, _)) = crate::cue::stamp(audio) else {
        return;
    };
    let cache = Embedded::new(audio, stamp);
    let _guard = cache.lock.lock().unwrap();
    cache.remove();
}

/// Drop the extracted image for a known `(path, stamp)` (e.g. after move/delete when `path` can no longer be `stat`ed).
pub fn evict_with_stamp(path: &Path, stamp: u64) {
    let cache = Embedded::new(path, stamp);
    let _guard = cache.lock.lock().unwrap();
    cache.remove();
}

/// Batch-evict extracted covers for `paths`.
pub fn evict_many<'a>(paths: impl IntoIterator<Item = &'a Path>) {
    for p in paths {
        evict(p);
    }
}

/// Remove orphaned or stale extracted cover files whose hash is not in `valid`.
pub fn prune(valid: &HashSet<u64>) {
    prune_in(&cache_dir(), valid);
}

pub(crate) fn prune_in(dir: &Path, valid: &HashSet<u64>) {
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let now = SystemTime::now();
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        if name_str.starts_with(".writing-") {
            if let Ok(meta) = entry.metadata()
                && let Ok(modified) = meta.modified()
                && now
                    .duration_since(modified)
                    .is_ok_and(|age| age >= Duration::from_secs(3600))
            {
                let _ = fs::remove_file(entry.path());
            }
            continue;
        }
        let Some(hash) = parse_flat_cover(name_str) else {
            continue;
        };
        if !valid.contains(&hash) {
            let _guard = LOCKS[hash as usize % LOCKS.len()].lock().unwrap();
            let _ = fs::remove_file(entry.path());
        }
    }
}

/// The tag editor and playback share the exact bytes from the audio file.
pub fn embedded_cover_file(path: &Path) -> Option<PathBuf> {
    // All virtual tracks from a single CUE image read the same physical file.
    let resolved = crate::cue::resolve(path);
    let audio = resolved.as_ref().map_or(path, |r| r.audio.as_path());
    let (stamp, _) = crate::cue::stamp(audio)?;
    let cache = Embedded::new(audio, stamp);
    let _guard = cache.lock.lock().unwrap();
    if let Some(hit) = cache.cached() {
        return Some(hit);
    }
    if !MetaCache::global().get(path).ok()?.has_art {
        cache.remove();
        return None;
    }
    let (bytes, _) = crate::read_artwork(audio)?;
    if bytes.is_empty() || crate::cue::stamp(audio)?.0 != stamp {
        return None;
    }
    cache.write(&bytes)
}

fn local(path: &Path) -> Option<PathBuf> {
    let file = find_sidecar(path)?;
    // Reject invalid sidecars without decoding an entire high-resolution image.
    image::image_dimensions(&file).ok()?;
    Some(file)
}

pub(super) fn resolve(path: &Path, prefer_local: bool) -> Option<PathBuf> {
    if prefer_local {
        local(path).or_else(|| embedded_cover_file(path))
    } else {
        embedded_cover_file(path).or_else(|| local(path))
    }
}

/// Resolve source preference on each request. Only embedded bytes need caching;
/// a sidecar is already an original file and may appear or disappear at any time.
pub fn cover_file(path: &Path) -> Option<PathBuf> {
    resolve(path, zeo_types::prefs::prefer_local_covers())
}

/// Playback fast path: never read tags, validate images or wait for a worker.
pub fn cached_cover(path: &Path) -> Option<PathBuf> {
    if zeo_types::prefs::prefer_local_covers() && find_sidecar(path).is_some() {
        return None;
    }
    let resolved = crate::cue::resolve(path);
    let audio = resolved.as_ref().map_or(path, |r| r.audio.as_path());
    let (stamp, _) = crate::cue::stamp(audio)?;
    Embedded::new(audio, stamp).cached()
}
