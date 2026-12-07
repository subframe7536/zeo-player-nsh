//! Full-screen lyrics scroller (whitelisted Rust component `LyricsScroller`):
//! auto-scrolls with playback (active line rests at [`ANCHOR`]), holds manual
//! scroll position after user interaction, and returns to the active line 3s
//! after the pointer leaves the lyrics area. Clicking a line seeks. Lines
//! blur progressively away from the clear band around the anchor and fade at
//! top/bottom edges (`blur` uses native blur / per-line blur / shader per
//! platform). The rest of the lyrics column (loading hint, offset bar) lives
//! in TSX.

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

use nsh_core::prelude::*;
use zeo_metadata::lyrics::LyricsOutput;

use super::blur::*;

/// Maximum width of the lyrics column.
pub(crate) const LYRICS: f32 = 520.0;
/// Viewport vertical fraction where the active line rests (slightly above center to show more upcoming lines).
pub(crate) const ANCHOR: f32 = 0.35;
/// Maximum time to wait for the active line to catch up after clicking a line before resuming normal follow.
pub(crate) const PENDING_WAIT: Duration = Duration::from_millis(1500);
/// Original lyric font size; translation is 2/3 of this when present.
pub(crate) const LYRIC_SIZE: f32 = 30.0;
/// Translation font size.
pub(crate) const TRANSLATION_SIZE: f32 = LYRIC_SIZE * 2.0 / 3.0;
/// Alpha for inactive original lines (white).
pub(crate) const IDLE_ALPHA: f32 = 0.3;
/// Alpha for the active original line.
pub(crate) const ACTIVE_ALPHA: f32 = 0.92;
/// Alpha for translation lines (constant, sitting between inactive and active original text).
pub(crate) const TRANSLATION_ALPHA: f32 = 0.5;
/// Duration for removing/restoring blur on pointer enter/leave.
#[cfg(not(target_os = "windows"))]
pub(crate) const BLUR_FADE_MS: f32 = 300.0;
/// Highlight transition duration: matches programmatic scroll (NSH scroll animation is 300 ms).
pub(crate) const SCROLL_MS: f32 = 300.0;

/// White with `alpha` opacity.
fn white_a(alpha: f32) -> AdaptiveColor {
    AdaptiveColor::rgb(0xffffff, 0xffffff).opacity(alpha)
}

/// `m:ss`。
fn format_time(seconds: f64) -> String {
    let total = if seconds.is_finite() && seconds > 0.0 {
        seconds.floor() as u64
    } else {
        0
    };
    format!("{}:{:02}", total / 60, total % 60)
}

/// Lyrics alignment.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LyricsAlign {
    Left,
    Center,
    Right,
}

fn align_of(s: &str) -> LyricsAlign {
    match s {
        "center" => LyricsAlign::Center,
        "right" => LyricsAlign::Right,
        _ => LyricsAlign::Left,
    }
}

pub(crate) fn text_align(
    st: nsh_core::element::StyleRefinement,
    align: LyricsAlign,
) -> nsh_core::element::StyleRefinement {
    match align {
        LyricsAlign::Left => st.text_left(),
        LyricsAlign::Center => st.text_center(),
        LyricsAlign::Right => st.text_right(),
    }
}

/// Opacity for original text: [`ACTIVE_ALPHA`] for active line, [`IDLE_ALPHA`] otherwise; untimed lyrics render as active.
pub(crate) fn original_opacity(timed: bool, active: bool) -> f32 {
    if active || !timed {
        ACTIVE_ALPHA
    } else {
        IDLE_ALPHA
    }
}

/// Active lyric line index (leads by 0.5s after the first 1s).
pub(crate) fn active_index(output: &LyricsOutput, time: f64) -> i64 {
    let target = time + if time > 1.0 { 0.5 } else { 0.0 };
    if target < 0.0 {
        return -1;
    }
    let pos = output.lines.partition_point(|line| line.time <= target);
    if pos > 0 && output.lines[pos - 1].time >= 0.0 {
        (pos - 1) as i64
    } else {
        -1
    }
}

