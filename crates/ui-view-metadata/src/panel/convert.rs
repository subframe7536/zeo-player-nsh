//! 工具栏「转换格式」：把所选曲目转成其他音频格式另存为新文件（原文件
//! 不动），复制标签与封面。转码在 `zeo_engine::convert`，全部格式都由
//! ffmpeg 完成（设置 →「其他」→ FFmpeg）。
//!
//! 状态在页面级信号里（[`ConvertState`]）：关掉弹窗转换照常在后台跑，
//! 再打开能看到进度 / 结果。

use super::*;

use zeo_engine::convert::{BitDepth, FfmpegInfo, Format, Options, output_path};
use zeo_ui_components::form::{dialog_content, dialog_footer, dialog_header, modal};

/// 转换弹窗的选项与运行状态（页面级，随页面存活）。
#[derive(Debug, Clone, PartialEq)]
pub(crate) struct ConvertState {
    pub(crate) format: Format,
    pub(crate) bitrate_kbps: u32,
    pub(crate) bit_depth: BitDepth,
    /// `false` 写在源文件旁边；`true` 另存到 `folder`。
    pub(crate) to_folder: bool,
    pub(crate) folder: String,
    pub(crate) overwrite: bool,
    pub(crate) copy_tags: bool,
    pub(crate) running: bool,
    /// （已完成, 总数, 当前文件名）
    pub(crate) progress: (usize, usize, String),
    pub(crate) result: Option<String>,
    /// 运行中的取消标志。
    pub(crate) cancel: Option<CancelFlag>,
}

/// 取消标志（按指针比较，信号判变化用）。
#[derive(Debug, Clone)]
pub(crate) struct CancelFlag(pub(crate) Arc<AtomicBool>);

impl PartialEq for CancelFlag {
    fn eq(&self, other: &Self) -> bool {
        Arc::ptr_eq(&self.0, &other.0)
    }
}

fn kbps_label(k: u32) -> &'static str {
    match k {
        96 => "96 kbps",
        128 => "128 kbps",
        160 => "160 kbps",
        192 => "192 kbps",
        256 => "256 kbps",
        _ => "320 kbps",
    }
}

impl Default for ConvertState {
    fn default() -> Self {
        Self {
            format: Format::Flac,
            bitrate_kbps: Format::Flac.default_bitrate(),
            bit_depth: BitDepth::Source,
            to_folder: false,
            folder: String::new(),
            overwrite: false,
            copy_tags: true,
            running: false,
            progress: (0, 0, String::new()),
            result: None,
            cancel: None,
        }
    }
}

impl ConvertState {
    pub(crate) fn options(&self) -> Options {
        Options {
            format: self.format,
            bitrate_kbps: self.bitrate_kbps,
            bit_depth: self.bit_depth,
            out_dir: self
                .to_folder
                .then(|| PathBuf::from(self.folder.trim()))
                .filter(|p| !p.as_os_str().is_empty()),
            overwrite: self.overwrite,
            copy_tags: self.copy_tags,
        }
    }

    /// 开始前的校验（`None` 可以开始）。
    pub(crate) fn blocker(&self, ffmpeg: Option<&Result<FfmpegInfo, String>>) -> Option<String> {
        if self.to_folder && self.folder.trim().is_empty() {
            return Some("请先选择输出文件夹".to_owned());
        }
        match ffmpeg {
            None => Some("正在检测 ffmpeg…".to_owned()),
            Some(Err(e)) => Some(format!(
                "{e}：格式转换需要 ffmpeg，可在 设置 → 其他 → FFmpeg 指定路径"
            )),
            Some(Ok(_)) => None,
        }
    }
}

/// 工具栏「转换格式」入口：选中至少一首才可点。
pub(crate) fn convert_button(open: Signal<bool>, can: Memo<bool>) -> AnyElement {
    tipped(
        shell(Variant::Outline, Size::IconSm)
            .accessibility_label("转换格式")
            .disabled(move || !can.get())
            .on_press(move |_: &()| open.set(true))
            .child(icon(Icon::Convert, 14.0, muted_fg)),
        "转换格式",
    )
    .into_element()
}

