//! NSH bindings for playback, the music library, and track metadata.

mod browse;
mod covers;
#[cfg(test)]
mod e2e;
mod folders;
mod library;
mod meta;
mod meta_table;
mod meta_tools;
mod player;
mod playlists;
mod tags;

use nsh_core::prelude::*;
// Keep the app's built-in TSX component library in the workspace NSH pin.
use nsh_base as _;

pub use browse::Browse;
pub use covers::Covers;
pub use folders::Folders;
pub use library::Library;
pub use meta::Meta;
pub use meta_table::MetaTable;
pub use meta_tools::MetaTools;
pub use player::Player;
pub use playlists::Playlists;
pub use tags::Tags;

pub use covers::forget as forget_covers;
pub use folders::last_segment;
pub use library::appearance_of;
pub use meta_table::entry_field_of;
pub use tags::{BatchSaved, save_batch};

/// Playback, library and metadata services imported from TSX.
#[native_module("zeo-core")]
fn native(registry: &mut Registry) {
    registry
        .module::<Player>()
        .module::<Library>()
        .module::<Browse>()
        .module::<Folders>()
        .module::<Covers>()
        .module::<Meta>()
        .module::<MetaTable>()
        .module::<MetaTools>()
        .module::<Playlists>()
        .module::<Tags>();
}
