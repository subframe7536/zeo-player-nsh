//! 全屏播放的歌词滚动区（白名单 Rust 组件 `LyricsScroller`）：跟随时间滚动（当前行
//! 停在 [`ANCHOR`] 处），用户滚动后保持手动位置，鼠标移出歌词区 3 秒后回到高亮行；
//! 点击行 seek；离锚点附近的清晰带越远越模糊、上下边缘淡出（`blur`，按平台走原生
//! 模糊 / 行级模糊 / shader）。歌词列的其余部分（载入提示、偏移栏）在 TSX。

use std::cell::RefCell;
use std::rc::Rc;
use std::sync::Arc;
use std::time::Duration;

use nsh_core::prelude::*;
use zeo_metadata::lyrics::LyricsOutput;

use super::blur::*;

/// 歌词列最大宽度。
pub(crate) const LYRICS: f32 = 520.0;
/// 当前歌词行停在视口从上往下的这个比例处（偏上，下方留出更多后续歌词）。
pub(crate) const ANCHOR: f32 = 0.35;
/// 点击某行后，最多等这么久让高亮换到这一行（之后照常跟随）。
pub(crate) const PENDING_WAIT: Duration = Duration::from_millis(1500);
/// 歌词原文字号；有译文时译文是它的 2/3。
pub(crate) const LYRIC_SIZE: f32 = 30.0;
/// 译文字号。
pub(crate) const TRANSLATION_SIZE: f32 = LYRIC_SIZE * 2.0 / 3.0;
/// 未高亮原文的颜色（白色透明度）。
pub(crate) const IDLE_ALPHA: f32 = 0.3;
/// 高亮原文的颜色。
pub(crate) const ACTIVE_ALPHA: f32 = 0.92;
/// 译文的颜色，任何时候都不变，位于高亮与未高亮原文之间。
pub(crate) const TRANSLATION_ALPHA: f32 = 0.5;
/// 鼠标移入 / 移出歌词区时，模糊去掉 / 恢复的过渡时长。
#[cfg(not(target_os = "windows"))]
pub(crate) const BLUR_FADE_MS: f32 = 300.0;
/// 高亮过渡的时长：与程序滚动一致（NSH 滚动动画 300 ms）。
pub(crate) const SCROLL_MS: f32 = 300.0;

/// 白色（`alpha` 透明度）。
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

/// 歌词对齐。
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

/// 原文的不透明度：高亮行 [`ACTIVE_ALPHA`]、其余 [`IDLE_ALPHA`]；无时间轴的歌词按高亮显示。
pub(crate) fn original_opacity(timed: bool, active: bool) -> f32 {
    if active || !timed {
        ACTIVE_ALPHA
    } else {
        IDLE_ALPHA
    }
}

/// 当前歌词行（提前 0.5 s，开头 1 s 内不提前）。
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

/// 滚动区读的输入（都由 props 派生）。
#[derive(Clone, Copy)]
struct Inputs {
    time: Signal<f64>,
    offset_ms: Memo<f64>,
    align: Memo<LyricsAlign>,
    timestamps: Memo<bool>,
    reveal: Memo<f64>,
}

/// `LyricsScroller` 的 props。
#[derive(Debug, Clone, PartialEq, Props)]
pub struct LyricsScrollerProps {
    /// 曲目路径（歌词由组件自己读，与 `Meta.lyrics` 同一份缓存）。
    #[prop(default)]
    pub path: Prop<Option<SharedString>>,
    /// 生效的歌词偏移（毫秒，每曲 + 全局；正值提前）。
    #[prop(default)]
    pub offset_ms: Prop<f64>,
    /// 对齐：`"left"` / `"center"` / `"right"`。
    #[prop(default)]
    pub align: Prop<SharedString>,
    /// 悬停歌词行显示该行时间。
    #[prop(default)]
    pub timestamps: Prop<bool>,
    /// 渐进模糊。
    #[prop(default)]
    pub blur: Prop<bool>,
    /// 每次打开全屏加一：已有的歌词回到高亮行。
    #[prop(default)]
    pub reveal: Prop<f64>,
}

