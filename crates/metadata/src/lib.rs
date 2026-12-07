//! Derived track data: lofty metadata reading (duration, tags, cover, technical specs, this crate),
//! cover thumbnail cache (`covers`), LRC lyrics parsing (`lyrics`), and CUE splitting (`cue`).
//! Audio decoding / encoding (`codec`, `waveform`, `convert`) lives in `zeo-engine`.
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
#[cfg(test)]
mod tests;

pub use zeo_types::meta::{CacheEntry, MetaInfo, ReplayGain, file_stamp};

pub use cache::*;
pub use read::*;
