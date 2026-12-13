//! Original cover paths and dominant hues for the UI.

use std::cell::Cell;
use std::collections::HashMap;
use std::path::Path;
use std::rc::Rc;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use nsh_core::element::{Callback, Stop};
use nsh_core::prelude::*;
use zeo_metadata::covers;

/// Requested path -> file stamp at request time.
fn known() -> &'static Mutex<HashMap<String, Option<u64>>> {
    static KNOWN: OnceLock<Mutex<HashMap<String, Option<u64>>>> = OnceLock::new();
    KNOWN.get_or_init(Mutex::default)
}

fn stamp_of(path: &str) -> Option<u64> {
    zeo_library::index::index().get(path).map(|t| t.stamp)
}

/// Refresh previously requested paths after a rebuild or source change.
pub(crate) fn rerequest_known() {
    let paths: Vec<_> = known().lock().unwrap().keys().cloned().collect();
    for path in paths {
        covers::request(&path);
    }
}

/// Refresh visible metadata changes.
pub(crate) fn rerequest(paths: &[String]) {
    let map = known().lock().unwrap();
    for path in paths {
        if map.contains_key(path) {
            covers::request(path);
        }
    }
}

/// Clears the requested-covers map (on hide to tray; originals stay cached on disk and are re-requested on show).
pub fn forget() {
    known().lock().unwrap().clear();
}

/// Completion event for a generated cover.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct CoverDone {
    /// Track path.
    pub path: String,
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
    /// Request the original image once per UI path.
    pub fn request(path: String) {
        if cfg!(any(debug_assertions, test))
            && std::env::var_os("ZEO_PLAYER_BENCH_NO_COVERS").is_some()
        {
            return;
        }
        let stamp = stamp_of(&path);
        known().lock().unwrap().insert(path.clone(), stamp);
        covers::request(&path);
    }

    /// Subscribes to cover completion events, batched per UI instance.
    pub fn on(#[args(done)] listener: Callback<CoverDone>, _cx: &mut ModuleCx) -> Stop {
        let rx = covers::subscribe_done();
        let stopped = Rc::new(Cell::new(false));
        let flag = stopped.clone();
        spawn(async move {
            while !flag.get() {
                timer(Duration::from_millis(32)).await;
                for (path, file) in rx.try_iter() {
                    listener.post(CoverDone { path, url: file });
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

    /// Returns the cover's dominant hue (stored in DB on demand, synchronous read); `null` if absent.
    pub fn art_hue(path: String) -> Option<Hue> {
        covers::art_hue(Path::new(&path)).map(|(h, s)| Hue {
            hue: h as f64,
            saturation: s as f64,
        })
    }

    /// Queues dominant hue computation on the cover worker (result arrives via `onHue`).
    pub fn request_hue(path: String) {
        covers::request_hue(&path);
    }

    /// Re-requests all previously requested covers after a source change.
    pub fn rerequest_known() {
        rerequest_known();
    }

    /// Regenerates requested covers whose file stamp changed after watch or manual
    /// scan; called when the library version changes.
    pub fn refresh_changed() {
        let ix = zeo_library::index::index();
        let mut map = known().lock().unwrap();
        let mut again = Vec::new();
        for (path, stamp) in map.iter_mut() {
            let Some(t) = ix.get(path) else {
                continue;
            };
            match stamp {
                Some(old) if *old != t.stamp => {
                    *old = t.stamp;
                    again.push(path.clone());
                }
                None => *stamp = Some(t.stamp),
                _ => {}
            }
        }
        drop(map);
        for path in again {
            covers::request(&path);
        }
    }

    /// Clears the requested-covers map (on hide to tray).
    pub fn forget() {
        forget();
    }
}
