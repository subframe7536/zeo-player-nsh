use std::path::Path;
use std::sync::{Mutex, OnceLock, mpsc};

use crate::MetaCache;

use super::decode_cover;

// --- Dominant color ----------------------------------------------------------

/// Completed `(track_path, dominant_hue)` broadcast by worker thread to subscribed UI instances.
pub type HueDone = (String, Option<(f32, f32)>);

fn hue_subs() -> &'static Mutex<Vec<mpsc::Sender<HueDone>>> {
    static SUBS: OnceLock<Mutex<Vec<mpsc::Sender<HueDone>>>> = OnceLock::new();
    SUBS.get_or_init(|| Mutex::new(Vec::new()))
}

/// Subscribe to completed `(track_path, dominant_hue)` updates (real-time "Follow Cover" accent).
pub fn subscribe_dominant() -> mpsc::Receiver<HueDone> {
    let (tx, rx) = mpsc::channel();
    hue_subs().lock().unwrap().push(tx);
    rx
}

/// Stored dominant cover color for `path` (synchronous UI read; stored in SQLite track row,
/// computed during scan without a separate in-memory cache layer).
pub fn art_hue(path: &Path) -> Option<(f32, f32)> {
    MetaCache::global().art_hue(path)
}

/// Compute dominant color when missing in DB (covers worker thread; every track with artwork
/// passes through here during scan so `art_hue` is populated in DB). Prefers the already-cached
/// `cached` thumbnail (small JPEG, saves a lofty + full-image decode), falling back to decoding
/// from cover source (same priority order as [`cover_source`]: local sidecar <-> embedded) only
/// if it fails to open. A gray thumbnail (`palette_hue` is `None`) does not fall back — it is
/// scaled from the cover source so the original has no hue either, and falling back would waste
/// a full-size decode (tens of MBs of temporary buffer for large embedded art).
pub(crate) fn ensure_hue(path: &Path, cached: &Path) {
    if MetaCache::global().art_hue(path).is_some() {
        return;
    }
    let hue = match image::open(cached) {
        Ok(img) => palette_hue(&img),
        Err(_) => decode_cover(path).and_then(|img| palette_hue(&img)),
    };
    store_hue(path, hue);
}

/// Write dominant hue to metadata cache (persisted to SQLite with metadata row) and broadcast to UI.
pub(crate) fn store_hue(path: &Path, hue: Option<(f32, f32)>) {
    MetaCache::global().set_art_hue(path, hue);
    let item = (path.to_string_lossy().into_owned(), hue);
    hue_subs()
        .lock()
        .unwrap()
        .retain(|tx| tx.send(item.clone()).is_ok());
}

/// Dominant cover color (hue 0..1 turn, saturation 0..1): median-cut palette picking the most
/// saturated color (`color-thief`, matching JS `color-thief`); `None` if all gray or too
/// white/black — caller falls back to theme default.
pub(crate) fn palette_hue(img: &image::DynamicImage) -> Option<(f32, f32)> {
    let rgb = img
        .resize(64, 64, image::imageops::FilterType::Triangle)
        .to_rgb8();
    let palette =
        color_thief::get_palette(rgb.as_raw(), color_thief::ColorFormat::Rgb, 4, 5).ok()?;
    palette
        .iter()
        .filter_map(|c| {
            let (h, s, l) = hsl_of(c.r, c.g, c.b);
            (s >= 0.15 && (0.12..0.85).contains(&l)).then_some((h, s))
        })
        .max_by(|a, b| a.1.partial_cmp(&b.1).unwrap_or(std::cmp::Ordering::Equal))
}

/// sRGB -> HSL (each 0..1, hue in turns).
pub(crate) fn hsl_of(r: u8, g: u8, b: u8) -> (f32, f32, f32) {
    let (r, g, b) = (r as f32 / 255., g as f32 / 255., b as f32 / 255.);
    let (max, min) = (r.max(g).max(b), r.min(g).min(b));
    let l = (max + min) / 2.;
    let d = max - min;
    if d == 0. {
        return (0., 0., l);
    }
    let s = d / (1. - (2. * l - 1.).abs());
    let h = if max == r {
        (g - b) / d + if g < b { 6. } else { 0. }
    } else if max == g {
        (b - r) / d + 2.
    } else {
        (r - g) / d + 4.
    } / 6.;
    (h, s, l)
}
