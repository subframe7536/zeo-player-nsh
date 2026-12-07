//! Global library [`LibraryStore`]: configuration + index (tracks from all
//! providers merged into one index; provider implementations live under
//! `crate::provider`, and `scan`/`rebuild` sync through its facade).
//! Data models (`TrackEntry`, `LibraryConfig`, `ScanProgress`, ...) live in
//! `zeo_types::config` and are re-exported here so callers can keep using `config::X`.

mod index;
mod split;
mod store;
#[cfg(test)]
mod tests;

pub use split::*;

use std::path::{Path, PathBuf};
use std::sync::atomic::Ordering;
use std::sync::{Arc, OnceLock};

use zeo_metadata::MetaCache;

pub use zeo_types::config::*;

/// Window apply request: setting changes need to apply behavior to the window,
/// but store sits below shell (`zeo-shell`) and cannot depend on it—the upper
/// layer (`Shell.start` in `zeo-native`) injects a hook.
pub enum WindowApply {
    /// Behavior when clicking the close button.
    CloseAction(CloseAction),
    /// Toggle for "Remember window size and position".
    RememberFrame(bool),
}

static ON_WINDOW_APPLY: OnceLock<Box<dyn Fn(WindowApply) + Send + Sync>> = OnceLock::new();

/// Inject the window apply hook (called by upper crate; first call wins).
pub fn set_window_apply_hook(hook: Box<dyn Fn(WindowApply) + Send + Sync>) {
    let _ = ON_WINDOW_APPLY.set(hook);
}

fn window_apply(apply: WindowApply) {
    if let Some(hook) = ON_WINDOW_APPLY.get() {
        hook(apply);
    }
}

/// Global library store: configuration + index. Coarse-grained locks, held only
/// briefly during scans or list reads.
pub struct LibraryStore {
    dir: PathBuf,
    /// `Arc` shared snapshot: UI polling detects changes by pointer identity—all
    /// write paths must go through `update_config` to swap in a new `Arc`
    /// (mutating in place would cause readers to miss updates).
    config: std::sync::Mutex<Arc<LibraryConfig>>,
    // Index and scan progress are written by providers (`crate::provider`);
    // by convention, access only via methods.
    pub(crate) tracks: std::sync::RwLock<Arc<Vec<TrackEntry>>>,
    pub(crate) dirs: std::sync::RwLock<Arc<Vec<String>>>,
    pub(crate) scanning: std::sync::atomic::AtomicBool,
    pub(crate) done: std::sync::atomic::AtomicUsize,
    pub(crate) total: std::sync::atomic::AtomicUsize,
    pub(crate) current: std::sync::Mutex<String>,
}
pub fn library_store() -> &'static LibraryStore {
    static STORE: OnceLock<LibraryStore> = OnceLock::new();
    STORE.get_or_init(|| {
        let dir = data_dir();
        // Unit tests must not touch the real data dir (except tests that explicitly
        // set `ZEO_PLAYER_DATA_DIR`, matching `db()`'s guard): whoever calls this
        // first binds the global, and binding to dev-data would pollute assertions.
        #[cfg(test)]
        let dir = if std::env::var_os("ZEO_PLAYER_DATA_DIR").is_none() {
            std::env::temp_dir().join(format!("zeo-player-store-{}", std::process::id()))
        } else {
            dir
        };
        let _ = std::fs::create_dir_all(&dir);
        let config = load_config(&dir);
        // Lower crates read "prefer local covers" via the `prefs` mirror so they
        // don't depend upward on store.
        zeo_types::prefs::sync_prefer_local_covers(config.prefer_local_covers);
        // Build initial index from cached DB metadata so the UI has a library
        // immediately; subsequent sync only re-reads changed items.
        let tracks = crate::provider::initial_index(&config);
        let dirs = crate::provider::initial_dirs(&config.roots);
        LibraryStore {
            dir,
            config: std::sync::Mutex::new(Arc::new(config)),
            tracks: std::sync::RwLock::new(Arc::new(tracks)),
            dirs: std::sync::RwLock::new(Arc::new(dirs)),
            scanning: std::sync::atomic::AtomicBool::new(false),
            done: std::sync::atomic::AtomicUsize::new(0),
            total: std::sync::atomic::AtomicUsize::new(0),
            current: std::sync::Mutex::new(String::new()),
        }
    })
}

fn config_path(dir: &Path) -> PathBuf {
    dir.join("library.json")
}

fn load_config(dir: &Path) -> LibraryConfig {
    std::fs::read(config_path(dir))
        .ok()
        .and_then(|bytes| serde_json::from_slice::<LibraryConfig>(&bytes).ok())
        .unwrap_or_default()
        .normalized()
}
