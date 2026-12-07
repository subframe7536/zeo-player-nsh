//! The two full-screen now-playing components kept in Rust (migration
//! whitelist): the lyrics scroller [`LyricsScroller`] and the thin waveform
//! progress bar [`WaveBars`]. The rest of the page lives in
//! `src/views/now-playing/`.

mod blur;
mod lyrics;
mod wave;

pub use lyrics::LyricsScroller;
pub use wave::WaveBars;
