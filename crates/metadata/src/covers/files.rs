use std::path::{Path, PathBuf};

use crate::MetaCache;

use super::{BACKDROP, LARGE, THUMB, TINY, cache_dir, find_sidecar, fnv};
use super::{ensure_hue, palette_hue, store_hue};

/// Cached list cover `(side, file)` for `path` (checks files only, does not generate):
/// at most one per audio file; either size may match, returning the larger one.
pub fn cached_list(path: &Path) -> Option<(u32, PathBuf)> {
    let key = cache_key(path)?;
    let dir = cache_dir();
    [THUMB, TINY]
        .iter()
        .map(|s| (*s, dir.join(format!("{key:016x}-{s}.jpg"))))
        .find(|(_, f)| f.is_file())
}

/// Evict generated covers of all sizes for `path` (called on record/file deletion): cache key
/// requires `path`'s fingerprint, which cannot be computed once the file is gone — call before deleting.
pub fn evict(path: &Path) {
    let Some(key) = cache_key(path) else {
        return;
    };
    let dir = cache_dir();
    for name in [
        format!("{key:016x}-{TINY}.jpg"),
        format!("{key:016x}-{THUMB}.jpg"),
        format!("{key:016x}-{LARGE}.jpg"),
        format!("{key:016x}-bg{BACKDROP}.jpg"),
    ] {
        let _ = std::fs::remove_file(dir.join(name));
    }
}

/// Delete list cover files smaller than `keep` (called after `drain_covers` upgrades signal to a
/// larger file): at most one cached cover per audio file, so clean up old small images after upgrade.
pub fn prune_smaller(path: &Path, keep: u32) {
    if keep <= TINY {
        return;
    }
    let Some(key) = cache_key(path) else {
        return;
    };
    prune_smaller_keyed(key, keep);
}

pub(crate) fn prune_smaller_keyed(key: u64, keep: u32) {
    if keep <= TINY {
        return;
    }
    let dir = cache_dir();
    for side in [TINY, THUMB] {
        if side < keep {
            let _ = std::fs::remove_file(dir.join(format!("{key:016x}-{side}.jpg")));
        }
    }
}

/// List cover file path for `path` (generates at [`TINY`] if absent): used by the engine for
/// fullscreen backdrop and OS media sessions — backdrop is stretched across the window, so 96px suffices.
pub fn list_cover_pub(path: &Path) -> Option<String> {
    list_cover(path, TINY).map(|(_, f)| f.to_string_lossy().into_owned())
}

/// List cover `(side, file)` for `path`: reuses existing file >= `side` (at most one cached cover
/// per audio file), otherwise generates at `side`. `THUMB` is always recomputed from cover source
/// since upscaling small thumbnails loses quality.
pub(crate) fn list_cover(path: &Path, side: u32) -> Option<(u32, PathBuf)> {
    let key = cache_key(path)?;
    let dir = cache_dir();
    for s in [TINY, THUMB] {
        if s >= side {
            let f = dir.join(format!("{key:016x}-{s}.jpg"));
            if f.is_file() {
                // Already exists but hue not computed (legacy DB / gray cover): compute and write to DB.
                ensure_hue(path, &f);
                return Some((s, f));
            }
        }
    }
    let out = cover_file_keyed(path, key, side, cover_source, true)?;
    if side > TINY {
        prune_smaller_keyed(key, side);
    }
    Some((side, out))
}

pub(crate) fn cache_key(path: &Path) -> Option<u64> {
    let (stamp, _) = crate::cue::stamp(path)?;
    // Local cover participates in fingerprint: invalidate cached covers when a same-name image
    // appears/changes/is deleted, or when the "prefer local" toggle changes.
    let side_stamp = find_sidecar(path)
        .and_then(|p| std::fs::metadata(&p).ok())
        .map_or(0, |m| crate::file_stamp(&m));
    let prefer = zeo_types::prefs::prefer_local_covers() as u64;
    Some(fnv(format!(
        "{}|{}|{}|{}",
        path.display(),
        stamp,
        side_stamp,
        prefer
    )
    .as_bytes()))
}

/// Cover source: decoded image (local image or decoded embedded cover) or embedded raw bytes
/// (written out as-is for OS decoding if image crate fails, preserving legacy behavior).
pub(crate) enum CoverSrc {
    Img(image::DynamicImage),
    Raw(Vec<u8>, Option<String>),
}

/// Cover source for `path` ordered by "prefer local same-name image"; falls back to the other
/// if preferred fails, or `None` if neither exists. `prefer` is parameterized for tests; runtime
/// uses [`cover_source`].
pub(crate) fn cover_source_for(path: &Path, prefer: bool) -> Option<CoverSrc> {
    let mut local = || {
        find_sidecar(path)
            .and_then(|p| image::open(p).ok())
            .map(CoverSrc::Img)
    };
    if prefer {
        local().or_else(|| embedded_source(path))
    } else {
        embedded_source(path).or_else(&mut local)
    }
}

/// Embedded cover only (`None` directly without decoding if `MetaCache` recorded `has_art == false`).
pub(crate) fn embedded_source(path: &Path) -> Option<CoverSrc> {
    MetaCache::global().get(path).ok()?.has_art.then_some(())?;
    let (bytes, mime) = crate::read_artwork(path)?;
    Some(match image::load_from_memory(&bytes) {
        Ok(img) => CoverSrc::Img(img),
        Err(_) => CoverSrc::Raw(bytes, mime),
    })
}

