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

/// One-time migration: collapse legacy `<id>/<stamp>.<ext>` subdirectories into single-layer
/// `<hash>.<ext>`, and drop all legacy thumbnails and marker files. Gated by DB schema migration (`user_version < 2`).
pub fn migrate_cache() {
    migrate_cache_in(&cache_dir());
}

fn parse_hex16(s: &str) -> Option<u64> {
    if s.len() != 16 {
        return None;
    }
    u64::from_str_radix(s, 16).ok()
}

pub(crate) fn migrate_cache_in(dir: &Path) {
    if !dir.is_dir() {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let Some(name_str) = name.to_str() else {
            continue;
        };
        let path = entry.path();
        if entry.file_type().is_ok_and(|t| t.is_dir()) {
            if let Some(id) = parse_hex16(name_str)
                && let Ok(sub_entries) = fs::read_dir(&path)
            {
                for sub in sub_entries.flatten() {
                    let sub_name = sub.file_name();
                    let Some(sub_str) = sub_name.to_str() else {
                        continue;
                    };
                    if sub_str.starts_with('.') || !sub.file_type().is_ok_and(|t| t.is_file()) {
                        continue;
                    }
                    if let Some((stamp_hex, ext)) = sub_str.split_once('.')
                        && let Some(stamp) = parse_hex16(stamp_hex)
                        && !ext.is_empty()
                    {
                        let dest = dir.join(format!("{:016x}.{ext}", cover_hash(id, stamp)));
                        if !dest.exists() {
                            let _ = fs::rename(sub.path(), dest);
                        }
                    }
                }
            }
            let _ = fs::remove_dir_all(path);
            continue;
        }
        if name_str.starts_with(".writing-") || files::parse_flat_cover(name_str).is_some() {
            continue;
        }
        let _ = fs::remove_file(path);
    }
}

/// Delete all extracted images (library rebuild).
pub fn clear_cache() {
    let _ = std::fs::remove_dir_all(cache_dir());
}

/// Continue FNV-1a from an existing hash state.
pub(crate) fn fnv_with(h: u64, bytes: &[u8]) -> u64 {
    bytes.iter().fold(h, |acc, b| {
        (acc ^ *b as u64).wrapping_mul(0x0000_0100_0000_01b3)
    })
}

/// FNV-1a (stable filenames across versions).
pub(crate) fn fnv(bytes: &[u8]) -> u64 {
    fnv_with(0xcbf2_9ce4_8422_2325, bytes)
}

/// Single-layer cache key combining path hash `id` and file fingerprint `stamp`.
pub(crate) fn cover_hash(id: u64, stamp: u64) -> u64 {
    fnv_with(id, &stamp.to_le_bytes())
}
