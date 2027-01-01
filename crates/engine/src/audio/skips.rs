//! Shuffle skip penalties (issue #39): tracks skipped manually in Random mode are
//! pushed toward the end of later shuffles. Each skip adds one penalty level (capped);
//! levels halve every [`HALF_LIFE_SECS`] and each full listen removes one. A track's
//! shuffle weight is `0.5^level`, so it never drops below `0.5^MAX_PENALTY`.
//!
//! The process-wide store is an in-memory map mirrored to `zeo_db` (`skips` table):
//! the engine thread only touches the map, writes go through `zeo_db::later`.

use std::collections::HashMap;

use super::*;

/// Penalty levels added by one skip.
pub(crate) const SKIP_STEP: f64 = 1.0;
/// Penalty levels removed by one full listen.
pub(crate) const COMPLETE_RELIEF: f64 = 1.0;
/// Penalty cap: keeps the weight at or above `0.5^3 = 0.125`.
pub(crate) const MAX_PENALTY: f64 = 3.0;
/// Penalty half-life: "not now" shouldn't mean "never".
pub(crate) const HALF_LIFE_SECS: f64 = 7.0 * 24.0 * 3600.0;
/// Penalties below this are treated as gone (row deleted).
pub(crate) const MIN_PENALTY: f64 = 0.05;
/// Leaving a track at or beyond this fraction counts as a full listen, not a skip.
pub(crate) const NEAR_END_FRACTION: f64 = 0.8;
/// Leaving a track with at most this many seconds left counts as a full listen.
pub(crate) const NEAR_END_SECS: f64 = 10.0;

#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) struct Penalty {
    /// Level as of `at`.
    pub(crate) level: f64,
    /// Unix seconds.
    pub(crate) at: u64,
}

impl Penalty {
    /// Level at `now`, after time decay.
    pub(crate) fn level_at(self, now: u64) -> f64 {
        let elapsed = now.saturating_sub(self.at) as f64;
        self.level * 0.5f64.powf(elapsed / HALF_LIFE_SECS)
    }
}

/// Shuffle weight (`0.125..=1`) for a penalty level.
pub(crate) fn weight_of(level: f64) -> f64 {
    0.5f64.powf(level.clamp(0.0, MAX_PENALTY))
}

/// Whether leaving a track at `position` of `duration` seconds is a full listen.
/// Unknown durations never count as full listens.
pub(crate) fn near_end(position: f64, duration: f64) -> bool {
    duration > 0.0
        && (position >= duration * NEAR_END_FRACTION || duration - position <= NEAR_END_SECS)
}

struct Store {
    enabled: AtomicBool,
    map: Mutex<HashMap<String, Penalty>>,
}

fn store() -> &'static Store {
    static STORE: OnceLock<Store> = OnceLock::new();
    STORE.get_or_init(|| Store {
        enabled: AtomicBool::new(true),
        map: Mutex::new(HashMap::new()),
    })
}

fn lock() -> std::sync::MutexGuard<'static, HashMap<String, Penalty>> {
    store().map.lock().unwrap_or_else(|e| e.into_inner())
}

pub(crate) fn enabled() -> bool {
    store().enabled.load(Ordering::Relaxed)
}

/// Turn skip penalties on or off. The first call loads stored penalties from the DB
/// (on the caller's thread, so the engine thread never waits on SQLite).
pub(crate) fn set_enabled(on: bool) {
    static LOADED: OnceLock<()> = OnceLock::new();
    LOADED.get_or_init(|| {
        let now = zeo_types::config::unix_now();
        let rows = zeo_db::skip_penalties();
        let mut map = lock();
        for (path, level, at) in rows {
            let p = Penalty { level, at };
            if p.level_at(now) >= MIN_PENALTY {
                map.entry(path).or_insert(p);
            }
        }
    });
    store().enabled.store(on, Ordering::Relaxed);
}

/// Forget all penalties (memory and DB).
pub(crate) fn reset() {
    lock().clear();
    zeo_db::later(zeo_db::clear_skip_penalties);
}

