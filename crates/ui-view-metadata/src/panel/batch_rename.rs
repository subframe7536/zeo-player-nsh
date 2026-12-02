use super::*;

use zeo_ui_components::form::{dialog_content, dialog_footer, dialog_header, modal};

/// 常用模板预设：点一下整个替换当前模板。
const RENAME_PRESETS: [&str; 5] = [
    "{track:02d} - {title}",
    "{artist} - {title}",
    "{title}",
    "{album} - {track:02d} - {title}",
    "{artist} - {album} - {title}",
];

/// 占位符速查（与 `rename::Template` 认的名字一一对应）：点一下追加到模板末尾。
const PLACEHOLDERS: [(&str, &str); 15] = [
    ("{title}", "标题"),
    ("{artist}", "艺术家"),
    ("{album}", "专辑"),
    ("{album_artist}", "专辑艺术家"),
    ("{genre}", "流派"),
    ("{year}", "年份"),
    ("{track}", "音轨号"),
    ("{track_total}", "音轨总数"),
    ("{disc}", "碟号"),
    ("{disc_total}", "碟总数"),
    ("{composer}", "作曲"),
    ("{conductor}", "指挥"),
    ("{lyricist}", "作词"),
    ("{publisher}", "发行商"),
    ("{filename}", "原文件名（不含扩展名）"),
];

