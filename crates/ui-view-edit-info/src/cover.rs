use super::*;

/// 文件卡片：96px 封面预览（当前目标的草稿 / 现有侧车或内嵌缩略图 /
/// 占位符）+ 文件名、目录与技术参数 + 更换 / 删除封面按钮与「保存
/// 到」目标（同名图片文件或内嵌标签，默认跟已有文件走；两目标各自
/// 的改动草稿互不影响——`.lrc` / 内嵌歌词同款）。
pub(crate) fn file_card(draft: Signal<TagDraft>) -> View {
    let has_art = untracked(|| {
        draft.with(|d| {
            zeo_metadata::read_meta(Path::new(&d.path))
                .map(|m| m.has_art)
                .unwrap_or(false)
        })
    });
    let is_cue = untracked(|| draft.with(|d| zeo_metadata::cue::is_virtual(Path::new(&d.path))));
    let art_exists = untracked(|| draft.with(|d| d.art_exists));
    let file_mode = move || is_cue || draft.with(|d| d.cover_target);
    // 文件名 / 目录 / 技术参数打开时读一次，不跟草稿走。
    let (name, dir, tech) = untracked(|| {
        draft.with(|d| {
            let p = Path::new(&d.path);
            let name = p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_else(|| d.path.clone());
            let dir = p
                .parent()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            (name, dir, tech_line(p))
        })
    });
    let src = move || {
        let d = draft.get();
        let (edit, picked) = if d.cover_target {
            (&d.cover_file, &d.cover_file_src)
        } else {
            (&d.cover, &d.cover_src)
        };
        match edit {
            // 换封面：预览本地图片文件。
            Some(CoverEdit::Replace { .. }) => picked.clone().map(SharedString::from),
            // 移除封面：显示占位符。
            Some(CoverEdit::Remove) => None,
            // 目标的现有封面：图片文件 = 同名侧车文件本身；内嵌 = 内嵌
            // 封面的缩略图（不能走 cover_for_always——它按「本地优先」
            // 选源，内嵌目标会错显侧车图）。
            None => {
                if d.cover_target {
                    zeo_metadata::covers::find_sidecar(Path::new(&d.path))
                        .map(|p| SharedString::from(p.to_string_lossy().into_owned()))
                } else {
                    has_art
                        .then(|| {
                            zeo_metadata::covers::embedded_cover_file(
                                Path::new(&d.path),
                                zeo_metadata::covers::THUMB,
                            )
                            .map(|p| SharedString::from(p.to_string_lossy().into_owned()))
                        })
                        .flatten()
                }
            }
        }
    };
    let pick = move || {
        spawn(async move {
            let picked = blocking(|| {
                rfd::FileDialog::new()
                    .set_title("选择封面图片")
                    .add_filter("图片", &["png", "jpg", "jpeg", "webp", "bmp", "gif"])
                    .pick_file()
            })
            .await
            .ok()
            .flatten();
            let Some(file) = picked else { return };
            let outcome = (|| {
                let mime = write::cover_mime(&file).ok_or_else(|| {
                    "不支持的图片格式（PNG / JPEG / WebP / BMP / GIF）".to_owned()
                })?;
                std::fs::read(&file)
                    .map_err(|e| format!("读取图片失败: {e}"))
                    .map(|data| (data, mime))
            })();
            match outcome {
                Ok((data, mime)) => draft.update(|d| {
                    let (slot, src) = if d.cover_target {
                        (&mut d.cover_file, &mut d.cover_file_src)
                    } else {
                        (&mut d.cover, &mut d.cover_src)
                    };
                    *slot = Some(CoverEdit::Replace { data, mime });
                    *src = Some(file.to_string_lossy().into_owned());
                    d.error = None;
                }),
                Err(error) => draft.update(|d| d.error = Some(error)),
            }
        });
    };
    let remove = move || {
        draft.update(|d| {
            let (slot, src) = if d.cover_target {
                (&mut d.cover_file, &mut d.cover_file_src)
            } else {
                (&mut d.cover, &mut d.cover_src)
            };
            *slot = Some(CoverEdit::Remove);
            *src = None;
            d.error = None;
        })
    };
    view()
        .flex_row()
        .items_start()
        .gap(px(16.0))
        .p(px(12.0))
        .rounded(px(10.0))
        .border_1()
        .border_color(border())
        .bg(muted().opacity(0.4))
        .child(cover(src, Some(96.0), 8.0))
        .child(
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
                        .child(is_cue.then(zeo_ui_components::tracks::cue_badge))
                        .child(
                            text(name)
                                .flex_shrink(1.0)
                                .min_w(px(0.0))
                                .text_size(px(14.0))
                                .line_height(px(14.0))
                                .font_weight(FontWeight::SEMIBOLD)
                                .text_color(fg())
                                .number_of_lines(1),
                        )
                        .child(when(
                            move || draft.with(cover_dirty),
                            move || {
                                modified_badge(draft, "封面", move || draft.update(reset_cover))
                            },
                        )),
                )
                .child(
                    text(dir)
                        .text_size(px(12.0))
                        .line_height(px(12.0))
                        .text_color(faint())
                        .number_of_lines(1),
                )
                .child(
                    text(tech)
                        .text_size(px(12.0))
                        .line_height(px(12.0))
                        .text_color(muted_fg())
                        .number_of_lines(1),
                )
                .child(
                    view()
                        .flex_row()
                        .flex_wrap()
                        .items_center()
                        .gap(px(8.0))
                        .mt(px(4.0))
                        .child(text_button(
                            Variant::Outline,
                            Size::Sm,
                            None,
                            "更换封面…",
                            pick,
                        ))
                        .child(
                            // 危险操作：ghost 外壳 + destructive 文字色
                            // （shadcn 的 `text-destructive`）。
                            shell(Variant::Ghost, Size::Sm)
                                .accessibility_label("删除封面")
                                .on_press(move |_: &()| remove())
                                .child(icon(Icon::Trash, Size::Sm.glyph(), move || {
                                    nsh_base::theme().destructive
                                }))
                                .child(
                                    text("删除封面")
                                        .text_size(px(14.0))
                                        .line_height(px(14.0))
                                        .font_weight(FontWeight::MEDIUM)
                                        .text_color(move || nsh_base::theme().destructive),
                                )
                                .disabled(move || {
                                    draft.with(|d| {
                                        if d.saving {
                                            return true;
                                        }
                                        if d.cover_target {
                                            !d.art_exists && d.cover_file.is_none()
                                        } else {
                                            !has_art && d.cover.is_none()
                                        }
                                    })
                                }),
                        )
                        .child(view().flex_1())
                        .child(if is_cue {
                            text("保存到：同名图片")
                                .text_size(px(12.0))
                                .line_height(px(12.0))
                                .text_color(muted_fg())
                                .into_element()
                        } else {
                            target_row(
                                draft,
                                "封面保存位置",
                                |d, v| d.cover_target = v,
                                file_mode,
                                "同名图片",
                            )
                            .into_element()
                        }),
                )
                .child(dynamic(move || {
                    let message = if is_cue {
                        if art_exists {
                            "CUE 封面存为同名图片（作用于同一 .cue 下全部音轨）；删除封面会删掉该文件。"
                        } else {
                            "CUE 不支持内嵌封面；保存时新建同名图片（作用于同一 .cue 下全部音轨）。"
                        }
                    } else if file_mode() {
                        if art_exists {
                            "封面存为同名图片；删除封面会删掉这个文件。"
                        } else {
                            "保存时新建同名图片文件。"
                        }
                    } else if art_exists {
                        "保存后替换内嵌图片。已有同名图片时，「封面来源」本地优先会显示同名图片。"
                    } else {
                        "保存后替换文件里的全部内嵌图片。"
                    };
                    text(message)
                        .text_size(px(12.0))
                        .text_color(faint())
                        .into_element()
                })),
        )
}

