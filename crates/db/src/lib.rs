//! SQLite storage: track metadata (everything except covers and lyrics: tags, technical specs,
//! invalidated by file fingerprint; lyrics are not stored in DB and only cached near the
//! playback position) and playback state (last played track, position, and queue). Stored in
//! `zeo-player.db` inside the data dir; if it cannot be opened, nothing is persisted and the
//! app runs in-memory as usual.

mod conn;
mod history;
mod meta;
mod playlists;
mod state;
mod stats;
#[cfg(test)]
mod tests;

pub use conn::{
    complete_migration, flush, later, optimize, optimize_throttled, shrink_memory, user_version,
};
pub use history::*;
pub use meta::*;
pub use playlists::*;
pub use state::*;
pub use stats::*;