/// 全屏播放的歌词滚动区。路径换了、模糊开关变了整个重建。
#[component]
pub fn LyricsScroller(props: LyricsScrollerProps) -> impl IntoElement {
    let path = props.path;
    let offset_ms = props.offset_ms;
    let align = props.align;
    let timestamps = props.timestamps;
    let blur = props.blur;
    let reveal = props.reveal;
    let inputs = Inputs {
        time: crate::player::time_signal(),
        offset_ms: computed(move || offset_ms.get()),
        align: computed(move || align_of(&align.get())),
        timestamps: computed(move || timestamps.get()),
        reveal: computed(move || reveal.get()),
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

/// 行级歌词：跟随时间滚动（当前行停在 [`ANCHOR`] 处），用户滚动后保持
/// 手动位置，鼠标移出歌词区 3 s 后回到高亮行；点击行 seek；未高亮的行
/// 更暗；开启模糊时用 [`blur_effect`]，关闭模糊或无时间轴时彻底绕开
/// `shader_effect`（避免 macOS 每帧 `renderInContext:` 软光栅化），直接
/// 走原生 `scroll` + `mask_linear` 边缘淡出。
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
    // macOS 走原生 CoreAnimation `PlainBlur`；Windows 走原生 Direct2D 行级
    // `st.blur` + 边缘 `.opacity`；其余平台（如 Linux）走 `shader_effect`。
    let use_shader = use_blur && cfg!(not(any(target_os = "macos", target_os = "windows")));
    let cull_offscreen = use_shader || cfg!(target_os = "windows");
    // 指针在歌词区域内：去掉模糊（看清再点）。macOS / shader 平台用平台原生
    // AnimatedValue 直接驱动模糊不透明度 / shader uniform（1 模糊，0 全部清晰）。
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
    // Windows / shader 平台：按滚动位置维护视口内（含上下缓冲）的可见区间，
    // 把远处行设为 `invisible()`（保留布局高度、跳过绘制）；Windows 顺带只为
    // 视口内可见行更新边缘淡出与行级模糊，避免遍历整首歌词。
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
                        // 完全淡出或视口外缓冲区行跳过离屏模糊更新，避免无意义 draw_layered 重绘。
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
    // 点击某行后等高亮换到这一行再跟随：seek 生效前 `active_line` 还是
    // 旧行，跟随它会先滚回旧行再滚到目标行。
    let pending: Rc<RefCell<Option<(i64, std::time::Instant)>>> = Rc::default();
    let prev_time = Rc::new(RefCell::new(-1.0_f64));
    // 配置拆成只读 memo：播放计数等无关的 `s.library` 更新不会唤醒每一行。
    let align = p.align;
    let show_timestamps = p.timestamps;
    // 当前歌词行：时间 + 生效偏移（每曲 + 全局，正值 = 提前）。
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
    // 每行各自持有一个高亮信号，由单个 effect 仅翻转旧行与新行（O(1)），
    // 避免每次换行唤醒全部行的响应式闭包。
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

    // 打开全屏（或歌词刚载入）时直接定位到高亮行，不带动画；定位好之前
    // 歌词隐藏，不会先显示开头再滚过去。
    //
    // 行的位置量的是它在歌词列（上方留白之下的那一层）里的 y：上方留白
    // 正好是 `viewport * ANCHOR`，所以把第 i 行放到锚点的滚动偏移就是它的
    // y，与视口高度无关。留白随视口高度变化时不会用到过期的位置。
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

    // 鼠标移出歌词区后 3 秒恢复跟随：直接滚回当前高亮行（只把
    // `follow` 置回去不会动——高亮行没变时时间推进的 effect 会跳过）。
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

    // 首次定位：组件自己的任务（不放在跟随的 effect 里：那个 effect 随
    // 播放时间重跑，里面起的任务会跟着结束，歌词就一直隐藏）。等布局就绪
    // 后逐帧不带动画地定位，连续三帧（每次重新读行的位置，内容尺寸可能
    // 晚几帧提交）后显示；最多等 600 ms，到时无论如何都显示。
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

    // 时间推进：行变化或 seek 跳变时滚动跟随。
    {
        let last_followed = last_followed.clone();
        let pending = pending.clone();
        let scroll_to_line = scroll_to_line.clone();
        effect(move || {
            let ready = viewport.get() > 0.0 && laid_ready.get();
            let time = p.time.get();
            let index = active_line.get();
            // 首次定位由上面的任务做；定位好之前不跟随。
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

    // 收起途中又打开时歌词还在（没有重建）：同样直接回到高亮行，恢复跟随。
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
                // 歌词一直在显示，不隐藏：直接跳过去（不带动画）。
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
        // 高亮换行的明暗渐变：文字颜色不在样式过渡里，画成纯白、用不透明度
        // 走原生过渡（未高亮 IDLE_ALPHA、高亮 ACTIVE_ALPHA）；无时间轴歌词
        // 静态高亮，不挂响应式与过渡。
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
            // 高亮只包住文字本身，触发区是整行（外层是 group）。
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
        // 时间戳：占位在行尾（右对齐时借 flex_row_reverse 翻到行首）、垂直居中，
        // 悬停浮现。仅可 seek 的行挂单个槽位；开关关掉时不占槽、不挡点击。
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
        // `on_layout` 只能挂在裸 view 上（`Interactive` 不在组件元素上）：
        // 外层量位置、包按钮。按钮管按压与无障碍，时间戳槽在按钮内容行里。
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
                    if zeo_types::prefs::is_zh() {
                        format!("跳到 {}", format_time(time))
                    } else {
                        format!("Jump to {}", format_time(time))
                    }
                } else {
                    String::new()
                })
                // 颜色在文字上：原文随高亮变化，译文始终不变。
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
                        // 直接滚到点的这一行；跟随在高亮换过来之前不动。
                        *pending.borrow_mut() = Some((i, std::time::Instant::now()));
                        *last_followed.borrow_mut() = i;
                        // 按生效偏移（每曲 + 全局）跳：正值提前，行时间减去它。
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
            // 程序滚动：动画进行中（约 0.7 s 内）或已到目标附近。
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
            text(zeo_types::prefs::tr(
                "歌词无时间信息",
                "No timestamps in lyrics",
            ))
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
