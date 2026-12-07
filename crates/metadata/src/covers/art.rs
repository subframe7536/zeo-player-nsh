use std::path::Path;
use std::sync::{Arc, Mutex, OnceLock};

use super::{CoverSrc, LARGE, cache_key, cover_source};

/// Fullscreen large cover `data:` URI for `path`: reads original image into memory, resizes within
/// [`LARGE`] px, JPEG-encodes and base64-encodes without writing to disk — only reads metadata live
/// when fullscreen page is shown or queue tail preloads; cached in a small LRU (a few tracks near
/// playback position), with decoded copy managed by NSH image cache (which has its own LRU cap).
/// Shared via `Arc`: snapshots and UI signals clone only refcount (polling every 100ms would
/// otherwise clone MBs/s of String).
pub fn artwork_uri(path: &Path) -> Option<Arc<str>> {
    let key = cache_key(path)?;
    let name = path.to_string_lossy().into_owned();
    {
        let mut cache = art_cache().lock().unwrap();
        if let Some(pos) = cache.iter().position(|(p, k, _)| p == &name && *k == key) {
            let entry = cache.remove(pos);
            let uri = entry.2.clone();
            cache.push(entry);
            return Some(uri);
        }
    }
    let uri: Arc<str> = art_data_uri(path)?.into();
    let mut cache = art_cache().lock().unwrap();
    cache.retain(|(p, _, _)| p != &name);
    cache.push((name, key, uri.clone()));
    while cache.len() > ART_CAP {
        cache.remove(0);
    }
    Some(uri)
}

/// Fullscreen large cover for `path` if already in memory (LRU hit only): called synchronously
/// by the engine on track switch so hot covers enter the snapshot immediately without flashing
/// a placeholder; generation goes through [`artwork_uri`] (worker thread).
pub fn cached_artwork(path: &Path) -> Option<Arc<str>> {
    let key = cache_key(path)?;
    let name = path.to_string_lossy();
    let mut cache = art_cache().lock().unwrap();
    let pos = cache
        .iter()
        .position(|(p, k, _)| p == name.as_ref() && *k == key)?;
    let entry = cache.remove(pos);
    let uri = entry.2.clone();
    cache.push(entry);
    Some(uri)
}

/// Small cache for large cover URIs: keeps only a few tracks near playback position (current track
/// + queue tail preload, same scale as lyrics cache); each entry is a ~150 KB base64 string shared
/// between snapshots and signals.
const ART_CAP: usize = 8;
type ArtCache = Mutex<Vec<(String, u64, Arc<str>)>>;

fn art_cache() -> &'static ArtCache {
    static CACHE: OnceLock<ArtCache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(Vec::new()))
}

/// Clear large-image LRU (called when hiding to tray): the current track's `Arc` is still held by
/// the `NowPlaying` signal unaffected, only releasing queue-tail preloads; rebuilt on demand when shown.
pub fn clear_artwork() {
    art_cache().lock().unwrap().clear();
}

pub(crate) fn has_cached_artwork(path: &Path, key: u64) -> bool {
    let name = path.to_string_lossy();
    let cache = art_cache().lock().unwrap();
    cache
        .iter()
        .any(|(p, k, _)| p == name.as_ref() && *k == key)
}

pub(crate) fn cache_artwork_from_src(path: &Path, key: u64, src: CoverSrc) {
    let Some(uri) = art_data_uri_from_src(src) else {
        return;
    };
    let name = path.to_string_lossy().into_owned();
    let uri: Arc<str> = uri.into();
    let mut cache = art_cache().lock().unwrap();
    cache.retain(|(p, _, _)| p != &name);
    cache.push((name, key, uri));
    while cache.len() > ART_CAP {
        cache.remove(0);
    }
}

/// Read cover source -> resize to [`LARGE`] -> JPEG data URI (unrecognized formats pass raw bytes
/// straight into the URI for OS decoding, matching the `Raw` branch of `cover_file`).
fn art_data_uri(path: &Path) -> Option<String> {
    art_data_uri_from_src(cover_source(path)?)
}

fn art_data_uri_from_src(src: CoverSrc) -> Option<String> {
    match src {
        CoverSrc::Img(img) => {
            let img = if img.width() > LARGE || img.height() > LARGE {
                img.resize(LARGE, LARGE, image::imageops::FilterType::Triangle)
            } else {
                img
            };
            let rgb = image::DynamicImage::ImageRgb8(img.to_rgb8());
            let mut bytes = std::io::Cursor::new(Vec::new());
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut bytes, 85)
                .encode_image(&rgb)
                .ok()?;
            Some(format!(
                "data:image/jpeg;base64,{}",
                base64(&bytes.into_inner())
            ))
        }
        CoverSrc::Raw(bytes, mime) => {
            let mime = mime.unwrap_or_else(|| "image/jpeg".to_owned());
            Some(format!("data:{mime};base64,{}", base64(&bytes)))
        }
    }
}

/// RFC 4648 base64 (for data URIs; tiny self-contained implementation to avoid adding a dependency).
fn base64(bytes: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(bytes.len().div_ceil(3) * 4);
    for chunk in bytes.chunks(3) {
        let (a, b, c) = (
            chunk[0],
            *chunk.get(1).unwrap_or(&0),
            *chunk.get(2).unwrap_or(&0),
        );
        let n = (u32::from(a) << 16) | (u32::from(b) << 8) | u32::from(c);
        out.push(TABLE[(n >> 18) as usize & 63] as char);
        out.push(TABLE[(n >> 12) as usize & 63] as char);
        out.push(if chunk.len() > 1 {
            TABLE[(n >> 6) as usize & 63] as char
        } else {
            '='
        });
        out.push(if chunk.len() > 2 {
            TABLE[n as usize & 63] as char
        } else {
            '='
        });
    }
    out
}