/// Number of tracks with an active penalty.
pub(crate) fn count() -> usize {
    let now = zeo_types::config::unix_now();
    lock()
        .values()
        .filter(|p| p.level_at(now) >= MIN_PENALTY)
        .count()
}

fn update(path: &str, f: impl FnOnce(f64) -> f64) {
    let now = zeo_types::config::unix_now();
    let level = {
        let mut map = lock();
        let current = map.get(path).map_or(0.0, |p| p.level_at(now));
        let level = f(current).clamp(0.0, MAX_PENALTY);
        if level >= MIN_PENALTY {
            map.insert(path.to_owned(), Penalty { level, at: now });
            level
        } else if map.remove(path).is_some() {
            0.0
        } else {
            // Nothing stored and nothing to store.
            return;
        }
    };
    let path = path.to_owned();
    zeo_db::later(move || zeo_db::set_skip_penalty(&path, level, now));
}

/// The user skipped `path` in Random mode.
pub(crate) fn skipped(path: &str) {
    if enabled() {
        update(path, |level| level + SKIP_STEP);
    }
}

/// `path` was listened to (nearly) to the end.
pub(crate) fn completed(path: &str) {
    if enabled() && lock().contains_key(path) {
        update(path, |level| level - COMPLETE_RELIEF);
    }
}

/// Record how the user left the current track with Next: a skip unless it was
/// nearly done (which counts as a full listen). Skips only count in Random mode.
pub(crate) fn note_next(shared: &Shared, loaded: &Option<Loaded>) {
    let Some(l) = loaded.as_ref() else {
        return;
    };
    let Some(path) = shared.track.lock().unwrap().path.clone() else {
        return;
    };
    if near_end(shared.current_time(), l.duration) {
        completed(&path);
    } else if shared.loop_mode() == LoopMode::Random {
        skipped(&path);
    }
}

/// Weights for `base` (by index), or `None` when disabled or no track is penalized.
pub(crate) fn weights_for(base: &[String]) -> Option<Vec<f64>> {
    if !enabled() {
        return None;
    }
    let map = lock();
    if map.is_empty() {
        return None;
    }
    let now = zeo_types::config::unix_now();
    let mut any = false;
    let weights = base
        .iter()
        .map(|p| {
            map.get(p.as_str()).map_or(1.0, |pen| {
                any = true;
                weight_of(pen.level_at(now))
            })
        })
        .collect::<Vec<_>>();
    any.then_some(weights)
}

/// Push low-weight items toward the end of the upcoming order. Walking the ring
/// forward from `anchor` (the track that plays first; `None` = from index 0), each
/// item stays in place with probability `weight`; the rest move, in ascending weight
/// order (most skipped last), to just before the anchor. The anchor keeps its index,
/// and kept items keep their relative order, so the artist spread mostly survives.
/// Deterministic for identical inputs and `seed`.
pub(crate) fn defer_low_weight(
    order: Vec<usize>,
    anchor: Option<usize>,
    weight: impl Fn(usize) -> f64,
    seed: u64,
) -> Vec<usize> {
    let at = anchor.and_then(|a| order.iter().position(|&i| i == a));
    let upcoming: Vec<usize> = match at {
        Some(at) => order[at + 1..]
            .iter()
            .chain(&order[..at])
            .copied()
            .collect(),
        None => order.clone(),
    };
    let mut rng = seed ^ 0x2545_f491_4f6c_dd1d | 1;
    let mut next = move || {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        (rng >> 11) as f64 / ((1u64 << 53) as f64)
    };
    let mut out = Vec::with_capacity(order.len());
    out.extend(at.map(|at| order[at]));
    let mut deferred = Vec::new();
    for i in upcoming {
        let w = weight(i);
        if w >= 1.0 || next() < w {
            out.push(i);
        } else {
            deferred.push((i, w));
        }
    }
    // Stable sort: equal weights keep their spread order.
    deferred.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
    out.extend(deferred.into_iter().map(|(i, _)| i));
    if let Some(at) = at {
        out.rotate_right(at);
    }
    out
}
