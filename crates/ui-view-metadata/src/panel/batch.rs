use super::*;

/// 字段修改模式。
#[derive(Debug, Clone, Copy, PartialEq)]
pub(crate) enum Tri {
    /// 保持原值。
    Keep,
    /// 统一设为输入值。
    Set,
    /// 从所选曲目的已有值中选择并统一设为该值。
    Existing,
    /// 清空。
    Clear,
}

/// 批量封面改动。
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) enum CoverMode {
    #[default]
    Keep,
    Replace {
        data: Vec<u8>,
        mime: String,
        src: String,
    },
    Remove,
}

/// 三态字段（spec §四：标题、艺术家、专辑、流派、年份、碟号、作曲、发行商等）。
pub(crate) const TRI_FIELDS: &[TagField] = &[
    TagField::Title,
    TagField::Artist,
    TagField::Album,
    TagField::AlbumArtist,
    TagField::Genre,
    TagField::Year,
    TagField::TrackTotal,
    TagField::Disc,
    TagField::DiscTotal,
    TagField::Composer,
    TagField::Conductor,
    TagField::Lyricist,
    TagField::Publisher,
    TagField::Copyright,
    TagField::Comment,
    TagField::Rating,
];

/// 批量草稿：字段修改与封面改动，随「应用」一并写回——没有「暂存」这一步。
/// 乱码修复与模板重命名不在草稿里：它们是工具栏入口的独立弹窗，各自预览、
/// 各自应用（见 `tools.rs` / `batch_rename.rs`）。
#[derive(Debug, Clone, PartialEq, Default)]
pub(crate) struct BatchDraft {
    pub(crate) modes: HashMap<TagField, Tri>,
    pub(crate) values: HashMap<TagField, String>,
    pub(crate) cover: CoverMode,
    pub(crate) applying: bool,
    /// 上次应用的失败清单（顶栏按钮的悬停提示）。
    pub(crate) message: Option<String>,
}

impl BatchDraft {
    /// 草稿里有没有要写的改动（「应用到 N 首」可按与否）：存在有效字段改动、
    /// 或封面不是「保持」。`Tri::Existing` 需已选定非空值才算有效改动。
    pub(crate) fn has_changes(&self) -> bool {
        self.modes.iter().any(|(f, m)| match m {
            Tri::Keep => false,
            Tri::Set | Tri::Clear => true,
            Tri::Existing => self.values.get(f).is_some_and(|v| !v.is_empty()),
        }) || self.cover != CoverMode::Keep
    }
}

