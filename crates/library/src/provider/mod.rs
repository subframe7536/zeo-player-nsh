//! Track providers: each submodule is a data source that produces a set of
//! `crate::config::TrackEntry` items on sync for the global library, with its
//! own settings on `crate::config::LibraryConfig`.
//!
//! Currently only [`local`] (local folders + root watching); Jellyfin,
//! YouTube Music, etc. can be added alongside it in the same shape, with
//! corresponding hooks in [`initial_index`], [`sync`], and [`rebuild`].

pub mod local;

use crate::config::{LibraryConfig, LibraryStore, TrackEntry};

/// Initial index across all sources (warmed from cached metadata so the UI
/// has a library immediately). Merge each source's output here when multiple exist.
pub(crate) fn initial_index(config: &LibraryConfig) -> Vec<TrackEntry> {
    local::initial_index(config)
}

/// Collect all subdirectories under initial roots.
pub(crate) fn initial_dirs(roots: &[String]) -> Vec<String> {
    local::initial_dirs(roots)
}

/// Sync all sources and rebuild the global index. With multiple sources, sync
/// sequentially and merge back.
pub(crate) fn sync(store: &LibraryStore) -> usize {
    local::scan(store)
}

/// Rebuild all sources: discard cache and regenerate all tracks.
pub(crate) fn rebuild(store: &LibraryStore) -> usize {
    local::rebuild(store)
}
