use super::*;

/// 字段已修改的小徽章（主题色淡底 + 主色字，与在线匹配卡片徽章同款）：
/// 文案统一为「已修改」，尾部一个还原图标按钮，点了把 `field` 这一项
/// 还原成打开时的原值（`on_reset`；保存中不响应）。
pub(crate) fn modified_badge(
    draft: Signal<TagDraft>,
    field: &'static str,
    on_reset: impl Fn() + 'static,
) -> View {
    let reset = nsh_base::button()
        .size(px(14.0))
        .flex_shrink_0()
        .items_center()
        .justify_center()
        .rounded(px(3.0))
        .transition_colors()
        .duration(150.0)
        .hover(|st| st.bg(move || primary().opacity(0.18)))
        .active(|st| st.opacity(0.6))
        .accessibility_label(format!("还原{field}"))
        .on_press(move |_: &()| {
            if !draft.with_untracked(|d| d.saving) {
                on_reset();
            }
        })
        .child(icon(Icon::RotateCcw, 10.0, move || primary()));
    view()
        .flex_row()
        .items_center()
        .gap(px(2.0))
        .pl(px(5.0))
        .pr(px(1.0))
        .py(px(1.0))
        .rounded(px(4.0))
        .bg(move || primary().opacity(0.14))
        .child(
            text("已修改")
                .text_size(px(10.0))
                .line_height(px(12.0))
                .font_weight(FontWeight::MEDIUM)
                .text_color(move || primary()),
        )
        .child(tipped(reset, "还原"))
}

/// 「标签在上、控件在下」的一格：`flex_1` 在行里等分宽度；`dirty` 为真时在
/// 标签旁显示「已修改」标识，点它尾部的还原按钮调 `reset`。
pub(crate) fn labeled(
    draft: Signal<TagDraft>,
    label: &'static str,
    dirty: impl Fn() -> bool + 'static,
    reset: impl Fn() + Copy + 'static,
    child: impl IntoElement,
) -> View {
    view()
        .flex_1()
        .min_w(px(0.0))
        .gap(px(6.0))
        .child(
            view()
                .flex_row()
                .items_center()
                .h(px(18.0))
                .gap(px(6.0))
                .child(
                    text(label)
                        .text_size(px(13.0))
                        .line_height(px(13.0))
                        .text_color(muted_fg()),
                )
                .child(when(dirty, move || modified_badge(draft, label, reset))),
        )
        .child(child)
}

/// 标签字段区：文本字段 + 流派标签输入 + 数字行（标签都在输入框上方）。
/// 单项还原改完草稿后递增 `form_gen`，让非受控输入框按原值重新挂载。
pub(crate) fn fields(draft: Signal<TagDraft>, form_gen: Signal<u32>) -> View {
    let row = |child: View| view().flex_row().gap(px(12.0)).child(child);
    let dirty = move |field: TagField| move || draft.with(|d| field_dirty(d, field));
    let reset = move |fields: &'static [TagField]| {
        move || {
            draft.update(|d| reset_fields(d, fields));
            form_gen.update(|g| *g += 1);
        }
    };
    // 非受控输入框带代次 key：只换默认值不换 key 时原生输入框会被复用、
    // 还显示旧文本（回填 / 还原都靠代次重建）。
    let generation = untracked(|| form_gen.get());
    let field_input = move |label: &'static str, field: TagField| {
        field_input(label, field, draft).key(format!("{label}-{generation}"))
    };
    let pair = move |nl: &'static str, n: TagField, tl: &'static str, t: TagField| {
        pair(draft, nl, n, tl, t, generation)
    };
    use TagField::*;
    view()
        .gap(px(14.0))
        .child(row(labeled(
            draft,
            "标题",
            dirty(Title),
            reset(&[Title]),
            field_input("标题", Title).auto_focus(true).w_full(),
        )))
        .child(
            view()
                .flex_row()
                .gap(px(12.0))
                .child(labeled(
                    draft,
                    "艺术家",
                    dirty(Artist),
                    reset(&[Artist]),
                    field_input("艺术家", Artist).w_full(),
                ))
                .child(labeled(
                    draft,
                    "专辑艺术家",
                    dirty(AlbumArtist),
                    reset(&[AlbumArtist]),
                    field_input("专辑艺术家", AlbumArtist).w_full(),
                )),
        )
        .child(
            view()
                .flex_row()
                .gap(px(12.0))
                .child(labeled(
                    draft,
                    "专辑",
                    dirty(Album),
                    reset(&[Album]),
                    field_input("专辑", Album).w_full(),
                ))
                .child(labeled(
                    draft,
                    "作曲",
                    dirty(Composer),
                    reset(&[Composer]),
                    field_input("作曲", Composer).w_full(),
                )),
        )
        .child(row(labeled(
            draft,
            "标签",
            dirty(Genre),
            reset(&[Genre]),
            genre_row(draft),
        )))
        .child(
            view()
                .flex_row()
                .gap(px(12.0))
                .child(labeled(
                    draft,
                    "年份",
                    dirty(Year),
                    reset(&[Year]),
                    field_input("年份", Year).w_full(),
                ))
                .child(labeled(
                    draft,
                    "音轨",
                    move || draft.with(|d| field_dirty(d, Track) || field_dirty(d, TrackTotal)),
                    reset(&[Track, TrackTotal]),
                    pair("音轨号", Track, "音轨总数", TrackTotal),
                ))
                .child(labeled(
                    draft,
                    "碟号",
                    move || draft.with(|d| field_dirty(d, Disc) || field_dirty(d, DiscTotal)),
                    reset(&[Disc, DiscTotal]),
                    pair("碟号", Disc, "碟总数", DiscTotal),
                )),
        )
}

