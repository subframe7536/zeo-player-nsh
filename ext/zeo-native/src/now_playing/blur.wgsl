// Progressive blur and edge fade for full-screen lyrics (used by `shader_effect` in `blur.rs`).
//
// Computed by viewport position rather than following the active line: a fixed
// clear band sits around the anchor (where the active line rests while
// auto-scrolling), ramping linearly to `max_radius` over `ramp`; during manual
// scroll, lines entering the band sharpen and the active line blurs out.
//
// Blur: golden-angle spiral sampling over a disk with Gaussian weights (`sigma`
// matches CSS `blur()` σ, disk radius SPREAD·σ), using 8 or 16 taps depending
// on `sigma`, with incremental rotation and weight recurrence to avoid trig/exp
// inside the loop; per-pixel pseudo-random spiral rotation turns undersampling
// patterns into fine noise. Accumulated in premultiplied alpha because text
// surrounds are transparent—averaging straight RGB would bleed black from
// transparent pixels and darken edges.

struct Uniforms {
    // Anchor position (fraction of viewport height).
    anchor: f32,
    // Clear band extent above / below the anchor (pt).
    clear_above: f32,
    clear_below: f32,
    // Distance (pt) outside the clear band where blur reaches max.
    ramp: f32,
    // Maximum blur (σ, pt).
    max_radius: f32,
    // 0..1: animated to 0 on hover (all sharp); always 0 for untimed lyrics.
    amount: f32,
    // Top / bottom edge fade zones (fraction of viewport height).
    fade_top: f32,
    fade_bottom: f32,
}

const SPREAD: f32 = 2.0;
// cos / sin of the golden angle (2.39996323 rad) to rotate the sample direction per step.
const COS_GOLDEN: f32 = -0.73736888;
const SIN_GOLDEN: f32 = 0.67549029;

fn premul(c: vec4f) -> vec4f {
    return vec4f(c.rgb * c.a, c.a);
}

fn sigma_at(y: f32) -> f32 {
    if (uniforms.amount <= 0.0) {
        return 0.0;
    }
    let anchor_y = nsh.size.y * uniforms.anchor;
    let clear_top = anchor_y - uniforms.clear_above;
    let clear_bottom = anchor_y + uniforms.clear_below;
    let d = max(max(clear_top - y, y - clear_bottom), 0.0);
    return uniforms.max_radius * uniforms.amount * clamp(d / max(uniforms.ramp, 1.0), 0.0, 1.0);
}

// Lines fade out near top/bottom edges, dropping linearly to 0 inside the fade zones.
fn edge_fade(y: f32) -> f32 {
    let h = nsh.size.y;
    let top = y / max(h * uniforms.fade_top, 1.0);
    let bottom = (h - y) / max(h * uniforms.fade_bottom, 1.0);
    return clamp(min(top, bottom), 0.0, 1.0);
}

fn blurred(uv: vec2f, sigma: f32) -> vec4f {
    let taps = select(16, 8, sigma < 1.8);
    let inv_n = 1.0 / f32(taps);
    let pixel = uv * nsh.size * nsh.scale;
    // Interleaved gradient noise: one rotation angle per pixel.
    let jitter = fract(52.9829189 * fract(dot(pixel, vec2f(0.06711056, 0.00583715)))) * 6.2831853;
    var dir = vec2f(cos(jitter), sin(jitter));
    let reach = sigma * SPREAD;
    let inv_size = 1.0 / max(nsh.size, vec2f(1.0));
    // Uniform disk sampling, t = (i + 0.5) / taps: Gaussian weight exp(-0.5·SPREAD²·t) updated by a constant factor.
    let k = 0.5 * SPREAD * SPREAD;
    let w_step = exp(-k * inv_n);
    var w = exp(-k * 0.5 * inv_n);
    var acc = vec4f(0.0);
    var total = 0.0;
    for (var i = 0; i < taps; i++) {
        let t = (f32(i) + 0.5) * inv_n;
        let offset = dir * (sqrt(t) * reach);
        acc += premul(sample_content(uv + offset * inv_size)) * w;
        total += w;
        w *= w_step;
        dir = vec2f(
            dir.x * COS_GOLDEN - dir.y * SIN_GOLDEN,
            dir.x * SIN_GOLDEN + dir.y * COS_GOLDEN,
        );
    }
    let p = acc / total;
    if (p.a <= 0.0) {
        return vec4f(0.0);
    }
    return vec4f(p.rgb / p.a, p.a);
}

fn shade(uv: vec2f) -> vec4f {
    let y = uv.y * nsh.size.y;
    let fade = edge_fade(y);
    if (fade <= 0.0) {
        return vec4f(0.0);
    }
    let sigma = sigma_at(y);
    var c: vec4f;
    if (sigma >= 0.3) {
        c = blurred(uv, sigma);
    } else {
        c = sample_content(uv);
    }
    return vec4f(c.rgb, c.a * fade);
}
