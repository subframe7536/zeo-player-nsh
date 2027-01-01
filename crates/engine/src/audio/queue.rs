use super::*;

/// Generate playback order per loop mode: Random shuffles a copy of `base`
/// (leaving original untouched); other modes share `base` (`Arc` clone). `anchor` is
/// the track that plays first (current or about to start): skip penalties push
/// penalized tracks toward the end of the order as seen from it.
pub(crate) fn ordered_queue(
    base: &Arc<Vec<String>>,
    mode: LoopMode,
    anchor: Option<&str>,
) -> Arc<Vec<String>> {
    match mode {
        LoopMode::Random => Arc::new(shuffled(base, anchor)),
        _ => base.clone(),
    }
}

fn artist_of(t: &zeo_library::config::TrackEntry) -> &str {
    if t.artist.is_empty() {
        t.album_artist.as_str()
    } else {
        t.artist.as_str()
    }
}

/// Smart shuffle (adapted from audio0 `createSmartShuffle`): spreads tracks by
/// the same artist roughly evenly using the golden ratio to cut back-to-back
/// repeats; order within each group is random (fixed weight 3 per audio0 default,
/// not weighted by play count). Reads artists from the library index without disk I/O.
/// Tracks with a skip penalty are then moved toward the end ([`skips::defer_low_weight`]).
pub(crate) fn shuffled(base: &[String], anchor: Option<&str>) -> Vec<String> {
    let seed = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos() as u64)
        .unwrap_or(0);
    let mut order = shuffle_order(base, seed);
    if let Some(weights) = skips::weights_for(base) {
        let anchor = anchor.and_then(|a| base.iter().position(|p| p == a));
        order = skips::defer_low_weight(order, anchor, |i| weights[i], seed);
    }
    order.into_iter().map(|i| base[i].clone()).collect()
}

/// Artist-spread order of `base` (indices).
pub(crate) fn shuffle_order(base: &[String], seed: u64) -> Vec<usize> {
    if let Some(ix) = zeo_library::index::try_index() {
        return spread_order(
            base.len(),
            |i| ix.get(base[i].as_str()).map_or("", artist_of),
            |_| 3.0,
            seed,
        );
    }
    let tracks = zeo_library::config::library_store().tracks();
    shuffle_order_from_tracks(
        base,
        &tracks,
        seed,
        base.len().saturating_mul(8) < tracks.len(),
    )
}

#[cfg(test)]
pub(crate) fn shuffled_from_tracks(
    base: &[String],
    tracks: &[zeo_library::config::TrackEntry],
    seed: u64,
    short_queue: bool,
) -> Vec<String> {
    shuffle_order_from_tracks(base, tracks, seed, short_queue)
        .into_iter()
        .map(|i| base[i].clone())
        .collect()
}

fn shuffle_order_from_tracks(
    base: &[String],
    tracks: &[zeo_library::config::TrackEntry],
    seed: u64,
    short_queue: bool,
) -> Vec<usize> {
    let artist_of_map: std::collections::HashMap<&str, &str> = if short_queue {
        let wanted: std::collections::HashSet<&str> = base.iter().map(String::as_str).collect();
        let mut map = std::collections::HashMap::with_capacity(wanted.len());
        for t in tracks {
            if wanted.contains(t.path.as_str()) {
                map.insert(t.path.as_str(), artist_of(t));
            }
        }
        map
    } else {
        tracks
            .iter()
            .map(|t| (t.path.as_str(), artist_of(t)))
            .collect()
    };
    spread_order(
        base.len(),
        |i| artist_of_map.get(base[i].as_str()).copied().unwrap_or(""),
        |_| 3.0,
        seed,
    )
}

/// Golden ratio (same constant as audio0 smart shuffle).
pub(crate) const GOLDEN: f64 = 0.618033988749895;

pub(crate) fn frac(x: f64) -> f64 {
    x - x.floor()
}

/// audio0 string hash: `h = h*31 + c` wrapping in i32, normalized to 0..1.
pub(crate) fn string_hash(s: &str) -> f64 {
    let mut h: i32 = 0;
    for c in s.chars() {
        h = h.wrapping_mul(31).wrapping_add(c as i32);
    }
    (h as i64).unsigned_abs() as f64 / 2147483648.0
}

