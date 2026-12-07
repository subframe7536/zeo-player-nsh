//! ZeoPlayer's nshm: Rust modules and components imported by the TSX UI
//! (`App.tsx` and `src/`) from `zeo-native`. Domain layers (playback engine,
//! library, metadata, database, etc.) live in the `zeo-*` crates under
//! `crates/`; this crate only provides the TSX-facing bindings.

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

// Re-exports for tests (`tests/`, `e2e`) and external callers (`zeo_native::config`, `engine`, etc.).
pub use zeo_db as db;
pub use zeo_engine as engine;
pub use zeo_library::{config, provider};
pub use zeo_metadata as metadata;
pub use zeo_shell::window;

/// Components and modules imported by TSX from `zeo-native`.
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
    // In-process hooks for UI tests (`tests/*.test.tsx`), excluded from release builds.
    #[cfg(debug_assertions)]
    registry.module::<TestKit>();
}
