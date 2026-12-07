//! Icons: line icon set (`Icon`, Lucide, 24x24 SVG data: URI), app logo,
//! morphing play/pause button icon, and its static SVG variant (for tray bitmaps).
//!
//! - `glyph`: `Icon` enum and SVG bodies for each icon;
//! - `render`: tinting, caching by `(icon, size, color)`, and building `image` elements;
//! - `logo`: app icon (sourced from `resources/icon.svg`);
//! - `morph`: shared vertices for play/pause, `play_pause` canvas animation, and `play_pause_svg`.

mod glyph;
mod logo;
mod morph;
mod render;

pub use glyph::Icon;
pub use logo::{logo, logo_uri};
pub use morph::{MORPH_STROKE, PAUSE_SHAPES, PLAY_SHAPES, play_pause, play_pause_svg};
pub use render::{icon, icon_dyn, icon_uri};
