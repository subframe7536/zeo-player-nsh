//! Persisted playback settings (`library.json`): loop mode, ReplayGain, and 10-band EQ.
//! Runtime logic (gain calculation, biquad DSP) lives in `zeo-engine`.

use serde::{Deserialize, Serialize};

/// Default crossfade/fade duration in milliseconds.
pub const DEFAULT_FADE_MS: u32 = 200;
/// Default play-count threshold: percentage of the track listened to.
pub const DEFAULT_STATS_MIN_PERCENT: u32 = 60;
/// Default play-count threshold: actual playback seconds.
pub const DEFAULT_STATS_MIN_SECS: u32 = 30;

/// Queue loop mode (Zplayer's LOOP_MODE: list / single / random).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LoopMode {
    /// Play the queue in order and wrap around to the first track at the end.
    #[default]
    List,
    /// Single track loop: replay the same track on natural end or "Next".
    Single,
    /// Random: loop through the shuffled queue order (the displayed queue is the shuffled order).
    Random,
}

impl LoopMode {
    /// Next mode (loop button cycle order: List -> Single -> Random).
    pub fn cycle(self) -> LoopMode {
        match self {
            LoopMode::List => LoopMode::Single,
            LoopMode::Single => LoopMode::Random,
            LoopMode::Random => LoopMode::List,
        }
    }

    pub fn from_bits(value: u8) -> LoopMode {
        match value {
            1 => LoopMode::Single,
            2 => LoopMode::Random,
            _ => LoopMode::List,
        }
    }
}

/// ReplayGain mode.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ReplayGainMode {
    /// No volume normalization.
    #[default]
    Off,
    /// Use track gain.
    Track,
    /// Use album gain.
    Album,
}

/// ReplayGain settings (UI -> engine, persisted in `library.json`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct ReplayGainConfig {
    pub mode: ReplayGainMode,
    /// Preamp (dB, -15..+15).
    pub preamp_db: f32,
    /// Gain used for tracks without RG tags (dB, -15..+15).
    pub fallback_db: f32,
    /// Limit gain by tag peak to prevent clipping.
    pub clip_protect: bool,
}

impl Default for ReplayGainConfig {
    fn default() -> ReplayGainConfig {
        ReplayGainConfig {
            mode: ReplayGainMode::Off,
            preamp_db: 0.0,
            fallback_db: 0.0,
            clip_protect: true,
        }
    }
}

/// Band center frequencies (Hz).
pub const BANDS: [f32; 10] = [
    31.0, 62.0, 125.0, 250.0, 500.0, 1000.0, 2000.0, 4000.0, 8000.0, 16000.0,
];
/// Gain range per band and preamp (dB).
pub const MAX_DB: f32 = 12.0;
/// Equalizer settings (UI -> engine, persisted in `library.json`).
#[derive(Debug, Clone, Copy, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct EqConfig {
    pub enabled: bool,
    /// Preamp gain (dB, -12..+12).
    pub preamp_db: f32,
    /// Per-band gains (dB, -12..+12, in [`BANDS`] order).
    pub bands: [f32; 10],
}

impl Default for EqConfig {
    fn default() -> EqConfig {
        EqConfig {
            enabled: false,
            preamp_db: 0.0,
            bands: [0.0; 10],
        }
    }
}

impl EqConfig {
    /// Whether it is effectively passthrough (disabled or all zeros).
    pub fn is_flat(&self) -> bool {
        !self.enabled || (self.preamp_db == 0.0 && self.bands.iter().all(|b| *b == 0.0))
    }
}

/// Built-in presets (name, per-band dB).
pub const PRESETS: &[(&str, [f32; 10])] = &[
    ("平直", [0.0; 10]),
    (
        "流行",
        [-1.0, 1.0, 3.0, 4.0, 3.0, 0.0, -1.0, -1.0, 1.0, 2.0],
    ),
    ("摇滚", [4.0, 3.0, 2.0, 0.0, -1.0, -1.0, 1.0, 2.0, 3.0, 4.0]),
    ("爵士", [3.0, 2.0, 1.0, 2.0, -1.0, -1.0, 0.0, 1.0, 2.0, 3.0]),
    ("古典", [4.0, 3.0, 2.0, 1.0, -1.0, -1.0, 0.0, 2.0, 3.0, 4.0]),
    (
        "人声",
        [-2.0, -2.0, -1.0, 1.0, 3.0, 4.0, 3.0, 1.0, 0.0, -1.0],
    ),
    (
        "低音增强",
        [6.0, 5.0, 4.0, 2.0, 0.0, 0.0, 0.0, 0.0, 0.0, 0.0],
    ),
    (
        "高音增强",
        [0.0, 0.0, 0.0, 0.0, 0.0, 0.0, 2.0, 4.0, 5.0, 6.0],
    ),
];
