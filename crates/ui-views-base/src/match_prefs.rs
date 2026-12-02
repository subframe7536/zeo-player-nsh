//! 在线匹配偏好（数据源 / 策略 / 写入字段）的共用控件：元数据页「批量自动
//! 匹配」弹窗与设置 → 其他 →「在线匹配」用同一套，改动立即存进 `library.json`。

use nsh_core::prelude::*;

use zeo_types::config::{MatchFields, MatchPrefs, MatchSource, MatchStrictness, WritePolicy};
use zeo_ui_components::checkbox::checkbox;
use zeo_ui_store::theme::*;

/// 跟随配置的偏好草稿：控件改它即写回配置（`store::set_match_prefs`），
/// 别处（弹窗 / 设置页）改了配置也同步回来——`computed` 只在值变了才触发。
pub fn persisted_match_prefs() -> Signal<MatchPrefs> {
    let saved = computed(zeo_ui_store::match_prefs);
    let draft = signal(saved.get_untracked());
    effect(move || draft.set(saved.get()));
    effect(move || {
        let next = draft.get();
        if untracked(|| saved.get()) != next {
            zeo_ui_store::set_match_prefs(next);
        }
    });
    draft
}

/// 复选框 + 文字（文字也可点：checkbox 自带无障碍名）。
fn check_row(
    label: &'static str,
    checked: impl Fn() -> bool + Copy + 'static,
    on_toggle: impl Fn(bool) + 'static,
) -> View {
    view()
        .flex_row()
        .items_center()
        .gap(px(6.0))
        .child(checkbox(checked, || false, label, on_toggle))
        .child(
            text(label)
                .text_size(px(13.0))
                .line_height(px(14.0))
                .text_color(fg()),
        )
}

/// 表单用的紧凑开关（`30×18` 轨道 + `12×12` 滑块），高度与 16pt checkbox / 13pt 文字齐平。
fn compact_switch(
    checked: impl Fn() -> bool + 'static,
    label: impl Into<SharedString>,
    on_change: impl Fn(bool) + 'static,
) -> nsh_base::SwitchElement {
    nsh_base::switch()
        .checked(checked)
        .accessibility_label(label.into())
        .on_change(move |next: &bool| on_change(*next))
        .track_style(|st| {
            st.w(px(30.0))
                .h(px(18.0))
                .p(px(2.0))
                .rounded_full()
                .bg(muted())
                .border_1()
                .border_color(border())
                .transition_colors()
                .duration(150.0)
                .checked(|st| st.bg(primary()).border_color(primary()))
        })
        .thumb_style(|st| {
            st.size(px(12.0))
                .rounded_full()
                .bg(AdaptiveColor::rgb(0xffffff, 0xffffff))
                .shadow_sm()
                .transition_transform()
                .duration(150.0)
                .checked(|st| st.translate_x(px(12.0)))
        })
}

fn switch_row(
    label: &'static str,
    checked: impl Fn() -> bool + 'static,
    on_change: impl Fn(bool) + 'static,
) -> View {
    view()
        .flex_row()
        .items_center()
        .gap(px(6.0))
        .child(compact_switch(checked, label, on_change))
        .child(
            text(label)
                .text_size(px(13.0))
                .line_height(px(14.0))
                .text_color(fg()),
        )
}

/// 数据源：各平台一个复选框（勾选顺序即瀑布回退的优先级）。
pub fn match_sources(prefs: Signal<MatchPrefs>) -> View {
    view().flex_row().flex_wrap().gap(px(12.0)).children(
        MatchSource::PROVIDERS
            .into_iter()
            .map(|src| {
                check_row(
                    src.label(),
                    move || prefs.with(|p| p.batch_sources.contains(&src)),
                    move |on| {
                        prefs.update(|p| {
                            if on {
                                if !p.batch_sources.contains(&src) {
                                    p.batch_sources.push(src);
                                }
                            } else {
                                p.batch_sources.retain(|s| *s != src);
                            }
                        });
                    },
                )
                .into_element()
            })
            .collect::<Vec<_>>(),
    )
}

/// 策略：智能聚合（多源并发合并打分）与严格匹配（标准 / 宽松）。
pub fn match_strategy(prefs: Signal<MatchPrefs>) -> View {
    view()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(18.0))
        .child(switch_row(
            "智能聚合",
            move || prefs.with(|p| p.batch_smart),
            move |v| prefs.update(|p| p.batch_smart = v),
        ))
        .child(switch_row(
            "严格匹配",
            move || prefs.with(|p| p.strictness == MatchStrictness::Standard),
            move |on| {
                prefs.update(|p| {
                    p.strictness = if on {
                        MatchStrictness::Standard
                    } else {
                        MatchStrictness::Relaxed
                    };
                });
            },
        ))
}

/// 写入字段：各字段复选框 + 覆盖 / 侧车选项（两行字段 + 分隔线 + 选项行）。
pub fn match_write_fields(prefs: Signal<MatchPrefs>) -> View {
    let field_cell =
        |label: &'static str, get: fn(&MatchFields) -> bool, set: fn(&mut MatchFields, bool)| {
            check_row(
                label,
                move || prefs.with(|p| get(&p.fields)),
                move |v| prefs.update(|p| set(&mut p.fields, v)),
            )
            .flex_1()
            .min_w(px(0.0))
        };

    let row1 = view()
        .flex_row()
        .items_center()
        .gap(px(8.0))
        .child(field_cell("标题", |f| f.title, |f, v| f.title = v))
        .child(field_cell("艺术家", |f| f.artist, |f, v| f.artist = v))
        .child(field_cell("专辑", |f| f.album, |f, v| f.album = v))
        .child(field_cell(
            "专辑艺术家",
            |f| f.album_artist,
            |f, v| f.album_artist = v,
        ))
        .child(field_cell("年份", |f| f.year, |f, v| f.year = v));

    let row2 = view()
        .flex_row()
        .items_center()
        .gap(px(8.0))
        .child(field_cell("音轨号", |f| f.track, |f, v| f.track = v))
        .child(field_cell("碟号", |f| f.disc, |f, v| f.disc = v))
        .child(field_cell("封面", |f| f.cover, |f, v| f.cover = v))
        .child(field_cell("歌词", |f| f.lyrics, |f, v| f.lyrics = v))
        .child(view().flex_1().min_w(px(0.0)));

    let options_row = view()
        .flex_row()
        .flex_wrap()
        .items_center()
        .gap(px(18.0))
        .child(switch_row(
            "覆盖已有字段",
            move || prefs.with(|p| p.write_policy == WritePolicy::Overwrite),
            move |on| {
                prefs.update(|p| {
                    p.write_policy = if on {
                        WritePolicy::Overwrite
                    } else {
                        WritePolicy::FillEmpty
                    };
                });
            },
        ))
        .child(switch_row(
            "封面保存为同名图片文件",
            move || prefs.with(|p| p.fields.cover_sidecar),
            move |v| prefs.update(|p| p.fields.cover_sidecar = v),
        ))
        .child(switch_row(
            "歌词保存为同名 .lrc 文件",
            move || prefs.with(|p| p.fields.lyrics_sidecar),
            move |v| prefs.update(|p| p.fields.lyrics_sidecar = v),
        ));

    view()
        .gap(px(10.0))
        .child(view().gap(px(8.0)).child(row1).child(row2))
        .child(view().h(px(1.0)).w_full().bg(border().opacity(0.6)))
        .child(options_row)
}
