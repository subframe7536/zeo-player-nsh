//! 56 waveform bars, computed per ap-spec `createWaveformGenerator`:
//!
//! 1. Decode the entire file, take channel 0, and precompute RMS for ~[`PRECOMPUTE_BLOCKS`] blocks;
//! 2. Take the [`WaveformOptions::amplitude_percentile`] percentile of RMS as the reference peak
//!    (default 95%: the loudest 5% spikes are clamped to max so the main body stays full);
//! 3. Resample to [`BARS`] bars: average the covered blocks' RMS, divide by reference peak,
//!    clamp to 0..1, and map to `min..max` (default 0.1..0.9).

use std::collections::HashMap;
use std::path::Path;
use std::sync::{Arc, Condvar, Mutex, OnceLock};

use crate::codec::Source;

pub const BARS: usize = 56;
/// Target number of precomputed RMS blocks (actual is `ceil(total_samples / block_size)`).
pub const PRECOMPUTE_BLOCKS: usize = 2000;
/// Granularity (samples) for accumulating squared sums during decode; blocks align to this.
const GRAIN: usize = 64;

/// Normalization options (all default).
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct WaveformOptions {
    /// Minimum value.
    pub min: f64,
    /// Maximum value.
    pub max: f64,
    /// Percentile of RMS used as reference peak (0..1). Lower = fuller waveform, less headroom.
    pub amplitude_percentile: f64,
}

impl Default for WaveformOptions {
    fn default() -> Self {
        WaveformOptions {
            min: 0.1,
            max: 0.9,
            amplitude_percentile: 0.95,
        }
    }
}

/// Waveform cache capacity: ~0.5KB each, bounded to avoid unbounded growth with
/// library size. Keeps recently used tracks (LRU, hits move to tail)—recomputing
/// decodes the whole file, so tracks near playback and the fullscreen view rarely miss.
const WAVE_CAP: usize = 256;
type WaveCache = std::sync::Mutex<Vec<(String, u64, Arc<Vec<f64>>)>>;

fn cache() -> &'static WaveCache {
    static CACHE: OnceLock<WaveCache> = OnceLock::new();
    CACHE.get_or_init(|| std::sync::Mutex::new(Vec::new()))
}

/// Clear waveform LRU (called when hiding to tray): recomputing decodes the whole
/// file, but the UI is torn down and the current track recomputes on demand when
/// shown. SQLite persistent cache is untouched.
pub fn clear() {
    cache().lock().unwrap().clear();
}

/// Insert into LRU: remove existing key, push to tail (most recent), evict oldest over [`WAVE_CAP`].
fn remember(key: String, stamp: u64, bars: Arc<Vec<f64>>) -> Arc<Vec<f64>> {
    let mut cache = cache().lock().unwrap();
    cache.retain(|(p, _, _)| p != &key);
    cache.push((key, stamp, bars.clone()));
    while cache.len() > WAVE_CAP {
        cache.remove(0);
    }
    bars
}

/// 56 waveform bars for a file: memory LRU -> SQLite persistent cache (path + stamp)
/// -> recompute (full-file decode, most expensive). Computed results populate both caches.
pub fn waveform(path: &Path) -> Result<Arc<Vec<f64>>, String> {
    let key = path.to_string_lossy().into_owned();
    let stamp = zeo_metadata::cue::stamp(path).map_or(0, |(s, _)| s);
    {
        let mut cache = cache().lock().unwrap();
        if let Some(pos) = cache.iter().position(|(p, s, _)| p == &key && *s == stamp) {
            let entry = cache.remove(pos);
            let bars = entry.2.clone();
            cache.push(entry);
            return Ok(bars);
        }
    }
    // SQLite hit (f32 -> f64): use directly and populate LRU; missing DB/row or
    // wrong length silently falls through to recompute.
    if let Some(f32s) = zeo_db::waveform_bars(&key, stamp).filter(|v| v.len() == BARS) {
        let bars = Arc::new(f32s.into_iter().map(|v| v as f64).collect::<Vec<f64>>());
        return Ok(remember(key, stamp, bars));
    }
    // Singleflight deduplication: concurrent requests for the same (path, stamp) share one decode.
    type Slot = Arc<(Mutex<Option<Result<Arc<Vec<f64>>, String>>>, Condvar)>;
    static IN_FLIGHT: OnceLock<Mutex<HashMap<(String, u64), Slot>>> = OnceLock::new();
    let map = IN_FLIGHT.get_or_init(|| Mutex::new(HashMap::new()));
    let flight_key = (key.clone(), stamp);
    let (slot, leader) = {
        let mut guard = map.lock().unwrap();
        if let Some(existing) = guard.get(&flight_key) {
            (existing.clone(), false)
        } else {
            let s = Arc::new((Mutex::new(None), Condvar::new()));
            guard.insert(flight_key.clone(), s.clone());
            (s, true)
        }
    };
    if !leader {
        let (m, cv) = &*slot;
        let mut done = m.lock().unwrap();
        while done.is_none() {
            done = cv.wait(done).unwrap();
        }
        return done.as_ref().unwrap().clone();
    }
    let res = compute(path, WaveformOptions::default()).map(|v| {
        let bars = Arc::new(v);
        let f32s: Vec<f32> = bars.iter().map(|v| *v as f32).collect();
        zeo_db::set_waveform_bars(&key, stamp, &f32s);
        remember(key, stamp, bars)
    });
    {
        let (m, cv) = &*slot;
        *m.lock().unwrap() = Some(res.clone());
        cv.notify_all();
    }
    map.lock().unwrap().remove(&flight_key);
    res
}

