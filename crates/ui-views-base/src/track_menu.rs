use super::*;

/// 「添加到歌单」子菜单：新建歌单…，再列出全部手动歌单。`paths` 在选中时取。
pub fn add_to_submenu(paths: impl Fn() -> Vec<String> + Clone + 'static) -> AnyElement {
    let s = store();
    let create = paths.clone();
    submenu()
        .trigger(
            view()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .px(px(10.0))
                .py(px(6.0))
                .rounded(px(6.0))
                .role(AccessibilityRole::Menuitem)
                .label("添加到歌单")
                .hover(|st| st.bg(hover()))
                .child(icon(Icon::Plus, 15.0, muted_fg))
                .child(
                    text("添加到歌单")
                        .flex_1()
                        .text_size(px(13.0))
                        .line_height(px(13.0))
                        .text_color(fg()),
                )
                .child(icon(Icon::ChevronRight, 12.0, faint)),
        )
        .child(item("新建歌单…", Some(Icon::Plus), move || {
            store::new_playlist(false, create())
        }))
        .child(dynamic(move || {
            let manual: Vec<Playlist> = s
                .playlists
                .with(|l| l.iter().filter(|p| !p.is_smart()).cloned().collect());
            let mut out = Vec::new();
            if !manual.is_empty() {
                out.push(separator());
            }
            for p in manual {
                let paths = paths.clone();
                let id = p.id;
                let glyph = if p.favorite {
                    Icon::Heart
                } else {
                    Icon::Playlist
                };
                out.push(item(p.name, Some(glyph), move || {
                    store::add_to_playlist(id, paths())
                }));
            }
            out
        }))
        .into_element()
}

/// 「标签」子菜单：新建标签…（弹窗命名后打上），再列出曲库已有的全部标签；
/// 选中曲目都有的标签带勾，点它从这些曲目去掉，否则给没有的曲目加上（写回
/// 流派字段）。`paths` 在菜单打开 / 选中时取。
pub fn tag_submenu(paths: impl Fn() -> Vec<String> + Clone + 'static) -> AnyElement {
    let create = paths.clone();
    submenu()
        .trigger(
            view()
                .flex_row()
                .items_center()
                .gap(px(8.0))
                .px(px(10.0))
                .py(px(6.0))
                .rounded(px(6.0))
                .role(AccessibilityRole::Menuitem)
                .label("标签")
                .hover(|st| st.bg(hover()))
                .child(icon(Icon::Tag, 15.0, muted_fg))
                .child(
                    text("标签")
                        .flex_1()
                        .text_size(px(13.0))
                        .line_height(px(13.0))
                        .text_color(fg()),
                )
                .child(icon(Icon::ChevronRight, 12.0, faint)),
        )
        .child(item("新建标签…", Some(Icon::Plus), move || {
            store::ask_new_tag(create())
        }))
        .child(dynamic(move || {
            // 子菜单打开时才挂载（nsh-base 菜单按需挂载），这里扫曲库不进行渲染。
            let tags = store::known_tags();
            let targets = untracked(&paths);
            let mut out = Vec::new();
            if !tags.is_empty() {
                out.push(separator());
            }
            for tag in tags {
                let on = store::all_have_tag(&targets, &tag);
                let paths = paths.clone();
                let label = tag.clone();
                out.push(
                    menu_item()
                        .checked(Some(on))
                        .accessibility_label(SharedString::from(tag.clone()))
                        .on_select(move || store::set_tag(paths(), tag.clone(), !on))
                        .child(row_content(
                            Some(if on { Icon::Check } else { Icon::Tag }),
                            move || label.clone(),
                        ))
                        .into_element(),
                );
            }
            out
        }))
        .into_element()
}

/// 「新建标签」弹窗（`store().new_tag` 有曲目时挂载）：输入名称，回车 /
/// 「添加」给这些曲目打上；与已有标签同名（不分大小写）时沿用已有写法。
pub fn new_tag_dialog() -> AnyElement {
    use zeo_ui_components::button::{Size, Variant, text_button};
    use zeo_ui_components::form::{dialog_content, dialog_footer, dialog_header, modal};
    let s = store();
    let name = signal(String::new());
    let close = move || s.new_tag.set(None);
    let owner = Owner::current();
    let save = move || {
        if !owner.is_live() {
            return;
        }
        let raw = name.get_untracked();
        let raw = raw.trim();
        if raw.is_empty() {
            return;
        }
        let tag = store::known_tags()
            .into_iter()
            .find(|t| t.to_lowercase() == raw.to_lowercase())
            .unwrap_or_else(|| raw.to_owned());
        let paths = s.new_tag.get_untracked().unwrap_or_default();
        s.new_tag.set(None);
        store::set_tag(paths, tag, true);
    };
    let count = untracked(|| s.new_tag.with(|p| p.as_ref().map_or(0, Vec::len)));
    let input = zeo_ui_components::input::text_input(false)
        .w_full()
        .label("标签名称")
        .auto_focus(true)
        .placeholder("标签名称")
        .on_change(move |t: &str| name.set(t.to_owned()))
        .on_submit(move |_: &str| save());
    let content = dialog_content(425.0)
        .child(dialog_header(
            "新建标签",
            Some(if count > 1 {
                "写入所选曲目的流派字段，标签页按它分组。"
            } else {
                "写入曲目的流派字段，标签页按它分组。"
            }),
        ))
        .child(input)
        .child(
            dialog_footer()
                .child(text_button(
                    Variant::Outline,
                    Size::Default,
                    None,
                    "取消",
                    close,
                ))
                .child(
                    text_button(Variant::Default, Size::Default, None, "添加", save)
                        .disabled(move || name.with(|n| n.trim().is_empty())),
                ),
        );
    modal(content, close)
}

