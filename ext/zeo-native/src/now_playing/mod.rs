//! 全屏播放里留在 Rust 的两个组件（迁移白名单）：歌词滚动区 [`LyricsScroller`]
//! 与细波形进度 [`WaveBars`]。页面的其余部分在 `src/views/now-playing/`。

mod blur;
mod lyrics;
mod wave;

pub use lyrics::LyricsScroller;
pub use wave::WaveBars;
