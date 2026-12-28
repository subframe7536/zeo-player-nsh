//! Derived track data: lofty metadata reading (duration, tags, cover, technical specs, this crate),
//! original cover cache (`covers`), LRC lyrics parsing (`lyrics`), and CUE splitting (`cue`).
//! Audio decoding, waveform generation, and conversion live in separate crates.
//! Aligned with ap-spec AudioMetadata fields (`title` falls back to filename stem, `artist` falls
//! back to Unknown Artist, `album` falls back to Unknown Album; multiple artists joined with `; `).

pub mod covers;
pub mod cue;
pub mod export;
pub mod lyrics;
pub mod rename;
pub mod write;

mod cache;
mod read;
mod technical;
#[cfg(test)]
mod tests;

pub use zeo_types::meta::{CacheEntry, MetaInfo, ReplayGain, file_stamp};

pub use cache::*;
pub use read::*;