/// 技术参数行：`FLAC · 44.1 kHz · 16 bit · 3:45 · 29.2 MB`；读不出
/// 的段跳过。
fn tech_line(path: &Path) -> String {
    let mut parts = Vec::new();
    if let Ok(m) = zeo_metadata::read_meta(path) {
        if let Some(codec) = &m.codec {
            parts.push(codec.clone());
        }
        if let Some(rate) = m.sample_rate {
            parts.push(format!("{:.1} kHz", rate as f64 / 1000.0));
        }
        if let Some(depth) = m.bit_depth {
            parts.push(format!("{depth} bit"));
        }
        if m.duration > 0.0 {
            parts.push(store::format_time(m.duration));
        }
    }
    if let Ok(meta) = std::fs::metadata(path) {
        parts.push(format!("{:.1} MB", meta.len() as f64 / 1_048_576.0));
    }
    parts.join(" · ")
}

/// 「保存到」行：封面 / 歌词块共用——标签 + 目标下拉（trigger 110，
/// 弹层与 trigger 同宽）。`set` 写哪个目标字段（`cover_target` /
/// `lrc_target`），`file_mode` 读当前目标；`file_name` 是文件目标
/// 的显示名（「同名图片」/「.lrc 文件」），另一项固定「内嵌标签」。
pub(crate) fn target_row(
    draft: Signal<TagDraft>,
    label: &'static str,
    set: impl Fn(&mut TagDraft, bool) + Copy + 'static,
    file_mode: impl Fn() -> bool + Copy + 'static,
    file_name: &'static str,
) -> View {
    let target =
        move |file: bool| -> Box<dyn Fn()> { Box::new(move || draft.update(|d| set(d, file))) };
    view()
        .flex_row()
        .items_center()
        .gap(px(8.0))
        .child(
            text("保存到")
                .text_size(px(13.0))
                .line_height(px(13.0))
                .text_color(muted_fg()),
        )
        .child(select(
            move || {
                if file_mode() {
                    file_name
                } else {
                    "内嵌标签"
                }
                .to_owned()
            },
            label,
            vec![
                SelectOption::new(file_name, target(true)),
                SelectOption::new("内嵌标签", target(false)),
            ],
            110.0,
        ))
}

// --- 歌词 ----------------------------------------------------------------------
