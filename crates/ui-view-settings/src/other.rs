//! 设置 →「其他」分类的各节。

use nsh_core::prelude::*;

use super::setting_section;
use zeo_icons::{Icon, icon};
use zeo_ui_components::button::{RADIUS_MD, Size, Variant, text_button};
use zeo_ui_components::form::trigger_chevron;
use zeo_ui_store::store;
use zeo_ui_store::theme::*;

/// 常用分隔符（下拉里直接勾选）。
const PRESETS: &[(&str, &str)] = &[
    (";", "分号"),
    ("/", "斜杠"),
    (",", "逗号"),
    ("、", "顿号"),
    ("|", "竖线"),
    ("&", "和号"),
];

fn separator_label(sep: &str) -> String {
    match sep {
        " " => "空格".into(),
        s if s.trim().is_empty() => format!("{:?}", s),
        s => s.to_owned(),
    }
}

/// 预设符号的中文名（自定义的没有）。
fn preset_name(sep: &str) -> Option<&'static str> {
    PRESETS.iter().find(|(p, _)| *p == sep).map(|(_, n)| *n)
}

/// 分隔符多选：与「编辑元数据」的标签输入器同一套 nsh-base 多选
/// combobox。已选的以 chips 排在框内（`prefix`），下拉列出预设符号 +
/// 已选的自定义符号，打勾即选中、再点取消；输入即按标题过滤，查询不是
/// 已有符号时最上面多一项「添加“…”」，回车 / 点选自由新增。
fn separators_section(
    title: &'static str,
    desc: &'static str,
    label: &'static str,
    separators: impl Fn() -> Vec<String> + Copy + 'static,
    set_separators: impl Fn(Vec<String>) + Copy + 'static,
    defaults: &'static [&'static str],
) -> View {
    let t = nsh_base::theme();
    let (input_c, ring, popover_c, card_c) = (t.input, t.ring, t.popover, t.card);
    let query = signal(String::new());
    let items = move || {
        let q = query.get();
        let current = separators();
        let mut items = Vec::with_capacity(PRESETS.len() + current.len() + 1);
        let known =
            |x: &str| PRESETS.iter().any(|(p, _)| *p == x) || current.iter().any(|c| c == x);
        if !q.trim().is_empty() && !known(&q) {
            items.push(nsh_base::SelectItem::new(
                q.clone(),
                format!("添加“{}”", separator_label(&q)),
            ));
        }
        items.extend(
            PRESETS
                .iter()
                .map(|(sep, name)| nsh_base::SelectItem::new(*sep, format!("{sep} {name}"))),
        );
        items.extend(
            current
                .iter()
                .filter(|c| preset_name(c).is_none())
                .map(|c| nsh_base::SelectItem::new(c.clone(), separator_label(c))),
        );
        items
    };
    let remove = move |sep: String| {
        let mut list = separators();
        list.retain(|x| *x != sep);
        set_separators(list);
    };
    let chips = move || {
        view()
            .flex_row()
            .flex_wrap()
            .items_center()
            .gap(px(4.0))
            .child(dynamic(move || {
                separators()
                    .into_iter()
                    .map(|sep| separator_chip(sep, remove).into_element())
                    .collect::<Vec<_>>()
            }))
    };
    let is_default = move || {
        separators()
            .iter()
            .map(String::as_str)
            .eq(defaults.iter().copied())
    };

    setting_section(
        title,
        desc,
        Some(
            text_button(Variant::Ghost, Size::Sm, None, "恢复默认", move || {
                set_separators(defaults.iter().map(|s| (*s).to_owned()).collect());
            })
            .disabled(is_default)
            .into_element(),
        ),
    )
    .child(
        nsh_base::combobox()
            .w(percentage(1.0))
            .min_h(px(36.0))
            // 根行折行：chips 顶满整行时输入框折到下一行；右内边距给绝对
            // 定位的 chevron 留位。
            .flex_wrap()
            .items_center()
            .pl(px(6.0))
            .pr(px(30.0))
            .py(px(5.0))
            .gap(px(6.0))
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
                    separators()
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
                    if !x.trim().is_empty() && !list.iter().any(|k| k == x.as_ref()) {
                        list.push(x.to_string());
                    }
                }
                set_separators(list);
                query.set(String::new());
            })
            .placeholder(Some(SharedString::from("输入符号，回车添加")))
            .accessibility_label(Some(SharedString::from(label)))
            .placement(Placement::Bottom)
            .align(Align::Start)
            .offset(px(4.0))
            .margin(px(8.0))
            .popup_style(move |st| {
                st.min_w(px(200.0))
                    .p(px(4.0))
                    .rounded(px(10.0))
                    .overflow_hidden()
                    .border_1()
                    .border_color(border())
                    .bg(popover_c)
                    .shadow_lg()
            })
            .item_class("focus:bg-hover")
            .item_style(|st| st.px(px(8.0)).py(px(6.0)).rounded(px(6.0)))
            .render_item(move |entry: &nsh_base::SelectEntry| separator_item(separators, entry))
            .input_style(move |st| {
                // 紧跟最后一个 chip、吃掉该行剩余宽度；放不下时折到下一行。
                st.h(px(24.0))
                    .flex_1()
                    .min_w(px(140.0))
                    .text_size(px(13.0))
                    .text_color(fg())
            })
            .prefix(when(move || !separators().is_empty(), move || chips()))
            .trigger_button(
                view()
                    .absolute()
                    .top(px(5.0))
                    .right(px(6.0))
                    .h(px(24.0))
                    .items_center()
                    .justify_center()
                    .child(trigger_chevron()),
            )
            .empty(
                text("没有匹配的符号")
                    .text_size(px(12.0))
                    .line_height(px(12.0))
                    .text_color(faint()),
            ),
    )
}