/// 预览：前几首的输出文件名。
fn convert_preview(state: &ConvertState, sample: &[TrackEntry]) -> Vec<PreviewLine> {
    let opts = state.options();
    sample
        .iter()
        .map(|t| {
            let out = output_path(Path::new(&t.path), &opts);
            let name = out
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            if out == zeo_metadata::cue::backing_path(Path::new(&t.path)) {
                PreviewLine::bad(format!("{} → 与源文件相同，将跳过", t.file_name))
            } else {
                PreviewLine::ok(format!("{} → {name}", t.file_name))
            }
        })
        .collect()
}

/// 转换弹窗：格式、码率 / 位深、位置、选项、预览、进度与结果。
pub(crate) fn convert_dialog(
    order: Rc<Vec<String>>,
    sample: Rc<Vec<TrackEntry>>,
    state: Signal<ConvertState>,
    open: Signal<bool>,
) -> AnyElement {
    let m = order.len();
    let close = move || open.set(false);
    let busy = move || state.with(|s| s.running);
    // ffmpeg 检测（后台；结果按设置路径缓存，第二次打开即时）。
    let ffmpeg = signal(Option::<Result<FfmpegInfo, String>>::None);
    spawn(async move {
        let found = blocking(|| zeo_engine::convert::ffmpeg(false))
            .await
            .unwrap_or_else(|_| Err("检测 ffmpeg 失败".to_owned()));
        ffmpeg.set(Some(found));
    });
    let blocker = move || state.with(|s| ffmpeg.with(|f| s.blocker(f.as_ref())));

    let pick_folder = move || {
        spawn(async move {
            let picked = blocking(|| {
                rfd::FileDialog::new()
                    .set_title("选择输出文件夹")
                    .pick_folder()
            })
            .await
            .ok()
            .flatten();
            if let Some(dir) = picked {
                state.update(|s| s.folder = dir.to_string_lossy().into_owned());
            }
        });
    };

    let run = {
        let order = order.clone();
        move || {
            let snapshot = state.get_untracked();
            if snapshot.running {
                return;
            }
            if let Some(message) = ffmpeg.with_untracked(|f| snapshot.blocker(f.as_ref())) {
                state.update(|s| s.result = Some(message));
                return;
            }
            let cancel = Arc::new(AtomicBool::new(false));
            state.update(|s| {
                s.running = true;
                s.result = None;
                s.progress = (0, m, String::new());
                s.cancel = Some(CancelFlag(cancel.clone()));
            });
            let opts = snapshot.options();
            let paths: Vec<String> = order.to_vec();
            let post = poster();
            std::thread::spawn(move || {
                // 进度节流：每首开始 / 结束各报一次，量不大，直接投递。
                let report = {
                    let post = post.clone();
                    move |done: usize, total: usize, name: &str| {
                        let name = name.to_owned();
                        post.post(move || {
                            state.update(|s| {
                                if s.running {
                                    s.progress = (done, total, name);
                                }
                            })
                        });
                    }
                };
                let report = std::sync::Mutex::new(report);
                let summary =
                    zeo_engine::convert::convert_files(&paths, &opts, &cancel, &|d, t, n| {
                        (report.lock().unwrap())(d, t, n)
                    });
                let message = summary.describe();
                // 写进了曲库文件夹：扫描一次让新文件入库（监视开着也无妨）。
                let roots = library_store().roots();
                let in_library = summary
                    .outputs
                    .iter()
                    .any(|p| roots.iter().any(|r| p.starts_with(r)));
                post.post(move || {
                    state.update(|s| {
                        s.running = false;
                        s.cancel = None;
                        s.result = Some(message);
                    });
                    if in_library {
                        store::scan();
                    }
                });
            });
        }
    };
    let cancel_run = move || {
        if let Some(flag) = state.with_untracked(|s| s.cancel.clone()) {
            flag.0.store(true, Ordering::Relaxed);
        }
    };

    let format_row = wrap_row(
        "格式",
        vec![
            select(
                move || state.with(|s| s.format.label()).to_owned(),
                "目标格式",
                Format::ALL
                    .into_iter()
                    .map(|f| {
                        SelectOption::new(f.label(), move || {
                            state.update(|s| {
                                s.format = f;
                                if f.lossy() && !f.bitrates().contains(&s.bitrate_kbps) {
                                    s.bitrate_kbps = f.default_bitrate();
                                }
                            })
                        })
                    })
                    .collect(),
                190.0,
            )
            .into_element(),
        ],
    );
    let quality_row = dynamic(move || {
        let format = state.with(|s| s.format);
        if format.lossy() {
            wrap_row(
                "码率",
                vec![
                    select(
                        move || format!("{} kbps", state.with(|s| s.bitrate_kbps)),
                        "码率",
                        format
                            .bitrates()
                            .iter()
                            .map(|&k| {
                                SelectOption::new(kbps_label(k), move || {
                                    state.update(|s| s.bitrate_kbps = k)
                                })
                            })
                            .collect(),
                        120.0,
                    )
                    .into_element(),
                ],
            )
            .into_element()
        } else {
            wrap_row(
                "位深",
                vec![
                    select(
                        move || state.with(|s| s.bit_depth.label()).to_owned(),
                        "位深",
                        BitDepth::ALL
                            .into_iter()
                            .map(|d| {
                                SelectOption::new(d.label(), move || {
                                    state.update(|s| s.bit_depth = d)
                                })
                            })
                            .collect(),
                        140.0,
                    )
                    .into_element(),
                ],
            )
            .into_element()
        }
    });
    let position = wrap_row(
        "位置",
        vec![
            select(
                move || {
                    if state.with(|s| s.to_folder) {
                        "另存到文件夹"
                    } else {
                        "与源文件同目录"
                    }
                    .to_owned()
                },
                "输出位置",
                vec![
                    SelectOption::new("与源文件同目录", move || {
                        state.update(|s| s.to_folder = false)
                    }),
                    SelectOption::new("另存到文件夹", move || {
                        state.update(|s| s.to_folder = true)
                    }),
                ],
                190.0,
            )
            .into_element(),
        ],
    );
    let folder_row = when(
        move || state.with(|s| s.to_folder),
        move || {
            wrap_row(
                "文件夹",
                vec![
                    text_button(Variant::Outline, Size::Sm, None, "选择文件夹…", pick_folder)
                        .into_element(),
                    text(move || {
                        let folder = state.with(|s| s.folder.clone());
                        if folder.is_empty() {
                            "未选择".to_owned()
                        } else {
                            folder
                        }
                    })
                    .flex_1()
                    .min_w(px(0.0))
                    .number_of_lines(1)
                    .text_size(px(12.0))
                    .line_height(px(12.0))
                    .text_color(muted_fg())
                    .into_element(),
                ],
            )
        },
    );
    let options_row = wrap_row(
        "选项",
        vec![
            check_with_label(
                "复制标签和封面",
                move || state.with(|s| s.copy_tags),
                move |v| state.update(|s| s.copy_tags = v),
            ),
            check_with_label(
                "覆盖已有文件",
                move || state.with(|s| s.overwrite),
                move |v| state.update(|s| s.overwrite = v),
            ),
        ],
    );
    let preview = {
        let sample = sample.clone();
        move || state.with(|s| convert_preview(s, &sample))
    };
    let status = move || {
        state.with(|s| {
            if s.running {
                let (done, total, name) = &s.progress;
                Some(format!("正在转换 {done}/{total}：{name}"))
            } else {
                s.result.clone().or_else(blocker)
            }
        })
    };

    let content = dialog_content(520.0)
        .child(dialog_header(
            "转换格式",
            Some("把所选曲目转成其他音频格式，另存为新文件（原文件不动）。"),
        ))
        .child(
            view()
                .gap(px(10.0))
                .child(format_row)
                .child(quality_row)
                .child(position)
                .child(folder_row)
                .child(options_row),
        )
        .child(
            view()
                .gap(px(4.0))
                .child(
                    text("预览")
                        .text_size(px(12.0))
                        .line_height(px(12.0))
                        .font_weight(FontWeight::SEMIBOLD)
                        .text_color(muted_fg()),
                )
                .child(preview_list(preview)),
        )
        .child(when(
            move || status().is_some(),
            move || {
                text(move || status().unwrap_or_default())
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
                    "完成",
                    close,
                ))
                .child(when(busy, move || {
                    text_button(
                        Variant::Outline,
                        Size::Default,
                        None,
                        "取消转换",
                        cancel_run,
                    )
                }))
                .child(
                    text_button(
                        Variant::Default,
                        Size::Default,
                        None,
                        format!("转换 {m} 首"),
                        run,
                    )
                    .accessibility_label("开始转换")
                    .disabled(move || busy() || blocker().is_some()),
                ),
        );
    modal(content, close)
}
