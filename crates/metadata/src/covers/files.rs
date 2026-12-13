use std::fs;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::{cache_dir, find_sidecar, fnv};
use crate::MetaCache;

// Serialize extraction across the player, the editor and the UI workers without
// retaining a lock per track. Cache-only reads never wait for extraction.
static LOCKS: [Mutex<()>; 128] = [const { Mutex::new(()) }; 128];

struct Embedded {
    dir: PathBuf,
    lock: &'static Mutex<()>,
}

impl Embedded {
    fn new(path: &Path) -> Self {
        let id = fnv(path.to_string_lossy().as_bytes());
        Self {
            dir: cache_dir().join(format!("{id:016x}")),
            lock: &LOCKS[id as usize % LOCKS.len()],
        }
    }

    fn cached(&self, stamp: u64) -> Option<PathBuf> {
        let stem = format!("{stamp:016x}");
        fs::read_dir(&self.dir)
            .ok()?
            .flatten()
            .map(|e| e.path())
            .find(|p| p.file_stem() == Some(stem.as_ref()) && p.is_file())
    }

    // The versioned name also invalidates the renderer's path-based image cache.
    fn write(&self, stamp: u64, bytes: &[u8]) -> Option<PathBuf> {
        let ext = image::guess_format(bytes)
            .ok()
            .and_then(|f| f.extensions_str().first().copied())
            .unwrap_or("img");
        fs::create_dir_all(&self.dir).ok()?;
        let out = self.dir.join(format!("{stamp:016x}.{ext}"));
        let tmp = self.dir.join(".writing");
        if fs::write(&tmp, bytes)
            .and_then(|_| fs::rename(&tmp, &out))
            .is_err()
        {
            let _ = fs::remove_file(tmp);
            return None;
        }
        if let Ok(entries) = fs::read_dir(&self.dir) {
            for entry in entries.flatten() {
                if entry.path() != out {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
        Some(out)
    }
}

/// Drop only the extracted image, never a user's sidecar.
pub fn evict(path: &Path) {
    let resolved = crate::cue::resolve(path);
    let cache = Embedded::new(resolved.as_ref().map_or(path, |r| &r.audio));
    let _guard = cache.lock.lock().unwrap();
    let _ = fs::remove_dir_all(cache.dir);
}

/// The tag editor and playback share the exact bytes from the audio file.
pub fn embedded_cover_file(path: &Path) -> Option<PathBuf> {
    // All virtual tracks from a single CUE image read the same physical file.
    let resolved = crate::cue::resolve(path);
    let audio = resolved.as_ref().map_or(path, |r| r.audio.as_path());
    let cache = Embedded::new(audio);
    let _guard = cache.lock.lock().unwrap();
    let (stamp, _) = crate::cue::stamp(audio)?;
    if let Some(hit) = cache.cached(stamp) {
        return Some(hit);
    }
    if !MetaCache::global().get(path).ok()?.has_art {
        let _ = fs::remove_dir_all(cache.dir);
        return None;
    }
    let (bytes, _) = crate::read_artwork(audio)?;
    if bytes.is_empty() || crate::cue::stamp(audio)?.0 != stamp {
        return None;
    }
    cache.write(stamp, &bytes)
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
    Embedded::new(audio).cached(crate::cue::stamp(audio)?.0)
}