pub(crate) fn batch_panel(
    paths: Rc<Vec<String>>,
    displayed: Memo<Rc<Vec<TrackEntry>>>,
    rows: Signal<HashMap<String, Arc<MetaRow>>>,
    close: Rc<dyn Fn()>,
) -> View {
    let draft = signal(BatchDraft::default());
    // 应用成功的反馈计数器：非 0 时「应用到 N 首」钮显示 ✓（见顶栏按钮）。
    let applied = signal(0u64);
    // 顶栏按钮只随「应用中 / 失败信息」重建，不随草稿每次输入重建。
    let apply_look = computed(move || draft.with(|d| (d.applying, d.message.clone())));
    let m = paths.len();

    // 导出预览只取所选里的前几首（显示序）；全量遍历在导出时做。
    let path_set: Rc<std::collections::HashSet<String>> = Rc::new(paths.iter().cloned().collect());
    let sample = computed(move || Rc::new(displayed.with(|v| sample_of(v, &path_set))));
    // 导出（歌词 / 封面）弹窗：开关与导出选项随面板存活。
    let lyrics_open = signal(false);
    let cover_open = signal(false);
    let lyrics_export = signal(ExportOpts::default());
    let cover_export = signal(ExportOpts::default());
    let export_source = Rc::new(ExportSource {
        displayed,
        rows,
        paths: paths.clone(),
        sample,
    });

    // 建立所选路径的 TrackEntry 快速查找表（一次 pass），避免三态字段
    // 计算占位符与批量应用时对全表进行 O(M × N) 线性扫描。
    let selected_entries: Rc<HashMap<String, TrackEntry>> = Rc::new({
        let path_set: std::collections::HashSet<&str> = paths.iter().map(|s| s.as_str()).collect();
        displayed.with_untracked(|v| {
            v.iter()
                .filter(|t| path_set.contains(t.path.as_str()))
                .map(|t| (t.path.clone(), t.clone()))
                .collect()
        })
    });
    let cue_count = paths
        .iter()
        .filter(|p| zeo_metadata::cue::is_virtual(Path::new(p)))
        .count();
    let all_cue = cue_count == m;
    let shown_fields: Rc<Vec<TagField>> = Rc::new(
        TRI_FIELDS
            .iter()
            .copied()
            .filter(|f| !all_cue || zeo_metadata::cue::is_field_editable(*f))
            .collect(),
    );
    let mut fields = view().gap(px(10.0));
    for field in shown_fields.iter() {
        fields = fields.child(tri_row(
            *field,
            paths.clone(),
            selected_entries.clone(),
            rows,
            draft,
        ));
    }
    let form = view()
        .px(px(16.0))
        .pt(px(16.0))
        .pb(px(16.0))
        .gap(px(18.0))
        .overflow_hidden()
        .child((cue_count > 0).then(|| {
            let tip = if all_cue {
                "所选均为 CUE 分轨：专辑级字段将同步更新同 .cue 全部音轨，封面直接修改同名外部图片，不支持的字段已隐藏。".to_owned()
            } else {
                format!("所选包含 {cue_count} 首 CUE 分轨：应用时会自动跳过 CUE 不支持的字段，CUE 封面将直接修改同名外部图片。")
            };
            text(tip)
                .text_size(px(12.0))
                .line_height(px(16.0))
                .text_color(muted_fg())
        }))
        .child(
            view()
                .gap(px(10.0))
                .child(
                    view()
                        .flex_row()
                        .items_center()
                        .gap(px(8.0))
                        .child(section_title("字段").flex_1())
                        .child(set_all_select(
                            shown_fields,
                            paths.clone(),
                            selected_entries.clone(),
                            rows,
                            draft,
                        )),
                )
                .child(fields),
        )
        // 封面只有一行，行首标签就是标题，不再另起节标题。
        .child(cover_mode_row(draft))
        .child(section(
            "文件",
            vec![wrap_row("导出", export_buttons(lyrics_open, cover_open))],
        ));
    view()
        .flex_1()
        .min_h(px(0.0))
        .child(panel_header(
            vec![
                text("批量修改")
                    .text_size(px(15.0))
                    .line_height(px(15.0))
                    .font_weight(FontWeight::SEMIBOLD)
                    .text_color(fg())
                    .into_element(),
                view()
                    .flex_1()
                    .min_w(px(0.0))
                    .flex_row()
                    .items_center()
                    .gap(px(6.0))
                    .child(
                        text(if cue_count > 0 && !all_cue {
                            format!("已选 {m} 首（含 {cue_count} CUE）")
                        } else {
                            format!("已选 {m} 首")
                        })
                        .number_of_lines(1)
                        .text_size(px(12.0))
                        .line_height(px(12.0))
                        .text_color(muted_fg()),
                    )
                    .child((cue_count > 0).then(zeo_ui_components::tracks::cue_badge))
                    .into_element(),
                dynamic(move || {
                    // 状态都在这颗钮上，不另设消息行：应用中显示「应用中…」；
                    // 成功文字换 ✓ 三秒再还原（`applied` 是计数器，三秒内又应用
                    // 成功只重启计时）；有失败变红「重试应用」，悬停看失败清单。
                    if applied.get() != 0 {
                        return shell(Variant::Default, Size::Xs)
                            .accessibility_label("应用成功")
                            .disabled(true)
                            .child(icon_dyn(
                                || Icon::Check,
                                Size::Xs.glyph(),
                                move || foreground(Variant::Default),
                            ))
                            .into_element();
                    }
                    let (applying, failure) = apply_look.get();
                    let (paths, entries) = (paths.clone(), selected_entries.clone());
                    let (variant, label) = match (&failure, applying) {
                        (_, true) => (Variant::Default, "应用中…".to_owned()),
                        (Some(_), false) => (Variant::Destructive, "重试应用".to_owned()),
                        (None, false) => (Variant::Default, format!("应用到 {m} 首")),
                    };
                    let button = text_button(variant, Size::Xs, None, label, move || {
                        apply_batch(
                            paths.clone(),
                            entries.clone(),
                            displayed,
                            rows,
                            draft,
                            applied,
                        )
                    })
                    .accessibility_label("应用批量修改")
                    // 草稿里没有任何改动时不让按。
                    .disabled(move || draft.with(|d| d.applying || !d.has_changes()));
                    match failure {
                        Some(message) => tipped(button, message).into_element(),
                        None => button.into_element(),
                    }
                })
                .into_element(),
            ],
            close,
        ))
        .child(scroll().key("batch").flex_1().min_h(px(0.0)).child(form))
        .child(when(move || lyrics_open.get(), {
            let source = export_source.clone();
            move || {
                export_dialog(
                    ExportWhat::Lyrics,
                    lyrics_export,
                    source.clone(),
                    lyrics_open,
                )
            }
        }))
        .child(when(move || cover_open.get(), {
            let source = export_source.clone();
            move || export_dialog(ExportWhat::Cover, cover_export, source.clone(), cover_open)
        }))
}