/// 注释多行输入块（放在歌词文本框下方；`form_gen` 变化时重建以同步重置/回填值）。
pub(crate) fn comment_block(draft: Signal<TagDraft>, form_gen: Signal<u32>) -> View {
    labeled(
        draft,
        "注释",
        move || draft.with(|d| field_dirty(d, TagField::Comment)),
        move || {
            draft.update(|d| reset_fields(d, &[TagField::Comment]));
            form_gen.update(|g| *g += 1);
        },
        dynamic(move || {
            let generation = form_gen.get();
            let initial = untracked(|| {
                draft.with(|d| {
                    d.values
                        .get(&TagField::Comment)
                        .cloned()
                        .unwrap_or_default()
                })
            });
            text_area(TextAreaHeight::Fixed(100.0))
                .key(format!("comment-{generation}"))
                .label("注释")
                .default_value(initial)
                .readonly(move || draft.with(|d| d.saving))
                .on_change(move |t: &str| {
                    draft.update(|d| {
                        d.values.insert(TagField::Comment, t.to_owned());
                    })
                })
                .into_element()
        }),
    )
}

/// 单个标签字段的输入框（`text_input` 36 高纯文本样式；宽 / 聚焦由
/// 调用处加）。`label` 同时是无障碍名。
fn field_input(label: &'static str, field: TagField, draft: Signal<TagDraft>) -> Input {
    let (initial, cue_ro) = untracked(|| {
        draft.with(|d| {
            let v = d.values.get(&field).cloned().unwrap_or_default();
            let ro = zeo_metadata::cue::is_virtual(Path::new(&d.path))
                && !zeo_metadata::cue::is_field_editable(field);
            (v, ro)
        })
    });
    text_input(false)
        .label(label)
        .default_value(initial)
        .opacity(if cue_ro { 0.55 } else { 1.0 })
        .readonly(move || cue_ro || draft.with(|d| d.saving))
        .on_change(move |t: &str| {
            draft.update(|d| {
                d.values.insert(field, t.to_owned());
            })
        })
}

/// 「号 / 总数」并排输入（`n/m` 拆成两格）：各 flex_1，中间一道淡淡
/// 的斜杠；总数格的占位是「总数」。
fn pair(
    draft: Signal<TagDraft>,
    number_label: &'static str,
    number: TagField,
    total_label: &'static str,
    total: TagField,
    generation: u32,
) -> View {
    view()
        .flex_row()
        .items_center()
        .gap(px(6.0))
        .child(
            field_input(number_label, number, draft)
                .key(format!("{number_label}-{generation}"))
                .flex_1(),
        )
        .child(
            text("/")
                .text_size(px(13.0))
                .line_height(px(13.0))
                .text_color(faint()),
        )
        .child(
            field_input(total_label, total, draft)
                .key(format!("{total_label}-{generation}"))
                .flex_1()
                .placeholder("总数"),
        )
}

// --- 流派标签输入器 --------------------------------------------------------------

/// `;` 分隔串 → 标签列表（草稿里流派仍是 "a; b" 形式，写回格式不变）。
pub(crate) fn split_genres(raw: &str) -> Vec<String> {
    raw.split(';')
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned)
        .collect()
}
