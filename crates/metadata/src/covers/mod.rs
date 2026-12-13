//! Original cover files shared by all display sizes.

mod files;
mod hue;
mod pool;
#[cfg(test)]
mod tests;

pub use files::*;
pub use hue::*;
pub use pool::*;

use std::fs;
use std::path::{Path, PathBuf};

/// Local sidecar cover: `<stem>.jpg/jpeg/png/webp` in same directory (checks both lower/upper extensions).
const SIDE_EXTS: [&str; 8] = ["jpg", "jpeg", "png", "webp", "JPG", "JPEG", "PNG", "WEBP"];

/// Local same-name image file for `path` (checks filename only, no decoding; short-circuits on first hit).
pub fn find_sidecar(path: &Path) -> Option<PathBuf> {
    let stem = path.file_stem()?.to_string_lossy();
    let dir = path.parent()?;
    // Default case-insensitive filesystems on macOS / Windows don't need duplicate uppercase probes.
    let exts: &[&str] = if cfg!(any(target_os = "macos", target_os = "windows")) {
        &SIDE_EXTS[..4]
    } else {
        &SIDE_EXTS
    };
    for ext in exts {
        let candidate = dir.join(format!("{stem}.{ext}"));
        if candidate.is_file() {
            return Some(candidate);
        }
    }
    None
}

/// All same-name image files for `path`. `find_sidecar` only returns the first in read order;
/// when writing a sidecar, old extensions must be removed so an older image doesn't shadow the new one.
/// On case-insensitive filesystems (macOS / Windows default), `sine.png` and `sine.PNG` are the same
/// file (`is_file` hits both), so deduplicate by canonical path to avoid deleting/finding aliases twice.
pub(crate) fn sidecar_files(path: &Path) -> Vec<PathBuf> {
    let Some(stem) = path.file_stem().map(|s| s.to_string_lossy()) else {
        return Vec::new();
    };
    let Some(dir) = path.parent() else {
        return Vec::new();
    };
    let mut seen = Vec::new();
    let mut out = Vec::new();
    for ext in SIDE_EXTS {
        let candidate = dir.join(format!("{stem}.{ext}"));
        if !candidate.is_file() {
            continue;
        }
        let canon = fs::canonicalize(&candidate).unwrap_or_else(|_| candidate.clone());
        if seen.contains(&canon) {
            continue;
        }
        seen.push(canon);
        out.push(candidate);
    }
    out
}

/// Embedded cover cache directory: `covers` under data dir (alongside `library.json` and `zeo-player.db`).
/// Overridable via `ZEO_PLAYER_CACHE_DIR` (for unit tests).
pub(crate) fn cache_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("ZEO_PLAYER_CACHE_DIR") {
        return PathBuf::from(dir).join("covers");
    }
    zeo_types::config::data_dir().join("covers")
}

/// One-time migration: only remove legacy, flat `<hash>-<size>.jpg` files.
pub fn remove_legacy_thumbnails() {
    let dir = cache_dir();
    let marker = dir.join(".originals");
    if marker.exists() || fs::create_dir_all(&dir).is_err() {
        return;
    }
    let Ok(entries) = fs::read_dir(&dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some((hash, suffix)) = name.to_str().and_then(|s| s.split_once('-')) else {
            continue;
        };
        if hash.len() == 16
            && hash.bytes().all(|b| b.is_ascii_hexdigit())
            && matches!(suffix, "96.jpg" | "400.jpg" | "720.jpg" | "bg64.jpg")
        {
            let _ = fs::remove_file(entry.path());
        }
    }
    let _ = fs::write(marker, []);
}

/// Delete all extracted images (library rebuild).
pub fn clear_cache() {
    let _ = std::fs::remove_dir_all(cache_dir());
}

/// FNV-1a (stable filenames across versions).
pub(crate) fn fnv(bytes: &[u8]) -> u64 {
    bytes.iter().fold(0xcbf2_9ce4_8422_2325, |h, b| {
        (h ^ *b as u64).wrapping_mul(0x0000_0100_0000_01b3)
    })
}
