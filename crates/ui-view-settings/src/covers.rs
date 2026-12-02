//! 设置 →「封面」分类的各节。

use nsh_core::prelude::*;

use super::setting_section;
use zeo_ui_components::button::{Size, Variant, text_button};
use zeo_ui_store::store;
use zeo_ui_store::theme::*;

/// 本地同名图片优先于内嵌封面。
pub(crate) fn local_first_section() -> View {
    let s = store();
    setting_section(
        "本地图片优先",
        "同目录的同名图片（jpg / jpeg / png / webp）优先于内嵌封面。",
        Some(
            zeo_ui_components::form::switch(
                move || s.library.with(|l| l.config.prefer_local_covers),
                "本地图片优先",
                zeo_ui_store::set_prefer_local_covers,
            )
            .into_element(),
        ),
    )
}

/// 列表封面开关：关掉不加载封面，大曲库滚动更省内存；关闭后提示重启生效。
pub(crate) fn list_covers_section() -> View {
    let s = store();
    setting_section(
        "在列表中显示封面",
        "关闭后列表不加载封面，大曲库滚动更省内存。关闭后需重启应用生效。",
        Some(
            zeo_ui_components::form::switch(
                move || s.library.with(|l| l.config.show_covers),
                "在列表中显示封面",
                zeo_ui_store::set_show_covers,
            )
            .into_element(),
        ),
    )
    .child(when(zeo_ui_store::covers_restart_needed, || {
        view()
            .flex_row()
            .items_center()
            .gap(px(12.0))
            .px(px(12.0))
            .py(px(8.0))
            .rounded(px(8.0))
            .bg(muted())
            .child(
                text("已关闭在列表中显示封面，重启应用后生效。")
                    .flex_1()
                    .text_size(px(12.0))
                    .line_height(px(16.0))
                    .text_color(muted_fg()),
            )
            .child(text_button(
                Variant::Default,
                Size::Sm,
                None,
                "立即重启",
                zeo_ui_store::restart_app,
            ))
    }))
}
