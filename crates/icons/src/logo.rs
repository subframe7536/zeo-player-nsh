//! App icon (title bar logo).

use nsh_core::element::Image;
use nsh_core::prelude::*;

use crate::render::percent_encode;

/// SVG version of the app icon: uses `resources/icon.svg` directly, sharing the same artwork.
/// The source root element declares 1024x1024; replace the root tag with a `viewBox` and display size
/// (see `render` module docs: the declared size is the rasterization size, and rendering at 1024
/// then downscaling to ~10-20pt looks blurry).
pub fn logo_uri(size: f32) -> SharedString {
    let svg = include_str!("../../../resources/icon.svg").replacen(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"1024\" height=\"1024\" fill=\"none\">",
        &format!("<svg xmlns=\"http://www.w3.org/2000/svg\" viewBox=\"0 0 1024 1024\" width=\"{size}\" height=\"{size}\" fill=\"none\">"),
        1,
    );
    format!("data:image/svg+xml,{}", percent_encode(&svg)).into()
}

/// App icon (title bar): logo at `size` points.
pub fn logo(size: f32) -> Image {
    image(logo_uri(size))
        .size(px(size))
        .pointer_events(PointerEvents::None)
}