/// 曲目的右键菜单（包着 `row`）：播放、添加到歌单、从歌单移除（`from`：
/// 当前所在的手动歌单）、在访达中显示、重命名文件（`rename`，文件夹页
/// 给）、删除记录 / 删除文件。
pub fn track_menu(
    row: impl IntoElement,
    track: Memo<Option<TrackEntry>>,
    from: Option<u64>,
    play: impl Fn() + 'static,
    rename: Option<Rc<dyn Fn(&str)>>,
) -> AnyElement {
    track_menu_selectable(row, track, from, play, rename, None)
}

/// 支持外部多选曲目集合的曲目右键菜单变体。
pub fn track_menu_selectable(
    row: impl IntoElement,
    track: Memo<Option<TrackEntry>>,
    from: Option<u64>,
    play: impl Fn() + 'static,
    rename: Option<Rc<dyn Fn(&str)>>,
    selected_paths: Option<Rc<dyn Fn() -> Vec<String>>>,
) -> AnyElement {
    let single_path = move || track.with_untracked(|t| t.as_ref().map(|t| t.path.clone()));
    let multi_paths = {
        let selected_paths = selected_paths.clone();
        move || {
            let single = single_path();
            if let Some(sel_fn) = &selected_paths {
                let list = sel_fn();
                if let Some(ref s) = single {
                    if list.contains(s) && list.len() > 1 {
                        return list;
                    }
                }
            }
            single.into_iter().collect::<Vec<_>>()
        }
    };
    let menu = context_menu().trigger(row);
    let single_items = {
        let multi_paths = multi_paths.clone();
        let rename = rename.clone();
        dynamic(move || {
            let paths = multi_paths();
            if paths.len() > 1 {
                let target = paths.clone();
                return vec![
                    separator(),
                    item("自动匹配元数据…", Some(Icon::Smart), move || {
                        store::open_batch_match(target.clone());
                    }),
                ];
            }
            let mut list = Vec::new();
            list.push(separator());
            list.push(item("编辑元数据…", Some(Icon::Edit), move || {
                if let Some(p) = single_path() {
                    store::open_edit_info(&p);
                }
            }));
            list.push(item(
                zeo_shell::REVEAL_LABEL,
                Some(Icon::Reveal),
                move || {
                    if let Some(p) = single_path() {
                        zeo_shell::reveal(&p);
                    }
                },
            ));
            if let Some(rename) = &rename {
                let rename = rename.clone();
                list.push(item("重命名文件…", Some(Icon::Edit), move || {
                    if let Some(p) = single_path() {
                        rename(&p);
                    }
                }));
            }
            list
        })
    };
    popup!(menu, 220.0)
        .child(item("播放", Some(Icon::Play), play))
        .child(separator())
        .child(add_to_submenu(multi_paths.clone()))
        .child(tag_submenu(multi_paths.clone()))
        .child(from.map(|id| {
            let multi_paths = multi_paths.clone();
            item("从歌单中移除", Some(Icon::Close), move || {
                let paths = multi_paths();
                store::later(move || {
                    for p in paths {
                        store::remove_from_playlist(id, &p);
                    }
                });
            })
        }))
        .child(single_items)
        .child(separator())
        .child(item("从曲库中删除", Some(Icon::Close), {
            let multi_paths = multi_paths.clone();
            move || {
                let paths = multi_paths();
                store::later(move || {
                    for p in paths {
                        store::remove_record(&p);
                    }
                });
            }
        }))
        .child(item("删除文件…", Some(Icon::Trash), {
            let multi_paths = multi_paths.clone();
            move || {
                let paths = multi_paths();
                if !paths.is_empty() {
                    store::ask_delete_files(paths);
                }
            }
        }))
        .into_element()
}
