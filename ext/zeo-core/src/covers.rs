//! TSX bindings for list covers: requests (upscaling by display size), completion
//! events, and dominant hues. Per-track cover signals live in TS
//! (`src/services/covers.ts`); this module tracks requested paths and max sizes
//! (deduplicating upscales and re-requesting at original size on rebuild / source
//! change).

use std::cell::Cell;
use std::collections::HashMap;
use std::path::Path;
use std::rc::Rc;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use nsh_core::element::{Callback, Stop};
use nsh_core::prelude::*;
use zeo_metadata::covers;

/// Requested path -> (max size, file stamp at request time).
fn known() -> &'static Mutex<HashMap<String, (u32, Option<u64>)>> {
    static KNOWN: OnceLock<Mutex<HashMap<String, (u32, Option<u64>)>>> = OnceLock::new();
    KNOWN.get_or_init(Mutex::default)
}

fn stamp_of(path: &str) -> Option<u64> {
    zeo_library::index::index().get(path).map(|t| t.stamp)
}

/// Re-requests all previously requested covers at their recorded sizes (after library rebuild, cover source change, or tag write).
pub(crate) fn rerequest_known() {
    let list: Vec<(String, u32)> = known()
        .lock()
        .unwrap()
        .iter()
        .map(|(p, (side, _))| (p.clone(), *side))
        .collect();
    for (path, side) in list {
        covers::request(&path, side);
    }
}

/// Re-requests only those paths in `paths` that were previously requested.
pub(crate) fn rerequest(paths: &[String]) {
    let map = known().lock().unwrap();
    for p in paths {
        if let Some((side, _)) = map.get(p) {
            covers::request(p, *side);
        }
    }
}

/// Clears the requested-covers map (on hide to tray; thumbnails stay cached on disk and are re-requested on show).
pub fn forget() {
    known().lock().unwrap().clear();
}

/// Completion event for a generated cover.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct CoverDone {
    /// Track path.
    pub path: String,
    /// Generated side length in pixels.
    pub side: u32,
    /// Cached cover file path; `null` if no cover exists (or source changed so old art should be cleared).
    pub url: Option<String>,
}

/// Dominant hue result for a track's cover.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HueDone {
    /// Track path.
    pub path: String,
    /// Hue (0..1); `null` if no dominant hue is available.
    pub hue: Option<f64>,
    /// Saturation (0..1).
    pub saturation: Option<f64>,
}

/// Cover dominant color (hue, saturation).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Hue {
    /// Hue (0..1).
    pub hue: f64,
    /// Saturation (0..1).
    pub saturation: f64,
}

/// List covers.
#[module]
pub struct Covers;

#[module]
impl Covers {
    /// Requests a cover for `path` in a `pt`-point slot: <= 48pt (track rows,
    /// queue, chips) gets tiny, larger slots (grids, detail pages) upscale to
    /// thumb; duplicate requests at the same or smaller size are ignored. Results
    /// arrive via `on`.
    pub fn request(path: String, pt: f64) {
        if cfg!(any(debug_assertions, test))
            && std::env::var_os("ZEO_PLAYER_BENCH_NO_COVERS").is_some()
        {
            return;
        }
        let side = if pt <= 48.0 {
            covers::TINY
        } else {
            covers::THUMB
        };
        let mut map = known().lock().unwrap();
        match map.get_mut(&path) {
            Some((have, _)) if *have >= side => {}
            Some((have, _)) => {
                *have = side;
                drop(map);
                covers::request(&path, side);
            }
            None => {
                let stamp = stamp_of(&path);
                map.insert(path.clone(), (side, stamp));
                drop(map);
                covers::request(&path, side);
            }
        }
    }

    /// Subscribes to cover completion events (per-UI instance, drained every 100 ms). Returns a stop function.
    pub fn on(#[args(done)] listener: Callback<CoverDone>, _cx: &mut ModuleCx) -> Stop {
        let rx = covers::subscribe_done();
        let stopped = Rc::new(Cell::new(false));
        let flag = stopped.clone();
        spawn(async move {
            while !flag.get() {
                timer(Duration::from_millis(100)).await;
                for (path, side, file) in rx.try_iter() {
                    listener.post(CoverDone {
                        path,
                        side,
                        url: file,
                    });
                }
            }
        });
        Stop::new(move || stopped.set(true))
    }

    /// Subscribes to dominant hue completion events (for cover-following accent color). Returns a stop function.
    pub fn on_hue(#[args(done)] listener: Callback<HueDone>, _cx: &mut ModuleCx) -> Stop {
        let rx = covers::subscribe_dominant();
        let stopped = Rc::new(Cell::new(false));
        let flag = stopped.clone();
        spawn(async move {
            while !flag.get() {
                timer(Duration::from_millis(100)).await;
                for (path, hue) in rx.try_iter() {
                    listener.post(HueDone {
                        path,
                        hue: hue.map(|(h, _)| h as f64),
                        saturation: hue.map(|(_, s)| s as f64),
                    });
                }
            }
        });
        Stop::new(move || stopped.set(true))
    }

    /// Returns the cover's dominant hue (stored in DB during scan, synchronous read); `null` if absent.
    pub fn art_hue(path: String) -> Option<Hue> {
        covers::art_hue(Path::new(&path)).map(|(h, s)| Hue {
            hue: h as f64,
            saturation: s as f64,
        })
    }

    /// Queues dominant hue computation on the cover worker (result arrives via `onHue`).
    pub fn request_hue(path: String) {
        covers::request(&path, covers::TINY);
    }

    /// Re-requests all previously requested covers at their recorded sizes.
    pub fn rerequest_known() {
        rerequest_known();
    }

    /// Regenerates requested covers whose file stamp changed after watch or manual
    /// scan; called when the library version changes.
    pub fn refresh_changed() {
        let ix = zeo_library::index::index();
        let mut map = known().lock().unwrap();
        let mut again = Vec::new();
        for (path, (side, stamp)) in map.iter_mut() {
            let Some(t) = ix.get(path) else {
                continue;
            };
            match stamp {
                Some(old) if *old != t.stamp => {
                    *old = t.stamp;
                    again.push((path.clone(), *side));
                }
                None => *stamp = Some(t.stamp),
                _ => {}
            }
        }
        drop(map);
        for (path, side) in again {
            covers::request(&path, side);
        }
    }

    /// Clears the requested-covers map (on hide to tray).
    pub fn forget() {
        forget();
    }
}
