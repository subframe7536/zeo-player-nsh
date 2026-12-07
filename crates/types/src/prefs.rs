//! Cross-layer read-only runtime preference mirrors: lower-level crates (e.g.
//! cover cache keys in `zeo-metadata`) need to read settings like "prefer
//! local files" without depending on `zeo_library::LibraryStore` — the store
//! syncs these mirrors when loading or writing config.

use std::sync::atomic::{AtomicBool, Ordering};

static PREFER_LOCAL_COVERS: AtomicBool = AtomicBool::new(false);

/// Cover source: prefer same-name local image over embedded cover (synced when store loads config).
pub fn prefer_local_covers() -> bool {
    PREFER_LOCAL_COVERS.load(Ordering::Relaxed)
}

/// Called by `zeo_library::LibraryStore` on config load and `set_prefer_local_covers`.
pub fn sync_prefer_local_covers(on: bool) {
    PREFER_LOCAL_COVERS.store(on, Ordering::Relaxed);
}
