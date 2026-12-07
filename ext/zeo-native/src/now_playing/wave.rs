//! Thin waveform progress bar for full-screen playback (whitelisted Rust
//! component `WaveBars`): [`zeo_engine::waveform::BARS`] rounded bars, bright
//! where played and dim where unplayed, with the bar under the playhead lit up
//! to the playhead. Bars grow from the floor height when switching tracks or
//! loading waveforms. Click/drag is handled by TSX's `Scrub` wrapper; this
//! component only paints.

use std::cell::Cell;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Instant;

use nsh_core::canvas::{FillRule, Num, PathOp};
use nsh_core::prelude::*;

/// Duration of the bar grow-in tween (seconds).
const GROW_SECS: f32 = 0.45;
/// Height of the waveform area.
const H: f32 = 26.0;

fn white_a(alpha: f32) -> AdaptiveColor {
    AdaptiveColor::rgb(0xffffff, 0xffffff).opacity(alpha)
}

/// Schedules one frame of the grow-in tween (`grow` eases out cubic 0->1); stops if generation changes.
fn schedule_grow(grow: Signal<f32>, generation: Rc<Cell<u64>>, my: u64, start: Instant) {
    request_animation_frame(move |now: Instant| {
        let t = (now.duration_since(start).as_secs_f32() / GROW_SECS).min(1.0);
        grow.set(1.0 - (1.0 - t).powi(3));
        if t < 1.0 && generation.get() == my {
            schedule_grow(grow, generation, my, start);
        }
    });
}

/// Props for `WaveBars`.
#[derive(Debug, Clone, PartialEq, Props)]
pub struct WaveBarsProps {
    /// Track path (waveforms are loaded by the component via in-memory LRU + SQLite cache).
    #[prop(default)]
    pub path: Prop<Option<SharedString>>,
    /// Playback progress (0..1; preview value while scrubbing).
    #[prop(default)]
    pub fraction: Prop<f64>,
}

/// Thin waveform progress bar.
#[component]
pub fn WaveBars(props: WaveBarsProps) -> impl IntoElement {
    let path = props.path;
    let fraction = props.fraction;
    let bars = signal(None::<Arc<Vec<f64>>>);
    effect(move || {
        let Some(p) = path.get() else {
            bars.set(None);
            return;
        };
        bars.set(None);
        spawn(async move {
            let key = p.clone();
            let got = blocking(move || {
                zeo_engine::waveform::waveform(std::path::Path::new(key.as_ref()))
            })
            .await
            .ok()
            .and_then(Result::ok);
            if untracked(|| path.get()).as_ref() == Some(&p) {
                bars.set(got);
            }
        });
    });
    let width = signal(0.0_f32);
    let grow = signal(0.0_f32);
    let grow_gen = Rc::new(Cell::new(0u64));
    effect(move || {
        let _ = bars.get();
        let my = grow_gen.get() + 1;
        grow_gen.set(my);
        if untracked(reduce_motion) {
            grow.set(1.0);
        } else {
            grow.set(0.0);
            schedule_grow(grow, grow_gen.clone(), my, Instant::now());
        }
    });
    // Playhead x-coordinate: read in canvas via its slot and sampled per frame on the native side.
    let head = animated_value(0.0);
    effect(move || {
        let w = width.get();
        head.set(fraction.get().clamp(0.0, 1.0) as f32 * w);
    });
    let painter = move || {
        let w = width.get();
        let grow_v = grow.get();
        let mut p = Painter::new();
        let head_n = p.num(&head);
        bars.with(|bars| {
            // While loading or on decode failure: all bars at normalized floor.
            let fallback =
                [zeo_engine::waveform::WaveformOptions::default().min; zeo_engine::waveform::BARS];
            let bars: &[f64] = match bars {
                Some(b) => b,
                None => &fallback,
            };
            let n = bars.len().max(1);
            let step = w / n as f32;
            let bar = (step * 0.45).clamp(1.5, 3.5);
            let dim = color(white_a(0.35));
            let lit = color(white_a(0.95));
            let floor = zeo_engine::waveform::WaveformOptions::default().min as f32;
            let radius = px(bar / 2.0);
            let mut rects = Vec::with_capacity(n);
            for (i, amp) in bars.iter().enumerate() {
                let a = floor + ((*amp as f32).clamp(0.0, 1.0) - floor) * grow_v;
                let bh = (a * H).max(bar);
                let x = i as f32 * step + (step - bar) / 2.0;
                rects.push(Bounds::new(
                    point(px(x), px((H - bh) / 2.0)),
                    size(px(bar), px(bh)),
                ));
            }
            // Batch dim bars and lit bars into one path fill each.
            if !rects.is_empty() {
                let mut draw = std::mem::take(&mut p).fill_color(dim).begin_path();
                for &rect in &rects {
                    draw = draw.round_rect(rect, radius);
                }
                p = draw.fill();
                let clip: Arc<[PathOp]> = Arc::new([PathOp::Rect([
                    Num::Const(0.0),
                    Num::Const(0.0),
                    head_n,
                    Num::Const(H),
                ])]);
                let mut draw_lit = std::mem::take(&mut p)
                    .save()
                    .clip_path(&clip, FillRule::NonZero)
                    .fill_color(lit)
                    .begin_path();
                for &rect in &rects {
                    draw_lit = draw_lit.round_rect(rect, radius);
                }
                p = draw_lit.fill().restore();
            }
        });
        p
    };
    view()
        .w_full()
        .h(px(H))
        .pointer_events(PointerEvents::None)
        .on_layout(move |frame: &Bounds<Points>| width.set(frame.size.width.0))
        .child(canvas(painter).w_full().h(px(H)))
}