/// 单首曲目的现有索引字段值（`TrackEntry` 兜底）。
pub(crate) fn entry_field_of(t: &TrackEntry, field: TagField) -> String {
    match field {
        TagField::Title => t.title.clone(),
        TagField::Artist => t.artist.clone(),
        TagField::Album => t.album.clone(),
        TagField::AlbumArtist => t.meta.album_artist.clone(),
        TagField::Genre => t.genres.join("; "),
        TagField::Year => t.year.map(|n| n.to_string()).unwrap_or_default(),
        TagField::Track => t.track.map(|n| n.to_string()).unwrap_or_default(),
        TagField::TrackTotal => t.track_total.map(|n| n.to_string()).unwrap_or_default(),
        TagField::Disc => t.disk.map(|n| n.to_string()).unwrap_or_default(),
        TagField::DiscTotal => t.disk_total.map(|n| n.to_string()).unwrap_or_default(),
        TagField::Composer => t.composers.join("; "),
        TagField::Conductor => t.conductor.clone().unwrap_or_default(),
        TagField::Lyricist => t.lyricist.clone().unwrap_or_default(),
        TagField::Publisher => t.publisher.clone().unwrap_or_default(),
        TagField::Copyright => t.copyright.clone().unwrap_or_default(),
        TagField::Comment => t.comment.clone().unwrap_or_default(),
        TagField::Rating => t.rating.map(|r| r.to_string()).unwrap_or_default(),
        TagField::Lyrics => t.lyrics.clone().unwrap_or_default(),
        TagField::TrackGain => t
            .replaygain
            .track_gain
            .map(|g| format!("{g:.2}"))
            .unwrap_or_default(),
        TagField::TrackPeak => t
            .replaygain
            .track_peak
            .map(|p| format!("{p:.6}"))
            .unwrap_or_default(),
        TagField::AlbumGain => t
            .replaygain
            .album_gain
            .map(|g| format!("{g:.2}"))
            .unwrap_or_default(),
        TagField::AlbumPeak => t
            .replaygain
            .album_peak
            .map(|p| format!("{p:.6}"))
            .unwrap_or_default(),
    }
}

/// 收集所选曲目在 `field` 上的去重非空已有值（保持所选顺序）。
pub(crate) fn existing_values_of(
    paths: &[String],
    selected_entries: &HashMap<String, TrackEntry>,
    rows: &HashMap<String, Arc<MetaRow>>,
    field: TagField,
) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    let mut out = Vec::new();
    for p in paths {
        let raw = if let Some(row) = rows.get(p) {
            row.fields.get(&field).cloned().unwrap_or_default()
        } else if let Some(t) = selected_entries.get(p) {
            entry_field_of(t, field)
        } else {
            String::new()
        };
        let trimmed = raw.trim();
        if !trimmed.is_empty() && seen.insert(trimmed.to_owned()) {
            out.push(trimmed.to_owned());
        }
    }
    out
}