/// Reactive inputs read by the scroller (all derived from props).
#[derive(Clone, Copy)]
struct Inputs {
    time: Signal<f64>,
    offset_ms: Memo<f64>,
    align: Memo<LyricsAlign>,
    timestamps: Memo<bool>,
    reveal: Memo<f64>,
    jump_to_label: Memo<SharedString>,
    no_timestamps_label: Memo<SharedString>,
}

/// Props for `LyricsScroller`.
#[derive(Debug, Clone, PartialEq, Props)]
pub struct LyricsScrollerProps {
    /// Track path (lyrics are loaded by the component, sharing the same cache as `Meta.lyrics`).
    #[prop(default)]
    pub path: Prop<Option<SharedString>>,
    /// Effective lyrics offset (ms, per-track + global; positive = earlier).
    #[prop(default)]
    pub offset_ms: Prop<f64>,
    /// Alignment: `"left"` / `"center"` / `"right"`.
    #[prop(default)]
    pub align: Prop<SharedString>,
    /// Show line timestamp on hover.
    #[prop(default)]
    pub timestamps: Prop<bool>,
    /// Progressive blur.
    #[prop(default)]
    pub blur: Prop<bool>,
    /// Incremented each time full-screen opens: snaps existing lyrics back to the active line.
    #[prop(default)]
    pub reveal: Prop<f64>,
    /// Accessibility label template for seeking to a line (e.g. `"Jump to {time}"`).
    #[prop(default)]
    pub jump_to_label: Prop<SharedString>,
    /// Hint shown when lyrics have no timestamps (e.g. `"No timestamps in lyrics"`).
    #[prop(default)]
    pub no_timestamps_label: Prop<SharedString>,
}

/// Full-screen lyrics scroller. Rebuilds when track path or blur toggle changes.
#[component]
pub fn LyricsScroller(props: LyricsScrollerProps) -> impl IntoElement {
    let path = props.path;
    let offset_ms = props.offset_ms;
    let align = props.align;
    let timestamps = props.timestamps;
    let blur = props.blur;
    let reveal = props.reveal;
    let jump_to_label = props.jump_to_label;
    let no_timestamps_label = props.no_timestamps_label;
    let inputs = Inputs {
        time: crate::player::time_signal(),
        offset_ms: computed(move || offset_ms.get()),
        align: computed(move || align_of(&align.get())),
        timestamps: computed(move || timestamps.get()),
        reveal: computed(move || reveal.get()),
        jump_to_label: computed(move || jump_to_label.get()),
        no_timestamps_label: computed(move || no_timestamps_label.get()),
    };
    let loaded = signal(None::<(SharedString, Arc<LyricsOutput>)>);
    effect(move || {
        let Some(p) = path.get() else {
            loaded.set(None);
            return;
        };
        spawn(async move {
            let key = p.clone();
            if let Ok((output, _)) = blocking(move || zeo_engine::Meta::lyrics(&key)).await
                && untracked(|| path.get()).as_ref() == Some(&p)
            {
                loaded.set(Some((p, Arc::new(output))));
            }
        });
    });
    let blur_on = computed(move || blur.get());
    view().flex_1().w_full().child(dynamic(move || {
        let lines = loaded.with(|l| l.as_ref().map(|(_, o)| o.clone()));
        let on = blur_on.get();
        untracked(move || match lines {
            Some(lines) if !lines.lines.is_empty() => {
                scroller_view(lines, on, inputs).into_element()
            }
            _ => view().into_element(),
        })
    }))
}