/// 下拉行：复选框 + 符号 + 中文名。「添加“…”」项不在已选集里，显示空框。
fn separator_item(
    separators: impl Fn() -> Vec<String> + Copy + 'static,
    entry: &nsh_base::SelectEntry,
) -> View {
    let value = entry.value.to_string();
    let name = preset_name(&value);
    let checked = {
        let value = value.clone();
        move || separators().contains(&value)
    };
    // 预设拆成「符号 + 名称」两段；自定义符号与「添加“…”」照标题显示。
    let symbol = match name {
        Some(_) => separator_label(&value),
        None => entry.title.to_string(),
    };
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
                .child(when(checked, || icon(Icon::Check, 10.0, fg))),
        )
        .child(
            text(symbol)
                .min_w(px(14.0))
                .text_size(px(13.0))
                .line_height(px(13.0))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(fg()),
        )
        .child(name.map(|n| {
            text(n)
                .text_size(px(13.0))
                .line_height(px(13.0))
                .text_color(muted_fg())
        }))
}

/// 一个已选符号 chip：符号 + 中文名 + × 按钮。
fn separator_chip(sep: String, remove: impl Fn(String) + Copy + 'static) -> View {
    let name = preset_name(&sep);
    let press = sep.clone();
    let remove_label = format!("移除「{}」", separator_label(&sep));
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
            text(separator_label(&sep))
                .text_size(px(12.0))
                .line_height(px(12.0))
                .font_weight(FontWeight::SEMIBOLD)
                .text_color(fg()),
        )
        .child(name.map(|n| {
            text(n)
                .text_size(px(12.0))
                .line_height(px(12.0))
                .text_color(muted_fg())
        }))
        .child(
            view()
                .h(px(16.0))
                .w(px(16.0))
                .items_center()
                .justify_center()
                .rounded(px(4.0))
                .hover(|st| st.bg(hover()))
                .role(AccessibilityRole::Button)
                .label(remove_label)
                .on_press(move || remove(press.clone()))
                .child(icon(Icon::Close, 10.0, muted_fg)),
        )
}

pub(crate) fn artist_separators_section() -> View {
    let s = store();
    separators_section(
        "艺术家分隔符",
        "一首歌有多位艺术家时（如「艺术家 A / 艺术家 B」），按选中的符号拆成各自的艺术家。",
        "艺术家分隔符",
        move || s.library.with(|l| l.config.artist_separators.clone()),
        zeo_ui_store::set_artist_separators,
        zeo_types::config::DEFAULT_ARTIST_SEPARATORS,
    )
}

pub(crate) fn genre_separators_section() -> View {
    let s = store();
    separators_section(
        "标签分隔符",
        "一首歌标了多个流派时（如「流行; 摇滚」），按选中的符号拆成多个标签。",
        "标签分隔符",
        move || s.library.with(|l| l.config.genre_separators.clone()),
        zeo_ui_store::set_separators,
        zeo_types::config::DEFAULT_SEPARATORS,
    )
}

