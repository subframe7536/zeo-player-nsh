//! Progressive blur and top/bottom edge fade for the lyrics area.
//!
//! - **macOS**: Wrapping the scroll area in `shader_effect` triggers
//!   `renderInContext:` CPU software rasterization and texture upload every
//!   frame on the main thread, dropping frames on high-refresh displays. NSH's
//!   macOS backend natively supports `mask_linear` and masked `backdrop_blur`
//!   (`NshPlainBlur`, hardware `CABackdropLayer` Gaussian blur without material
//!   tinting) for full CoreAnimation GPU compositing.
//! - **Windows**: Avoids `maskImage`, and partial repaints of `backdropFilter`
//!   leave bright artifacts (see `upstream.md`), whereas regular views support
//!   `filter: blur()` natively (Direct2D `decor::draw_layered`). Windows
//!   therefore also bypasses `shader_effect`, updating per-line `st.blur()` and
//!   edge `.opacity()` by viewport position for visible lines only, while
//!   off-screen lines use `invisible()` to skip drawing.
//! - **Other platforms (e.g. Linux)**: Uses `shader_effect` + WGSL
//!   (`blur.wgsl`) for per-pixel progressive blur and edge fade on the GPU;
//!   renders children as-is if GPU shaders are unavailable.

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
use std::sync::LazyLock;

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
use nsh_core::shader::Shader;

// Windows uses per-line blur and only needs the pure math helpers from this file.
#[cfg_attr(target_os = "windows", allow(unused_imports))]
use nsh_core::prelude::*;

use super::lyrics::{ANCHOR, LYRIC_SIZE};

/// Height of one lyric line: 14pt top/bottom padding + original text line height (`lyrics_scroller` row).
const LINE_H: f32 = 14.0 * 2.0 + LYRIC_SIZE * 1.3;
/// Clear band: ~1.25 lines above the anchor (previous line) to ~2.25 lines
/// below (active + next line), leaving room for bilingual/wrapped lines while
/// keeping the blur region tight.
const CLEAR_ABOVE: f32 = LINE_H * 1.25;
const CLEAR_BELOW: f32 = LINE_H * 2.25;
/// Distance (pt) outside the clear band where blur reaches max: ~4 lines.
const RAMP: f32 = 260.0;
/// Maximum blur (σ, pt).
const MAX_BLUR: f32 = 4.0;
/// Top fade zone (fraction of viewport height), smaller than [`ANCHOR`] so the clear band is unaffected.
pub(crate) const EDGE_TOP: f32 = 0.18;
/// Bottom fade zone.
pub(crate) const EDGE_BOTTOM: f32 = 0.28;

/// Compiled once and shared across full-screen sessions (`Shader::clone` just
/// increments a refcount). Logs and falls back to unblurred lyrics on failure
/// (e.g. if nsh-core's `shader` feature is disabled).
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
static SHADER: LazyLock<Option<Shader>> = LazyLock::new(|| {
    Shader::compile(include_str!("blur.wgsl"))
        .inspect_err(|e| eprintln!("zeo-player: lyrics blur shader compile failed: {e}"))
        .ok()
});

/// Top and bottom y-coordinates (in viewport space) of the clear band for
/// `viewport` height: fixed around the anchor regardless of active line or
/// scroll position.
pub(crate) fn clear_band(viewport: f32) -> (f32, f32) {
    let anchor = viewport * ANCHOR;
    (anchor - CLEAR_ABOVE, anchor + CLEAR_BELOW)
}

/// Blur radius at viewport y-coordinate (used by Windows per-line `st.blur`):
/// 0 inside the clear band, ramping linearly to `MAX_BLUR` over `RAMP`,
/// quantized to 0.5 pt steps to reduce off-screen repaints during scrolling.
#[cfg(any(target_os = "windows", test))]
pub(crate) fn blur_at(y: f32, viewport: f32) -> f32 {
    let (top, bottom) = clear_band(viewport);
    let d = (top - y).max(y - bottom).max(0.0);
    let raw = MAX_BLUR * (d / RAMP).clamp(0.0, 1.0);
    let q = (raw * 2.0).round() * 0.5;
    if q < 0.5 { 0.0 } else { q }
}

/// Edge fade opacity at viewport y-coordinate (used by Windows per-line
/// `.opacity`): drops linearly to 0 inside top/bottom fade zones, quantized to
/// 0.02 steps to reduce jittered writes.
#[cfg(any(target_os = "windows", test))]
pub(crate) fn edge_fade(y: f32, viewport: f32) -> f32 {
    if viewport <= 0.0 {
        return 1.0;
    }
    let top = y / (viewport * EDGE_TOP).max(1.0);
    let bottom = (viewport - y) / (viewport * EDGE_BOTTOM).max(1.0);
    let raw = top.min(bottom).clamp(0.0, 1.0);
    (raw * 50.0).round() / 50.0
}

/// Linear gradient mask for edge fade (used by macOS native `CALayer.mask` and other masked platforms).
#[cfg(not(target_os = "windows"))]
pub(crate) fn edge_fade_view(content: impl IntoElement) -> View {
    view()
        .flex_1()
        .w_full()
        .mask_linear(
            deg(180.0),
            [
                (transparent_black(), percentage(0.0)),
                (black(), percentage(EDGE_TOP)),
                (black(), percentage(1.0 - EDGE_BOTTOM)),
                (transparent_black(), percentage(1.0)),
            ],
        )
        .child(content)
}

