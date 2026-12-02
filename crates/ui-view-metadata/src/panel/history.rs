use super::*;
use crate::contains_ignore_case;

use std::collections::HashSet;

use zeo_ui_components::form::{dialog_content, dialog_footer, dialog_header, modal};

/// 工具栏「显示列」旁的历史入口：外框钮只放历史图标（悬停出「标签历史」
/// 提示），无论当前是否选中曲目均可点击打开 [`history_dialog`]。
pub(crate) fn history_button(open: Signal<bool>) -> AnyElement {
    tipped(
        shell(Variant::Outline, Size::IconSm)
            .accessibility_label("标签历史")
            .on_press(move |_: &()| open.set(true))
            .child(icon(Icon::History, 14.0, muted_fg)),
        "标签历史",
    )
    .into_element()
}

/// 标签历史查看范围。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum HistoryScope {
    /// 只看与当前选中曲目有交集的批次。
    Selected,
    /// 查看最近保留的全部历史批次。
    All,
}

/// 标签历史弹窗：支持查看「当前选中」或「全部历史」，按摘要 / 文件名 /
/// 字段名 / 旧值搜索，展开批次查看每首曲目被改字段的旧值，并支持在批次内
/// 多选曲目按子集还原。还原本身也记成新批次，刷新后出现在最上面。
pub(crate) fn history_dialog(
    selected_paths: Vec<String>,
    rows: Signal<HashMap<String, Arc<MetaRow>>>,
    open: Signal<bool>,
    reload: Signal<u32>,
) -> AnyElement {
    history_dialog_with(
        selected_paths,
        rows,
        open,
        reload,
        Rc::new(store::tag_history_details),
    )
}

/// 支持注入历史数据源的内部版本（供无头 UI 测试构造样本批次）。
pub(crate) fn history_dialog_with(
    selected_paths: Vec<String>,
    rows: Signal<HashMap<String, Arc<MetaRow>>>,
    open: Signal<bool>,
    reload: Signal<u32>,
    load_batches: Rc<dyn Fn() -> Vec<store::TagBatchDetail>>,
) -> AnyElement {
    let selected_set = Rc::new(selected_paths.into_iter().collect::<HashSet<String>>());
    let has_selected = !selected_set.is_empty();
    let scope = signal(if has_selected {
        HistoryScope::Selected
    } else {
        HistoryScope::All
    });
    let query = signal(String::new());
    // 列表在还原后重读；`restoring` 防止连点。
    let rev = signal(0u32);
    let restoring = signal(false);
    let note = signal(Option::<String>::None);
    let close = move || open.set(false);

    let list = {
        let selected_set = selected_set.clone();
        let load_batches = load_batches.clone();
        dynamic(move || {
            rev.get();
            let cur_scope = scope.get();
            let q = query.get();
            let all = load_batches();
            if all.is_empty() {
                return text("还没有标签历史。保存写回前会自动记下旧值。")
                    .text_size(px(13.0))
                    .text_color(muted_fg())
                    .into_element();
            }
            let filtered = filter_batches(&all, cur_scope, &selected_set, &q);
            if filtered.is_empty() {
                let msg = if !q.trim().is_empty() {
                    "没有匹配的标签历史。"
                } else if cur_scope == HistoryScope::Selected {
                    "当前选中曲目还没有标签历史。可切换到「全部历史」查看。"
                } else {
                    "还没有标签历史。保存写回前会自动记下旧值。"
                };
                return text(msg)
                    .text_size(px(13.0))
                    .text_color(muted_fg())
                    .into_element();
            }
            let items: Vec<AnyElement> = filtered
                .into_iter()
                .map(|batch| {
                    history_row(
                        batch,
                        cur_scope,
                        &selected_set,
                        rows,
                        rev,
                        restoring,
                        note,
                        reload,
                    )
                })
                .collect();
            view().gap(px(4.0)).children(items).into_element()
        })
    };

    let selected_count = selected_set.len();
    let toolbar = view()
        .flex_row()
        .items_center()
        .gap(px(8.0))
        .child(when(
            move || has_selected,
            move || {
                view()
                    .flex_row()
                    .items_center()
                    .gap(px(4.0))
                    .child(dynamic(move || {
                        let active = scope.get() == HistoryScope::Selected;
                        text_button(
                            if active {
                                Variant::Secondary
                            } else {
                                Variant::Outline
                            },
                            Size::Xs,
                            None,
                            format!("当前选中 ({selected_count})"),
                            move || scope.set(HistoryScope::Selected),
                        )
                        .accessibility_label("当前选中")
                        .into_element()
                    }))
                    .child(dynamic(move || {
                        let active = scope.get() == HistoryScope::All;
                        text_button(
                            if active {
                                Variant::Secondary
                            } else {
                                Variant::Outline
                            },
                            Size::Xs,
                            None,
                            "全部历史",
                            move || scope.set(HistoryScope::All),
                        )
                        .accessibility_label("全部历史")
                        .into_element()
                    }))
            },
        ))
        .child(
            view()
                .flex_1()
                .min_w(px(0.0))
                .h(px(32.0))
                .child(
                    text_input(true)
                        .size_full()
                        .label("搜索标签历史")
                        .placeholder("搜索摘要、文件名、字段或旧值")
                        .default_value(untracked(|| query.get()))
                        .window_drag(false)
                        .pl(px(26.0))
                        .on_change(move |t: &str| query.set(t.to_owned())),
                )
                .child(
                    view()
                        .absolute()
                        .inset_0()
                        .flex_row()
                        .items_center()
                        .pl(px(9.0))
                        .pointer_events(PointerEvents::None)
                        .child(icon(Icon::Search, 14.0, faint)),
                ),
        );

    let content = dialog_content(640.0)
        .child(dialog_header(
            "标签历史",
            Some("保留最近 30 次写回的旧值（含封面）。展开批次可查看字段旧值并多选曲目按子集还原，还原同样记入历史。"),
        ))
        .child(toolbar)
        .child(scroll().max_h(px(380.0)).child(list))
        .child(when(
            move || note.with(|n| n.is_some()),
            move || {
                text(move || note.with(|n| n.clone().unwrap_or_default()))
                    .text_size(px(12.0))
                    .text_color(muted_fg())
            },
        ))
        .child(dialog_footer().child(text_button(
            Variant::Default,
            Size::Default,
            None,
            "完成",
            close,
        )));
    modal(content, close)
}

