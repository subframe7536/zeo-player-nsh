use std::path::Path;
use std::sync::{Mutex, OnceLock, mpsc};

use crate::MetaCache;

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

/// Synchronously read the dominant color stored in the SQLite track row.
pub fn art_hue(path: &Path) -> Option<(f32, f32)> {
    MetaCache::global().art_hue(path)
}

/// Only decode originals for color analysis when the UI requests a hue.
pub(super) fn compute_hue(path: &Path, file: Option<&Path>) {
    let hue = file
        .and_then(|file| image::open(file).ok())
        .and_then(|img| palette_hue(&img));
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