/// 已有值下拉选择（`Tri::Existing` 模式下的右侧控件）：列出所选曲目在
/// 该字段上的去重非空值，选中后写入草稿。
fn existing_value_select(
    field: TagField,
    label: &'static str,
    existing: Memo<Rc<Vec<String>>>,
    draft: Signal<BatchDraft>,
) -> AnyElement {
    let current = move || draft.with(|d| d.values.get(&field).cloned().unwrap_or_default());
    let has_existing = untracked(|| existing.with(|v| !v.is_empty()));
    let placeholder = if has_existing {
        "选择已有值"
    } else {
        "无已有值"
    };
    let existing_label = format!("{label}已有值");
    let trigger =
        select_trigger(current, || None, "已有值", 0.0, placeholder).label(existing_label.clone());
    nsh_base::select()
        .flex_1()
        .min_w(px(0.0))
        .items(move || {
            existing
                .get()
                .iter()
                .map(|v| nsh_base::SelectItem::new(v.clone(), v.clone()))
                .collect::<Vec<_>>()
        })
        .value(move || {
            let cur = current();
            nsh_base::SelectValue::Controlled((!cur.is_empty()).then(|| cur.into()))
        })
        .accessibility_label(SharedString::from(existing_label))
        .placement(Placement::Bottom)
        .align(Align::Start)
        .offset(px(4.0))
        .margin(px(8.0))
        .on_change(move |v: &Option<SharedString>| {
            if let Some(v) = v {
                draft.update(|d| {
                    d.values.insert(field, v.to_string());
                });
            }
        })
        .popup_style(|st| {
            st.min_w(px(160.0))
                .p(px(4.0))
                .rounded(px(10.0))
                .overflow_hidden()
                .border_1()
                .border_color(border())
                .bg(nsh_base::theme().popover)
                .shadow_lg()
        })
        .item_class("focus:bg-hover")
        .item_style(|st| {
            st.px(px(10.0))
                .py(px(6.0))
                .rounded(px(6.0))
                .text_size(px(13.0))
                .line_height(px(13.0))
                .text_color(fg())
        })
        .empty(
            view().h(px(48.0)).items_center().justify_center().child(
                text("暂无已有值")
                    .text_size(px(13.0))
                    .line_height(px(13.0))
                    .text_color(muted_fg()),
            ),
        )
        .trigger(trigger)
        .into_element()
}

/// 模式下拉的选项文字（与 [`Tri`] 一一对应）。
const MODES: [(Tri, &str); 4] = [
    (Tri::Keep, "保持原值"),
    (Tri::Set, "统一设为"),
    (Tri::Existing, "用已有值"),
    (Tri::Clear, "清空"),
];

fn mode_label(mode: Tri) -> &'static str {
    MODES
        .iter()
        .find(|(m, _)| *m == mode)
        .map(|(_, l)| *l)
        .unwrap_or("保持原值")
}

/// 把一个字段切到 `mode`。「用已有值」时：草稿里的值仍在候选里就留着，
/// 否则取第一个候选（没有候选则清掉值，该字段不算改动）。
fn set_mode(d: &mut BatchDraft, field: TagField, mode: Tri, candidates: &[String]) {
    d.modes.insert(field, mode);
    if mode != Tri::Existing {
        return;
    }
    let keep_current = d
        .values
        .get(&field)
        .is_some_and(|v| candidates.iter().any(|c| c == v));
    if !keep_current {
        match candidates.first() {
            Some(first) => d.values.insert(field, first.clone()),
            None => d.values.remove(&field),
        };
    }
}