/// 按当前范围与搜索词过滤历史批次。
pub(crate) fn filter_batches<'a>(
    batches: &'a [store::TagBatchDetail],
    scope: HistoryScope,
    selected_set: &HashSet<String>,
    query: &str,
) -> Vec<&'a store::TagBatchDetail> {
    let q = query.trim().to_lowercase();
    batches
        .iter()
        .filter(|b| {
            if scope == HistoryScope::Selected
                && !b.snapshots.iter().any(|s| selected_set.contains(&s.path))
            {
                return false;
            }
            if q.is_empty() {
                return true;
            }
            batch_matches_query(b, &q)
        })
        .collect()
}

fn batch_matches_query(batch: &store::TagBatchDetail, q_lower: &str) -> bool {
    if contains_ignore_case(&batch.summary, q_lower) {
        return true;
    }
    batch.snapshots.iter().any(|snap| {
        if contains_ignore_case(&snap.path, q_lower) {
            return true;
        }
        if snap.cover_touched && contains_ignore_case("封面", q_lower) {
            return true;
        }
        snap.fields.iter().any(|(id, old)| {
            contains_ignore_case(field_label(id), q_lower) || contains_ignore_case(old, q_lower)
        })
    })
}

/// 字段 ID → 人类可读中文标签。
pub(crate) fn field_label(id: &str) -> &str {
    TagField::from_id(id).map_or(id, |f| f.label())
}

/// 把单首曲目快照里改动的字段旧值与封面状态整理成一行摘要。
pub(crate) fn format_snapshot_fields(snap: &store::TagSnapshotSummary) -> String {
    let mut parts: Vec<String> = snap
        .fields
        .iter()
        .map(|(id, old)| {
            let val = if old.is_empty() {
                "（空）".to_owned()
            } else {
                truncate_chars(old, 32)
            };
            format!("{}：{val}", field_label(id))
        })
        .collect();
    if snap.cover_touched {
        parts.push(if snap.had_cover {
            "封面：有旧封面".to_owned()
        } else {
            "封面：原无封面".to_owned()
        });
    }
    if parts.is_empty() {
        "无字段明细".to_owned()
    } else {
        parts.join(" · ")
    }
}