/// Decode, accumulate squared sums per [`GRAIN`] samples of channel 0, then compute RMS blocks and bars.
fn compute(path: &Path, options: WaveformOptions) -> Result<Vec<f64>, String> {
    let mut source = Source::open(path)?;
    let channels = source.channels.max(1);
    // Dynamic grain-doubling compaction: keeps memory constant within ~128KB even for
    // long audio (e.g., 1h 96kHz) instead of growing linearly to tens of MB.
    const MAX_GRAINS: usize = PRECOMPUTE_BLOCKS * 4;
    let mut grains: Vec<(f64, u32)> = Vec::with_capacity(PRECOMPUTE_BLOCKS);
    let mut grain_size: u32 = GRAIN as u32;
    let mut sum = 0.0_f64;
    let mut count = 0_u32;
    while let Some(block) = source.next_block()? {
        // Interleaved samples: take channel 0 only (matches `getChannelData(0)`).
        for sample in block.iter().step_by(channels) {
            let s = *sample as f64;
            sum += s * s;
            count += 1;
            if count == grain_size {
                grains.push((sum, count));
                sum = 0.0;
                count = 0;
                if grains.len() >= MAX_GRAINS {
                    let compacted = grains.len() / 2;
                    for i in 0..compacted {
                        let a = grains[i * 2];
                        let b = grains[i * 2 + 1];
                        grains[i] = (a.0 + b.0, a.1 + b.1);
                    }
                    grains.truncate(compacted);
                    grain_size = grain_size.saturating_mul(2);
                }
            }
        }
    }
    if count > 0 {
        grains.push((sum, count));
    }
    let rms = precompute_rms(&grains);
    Ok(resample(&rms, BARS, options))
}

/// Step 1: aggregate squared-sum grains into ~[`PRECOMPUTE_BLOCKS`] blocks and compute RMS.
fn precompute_rms(grains: &[(f64, u32)]) -> Vec<f32> {
    let total: usize = grains.iter().map(|g| g.1 as usize).sum();
    if total == 0 {
        return Vec::new();
    }
    let block_size = total.div_ceil(PRECOMPUTE_BLOCKS).max(1);
    let grains_per_block = block_size.div_ceil(GRAIN).max(1);
    grains
        .chunks(grains_per_block)
        .map(|chunk| {
            let (sum, n) = chunk
                .iter()
                .fold((0.0, 0_u64), |(s, n), g| (s + g.0, n + g.1 as u64));
            (sum / n.max(1) as f64).sqrt() as f32
        })
        .collect()
}