/// ffmpeg：元数据页「转换格式」的全部格式都由它转。
/// 留空自动检测（PATH 与常见安装位置），也可手动指定可执行文件；下面一行
/// 显示检测结果（后台跑 `ffmpeg -version`）。
/// 在线匹配：元数据页「批量自动匹配」默认的数据源、策略与写入字段（与弹窗
/// 共用控件和同一份配置，任一处改了另一处同步）。
pub(crate) fn match_prefs_section() -> View {
    use zeo_ui_views_base::match_prefs::{
        match_sources, match_strategy, match_write_fields, persisted_match_prefs,
    };
    let prefs = persisted_match_prefs();
    let row = |label: &'static str, control: View| {
        view()
            .flex_row()
            .items_start()
            .gap(px(12.0))
            .child(
                text(label)
                    .w(px(64.0))
                    .flex_shrink_0()
                    .text_size(px(13.0))
                    .line_height(px(16.0))
                    .text_color(muted_fg()),
            )
            .child(control.flex_1().min_w(px(0.0)))
    };
    setting_section(
        "在线匹配",
        "元数据页「批量自动匹配」使用的数据源、匹配策略与写入字段。在匹配弹窗里改动也会记住。",
        None,
    )
    .child(row("数据源", match_sources(prefs)))
    .child(row("策略", match_strategy(prefs)))
    .child(row("写入字段", match_write_fields(prefs)))
}

pub(crate) fn ffmpeg_section() -> View {
    let s = store();
    let current = move || {
        s.library
            .with(|l| l.config.ffmpeg_path.clone().unwrap_or_default())
    };
    let draft = signal(untracked(current));
    // 外部改了配置时同步草稿；computed 只在值变了才触发。
    let saved = computed(current);
    effect(move || draft.set(saved.get()));
    // 检测结果：None = 检测中。
    let status = signal(Option::<Result<zeo_engine::convert::FfmpegInfo, String>>::None);
    let detect = move |path: String| {
        status.set(None);
        spawn(async move {
            let result = blocking(move || {
                let over = (!path.trim().is_empty()).then_some(path);
                zeo_engine::convert::locate_ffmpeg(over.as_deref(), true)
            })
            .await
            .unwrap_or_else(|_| Err("检测失败".to_owned()));
            status.set(Some(result));
        });
    };
    detect(untracked(current));
    let owner = Owner::current();
    let commit = move || {
        if !owner.is_live() {
            return;
        }
        let value = draft.get().trim().to_owned();
        if value != untracked(current) {
            zeo_ui_store::set_ffmpeg_path((!value.is_empty()).then(|| value.clone()));
            detect(value);
        }
    };
    let pick = move || {
        spawn(async move {
            let picked = blocking(|| {
                rfd::FileDialog::new()
                    .set_title("选择 ffmpeg 可执行文件")
                    .pick_file()
            })
            .await
            .ok()
            .flatten();
            if let Some(file) = picked {
                let value = file.to_string_lossy().into_owned();
                draft.set(value.clone());
                zeo_ui_store::set_ffmpeg_path(Some(value.clone()));
                detect(value);
            }
        });
    };
    let field = zeo_ui_components::input::text_input(true)
        .flex_1()
        .min_w(px(200.0))
        .label("ffmpeg 路径")
        .placeholder("自动检测")
        .value(move || draft.get())
        .on_change(move |t: &str| draft.set(t.to_owned()))
        .on_submit(move |_: &str| commit())
        .on_blur(move || commit());
    let status_line = text(move || match status.get() {
        None => "正在检测…".to_owned(),
        Some(Ok(info)) => format!(
            "{}ffmpeg {}：{}",
            if info.overridden {
                "使用 "
            } else {
                "已找到 "
            },
            info.version,
            info.path.display()
        ),
        Some(Err(e)) => format!("{e}。格式转换不可用"),
    })
    .text_size(px(12.0))
    .text_color(muted_fg());
    setting_section(
        "FFmpeg",
        "元数据页的格式转换由 ffmpeg 完成。留空自动在 PATH 与常见安装位置查找。",
        None,
    )
    .child(
        view()
            .flex_row()
            .items_center()
            .gap(px(8.0))
            .child(field)
            .child(text_button(Variant::Outline, Size::Sm, None, "选择…", pick))
            .child(text_button(
                Variant::Outline,
                Size::Sm,
                None,
                "重新检测",
                move || detect(draft.get_untracked()),
            )),
    )
    .child(status_line)
}

