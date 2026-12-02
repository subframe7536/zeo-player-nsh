use super::*;

/// 流派标签输入行：combobox + 标签 chips，与单个修改（`edit_info`）完全一致。
pub(crate) fn genre_row(draft: Signal<SingleDraft>, full: Signal<Option<FullRow>>) -> View {
    let s = store::store();
    let t = nsh_base::theme();
    let (input_c, ring, popover_c, card_c) = (t.input, t.ring, t.popover, t.card);
    let query = signal(String::new());
    let genres = move || {
        let raw = draft.with(|d| {
            d.values
                .get(&TagField::Genre)
                .cloned()
                .or_else(|| {
                    full.with(|f| {
                        f.as_ref()
                            .and_then(|(m, _, _)| m.get(&TagField::Genre).cloned())
                    })
                })
                .unwrap_or_default()
        });
        split_genres(&raw)
    };
    let set_genres = move |list: Vec<String>| {
        draft.update(|d| {
            d.values.insert(TagField::Genre, list.join("; "));
            d.saved = false;
        });
    };
    let items = move || {
        let raw = query.get();
        let mut known: Vec<String> = Vec::new();
        s.tracks.with(|tracks| {
            for g in tracks.iter().flat_map(|t| &t.genres) {
                if !known.iter().any(|k| k == g) {
                    known.push(g.clone());
                }
            }
        });
        known.sort();
        build_genre_items(&raw, &known)
    };
    let chips = move || {
        view()
            .flex_row()
            .flex_wrap()
            .items_center()
            .gap(px(4.0))
            .child(dynamic(move || {
                genres()
                    .into_iter()
                    .map(|g| genre_chip(draft, g).into_element())
                    .collect::<Vec<_>>()
            }))
    };
    view()
        .flex_row()
        .items_start()
        .gap(px(8.0))
        .child(view().w(px(72.0)).pt(px(8.0)).child(label_cell("标签")))
        .child(
            view()
                .flex_1()
                .min_w(px(0.0))
                .gap(px(4.0))
                .child(dynamic(move || {
                    let is_ready =
                        untracked(|| draft.with(|d| d.values.contains_key(&TagField::Genre)))
                            || full.get().is_some();
                    if !is_ready {
                        return loading_input(true, None).into_element();
                    }
                    nsh_base::combobox()
                        .w(percentage(1.0))
                        .min_h(px(32.0))
                        .flex_wrap()
                        .items_center()
                        .pl(px(6.0))
                        .pr(px(28.0))
                        .py(px(3.0))
                        .gap(px(4.0))
                        .rounded(px(RADIUS_MD))
                        .border_1()
                        .border_color(input_c)
                        .shadow_xs()
                        .bg(card_c)
                        .focus_within(move |st| {
                            st.border_color(ring)
                                .ring(px(3.0))
                                .ring_color(ring.opacity(0.5))
                        })
                        .items(items)
                        .multiple(true)
                        .value(move || {
                            Some(
                                genres()
                                    .into_iter()
                                    .map(SharedString::from)
                                    .collect::<Vec<_>>(),
                            )
                        })
                        .query(move || Some(SharedString::from(query.get())))
                        .on_query_change(move |q: &SharedString| query.set(q.to_string()))
                        .on_change(move |v: &Vec<SharedString>| {
                            let mut list: Vec<String> = Vec::new();
                            for x in v {
                                let g = x.trim().to_owned();
                                if !g.is_empty() && !list.iter().any(|k| k.eq_ignore_ascii_case(&g))
                                {
                                    list.push(g);
                                }
                            }
                            set_genres(list);
                            query.set(String::new());
                        })
                        .placeholder(Some(SharedString::from("回车添加")))
                        .accessibility_label(Some(SharedString::from("标签")))
                        .disabled(move || draft.with(|d| d.saving))
                        .placement(Placement::Bottom)
                        .align(Align::Start)
                        .offset(px(4.0))
                        .margin(px(8.0))
                        .popup_style(move |st| {
                            st.p(px(4.0))
                                .rounded(px(10.0))
                                .overflow_hidden()
                                .border_1()
                                .border_color(border())
                                .bg(popover_c)
                                .shadow_lg()
                        })
                        .list_style(|st| st.max_h(px(224.0)))
                        .item_class("focus:bg-hover")
                        .item_style(|st| st.px(px(8.0)).py(px(6.0)).rounded(px(6.0)))
                        .render_item(move |entry: &nsh_base::SelectEntry| genre_item(draft, entry))
                        .input_style(move |st| {
                            st.h(px(24.0))
                                .flex_1()
                                .min_w(px(72.0))
                                .text_size(px(13.0))
                                .text_color(fg())
                        })
                        .prefix(when(move || !genres().is_empty(), move || chips()))
                        .trigger_button(
                            view()
                                .absolute()
                                .top(px(4.0))
                                .right(px(6.0))
                                .h(px(24.0))
                                .items_center()
                                .justify_center()
                                .child(trigger_chevron()),
                        )
                        .empty(
                            text("没有可添加的标签")
                                .text_size(px(12.0))
                                .line_height(px(12.0))
                                .text_color(faint()),
                        )
                        .into_element()
                }))
                .child(dynamic(move || {
                    let is_ready =
                        untracked(|| draft.with(|d| d.values.contains_key(&TagField::Genre)))
                            || full.get().is_some();
                    if !is_ready {
                        return view().into_element();
                    }
                    let formatted = genres().join("; ");
                    text(format!("流派：{formatted}"))
                        .text_size(px(11.0))
                        .line_height(px(15.0))
                        .text_color(muted_fg())
                        .into_element()
                })),
        )
}