/// Steps 2 & 3: compute reference peak by percentile, then resample to `bars` and map to `min..max`.
pub fn resample(rms: &[f32], bars: usize, options: WaveformOptions) -> Vec<f64> {
    let WaveformOptions {
        min,
        max,
        amplitude_percentile,
    } = options;
    let bars = bars.max(1);
    let blocks = rms.len();
    if blocks == 0 {
        return vec![min; bars];
    }
    let mut sorted = rms.to_vec();
    sorted.sort_by(f32::total_cmp);
    let index = ((blocks as f64 * amplitude_percentile).floor() as usize).min(blocks - 1);
    // Reference is 0 for all-silence: fall back to 1 to avoid division by zero.
    let reference = match sorted[index] as f64 {
        r if r > 0.0 => r,
        _ => 1.0,
    };
    let scale = max - min;
    let ratio = blocks as f64 / bars as f64;
    (0..bars)
        .map(|i| {
            let start = (i as f64 * ratio).floor() as usize;
            let end = (((i + 1) as f64 * ratio).ceil() as usize).min(blocks);
            let avg = if end > start {
                rms[start..end].iter().map(|r| *r as f64).sum::<f64>() / (end - start) as f64
            } else {
                0.0
            };
            min + (avg / reference).clamp(0.0, 1.0) * scale
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    fn close(a: f64, b: f64) -> bool {
        (a - b).abs() < 1e-6
    }

    #[test]
    fn bars_is_56() {
        assert_eq!(BARS, 56);
    }

    #[test]
    fn constant_signal_reaches_max() {
        let bars = resample(&vec![0.5; 2000], BARS, WaveformOptions::default());
        assert_eq!(bars.len(), BARS);
        assert!(bars.iter().all(|b| close(*b, 0.9)), "{bars:?}");
    }

    #[test]
    fn silence_sits_at_min() {
        let bars = resample(&vec![0.0; 2000], BARS, WaveformOptions::default());
        assert!(bars.iter().all(|b| close(*b, 0.1)));
        assert_eq!(
            resample(&[], BARS, WaveformOptions::default()),
            vec![0.1; BARS]
        );
    }

    #[test]
    fn top_five_percent_spikes_are_clamped() {
        // 96% of blocks are 0.2, last 4% are 1.0 spikes: 95th percentile = 0.2,
        // so main body reaches max (0.9) and spikes clamp to 0.9 instead of squashing body to 0.26.
        let mut rms = vec![0.2_f32; 1920];
        rms.extend(vec![1.0_f32; 80]);
        let bars = resample(&rms, BARS, WaveformOptions::default());
        assert!(bars.iter().all(|b| close(*b, 0.9)), "{bars:?}");
        // Half-amplitude segment lands in the middle.
        let mut half = vec![0.1_f32; 1000];
        half.extend(vec![0.2_f32; 1000]);
        let bars = resample(&half, 2, WaveformOptions::default());
        assert!(close(bars[0], 0.5) && close(bars[1], 0.9), "{bars:?}");
    }

    #[test]
    fn precompute_targets_two_thousand_blocks() {
        // 10s at 44.1 kHz: 441,000 samples -> block size 221 -> 4 grains/block (256 samples).
        let grains = vec![(GRAIN as f64 * 0.25, GRAIN as u32); 441_000 / GRAIN];
        let rms = precompute_rms(&grains);
        assert!((1700..=2000).contains(&rms.len()), "{} blocks", rms.len());
        assert!(
            rms.iter().all(|r| (*r - 0.5).abs() < 1e-6),
            "mean square 0.25 -> RMS 0.5"
        );
    }
}

#[cfg(test)]
mod real_file {
    /// `cargo test --release -- --ignored real_track_waveform --nocapture`
    #[test]
    #[ignore = "decodes a track from ~/Music"]
    fn real_track_waveform() {
        let music = dirs::audio_dir().expect("~/Music");
        let file = walkdir::WalkDir::new(music)
            .into_iter()
            .flatten()
            .map(|e| e.into_path())
            .find(|p| p.extension().is_some_and(|e| e == "flac"))
            .expect("a flac in ~/Music");
        let started = std::time::Instant::now();
        let bars = super::waveform(&file).unwrap();
        let line: String = bars
            .iter()
            .map(|b| " ▁▂▃▄▅▆▇█".chars().nth((b * 8.0).round() as usize).unwrap())
            .collect();
        eprintln!(
            "{}\n{line}\nmin {:.2} max {:.2} · {:?}",
            file.display(),
            bars.iter().cloned().fold(1.0, f64::min),
            bars.iter().cloned().fold(0.0, f64::max),
            started.elapsed()
        );
        assert!(bars.iter().all(|b| (0.1..=0.9 + 1e-9).contains(b)));
    }
}