/// Reorder `0..n` so items in the same group are spread apart: each group (artist)
/// gets a ring offset `hash(group) * GOLDEN`, and its j-th item lands at
/// `offset + j/group_len + jitter` (mod 1); sorting by landing position spreads
/// each group evenly (audio0 `createSmartShuffle`). Within a group, order is
/// weighted by `rand * (score + 1)` (audio0 `weightedShuffle`, +1 gives unplayed
/// tracks a chance). Deterministic for identical `seed` and inputs.
pub(crate) fn spread_order<'a>(
    n: usize,
    group: impl Fn(usize) -> &'a str,
    score: impl Fn(usize) -> f64,
    seed: u64,
) -> Vec<usize> {
    let mut groups: std::collections::HashMap<&'a str, Vec<usize>> =
        std::collections::HashMap::new();
    for i in 0..n {
        groups.entry(group(i)).or_default().push(i);
    }
    let mut keys: Vec<&&str> = groups.keys().collect();
    keys.sort();
    let mut rng = seed | 0x9e37_79b9_7f4a_7c15;
    let mut next = move || {
        rng ^= rng << 13;
        rng ^= rng >> 7;
        rng ^= rng << 17;
        (rng >> 11) as f64 / ((1u64 << 53) as f64)
    };
    let global_offset = frac((seed as f64).sin().abs() * 10000.0);
    let mut positions = vec![0.0_f64; n];
    for key in keys {
        let items = &groups[key];
        let len = items.len();
        let density = len as f64 / n.max(1) as f64;
        let base = frac(frac(string_hash(key) + global_offset) * GOLDEN) % (1.0 - density + 0.001);
        // Weighted order within group: descending by `rand * (score + 1)`.
        let mut order: Vec<(usize, f64)> = items
            .iter()
            .map(|&i| (i, next() * (1.0 + score(i))))
            .collect();
        order.sort_by(|a, b| b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal));
        let len_f = len as f64;
        for (j, &(i, _)) in order.iter().enumerate() {
            let jitter = next() * 0.1 / len_f;
            positions[i] = frac(base + j as f64 / len_f + jitter);
        }
    }
    let mut out: Vec<usize> = (0..n).collect();
    out.sort_by(|a, b| {
        positions[*a]
            .partial_cmp(&positions[*b])
            .unwrap_or(std::cmp::Ordering::Equal)
    });
    out
}

/// Whether playback counts as a play: with `listened` seconds played and track
/// `duration` seconds, either `min_percent` (0 = disabled) or `min_secs`
/// (0 = disabled) suffices. When both are 0, starting playback counts. Missing/zero
/// `duration` disables the percentage check (seconds check still applies).
pub(crate) fn counts_as_play(
    listened: f64,
    duration: f64,
    min_percent: u32,
    min_secs: u32,
) -> bool {
    if min_percent == 0 && min_secs == 0 {
        return true;
    }
    let by_percent =
        min_percent > 0 && duration > 0.0 && listened >= duration * f64::from(min_percent) / 100.0;
    let by_seconds = min_secs > 0 && listened >= f64::from(min_secs);
    by_percent || by_seconds
}

/// Step forward (`forward = true`) or backward (`forward = false`) in a queue of `len`
/// tracks, wrapping at endpoints. Used for explicit Next / Previous commands across all
/// loop modes (including Single).
pub(crate) fn step(index: i64, len: usize, forward: bool) -> Option<i64> {
    if len == 0 || index < 0 {
        return None;
    }
    Some((index + if forward { 1 } else { -1 }).rem_euclid(len as i64))
}

/// Target index after `index` finishes naturally: Single stays on the current track;
/// other modes step forward wrapping at the end.
pub(crate) fn advance(index: i64, len: usize, mode: LoopMode) -> Option<i64> {
    if len == 0 || index < 0 {
        return None;
    }
    match mode {
        LoopMode::Single => Some(index),
        _ => step(index, len, true),
    }
}