/// 代理服务器：用于应用更新与在线元数据匹配（系统代理 / 自定义 / 直连）。
pub(crate) fn proxy_section() -> View {
    use zeo_types::config::{ProxyConfig, ProxyMode};
    use zeo_ui_components::form::{SelectOption, select};

    let s = store();
    let current_cfg = move || s.library.with(|l| l.config.proxy.clone());
    let current_mode = move || s.library.with(|l| l.config.proxy.mode);
    let current_url = move || s.library.with(|l| l.config.proxy.url.clone());

    let draft = signal(untracked(current_url));
    let saved_url = computed(current_url);
    effect(move || draft.set(saved_url.get()));
    let error = signal(Option::<String>::None);

    // 系统代理探测结果：None = 检测中；Some(opt) = 检测完成。
    let detected = signal(Option::<Option<String>>::None);
    let detect = move || {
        detected.set(None);
        spawn(async move {
            let res = blocking(zeo_types::net::detect_system_proxy)
                .await
                .unwrap_or(None);
            detected.set(Some(res));
        });
    };
    detect();

    const OPTIONS: &[(ProxyMode, &str)] = &[
        (ProxyMode::System, "系统代理"),
        (ProxyMode::Custom, "自定义"),
        (ProxyMode::Direct, "直连"),
    ];
    let mode_label = move || {
        let mode = current_mode();
        OPTIONS
            .iter()
            .find(|(m, _)| *m == mode)
            .map_or("系统代理", |(_, label)| *label)
            .to_owned()
    };
    let options = OPTIONS
        .iter()
        .map(|&(mode, label)| {
            SelectOption::new(label, move || {
                error.set(None);
                let mut cfg = untracked(current_cfg);
                if cfg.mode != mode {
                    cfg.mode = mode;
                    zeo_ui_store::set_proxy(cfg);
                    if mode == ProxyMode::System {
                        detect();
                    }
                }
            })
        })
        .collect::<Vec<_>>();
    let mode_select = select(mode_label, "代理模式", options, 120.0);

    let owner = Owner::current();
    let commit_url = move || {
        if !owner.is_live() {
            return;
        }
        let raw = draft.get();
        let trimmed = raw.trim();
        if trimmed.is_empty() {
            error.set(None);
            if !raw.is_empty() {
                draft.set(String::new());
            }
            if !untracked(current_url).is_empty() {
                zeo_ui_store::set_proxy(ProxyConfig {
                    mode: ProxyMode::Custom,
                    url: String::new(),
                });
            }
            return;
        }
        match zeo_types::net::validate_proxy_url(trimmed) {
            Ok(normalized) => {
                error.set(None);
                if normalized != raw {
                    draft.set(normalized.clone());
                }
                if normalized != untracked(current_url) || untracked(current_mode) != ProxyMode::Custom {
                    zeo_ui_store::set_proxy(ProxyConfig {
                        mode: ProxyMode::Custom,
                        url: normalized,
                    });
                }
            }
            Err(msg) => {
                error.set(Some(msg));
            }
        }
    };

    setting_section(
        "代理服务器",
        "用于应用更新与在线元数据匹配。支持跟随系统代理、自定义代理或直连。",
        Some(mode_select),
    )
    .child(dynamic(move || match current_mode() {
        ProxyMode::System => {
            let status_line = text(move || match detected.get() {
                None => "正在检测系统代理…".to_owned(),
                Some(Some(url)) => format!("当前系统代理：{url}"),
                Some(None) => "未检测到系统代理，将直接连接。".to_owned(),
            })
            .text_size(px(12.0))
            .text_color(muted_fg());
            view()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .child(view().flex_1().child(status_line))
                .child(text_button(
                    Variant::Outline,
                    Size::Sm,
                    None,
                    "重新检测",
                    detect,
                ))
                .into_element()
        }
        ProxyMode::Custom => {
            let field = zeo_ui_components::input::text_input(true)
                .w_full()
                .label("代理服务器地址")
                .placeholder("http://127.0.0.1:7890 或 socks5://127.0.0.1:7891")
                .value(move || draft.get())
                .on_change(move |t: &str| {
                    draft.set(t.to_owned());
                    if error.get_untracked().is_some() {
                        error.set(None);
                    }
                })
                .on_submit(move |_: &str| commit_url())
                .on_blur(move || commit_url());
            view()
                .gap(px(6.0))
                .child(field)
                .child(dynamic(move || match error.get() {
                    Some(msg) => text(msg)
                        .text_size(px(12.0))
                        .line_height(px(12.0))
                        .text_color(like_red())
                        .into_element(),
                    None => text("支持 http://、https://、socks5://；省略协议时默认按 http:// 处理，留空则直连。")
                        .text_size(px(12.0))
                        .text_color(muted_fg())
                        .into_element(),
                }))
                .into_element()
        }
        ProxyMode::Direct => text("所有网络请求均不使用代理，直接连接。")
            .text_size(px(12.0))
            .text_color(muted_fg())
            .into_element(),
    }))
}
