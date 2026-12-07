//! Shared glyphs, static SVG, and morph animation for the play/pause icon:
//! the UI button ([`play_pause`] canvas animation) and tray bitmap (`zeo-shell`,
//! rasterized via `nsh_core::svg`) use the exact same vertices and stroke.

use nsh_core::prelude::*;

/// Morph duration and easing (approximation of easeOutQuart).
const MORPH_MS: f32 = 320.0;
const MORPH_EASE: Easing = Easing::Bezier(0.25, 1.0, 0.5, 1.0);

/// Morph between play and pause icons: two quadrilaterals that form a triangle
/// when playing (left half and right half of the triangle, same color across the seam)
/// and each become a vertical bar when paused.
/// Filled with a rounded stroke of width [`MORPH_STROKE`], whose corner radius is
/// half the stroke width. Coordinates are on a 24x24 grid, inset by half of the
/// extra stroke width relative to the reference shapes (play triangle
/// (7, 4.3)–(18.7, 12)–(7, 19.7), pause bars 6–9 / 15–18 × 6–18, stroke 2):
/// the triangle shrinks around its incenter and each bar insets by 0.75 on all four
/// sides, so the outer contour matches the reference after thickening the stroke.
pub const PLAY_SHAPES: [[(f32, f32); 4]; 2] = [
    [(7.75, 5.69), (12.91, 9.09), (12.91, 14.91), (7.75, 18.31)],
    [(12.91, 9.09), (17.34, 12.0), (17.34, 12.0), (12.91, 14.91)],
];
pub const PAUSE_SHAPES: [[(f32, f32); 4]; 2] = [
    [(6.75, 6.75), (8.25, 6.75), (8.25, 17.25), (6.75, 17.25)],
    [(15.75, 6.75), (17.25, 6.75), (17.25, 17.25), (15.75, 17.25)],
];
/// Stroke width (on a 24x24 grid); corner radius is half of this.
pub const MORPH_STROKE: f32 = 3.5;

/// Static SVG version of `play_pause`: for bitmap targets (tray icons) to rasterize
/// via `nsh_core::svg::rasterize`, matching the button's geometry—same vertices,
/// fill, and `MORPH_STROKE` rounded stroke. When `tile` is true, places a light-green
/// gradient rounded square behind the glyph (22% corner radius ≈ app icon's squircle;
/// Windows tray needs a light-outer/dark-inner backdrop, and the tile does not scale
/// with `scale`). `dy` shifts the glyph vertically in the 24x24 grid (positive = down):
/// macOS menu bar text sits optically ~1 unit higher than the geometric center, so the
/// icon shifts accordingly. `scale` scales the glyph around the grid center (12,12)
/// (macOS menu bar uses 0.8 to keep it smaller than full-bleed; Windows uses 2/3).
pub fn play_pause_svg(pause: bool, tile: bool, dy: f32, scale: f32) -> String {
    let mut d = String::new();
    for [a, b, c, e] in if pause { PAUSE_SHAPES } else { PLAY_SHAPES } {
        d += &format!(
            "M{} {}L{} {}L{} {}L{} {}Z",
            a.0, a.1, b.0, b.1, c.0, c.1, e.0, e.1
        );
    }
    let tile = tile
        .then_some(
            "<defs><linearGradient id=\"g\" x1=\"0\" y1=\"0\" x2=\"24\" y2=\"24\" \
             gradientUnits=\"userSpaceOnUse\"><stop stop-color=\"#f0ffd1\"/>\
             <stop offset=\".5\" stop-color=\"#deffe5\"/><stop offset=\"1\" stop-color=\"#dafff6\"/>\
             </linearGradient></defs><rect width=\"24\" height=\"24\" rx=\"5.3\" fill=\"url(#g)\"/>",
        )
        .unwrap_or_default();
    // Wrap the glyph in a transform: translate moves the scale center (12,12)
    // back to the origin plus `dy` vertical shift; p' = t + scale·p, centered at (12, 12+dy).
    let tx = 12.0 * (1.0 - scale);
    let ty = tx + dy;
    format!(
        "<svg xmlns=\"http://www.w3.org/2000/svg\" width=\"24\" height=\"24\" viewBox=\"0 0 24 24\">\
         {tile}<g transform=\"translate({tx},{ty}) scale({scale})\">\
         <path d=\"{d}\" fill=\"#246449\" stroke=\"#246449\" \
         stroke-width=\"{MORPH_STROKE}\" stroke-linejoin=\"round\"/></g></svg>"
    )
}

/// Play/pause button icon: shows pause when `playing` is true, morphing vertices
/// on toggle. Vertices are bound to an animated value read by the platform at
/// draw time so morphing does not re-run UI code. Switches immediately when
/// system "reduce motion" is enabled.
pub fn play_pause(
    size: f32,
    playing: impl Fn() -> bool + 'static,
    tint: impl Fn() -> AdaptiveColor + 'static,
) -> CanvasView {
    let target = |on: bool| if on { 1.0 } else { 0.0 };
    let morph = animated_value(target(untracked(&playing)));
    effect(move || {
        let to = target(playing());
        if untracked(reduce_motion) {
            morph.set(to);
        } else {
            let _ = morph.timing(to, MORPH_MS, MORPH_EASE);
        }
    });
    let lerp = move |a: f32, b: f32| morph.interpolate(&[0.0, 1.0], &[a, b]);
    let points: [[(AnimatedNode, AnimatedNode); 4]; 2] = std::array::from_fn(|s| {
        std::array::from_fn(|i| {
            let (play, pause) = (PLAY_SHAPES[s][i], PAUSE_SHAPES[s][i]);
            (lerp(play.0, pause.0), lerp(play.1, pause.1))
        })
    });
    let scale = size / 24.0;
    canvas(move || {
        let c = color(tint());
        let mut p = Painter::new()
            .scale(scale, scale)
            .fill_color(c)
            .stroke_color(c)
            .line_width(MORPH_STROKE)
            .line_join(nsh_core::canvas::LineJoin::Round)
            .begin_path();
        for [a, b, c, d] in &points {
            p = p
                .move_to(&a.0, &a.1)
                .line_to(&b.0, &b.1)
                .line_to(&c.0, &c.1)
                .line_to(&d.0, &d.1)
                .close_path();
        }
        p.fill().stroke()
    })
    .size(px(size))
    .pointer_events(PointerEvents::None)
}