/// 批量重命名弹窗（工具栏入口，作用于当前所选）：模板输入 + 预设 +
/// 占位符速查 + 前几首的改名预览；「重命名 N 首」直接执行。N 只算真要
/// 改名的：CUE 分轨（不支持改名）、文件名不可用、重名的跳过（预览下方
/// 一句说明原因），渲染后不变的也不算；一首都没有时按钮禁用。执行失败
/// 留在弹窗状态行，全部成功自动收弹窗（表格里的行随 `apply_moves` 换到新路径）。
pub(crate) fn rename_dialog(
    order: Rc<Vec<String>>,
    entries: Rc<HashMap<String, TrackEntry>>,
    sample: Rc<Vec<TrackEntry>>,
    rows: Signal<HashMap<String, Arc<MetaRow>>>,
    selected: Signal<BTreeSet<String>>,
    open: Signal<bool>,
) -> AnyElement {
    let m = order.len();
    let tpl = signal(String::new());
    let error = computed(move || template_error(&tpl.get()));
    let applying = signal(false);
    let note = signal(Option::<String>::None);
    let close = move || open.set(false);
    let append = move |token: &'static str| tpl.update(|t| t.push_str(token));
    let caption = |label: &'static str| {
        text(label)
            .text_size(px(12.0))
            .line_height(px(12.0))
            .font_weight(FontWeight::SEMIBOLD)
            .text_color(muted_fg())
    };
    let presets = view().flex_row().flex_wrap().gap(px(6.0)).children(
        RENAME_PRESETS
            .iter()
            .map(|preset| {
                let preset = *preset;
                text_button(Variant::Outline, Size::Xs, None, preset, move || {
                    tpl.set(preset.to_owned())
                })
                .into_element()
            })
            .collect::<Vec<_>>(),
    );
    let cheatsheet = scroll().max_h(px(188.0)).child(
        view().children(
            PLACEHOLDERS
                .iter()
                .map(|(token, name)| {
                    let token = *token;
                    view()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .h(px(28.0))
                        .px(px(8.0))
                        .rounded(px(RADIUS_MD))
                        .role(AccessibilityRole::Button)
                        .label(format!("插入 {token}"))
                        .cursor(Cursor::Pointer)
                        .hover(|st| st.bg(hover()))
                        .on_press(move || append(token))
                        .child(
                            text(token)
                                .w(px(120.0))
                                .text_size(px(12.0))
                                .line_height(px(12.0))
                                .text_color(fg()),
                        )
                        .child(
                            text(*name)
                                .flex_1()
                                .min_w(px(0.0))
                                .number_of_lines(1)
                                .text_size(px(12.0))
                                .line_height(px(12.0))
                                .text_color(muted_fg()),
                        )
                        .into_element()
                })
                .collect::<Vec<_>>(),
        ),
    );
    // 当前模板下的改名计划（后台线程算：要查目标文件是否已存在）。`None`
    // = 正在算；模板改了旧结果作废（`generation`）。按钮上的数字只算真要
    // 改名的，CUE 分轨 / 不可用 / 重名的跳过、不计入。
    let plan = signal(Option::<Result<RenamePlan, String>>::None);
    let generation = Rc::new(std::cell::Cell::new(0u64));
    effect({
        let (order, entries) = (order.clone(), entries.clone());
        move || {
            let template = tpl.get();
            let current = generation.get() + 1;
            generation.set(current);
            let inputs = untracked(|| rows.with(|map| rename_inputs(&order, &entries, map)));
            plan.set(None);
            let generation = generation.clone();
            spawn(async move {
                let Ok(result) = blocking(move || plan_renames(&template, &inputs)).await else {
                    return;
                };
                if generation.get() == current {
                    plan.try_set(Some(result));
                }
            });
        }
    });
    let renamable = computed(move || {
        plan.with(|p| match p {
            Some(Ok(p)) => Some(p.renames.len()),
            _ => None,
        })
    });
    let apply = move || {
        // 执行时按此刻的标签重算一遍（行可能刚加载完），仍是跳过有问题的。
        let inputs = rows.with_untracked(|map| rename_inputs(&order, &entries, map));
        let planned = match plan_renames(&tpl.get_untracked(), &inputs) {
            Ok(plan) => plan.renames,
            Err(message) => {
                note.set(Some(message));
                return;
            }
        };
        if planned.is_empty() {
            return; // 按钮此时已禁用，这里只兜底
        }
        applying.set(true);
        note.set(None);
        rename_files(planned, rows, selected, move |failures| {
            applying.set(false);
            if failures.is_empty() {
                open.set(false);
            } else {
                note.set(Some(format!(
                    "{} 个重命名失败：{}",
                    failures.len(),
                    brief(&failures)
                )));
            }
        });
    };
    let content = dialog_content(520.0)
        // 右上角关闭钮：脱离标题行贴角放（内容盒自带 24pt 内边距，
        // 再叠 32pt 的命中框就显得悬空了），24pt 小命中框压在角上。
        .child(
            view()
                .absolute()
                .top(px(8.0))
                .right(px(8.0))
                .child(icon_button(
                    || Icon::Close,
                    12.0,
                    "关闭重命名模板",
                    muted_fg,
                    close,
                )),
        )
        .child(dialog_header(
            "重命名模板",
            Some("只修改文件名，同名 .lrc 与封面图片一起改名。模板按当前标签值渲染，点「重命名 N 首」立即执行。"),
        ))
        .child(
            view()
                .gap(px(6.0))
                .child(
                    text_input(false)
                        .label("模板")
                        .placeholder("{track:02d} - {title}")
                        .value(move || tpl.get())
                        .on_change(move |t: &str| tpl.set(t.to_owned())),
                )
                .child(when(
                    move || error.get().is_some(),
                    move || {
                        text(move || error.get().unwrap_or_default())
                            .text_size(px(12.0))
                            .line_height(px(16.0))
                            .text_color(nsh_base::theme().destructive)
                    },
                ))
                .child(preview_list(move || {
                    more_note(
                        rename_preview(&tpl.get(), &sample, &rows.get()),
                        m,
                        sample.len(),
                    )
                }))
                .child(when(
                    move || plan.with(|p| matches!(p, Some(Ok(p)) if !p.skipped.is_empty())),
                    move || {
                        text(move || {
                            plan.with(|p| match p {
                                Some(Ok(p)) => p.skipped_summary().unwrap_or_default(),
                                _ => String::new(),
                            })
                        })
                        .text_size(px(12.0))
                        .line_height(px(16.0))
                        .text_color(muted_fg())
                    },
                )),
        )
        .child(view().gap(px(8.0)).child(caption("预设")).child(presets))
        .child(
            view()
                .gap(px(6.0))
                .child(caption("占位符（点一下追加到模板末尾）"))
                .child(cheatsheet)
                .child(
                    text("补零写 {track:02d}；要写字面大括号用 {{ 和 }}。")
                        .text_size(px(11.0))
                        .text_color(faint()),
                ),
        )
        .child(when(
            move || note.with(|n| n.is_some()),
            move || {
                text(move || note.with(|n| n.clone().unwrap_or_default()))
                    .number_of_lines(2)
                    .text_size(px(12.0))
                    .text_color(muted_fg())
            },
        ))
        .child(
            dialog_footer()
                .child(text_button(
                    Variant::Ghost,
                    Size::Default,
                    None,
                    "清除模板",
                    move || tpl.set(String::new()),
                ))
                .child(dynamic(move || {
                    // 数字只算真要改名的；还在算时不写数字。
                    let label = match renamable.get() {
                        Some(n) => format!("重命名 {n} 首"),
                        None => "重命名".to_owned(),
                    };
                    let apply = apply.clone();
                    text_button(Variant::Default, Size::Default, None, label, move || apply())
                        .accessibility_label("执行重命名")
                        // 空模板 / 模板报错 / 没有可改名的 / 正在改都不让按
                        // （报错已在输入框下标红）。
                        .disabled(move || {
                            tpl.with(|t| t.trim().is_empty())
                                || error.get().is_some()
                                || renamable.get().unwrap_or(0) == 0
                                || applying.get()
                        })
                        .into_element()
                })),
        );
    modal(content, close)
}