/// 下拉行：左侧复选框（选中打勾）+ 流派名。「添加“…”」项不在已选集
/// 里，自然显示空框。
pub(crate) fn genre_item(draft: Signal<SingleDraft>, entry: &nsh_base::SelectEntry) -> View {
    let value = entry.value.to_string();
    view()
        .flex_row()
        .items_center()
        .gap(px(8.0))
        .child(
            view()
                .w(px(16.0))
                .h(px(16.0))
                .rounded(px(4.0))
                .border_1()
                .border_color(border())
                .items_center()
                .justify_center()
                .child(when(
                    move || {
                        draft.with(|d| {
                            split_genres(
                                d.values
                                    .get(&TagField::Genre)
                                    .map(String::as_str)
                                    .unwrap_or_default(),
                            )
                            .iter()
                            .any(|g| g == &value)
                        })
                    },
                    || icon(Icon::Check, 10.0, fg),
                )),
        )
        .child(
            text(genre_entry_label(entry))
                .text_size(px(13.0))
                .line_height(px(13.0))
                .text_color(fg()),
        )
}

/// 构造流派下拉项：当输入带首尾空白（如 `"asd "`）时，`nsh-base` 列表按原始查询串
/// 做子串过滤，因此在匹配项的 `title` 中附上原始查询串使其保留在下拉列表中；
/// `value` 保持 trim 后的文本，渲染时由 [`genre_entry_label`] 还原干净文案。
pub(crate) fn build_genre_items(raw_query: &str, known: &[String]) -> Vec<nsh_base::SelectItem> {
    let q = raw_query.trim();
    let has_outer_ws = raw_query != q;
    let q_lower = q.to_lowercase();
    let mut items = Vec::with_capacity(known.len() + 1);
    if !q.is_empty() && !known.iter().any(|g| g.eq_ignore_ascii_case(q)) {
        let title = if has_outer_ws {
            format!("添加“{q}” {raw_query}")
        } else {
            format!("添加“{q}”")
        };
        items.push(nsh_base::SelectItem::new(q.to_owned(), title));
    }
    items.extend(known.iter().map(|g| {
        let title = if has_outer_ws && !q.is_empty() && g.to_lowercase().contains(&q_lower) {
            format!("{g} {raw_query}")
        } else {
            g.clone()
        };
        nsh_base::SelectItem::new(g.clone(), title)
    }));
    items
}

pub(crate) fn genre_entry_label(entry: &nsh_base::SelectEntry) -> String {
    if entry.title.starts_with("添加“") {
        format!("添加“{}”", entry.value)
    } else {
        entry.value.to_string()
    }
}

/// 一个流派 chip：文字 + × 按钮。
pub(crate) fn genre_chip(draft: Signal<SingleDraft>, name: String) -> View {
    let remove = {
        let name = name.clone();
        move || {
            if draft.with(|d| d.saving) {
                return;
            }
            draft.update(|d| {
                let mut list = split_genres(
                    d.values
                        .get(&TagField::Genre)
                        .map(String::as_str)
                        .unwrap_or_default(),
                );
                list.retain(|x| x != &name);
                d.values.insert(TagField::Genre, list.join("; "));
                d.saved = false;
            });
        }
    };
    view()
        .flex_row()
        .items_center()
        .gap(px(4.0))
        .h(px(24.0))
        .pl(px(8.0))
        .pr(px(4.0))
        .rounded(px(6.0))
        .bg(muted())
        .child(
            text(name)
                .text_size(px(12.0))
                .line_height(px(12.0))
                .text_color(fg()),
        )
        .child(
            view()
                .h(px(16.0))
                .w(px(16.0))
                .items_center()
                .justify_center()
                .rounded(px(4.0))
                .hover(|st| st.bg(hover()))
                .role(AccessibilityRole::Button)
                .label("移除流派")
                .on_press(move || remove())
                .child(icon(Icon::Close, 10.0, muted_fg)),
        )
}