/// Line-by-line lyrics: auto-scrolls with playback (active line at [`ANCHOR`]),
/// preserves manual scroll position, resumes following 3s after pointer leaves,
/// seeks on line click, dims inactive lines, and applies progressive blur via
/// [`blur_effect`] when enabled. When blur is off or lyrics are untimed,
/// bypasses `shader_effect` (avoiding macOS per-frame `renderInContext:`
/// software rasterization) in favor of native `scroll` + `mask_linear` edge
/// fade.
fn scroller_view(lines: Arc<LyricsOutput>, blur_enabled: bool, p: Inputs) -> View {
    let scroller = element_ref();
    let viewport = signal(0.0_f32);
    let laid_ready = signal(false);
    let follow = signal(true);
    let hovered = signal(false);
    let dragging = Rc::new(std::cell::Cell::new(false));
    let timed = lines.timed;
    let count = lines.lines.len();
    let use_blur = timed && blur_enabled;
    // macOS uses CoreAnimation `PlainBlur`; Windows uses Direct2D per-line
    // `st.blur` + edge `.opacity`; other platforms (e.g. Linux) use `shader_effect`.
    let use_shader = use_blur && cfg!(not(any(target_os = "macos", target_os = "windows")));
    let cull_offscreen = use_shader || cfg!(target_os = "windows");
    // Pointer inside lyrics area: remove blur so lines are easy to read and click.
    // macOS / shader platforms drive blur opacity / shader uniform via a native
    // AnimatedValue (1 = blurred, 0 = all sharp).
    #[cfg(not(target_os = "windows"))]
    let blur_amount = animated_value(if use_blur { 1.0 } else { 0.0 });
    #[cfg(not(target_os = "windows"))]
    let fade_blur = Rc::new(move |to: f32| {
        if !use_blur {
            return;
        }
        if untracked(reduce_motion) {
            blur_amount.set(to);
        } else {
            let _ = blur_amount.timing(to, BLUR_FADE_MS, Easing::EaseOut);
        }
    });
    let line_ys: Rc<RefCell<Vec<f32>>> = Rc::new(RefCell::new(vec![0.0; count]));
    #[cfg(target_os = "windows")]
    let line_hs: Rc<RefCell<Vec<f32>>> = Rc::new(RefCell::new(vec![0.0; count]));
    let laid_seen: Rc<RefCell<Vec<bool>>> = Rc::new(RefCell::new(vec![false; count]));
    let laid_count = Rc::new(std::cell::Cell::new(0_usize));
    let last_scroll_y = Rc::new(std::cell::Cell::new(0.0_f32));
    // Windows / shader platforms: track the visible range (including top/bottom
    // buffers) from scroll position, marking distant rows `invisible()` (keeps
    // layout height, skips painting); Windows also updates edge fade and
    // per-row blur only for visible rows to avoid walking all lines.
    let vis_flags: Vec<Signal<bool>> = if cull_offscreen {
        (0..count).map(|_| signal(true)).collect()
    } else {
        Vec::new()
    };
    #[cfg(target_os = "windows")]
    let row_fades: Vec<Signal<f32>> = (0..count).map(|_| signal(1.0_f32)).collect();
    #[cfg(target_os = "windows")]
    let row_blurs: Vec<Signal<f32>> = if use_blur {
        (0..count).map(|_| signal(0.0_f32)).collect()
    } else {
        Vec::new()
    };
    let vis_range = Rc::new(std::cell::Cell::new((0_usize, count)));
    let update_visible = {
        let line_ys = line_ys.clone();
        #[cfg(target_os = "windows")]
        let line_hs = line_hs.clone();
        let vis_flags = vis_flags.clone();
        #[cfg(target_os = "windows")]
        let row_fades = row_fades.clone();
        #[cfg(target_os = "windows")]
        let row_blurs = row_blurs.clone();
        let vis_range = vis_range.clone();
        Rc::new(move |scroll_y: f32| {
            if !cull_offscreen || count == 0 || !laid_ready.get_untracked() {
                return;
            }
            let vp = viewport.get_untracked();
            if vp <= 0.0 {
                return;
            }
            let ys = line_ys.borrow();
            let min_y = scroll_y - vp * ANCHOR - 300.0;
            let max_y = scroll_y + vp * (1.0 - ANCHOR) + 250.0;
            let lo = ys.partition_point(|&y| y < min_y).saturating_sub(1);
            let hi = (ys.partition_point(|&y| y <= max_y) + 1).min(count);
            let (old_lo, old_hi) = vis_range.get();
            if (lo, hi) != (old_lo, old_hi) {
                vis_range.set((lo, hi));
                for i in old_lo..old_hi {
                    if i < lo || i >= hi {
                        vis_flags[i].set(false);
                    }
                }
                for i in lo..hi {
                    if i < old_lo || i >= old_hi {
                        vis_flags[i].set(true);
                    }
                }
            }
            #[cfg(target_os = "windows")]
            {
                let hs = line_hs.borrow();
                let is_hovered = hovered.get_untracked();
                for i in lo..hi {
                    let center = vp * ANCHOR + ys[i] + hs[i] * 0.5 - scroll_y;
                    let fade = edge_fade(center, vp);
                    if (row_fades[i].get_untracked() - fade).abs() > 1e-3 {
                        row_fades[i].set(fade);
                    }
                    if let Some(blur_sig) = row_blurs.get(i) {
                        // Skip offscreen blur updates for fully faded or buffered rows to avoid redundant draw_layered repaints.
                        let b = if is_hovered || fade <= 0.0 {
                            0.0
                        } else {
                            blur_at(center, vp)
                        };
                        if (blur_sig.get_untracked() - b).abs() > 1e-3 {
                            blur_sig.set(b);
                        }
                    }
                }
            }
        })
    };
    let target: Rc<RefCell<Option<(f32, std::time::Instant)>>> = Rc::default();
    let resume: Rc<RefCell<Option<Spawned<()>>>> = Rc::default();
    let last_followed = Rc::new(RefCell::new(-1_i64));
    // Wait for `active_line` to catch up after clicking a line: before the seek
    // takes effect, `active_line` still points to the old line and following it
    // would scroll back before scrolling to the target.
    let pending: Rc<RefCell<Option<(i64, std::time::Instant)>>> = Rc::default();
    let prev_time = Rc::new(RefCell::new(-1.0_f64));
    // Split config into read-only memos so unrelated `s.library` updates (e.g. play count) don't wake every row.
    let align = p.align;
    let show_timestamps = p.timestamps;
    // Active line index: time + effective offset (per-track + global, positive = earlier).
    let active_line = {
        let lines = lines.clone();
        computed(move || {
            let time = p.time.get();
            if !lines.timed {
                return -1;
            }
            active_index(&lines, time + p.offset_ms.get() / 1000.0)
        })
    };
    // Each row owns a highlight signal flipped in O(1) by a single effect (only
    // old and new rows) so line changes don't wake every row's reactive closure.
    let initial_active = if timed {
        untracked(|| active_line.get())
    } else {
        -1
    };
    let active_rows: Vec<Signal<bool>> = if timed {
        (0..count)
            .map(|idx| signal(idx as i64 == initial_active))
            .collect()
    } else {
        Vec::new()
    };
    if timed {
        let flags = active_rows.clone();
        let prev = std::cell::Cell::new(initial_active);
        effect(move || {
            let next = active_line.get();
            let old = prev.replace(next);
            if old == next {
                return;
            }
            if let Ok(i) = usize::try_from(old)
                && let Some(sig) = flags.get(i)
            {
                sig.set(false);
            }
            if let Ok(i) = usize::try_from(next)
                && let Some(sig) = flags.get(i)
            {
                sig.set(true);
            }
        });
    }

    // Snap to the active line without animation when opening full-screen (or
    // when lyrics finish loading); stay hidden until positioned so the top
    // doesn't flash first.
    //
    // A line's position is its y inside the lyrics column (below the top
    // spacer): since the top spacer is `viewport * ANCHOR`, the scroll offset
    // that places line `i` at the anchor is simply its y, independent of
    // viewport height (avoiding stale positions when the spacer resizes).
    let placed = signal(false);
    let offset_of = {
        let line_ys = line_ys.clone();
        move |index: i64| {
            usize::try_from(index)
                .ok()
                .and_then(|i| line_ys.borrow().get(i).copied())
        }
    };
    let scroll_to_line = {
        let target = target.clone();
        let offset_of = offset_of.clone();
        Rc::new(move |index: i64| {
            let Some(y) = offset_of(index) else { return };
            *target.borrow_mut() = Some((y, std::time::Instant::now()));
            scroller.scroll_to(point(px(0.0), px(y)), true);
        })
    };

    // Resume following 3s after pointer leaves the lyrics area: scroll back to
    // the active line directly (flipping `follow` alone wouldn't move until the
    // active line changes).
    let schedule_resume = {
        let resume = resume.clone();
        let last_followed = last_followed.clone();
        let scroll_to_line = scroll_to_line.clone();
        Rc::new(move || {
            if !timed || follow.get_untracked() || resume.borrow().is_some() {
                return;
            }
            let last_followed = last_followed.clone();
            let scroll_to_line = scroll_to_line.clone();
            *resume.borrow_mut() = Some(set_timeout(Duration::from_secs(3), move || {
                let index = active_line.get_untracked();
                *last_followed.borrow_mut() = index;
                follow.set(true);
                if index >= 0 {
                    scroll_to_line(index);
                }
            }));
        })
    };
    let schedule_when_idle = {
        let dragging = dragging.clone();
        let schedule_resume = schedule_resume.clone();
        Rc::new(move || {
            if !hovered.get_untracked() && !dragging.get() {
                schedule_resume();
            }
        })
    };

    // Initial placement: runs in its own task (not inside the follow effect,
    // which re-runs with playback time and would cancel the task, leaving lyrics
    // hidden). Once layout is ready, scrolls without animation for 3 consecutive
    // frames (re-reading line positions in case content size settles late) then
    // reveals; capped at 600 ms.
    {
        let target = target.clone();
        let offset_of = offset_of.clone();
        let last_followed = last_followed.clone();
        let last_scroll_y = last_scroll_y.clone();
        let update_visible = update_visible.clone();
        spawn(async move {
            let start = std::time::Instant::now();
            let mut settled = 0;
            loop {
                next_frame().await;
                let ready = viewport.get_untracked() > 0.0 && laid_ready.get_untracked();
                if ready {
                    let index = active_line.get_untracked();
                    if index < 0 {
                        break;
                    }
                    if let Some(y) = offset_of(index) {
                        *last_followed.borrow_mut() = index;
                        *target.borrow_mut() = Some((y, std::time::Instant::now()));
                        last_scroll_y.set(y);
                        scroller.scroll_to(point(px(0.0), px(y)), false);
                        settled += 1;
                        if settled >= 3 {
                            break;
                        }
                    }
                }
                if start.elapsed() >= Duration::from_millis(600) {
                    break;
                }
            }
            update_visible(last_scroll_y.get());
            placed.set(true);
        });
    }

    // Playback progression: scroll to follow on line changes or seek jumps.
    {
        let last_followed = last_followed.clone();
        let pending = pending.clone();
        let scroll_to_line = scroll_to_line.clone();
        effect(move || {
            let ready = viewport.get() > 0.0 && laid_ready.get();
            let time = p.time.get();
            let index = active_line.get();
            // Initial placement is handled above; don't follow before it completes.
            if !ready || !placed.get() {
                return;
            }
            let jumped = {
                let mut prev = prev_time.borrow_mut();
                let jumped = *prev >= 0.0 && (time - *prev).abs() > 1.5;
                *prev = time;
                jumped
            };
            {
                let mut wait = pending.borrow_mut();
                if let Some((line, at)) = *wait {
                    if index != line && at.elapsed() < PENDING_WAIT {
                        return;
                    }
                    *wait = None;
                }
            }
            if !follow.get() || index < 0 || (index == *last_followed.borrow() && !jumped) {
                return;
            }
            *last_followed.borrow_mut() = index;
            scroll_to_line(index);
        });
    }

    // Re-opened while closing (lyrics weren't rebuilt): snap back to active line and resume following.
    {
        let last_followed = last_followed.clone();
        let resume = resume.clone();
        let pending = pending.clone();
        let target = target.clone();
        let last_scroll_y = last_scroll_y.clone();
        let update_visible = update_visible.clone();
        let reveal = p.reveal;
        let first = std::cell::Cell::new(true);
        effect(move || {
            reveal.get();
            if first.replace(false) {
                return;
            }
            untracked(|| {
                if let Some(task) = resume.borrow_mut().take() {
                    task.cancel();
                }
                *pending.borrow_mut() = None;
                follow.set(true);
                let index = active_line.get();
                *last_followed.borrow_mut() = index;
                // Lyrics stay visible (no hide): jump directly without animation.
                if let Some(y) = offset_of(index) {
                    *target.borrow_mut() = Some((y, std::time::Instant::now()));
                    last_scroll_y.set(y);
                    update_visible(y);
                    scroller.scroll_to(point(px(0.0), px(y)), false);
                }
            });
        });
    }

    let interrupt = {
        let target = target.clone();
        let resume = resume.clone();
        let schedule_when_idle = schedule_when_idle.clone();
        Rc::new(move || {
            *target.borrow_mut() = None;
            follow.set(false);
            if let Some(task) = resume.borrow_mut().take() {
                task.cancel();
            }
            schedule_when_idle();
        })
    };

    let rows = lines.lines.iter().enumerate().map(|(index, line)| {
        let i = index as i64;
        let seekable = line.time >= 0.0;
        let time = line.time;
        let content = line.raw_content.trim().to_owned();
        let content = if content.is_empty() {
            "· · ·".to_owned()
        } else {
            content
        };
        let metadata = line.metadata;
        let active_sig = active_rows.get(index).copied();
        let vis_sig = vis_flags.get(index).copied();
        #[cfg(target_os = "windows")]
        let row_fade_sig = row_fades[index];
        #[cfg(target_os = "windows")]
        let row_blur_sig = row_blurs.get(index).copied();
        let line_ys = line_ys.clone();
        #[cfg(target_os = "windows")]
        let line_hs = line_hs.clone();
        let laid_seen = laid_seen.clone();
        let laid_count = laid_count.clone();
        let resume = resume.clone();
        let last_followed = last_followed.clone();
        let pending = pending.clone();
        let scroll_to_line = scroll_to_line.clone();
        let orig_text = text(content)
            .style_with(move |st| text_align(st, align.get()))
            .text_size(px(if metadata { 16.0 } else { LYRIC_SIZE }))
            .line_height(px(if metadata { 24.0 } else { LYRIC_SIZE * 1.3 }))
            .font_weight(if metadata {
                FontWeight::MEDIUM
            } else {
                FontWeight::BOLD
            })
            .text_color(white_a(1.0));
        // Highlight fade on line change: keep text color pure white and animate
        // opacity natively (`IDLE_ALPHA` / `ACTIVE_ALPHA`); untimed lyrics stay
        // statically highlighted without reactivity or transitions.
        let orig_text = if let Some(active) = active_sig {
            orig_text
                .opacity(move || original_opacity(true, active.get()))
                .transition_opacity()
                .ease_out()
                .duration(SCROLL_MS)
        } else {
            orig_text.opacity(original_opacity(false, false))
        };
        let content_view = view()
            .max_w(px(LYRICS))
            .style_with(move |st| match align.get() {
                LyricsAlign::Left => st.self_start().items_start(),
                LyricsAlign::Center => st.self_center().items_center(),
                LyricsAlign::Right => st.self_end().items_end(),
            })
            .py(px(14.0))
            .px(px(20.0))
            .rounded(px(12.0))
            .gap(px(4.0))
            // Hover highlight wraps only the text, while the whole row triggers it (outer group).
            .group_hover(|st| st.bg(white_a(0.07)))
            .transition_colors()
            .duration(150.0)
            .child(orig_text)
            .child(line.trans_content.clone().map(|trans| {
                text(trans)
                    .style_with(move |st| text_align(st, align.get()))
                    .text_size(px(TRANSLATION_SIZE))
                    .line_height(px(TRANSLATION_SIZE * 1.4))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(white_a(TRANSLATION_ALPHA))
            }));
        #[cfg(target_os = "windows")]
        let content_view = if let Some(blur_sig) = row_blur_sig {
            content_view.style_with(move |st| {
                let b = blur_sig.get();
                if b > 0.0 { st.blur(px(b)) } else { st }
            })
        } else {
            content_view
        };
        // Timestamp badge: sits at row end (flipped to start via flex_row_reverse
        // when right-aligned), vertically centered, fades in on hover. Only
        // seekable rows attach a slot; omitted when disabled so it doesn't
        // block clicks.
        let stamp = seekable.then(|| {
            when(
                move || show_timestamps.get(),
                move || {
                    view()
                        .flex_shrink_0()
                        .self_center()
                        .h(px(22.0))
                        .px(px(8.0))
                        .style_with(move |st| {
                            if align.get() == LyricsAlign::Right {
                                st.mr(px(6.0))
                            } else {
                                st.ml(px(6.0))
                            }
                        })
                        .justify_center()
                        .rounded(px(6.0))
                        .bg(AdaptiveColor::rgb(0x1c2230, 0x1c2230).opacity(0.75))
                        .pointer_events(PointerEvents::None)
                        .opacity(0.0)
                        .group_hover(|st| st.opacity(1.0))
                        .transition_opacity()
                        .duration(150.0)
                        .child(
                            text(format_time(time))
                                .text_size(px(12.0))
                                .line_height(px(12.0))
                                .font_weight(FontWeight::MEDIUM)
                                .tabular_nums()
                                .text_color(white_a(0.8)),
                        )
                },
            )
        });
        // `on_layout` only attaches to a raw view (`Interactive` isn't on component
        // elements): outer view measures position and wraps the button. Button
        // handles press/accessibility; timestamp slot lives inside its content row.
        let row = view().w_full().group();
        let row = if let Some(vis) = vis_sig {
            row.style_when(move || !vis.get(), |st| st.invisible())
        } else {
            row
        };
        #[cfg(target_os = "windows")]
        let row = row.opacity(move || row_fade_sig.get());
        row.child(
            nsh_base::button()
                .w_full()
                .accessibility_label(if seekable {
                    let tmpl = p.jump_to_label.get();
                    let t_str = format_time(time);
                    if tmpl.is_empty() {
                        format!("Jump to {t_str}")
                    } else {
                        tmpl.replace("{time}", &t_str)
                    }
                } else {
                    String::new()
                })
                // Color lives on text: original changes with highlight, translation stays constant.
                .child(
                    view()
                        .w_full()
                        .style_with(move |st| {
                            if align.get() == LyricsAlign::Right {
                                st.flex_row_reverse()
                            } else {
                                st.flex_row()
                            }
                        })
                        .items_center()
                        .child(view().flex_1().min_w(px(0.0)).child(content_view))
                        .child(stamp),
                )
                .on_press(move |_: &()| {
                    if seekable {
                        if let Some(task) = resume.borrow_mut().take() {
                            task.cancel();
                        }
                        // Scroll directly to the clicked line; don't follow until highlight catches up.
                        *pending.borrow_mut() = Some((i, std::time::Instant::now()));
                        *last_followed.borrow_mut() = i;
                        // Seek using effective offset (per-track + global; positive = earlier, so subtract).
                        let offset = p.offset_ms.get_untracked() / 1000.0;
                        zeo_engine::Player::global().seek((time - offset).max(0.0));
                        scroll_to_line(i);
                        follow.set(true);
                    }
                }),
        )
        .on_layout(move |frame: &Bounds<Points>| {
            line_ys.borrow_mut()[index] = frame.origin.y.0;
            #[cfg(target_os = "windows")]
            {
                line_hs.borrow_mut()[index] = frame.size.height.0;
            }
            if !laid_ready.get_untracked() {
                let mut seen = laid_seen.borrow_mut();
                if !seen[index] {
                    seen[index] = true;
                    let n = laid_count.get() + 1;
                    laid_count.set(n);
                    drop(seen);
                    if n >= count {
                        laid_ready.set(true);
                    }
                }
            }
        })
    });

    let user_scroll = interrupt.clone();
    let drag = interrupt;
    let drag_start_state = dragging.clone();
    let drag_end_state = dragging.clone();
    let drag_end_schedule = schedule_when_idle.clone();
    let enter_resume = resume.clone();
    let leave_schedule = schedule_when_idle;
    #[cfg(not(target_os = "windows"))]
    let (blur_in, blur_out) = (fade_blur.clone(), fade_blur);
    #[cfg(target_os = "windows")]
    let (win_enter_scroll, win_enter_update) = (last_scroll_y.clone(), update_visible.clone());
    #[cfg(target_os = "windows")]
    let (win_leave_scroll, win_leave_update) = (last_scroll_y.clone(), update_visible.clone());
    let resize_scroll_y = last_scroll_y.clone();
    let resize_update = update_visible.clone();
    let scroll_view = scroll()
        .flex_1()
        .opacity(move || if placed.get() { 1.0_f32 } else { 0.0 })
        .scrollbar(false)
        .element_ref(&scroller)
        .on_layout(move |frame: &Bounds<Points>| {
            let h = frame.size.height.0;
            if (viewport.get_untracked() - h).abs() > 0.5 {
                viewport.set(h);
                resize_update(resize_scroll_y.get());
            }
        })
        .on_scroll(move |e: &ScrollEvent| {
            let y = e.offset.y.0;
            last_scroll_y.set(y);
            update_visible(y);
            // Programmatic scroll: within ~0.7s of animation start or already near target.
            let ours = target
                .borrow()
                .is_some_and(|(t, at)| at.elapsed().as_millis() < 700 || (y - t).abs() < 64.0);
            if !ours && follow.get_untracked() {
                user_scroll();
            }
        })
        .on_scroll_drag_start(move |_: &Point<Points>| {
            drag_start_state.set(true);
            drag();
        })
        .on_scroll_drag_end(move |_: &Point<Points>| {
            drag_end_state.set(false);
            drag_end_schedule();
        })
        .child(
            view()
                .w_full()
                .child(view().h(move || px(viewport.get() * ANCHOR)))
                .child(view().w_full().children(rows))
                .child(view().h(move || px(viewport.get() * (1.0 - ANCHOR)))),
        );
    #[cfg(target_os = "macos")]
    let body: AnyElement = if use_blur {
        native_blur_view(scroll_view, viewport, &blur_amount).into_element()
    } else {
        edge_fade_view(scroll_view).into_element()
    };
    #[cfg(target_os = "windows")]
    let body: AnyElement = scroll_view.into_element();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let body: AnyElement = if use_blur {
        blur_effect(scroll_view, &blur_amount).into_element()
    } else {
        edge_fade_view(scroll_view).into_element()
    };
    view()
        .flex_1()
        .w_full()
        .on_mouse_enter(move |_: &MouseEvent| {
            hovered.set(true);
            if let Some(task) = enter_resume.borrow_mut().take() {
                task.cancel();
            }
            #[cfg(not(target_os = "windows"))]
            blur_in(0.0);
            #[cfg(target_os = "windows")]
            if use_blur {
                win_enter_update(win_enter_scroll.get());
            }
        })
        .on_mouse_leave(move |_: &MouseEvent| {
            hovered.set(false);
            #[cfg(not(target_os = "windows"))]
            blur_out(1.0);
            #[cfg(target_os = "windows")]
            if use_blur {
                win_leave_update(win_leave_scroll.get());
            }
            leave_schedule();
        })
        .child((!timed).then(|| {
            text(move || {
                let s = p.no_timestamps_label.get();
                if s.is_empty() {
                    SharedString::from("No timestamps in lyrics")
                } else {
                    s
                }
            })
            .text_center()
            .text_size(px(11.0))
            .line_height(px(11.0))
            .letter_spacing(px(0.6))
            .text_color(white_a(0.4))
            .pb(px(8.0))
        }))
        .child(body)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn translation_sits_between_idle_and_active_originals() {
        assert!(original_opacity(true, false) < TRANSLATION_ALPHA);
        assert!(original_opacity(true, true) > TRANSLATION_ALPHA);
    }
}