/// Vertical mask stops for a single `backdrop_blur` overlay: transparent inside
/// the clear band, transitioning to opaque across `[start_offset, end_offset]`.
#[cfg(any(target_os = "macos", test))]
pub(crate) fn blur_mask_stops(h: f32, start_offset: f32, end_offset: f32) -> Vec<ColorStop> {
    if h <= 1.0 {
        // Keep non-empty stops so macOS always uses `PlainBlur` instead of system tinted material.
        return vec![
            (transparent_black(), percentage(0.0)).into(),
            (transparent_black(), percentage(1.0)).into(),
        ];
    }
    let (clear_top, clear_bottom) = clear_band(h);
    let top_full = (clear_top - end_offset).clamp(0.0, h) / h;
    let top_zero = (clear_top - start_offset).clamp(0.0, h) / h;
    let bot_zero = (clear_bottom + start_offset).clamp(0.0, h) / h;
    let bot_full = (clear_bottom + end_offset).clamp(0.0, h) / h;
    vec![
        (black(), percentage(0.0)).into(),
        (black(), percentage(top_full)).into(),
        (transparent_black(), percentage(top_zero)).into(),
        (transparent_black(), percentage(bot_zero)).into(),
        (black(), percentage(bot_full)).into(),
        (black(), percentage(1.0)).into(),
    ]
}

/// macOS native GPU progressive blur: edge-faded native scroll view underneath,
/// overlaid with two masked `backdrop_blur` layers (`NshPlainBlur`) whose
/// overall opacity is driven by `amount` for hover unblur transitions.
#[cfg(target_os = "macos")]
pub(crate) fn native_blur_view(
    content: impl IntoElement,
    viewport: Signal<f32>,
    amount: &AnimatedValue,
) -> View {
    let layer = |radius: f32, start: f32, end: f32| {
        view()
            .absolute()
            .inset_0()
            .pointer_events(PointerEvents::None)
            .backdrop_blur(px(radius))
            .mask_linear(deg(180.0), move || {
                blur_mask_stops(viewport.get(), start, end)
            })
    };
    view()
        .flex_1()
        .w_full()
        .child(edge_fade_view(content))
        .child(
            view()
                .absolute()
                .inset_0()
                .pointer_events(PointerEvents::None)
                .bind_opacity(amount)
                .child(layer(MAX_BLUR * 0.5, 0.0, RAMP * 0.55))
                .child(layer(MAX_BLUR, RAMP * 0.3, RAMP)),
        )
}

/// Wraps `content` (lyrics scroller) in the blur shader effect (non-macOS/Windows platforms).
/// `amount` is the platform-driven animation value (1 = positional blur, 0 = all clear on hover).
#[cfg(not(any(target_os = "macos", target_os = "windows")))]
pub(crate) fn blur_effect(content: impl IntoElement, amount: &AnimatedValue) -> ShaderView {
    let effect = shader_effect().flex_1().w_full();
    let Some(shader) = SHADER.clone() else {
        return effect.child(content);
    };
    effect
        .source(shader)
        .uniform("anchor", ANCHOR)
        .uniform("clear_above", CLEAR_ABOVE)
        .uniform("clear_below", CLEAR_BELOW)
        .uniform("ramp", RAMP)
        .uniform("max_radius", MAX_BLUR)
        .uniform("amount", amount)
        .uniform("fade_top", EDGE_TOP)
        .uniform("fade_bottom", EDGE_BOTTOM)
        .child(content)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn blur_shader_compiles() {
        let source = include_str!("blur.wgsl");
        if let Err(e) = nsh_core::shader::Shader::compile(source) {
            panic!("lyrics blur shader compile failed: {e}");
        }
    }

    #[test]
    fn clear_band_holds_the_anchor_line_and_its_neighbours() {
        let (top, bottom) = clear_band(1000.0);
        let anchor = 1000.0 * ANCHOR;
        // Active line top sits at the anchor when following: previous, active, and next lines are all inside the band.
        assert!(
            top <= anchor - 60.0 && bottom >= anchor + 120.0,
            "{top}..{bottom}"
        );
        // Shifts proportionally with viewport height while keeping band width constant.
        let (top2, bottom2) = clear_band(500.0);
        assert!(((bottom - top) - (bottom2 - top2)).abs() < 1e-3);
    }

    #[test]
    fn blur_mask_stops_are_non_empty_and_monotonic() {
        // Keep non-empty transparent stops before layout so macOS doesn't fall back to system tinted material.
        let zero = blur_mask_stops(0.0, 0.0, 140.0);
        assert_eq!(zero.len(), 2);
        let stops = blur_mask_stops(800.0, 0.0, 140.0);
        assert_eq!(stops.len(), 6);
        let pcts: Vec<f32> = stops
            .iter()
            .map(|s| match s.position {
                Some(DefiniteLength::Fraction(p)) => p.0,
                other => panic!("expected fraction stop, got {other:?}"),
            })
            .collect();
        for w in pcts.windows(2) {
            assert!(w[0] <= w[1] + 1e-6, "stops must be monotonic: {pcts:?}");
        }
    }

    #[test]
    fn windows_blur_and_edge_fade_match_clear_band() {
        let vp = 800.0;
        let (top, bottom) = clear_band(vp);
        // Inside clear band: blur is 0 and edge opacity is 1.
        assert_eq!(blur_at((top + bottom) * 0.5, vp), 0.0);
        assert_eq!(edge_fade((top + bottom) * 0.5, vp), 1.0);
        // Outside clear band: blur increases and edge fade approaches 0.
        assert!(blur_at(bottom + 300.0, vp) > 0.0);
        assert_eq!(edge_fade(0.0, vp), 0.0);
        assert_eq!(edge_fade(vp, vp), 0.0);
    }
}