fn truncate_chars(s: &str, max_chars: usize) -> String {
    let first_line = s.lines().next().unwrap_or(s);
    if first_line.chars().count() <= max_chars && !s.contains('\n') {
        first_line.to_owned()
    } else {
        let mut out: String = first_line.chars().take(max_chars).collect();
        out.push('…');
        out
    }
}

/// 预览批次内的前几个文件名（如 `a.flac、b.flac 等`）。
fn preview_files(snaps: &[store::TagSnapshotSummary], limit: usize) -> String {
    let names: Vec<&str> = snaps
        .iter()
        .take(limit)
        .map(|s| zeo_ui_views_base::last_segment(&s.path))
        .collect();
    if snaps.len() > limit {
        format!("{} 等", names.join("、"))
    } else {
        names.join("、")
    }
}

/// 一个批次一行：可展开查看逐曲旧值明细，并支持按默认范围或批次内勾选多曲还原。
#[allow(clippy::too_many_arguments)]
fn history_row(
    batch: &store::TagBatchDetail,
    scope: HistoryScope,
    selected_set: &HashSet<String>,
    rows: Signal<HashMap<String, Arc<MetaRow>>>,
    rev: Signal<u32>,
    restoring: Signal<bool>,
    note: Signal<Option<String>>,
    reload: Signal<u32>,
) -> AnyElement {
    let id = batch.id;
    let total = batch.snapshots.len();
    let matched_paths: BTreeSet<String> = batch
        .snapshots
        .iter()
        .filter(|s| selected_set.contains(&s.path))
        .map(|s| s.path.clone())
        .collect();
    let all_paths: BTreeSet<String> = batch.snapshots.iter().map(|s| s.path.clone()).collect();
    let default_checked = if scope == HistoryScope::Selected && !matched_paths.is_empty() {
        matched_paths.clone()
    } else {
        all_paths.clone()
    };

    let expanded = signal(false);
    let checked = signal(default_checked);

    let do_restore = move |targets: HashSet<String>| {
        if restoring.get_untracked() || targets.is_empty() {
            return;
        }
        restoring.set(true);
        note.set(None);
        store::restore_tag_batch(id, &targets, move |saved| {
            let errors = saved.errors;
            forget_rows(saved.written.iter(), rows);
            let wrote = !saved.written.is_empty();
            note.set(Some(if errors.is_empty() {
                format!("已还原 {} 首", saved.written.len())
            } else {
                let lines: Vec<String> = errors
                    .iter()
                    .map(|(p, e)| format!("{}：{e}", zeo_ui_views_base::last_segment(p)))
                    .collect();
                format!("还原失败：{}", brief(&lines))
            }));
            restoring.set(false);
            rev.update(|r| *r += 1);
            if wrote {
                reload.update(|r| *r += 1);
            }
        });
    };

    let restore_selected = move || {
        let targets: HashSet<String> = checked.with_untracked(|s| s.iter().cloned().collect());
        do_restore(targets);
    };

    let count_desc = if scope == HistoryScope::Selected && matched_paths.len() < total {
        format!("命中 {} / 共 {} 首", matched_paths.len(), total)
    } else {
        format!("共 {} 首", total)
    };
    let meta_line = format!(
        "{} · {} · {}",
        zeo_types::config::format_local_datetime(batch.created_at),
        count_desc,
        preview_files(&batch.snapshots, 2)
    );

    let snaps = batch.snapshots.clone();
    let all_paths_for_toggle = all_paths.clone();
    let header_summary = batch.summary.clone();

    view()
        .border_b_1()
        .border_b_color(border())
        .py(px(8.0))
        .gap(px(6.0))
        .child(
            view()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(
                    view()
                        .flex_1()
                        .min_w(px(0.0))
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .cursor_pointer()
                        .accessible(true)
                        .label(format!("展开批次 {}", id))
                        .on_press(move |_: &()| expanded.update(|e| *e = !*e))
                        .child(icon_dyn(
                            move || {
                                if expanded.get() {
                                    Icon::ChevronDown
                                } else {
                                    Icon::ChevronRight
                                }
                            },
                            14.0,
                            muted_fg,
                        ))
                        .child(
                            view()
                                .flex_1()
                                .min_w(px(0.0))
                                .gap(px(3.0))
                                .child(
                                    text(header_summary)
                                        .number_of_lines(1)
                                        .text_size(px(13.0))
                                        .line_height(px(15.0))
                                        .font_weight(FontWeight::MEDIUM)
                                        .text_color(fg()),
                                )
                                .child(
                                    text(meta_line)
                                        .number_of_lines(1)
                                        .text_size(px(11.0))
                                        .line_height(px(13.0))
                                        .text_color(muted_fg()),
                                ),
                        ),
                )
                .child(dynamic(move || {
                    let n = checked.with(|s| s.len());
                    let label = if n == 0 {
                        "还原".to_owned()
                    } else if total == 1 && n == 1 {
                        "还原".to_owned()
                    } else {
                        format!("还原 {n} 首")
                    };
                    text_button(Variant::Outline, Size::Xs, None, label, restore_selected)
                        .disabled(move || restoring.get() || checked.with(|s| s.is_empty()))
                        .into_element()
                })),
        )
        .child(when(
            move || expanded.get(),
            move || {
                let snaps = snaps.clone();
                let all_paths_for_toggle = all_paths_for_toggle.clone();
                let mut detail = view()
                    .pl(px(22.0))
                    .pr(px(4.0))
                    .pt(px(2.0))
                    .gap(px(6.0));
                if snaps.len() > 1 {
                    let all_len = snaps.len();
                    let all_for_cb = all_paths_for_toggle.clone();
                    detail = detail.child(
                        view()
                            .flex_row()
                            .items_center()
                            .gap(px(6.0))
                            .child(checkbox(
                                move || checked.with(|s| s.len() == all_len),
                                move || checked.with(|s| !s.is_empty() && s.len() < all_len),
                                "全选本批曲目",
                                move |next| {
                                    if next {
                                        checked.set(all_for_cb.clone());
                                    } else {
                                        checked.set(BTreeSet::new());
                                    }
                                },
                            ))
                            .child(
                                text(move || {
                                    format!("已选 {} / {} 首", checked.with(|s| s.len()), all_len)
                                })
                                .text_size(px(11.0))
                                .line_height(px(13.0))
                                .text_color(muted_fg()),
                            ),
                    );
                }
                for snap in snaps {
                    let path = snap.path.clone();
                    let path_for_check = path.clone();
                    let path_for_toggle = path.clone();
                    let file_name = zeo_ui_views_base::last_segment(&path).to_owned();
                    let fields_line = format_snapshot_fields(&snap);
                    detail = detail.child(
                        view()
                            .flex_row()
                            .items_start()
                            .gap(px(8.0))
                            .py(px(4.0))
                            .px(px(8.0))
                            .rounded(px(6.0))
                            .bg(muted())
                            .child(
                                view().pt(px(1.0)).child(checkbox(
                                    move || checked.with(|s| s.contains(&path_for_check)),
                                    || false,
                                    format!("选择 {file_name}"),
                                    move |next| {
                                        checked.update(|s| {
                                            if next {
                                                s.insert(path_for_toggle.clone());
                                            } else {
                                                s.remove(&path_for_toggle);
                                            }
                                        });
                                    },
                                )),
                            )
                            .child(
                                view()
                                    .flex_1()
                                    .min_w(px(0.0))
                                    .gap(px(2.0))
                                    .child(
                                        text(file_name)
                                            .number_of_lines(1)
                                            .text_size(px(12.0))
                                            .line_height(px(15.0))
                                            .font_weight(FontWeight::MEDIUM)
                                            .text_color(fg()),
                                    )
                                    .child(
                                        text(fields_line)
                                            .text_size(px(11.0))
                                            .line_height(px(15.0))
                                            .text_color(muted_fg()),
                                    ),
                            ),
                    );
                }
                detail
            },
        ))
        .into_element()
}
