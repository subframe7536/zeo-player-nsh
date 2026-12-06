//! ZeoPlayer 的 nshm：TSX 界面（`App.tsx` 与 `src/`）从 `zeo-native`
//! 导入的 Rust 模块与组件。领域层（播放引擎、曲库、元数据、数据库……）
//! 在 `crates/` 下的 zeo-* 各 crate，这里只做面向 TSX 的接口。

mod boot;
mod browse;
mod covers;
#[cfg(test)]
mod e2e;
mod folders;
mod ids;
mod library;
mod matcher;
mod meta;
mod meta_table;
mod meta_tools;
mod now_playing;
mod player;
mod playlists;
mod rule;
mod shell;
mod tags;
#[cfg(debug_assertions)]
mod testkit;
mod updater;

use nsh_core::prelude::*;

pub use boot::Boot;
pub use browse::Browse;
pub use covers::Covers;
pub use folders::Folders;
pub use library::Library;
pub use matcher::Matcher;
pub use meta::Meta;
pub use meta_table::MetaTable;
pub use meta_tools::MetaTools;
pub use now_playing::{LyricsScroller, WaveBars};
pub use player::Player;
pub use playlists::Playlists;
pub use shell::{Shell, ShellHook};
pub use tags::Tags;
#[cfg(debug_assertions)]
pub use testkit::TestKit;
pub use updater::Updater;

// 测试（tests/、e2e）与外部用 `zeo_native::config` / `engine` 等路径。
pub use zeo_db as db;
pub use zeo_engine as engine;
pub use zeo_library::{config, provider};
pub use zeo_metadata as metadata;
pub use zeo_shell::window;

/// TSX 从 `zeo-native` 导入的组件与模块。
#[native_module("zeo-native")]
fn native(registry: &mut Registry) {
    registry
        .register::<ShellHook>()
        .register::<LyricsScroller>()
        .register::<WaveBars>()
        .module::<Boot>()
        .module::<Player>()
        .module::<Library>()
        .module::<Browse>()
        .module::<Folders>()
        .module::<Covers>()
        .module::<Meta>()
        .module::<MetaTable>()
        .module::<MetaTools>()
        .module::<Matcher>()
        .module::<Playlists>()
        .module::<Tags>()
        .module::<Updater>()
        .module::<Shell>();
    // 界面测试的进程内钩子（`tests/*.test.tsx`），正式包里没有。
    #[cfg(debug_assertions)]
    registry.module::<TestKit>();
}
