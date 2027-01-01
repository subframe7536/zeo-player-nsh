//! Playback engine: `zeo_codec` decode (symphonia / APE) -> (rubato resample) -> cpal output.
//! The engine thread owns the decoder and command loop; the cpal callback reads from
//! a shared lock-free ring buffer; UI reads state via snapshots + polling (`PlayerState`).

mod cmd;
mod load;
mod mix;
mod output;
mod queue;
mod ring;
mod run;
pub(crate) mod skips;
mod state;
mod stream;
#[cfg(test)]
mod tests;

pub(crate) use crate::media::MediaSession;
pub(crate) use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};
pub(crate) use rubato::Resampler;
pub(crate) use std::path::PathBuf;
pub(crate) use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU32, AtomicU64, Ordering};
pub(crate) use std::sync::{Arc, Mutex, OnceLock};
pub(crate) use std::time::{Duration, Instant};
pub(crate) use zeo_codec::Source;
pub(crate) use zeo_metadata::MetaCache;

// Playback settings persisted in library.json live in zeo-types; re-exported here
// so callers can continue using `engine::audio::LoopMode`.
pub use zeo_types::audio::*;

/// Ring buffer fill target (seconds). Under heavy CPU load the engine thread may
/// be preempted for hundreds of ms, so the buffer must ride it out; fades, volume,
/// and pause all take effect in the output callback, so buffer length doesn't hurt
/// responsiveness, and seek/track change invalidates the whole buffer.
pub(crate) const RING_TARGET_SECS: usize = 2;
/// Ring buffer capacity (seconds): leaves room for one large decoded packet beyond target.
pub(crate) const RING_CAPACITY_SECS: usize = 3;

/// Max packets decoded per tick (prevents one tick from delaying command response).
pub(crate) const MAX_PACKETS_PER_TICK: usize = 64;
/// Max wait between ticks while playing (wakes immediately on commands). With 2s buffered, no need to wake often.
pub(crate) const PLAYING_TICK: Duration = Duration::from_millis(10);
/// Max wait between ticks while idle.
pub(crate) const IDLE_TICK: Duration = Duration::from_millis(100);
/// Target output device buffer duration (ms): many devices default to ~10ms—when
/// CPU is busy, a slightly delayed callback thread underflows (a larger ring buffer
/// cannot save an empty device buffer). 40ms multiplies scheduling headroom with
/// imperceptible latency impact.
pub(crate) const OUTPUT_BUFFER_MS: u32 = 40;

pub(crate) use cmd::*;
pub(crate) use load::*;
pub(crate) use mix::ChannelMap;
pub(crate) use output::*;
pub(crate) use queue::*;
pub use ring::*;
pub(crate) use run::*;
pub use state::*;
pub(crate) use stream::*;