pub(crate) fn cover_source(path: &Path) -> Option<CoverSrc> {
    cover_source_for(path, zeo_types::prefs::prefer_local_covers())
}

/// Decode cover image (for color extraction; retries decoding `Raw` bytes).
pub(crate) fn decode_cover(path: &Path) -> Option<image::DynamicImage> {
    match cover_source(path)? {
        CoverSrc::Img(img) => Some(img),
        CoverSrc::Raw(bytes, _) => image::load_from_memory(&bytes).ok(),
    }
}

/// Resize cover of `path` within `side` px and save as JPEG (returns directly if cached).
#[cfg(test)]
pub(crate) fn cover_file(path: &Path, side: u32) -> Option<PathBuf> {
    cover_file_keyed(path, cache_key(path)?, side, cover_source, true)
}

/// Thumbnail of embedded cover only (for "Edit Metadata" -> "Embedded Tag" target preview):
/// effective cover may resolve to a same-name local image under "prefer local", while the embedded
/// target must preview the embedded image itself. Key mixes in `emb` to stay distinct from
/// preference-resolved cached covers; does not record hue (hue follows the effective cover source).
pub fn embedded_cover_file(path: &Path, side: u32) -> Option<PathBuf> {
    cover_file_keyed(path, embedded_key(path)?, side, embedded_source, false)
}

/// Cache key for `embedded_cover_file`: tracks audio content fingerprint only — sidecar
/// appearance/changes should not invalidate the embedded thumbnail.
pub(crate) fn embedded_key(path: &Path) -> Option<u64> {
    let (stamp, _) = crate::cue::stamp(path)?;
    Some(fnv(format!("{}|{}|emb", path.display(), stamp).as_bytes()))
}

pub(crate) fn cover_file_keyed(
    path: &Path,
    key: u64,
    side: u32,
    src: impl FnOnce(&Path) -> Option<CoverSrc>,
    record_hue: bool,
) -> Option<PathBuf> {
    let dir = cache_dir();
    let out = dir.join(format!("{key:016x}-{side}.jpg"));
    if out.is_file() {
        if record_hue {
            // Thumbnail exists but hue not computed (legacy DB / gray cover): compute and write to DB.
            ensure_hue(path, &out);
        }
        return Some(out);
    }
    let src = src(path)?;
    std::fs::create_dir_all(&dir).ok()?;
    let tmp = out.with_extension("tmp");
    match src {
        CoverSrc::Img(img) => {
            // Resize to target size before color extraction to avoid resizing 2000px+ originals twice.
            let img = if img.width() > side || img.height() > side {
                img.resize(side, side, image::imageops::FilterType::Triangle)
            } else {
                img
            };
            if record_hue && MetaCache::global().art_hue(path).is_none() {
                store_hue(path, palette_hue(&img));
            }
            let rgb = image::DynamicImage::ImageRgb8(img.to_rgb8());
            let file = std::fs::File::create(&tmp).ok()?;
            let mut writer = std::io::BufWriter::new(file);
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, 85)
                .encode_image(&rgb)
                .ok()?;
        }
        // Undecodable format: write raw bytes as-is for OS decoding.
        CoverSrc::Raw(bytes, _) => std::fs::write(&tmp, &bytes).ok()?,
    }
    std::fs::rename(&tmp, &out).ok()?;
    Some(out)
}

/// Queue-tail preload: generate both `TINY` list thumbnail and `LARGE` fullscreen cover URI
/// from a single decode to avoid decoding twice.
pub(crate) fn warm_cover(path: &Path) -> Option<(u32, PathBuf)> {
    let key = cache_key(path)?;
    let dir = cache_dir();
    let existing = [TINY, THUMB].into_iter().find_map(|s| {
        let f = dir.join(format!("{key:016x}-{s}.jpg"));
        f.is_file().then_some((s, f))
    });
    let has_art = super::has_cached_artwork(path, key);
    if let Some((s, f)) = existing {
        ensure_hue(path, &f);
        if !has_art {
            super::artwork_uri(path);
        }
        return Some((s, f));
    }
    let src = cover_source(path)?;
    let out = dir.join(format!("{key:016x}-{TINY}.jpg"));
    std::fs::create_dir_all(&dir).ok()?;
    let tmp = out.with_extension("tmp");
    match src {
        CoverSrc::Img(img) => {
            let thumb = if img.width() > TINY || img.height() > TINY {
                img.resize(TINY, TINY, image::imageops::FilterType::Triangle)
            } else {
                img.clone()
            };
            if MetaCache::global().art_hue(path).is_none() {
                store_hue(path, palette_hue(&thumb));
            }
            let rgb = image::DynamicImage::ImageRgb8(thumb.to_rgb8());
            let file = std::fs::File::create(&tmp).ok()?;
            let mut writer = std::io::BufWriter::new(file);
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut writer, 85)
                .encode_image(&rgb)
                .ok()?;
            std::fs::rename(&tmp, &out).ok()?;
            if !has_art {
                super::cache_artwork_from_src(path, key, CoverSrc::Img(img));
            }
        }
        CoverSrc::Raw(bytes, mime) => {
            std::fs::write(&tmp, &bytes).ok()?;
            std::fs::rename(&tmp, &out).ok()?;
            if !has_art {
                super::cache_artwork_from_src(path, key, CoverSrc::Raw(bytes, mime));
            }
        }
    }
    Some((TINY, out))
}