/// 「字段」节标题右侧的「全部设为」下拉：把面板里显示的每个字段一次切到同一模式。
fn set_all_select(
    fields: Rc<Vec<TagField>>,
    paths: Rc<Vec<String>>,
    selected_entries: Rc<HashMap<String, TrackEntry>>,
    rows: Signal<HashMap<String, Arc<MetaRow>>>,
    draft: Signal<BatchDraft>,
) -> AnyElement {
    let options = MODES
        .iter()
        .map(|&(mode, label)| {
            let (fields, paths, entries) =
                (fields.clone(), paths.clone(), selected_entries.clone());
            SelectOption::new(label, move || {
                let map = rows.get_untracked();
                draft.update(|d| {
                    for &field in fields.iter() {
                        let candidates = if mode == Tri::Existing {
                            existing_values_of(&paths, &entries, &map, field)
                        } else {
                            Vec::new()
                        };
                        set_mode(d, field, mode, &candidates);
                    }
                })
            })
        })
        .collect();
    select(|| "全部设为".to_owned(), "全部设为", options, 112.0)
}

/// 字段行：标签 + 模式下拉（保持原值 / 统一设为 / 用已有值 / 清空）+ 右侧控件
/// （「用已有值」为已有值下拉选择，其余为输入框——仅「统一设为」可写，占位显示共同值或「多个值」）。
pub(crate) fn tri_row(
    field: TagField,
    paths: Rc<Vec<String>>,
    selected_entries: Rc<HashMap<String, TrackEntry>>,
    rows: Signal<HashMap<String, Arc<MetaRow>>>,
    draft: Signal<BatchDraft>,
) -> View {
    let label: &'static str = field.label();
    let mode = move || draft.with(|d| d.modes.get(&field).copied().unwrap_or(Tri::Keep));
    let existing = computed({
        let paths = paths.clone();
        let selected_entries = selected_entries.clone();
        move || rows.with(|map| Rc::new(existing_values_of(&paths, &selected_entries, map, field)))
    });
    let is_existing = computed(move || mode() == Tri::Existing);
    // 占位：全部选中行同值显示它，否则「多个值」（行加载完会修正）。
    let placeholder = {
        let map = rows.get_untracked();
        let mut it = paths.iter().map(|p| {
            if let Some(row) = map.get(p) {
                return row.fields.get(&field).cloned().unwrap_or_default();
            }
            if let Some(t) = selected_entries.get(p) {
                return entry_field_of(t, field);
            }
            String::new()
        });
        match it.next() {
            Some(first) if it.all(|v| v == first) && !first.is_empty() => first,
            _ => "多个值".to_owned(),
        }
    };
    // 右侧控件容器 `min_w(TRI_INPUT_MIN_W)` 是折行门槛：控件列放不下
    // 「下拉 + 控件」时右侧控件落到下一行（占满整行），不再被面板右缘裁掉。
    wrap_row(
        label,
        vec![
            select(
                move || mode_label(mode()).to_owned(),
                label,
                MODES
                    .iter()
                    .map(|&(m, l)| {
                        SelectOption::new(l, move || {
                            let candidates = existing.get_untracked();
                            draft.update(|d| set_mode(d, field, m, &candidates))
                        })
                    })
                    .collect(),
                112.0,
            )
            .into_element(),
            view()
                .flex_1()
                .min_w(px(TRI_INPUT_MIN_W))
                .flex_row()
                .child(dynamic(move || {
                    if is_existing.get() {
                        return existing_value_select(field, label, existing, draft);
                    }
                    let initial = untracked(|| {
                        draft
                            .with(|d| d.values.get(&field).cloned())
                            .unwrap_or_default()
                    });
                    text_input(true)
                        .flex_1()
                        .min_w(px(0.0))
                        .label(format!("{label}输入"))
                        .placeholder(placeholder.clone())
                        .default_value(initial)
                        .readonly(move || mode() != Tri::Set || draft.with(|d| d.applying))
                        .on_change(move |t: &str| {
                            draft.update(|d| {
                                d.values.insert(field, t.to_owned());
                            })
                        })
                        .into_element()
                }))
                .into_element(),
        ],
    )
}

/// 三态行右侧控件的最小宽（也是折行门槛）。
const TRI_INPUT_MIN_W: f32 = 120.0;
