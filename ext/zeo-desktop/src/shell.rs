//! TSX bindings for the platform shell (`zeo_shell`): Windows platform hooks
//! (media keys, system media session window), memory trimming, file-manager
//! reveal through NSH's `reveal_path`, and system fonts. The window and its
//! lifecycle are NSH's (`nsh/desktop`): `src/App.tsx` declares `<Window>` and
//! `src/features/window/index.ts` owns the close / hide-to-tray policy, so this module
//! only exposes what the app itself does to the process.

use std::time::Duration;

use nsh_core::prelude::*;
use zeo_library::config::library_store;

/// Flushes what the app keeps in memory or debounces before the process ends:
/// config writes, the current playback position, and the DB writer's queue
/// (waited for 2 s at most). Bound to NSH's quit hook (`Application.on('quit')`
/// in `src/App.tsx`), which runs for every quit, close and restart.
fn flush_state() {
    library_store().flush_pending();
    zeo_engine::Player::global().remember_now();
    let _ = zeo_db::flush(Duration::from_secs(2));
}

/// Process memory (bytes): on macOS (physical footprint, resident); on Windows (private bytes, working set).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct MemoryUsage {
    /// Physical footprint / private bytes.
    pub footprint: f64,
    /// Resident / working set.
    pub resident: f64,
}

/// Platform hooks, process memory, file-manager reveal and system fonts.
#[module]
pub struct Shell;

#[module]
impl Shell {
    /// Starts platform integrations (Windows media-key hook and the system
    /// media session's window attachment). Safe to call multiple times.
    pub fn start() {
        zeo_shell::start();
    }

    /// Flushes what the app holds in memory before the process ends: debounced
    /// config writes, the latest playback position, and the DB writer's queue
    /// (2 s at most). Bound to NSH's quit hook in `src/App.tsx`, which runs however
    /// the app quits, closes or restarts.
    pub fn flush() {
        flush_state();
    }

    /// Called on hide to tray: drops process-level caches (cover requests,
    /// lyrics, waveforms, in-memory metadata table, SQLite page
    /// cache). The UI follows with `clearImageBudget` once the torn-down views
    /// have released their images, and with `trimMemory` every 30s while hidden.
    pub fn release_memory() {
        zeo_core::forget_covers();
        zeo_engine::Meta::clear_lyrics();
        zeo_waveform::clear();
        zeo_metadata::MetaCache::global().drop_in_memory();
        zeo_db::optimize_throttled();
        zeo_db::shrink_memory();
    }

    /// Returns the decoded image budget (the UI calls it 1 s after hiding to the
    /// tray, once the torn-down views have released their images).
    pub fn clear_image_budget() {
        nsh_core::image::budget().clear();
    }

    /// Returns free heap pages to the OS (called periodically while hidden to tray).
    pub fn trim_memory() {
        zeo_shell::trim_memory();
    }

    /// Moves the Windows media-key hook back to the head of the hook chain; the
    /// UI calls it when the window takes the focus (no-op off Windows).
    pub fn rehook_media_keys() {
        zeo_shell::rehook_media_keys();
    }

    /// Whether the OS supports system window backdrop materials (macOS, or Windows 11 22H2+ build >= 22621).
    pub fn supports_backdrop() -> bool {
        zeo_shell::supports_backdrop()
    }

    /// Shows a file in the system file manager, selected.
    pub async fn reveal(path: String) {
        // NSH polls async module calls inside the reactive runtime required by reveal_path.
        let path = std::path::PathBuf::from(path);
        let path = zeo_metadata::cue::split(&path).map_or(path, |(cue, _)| cue);
        if let Err(error) = reveal_path(path).await {
            eprintln!("Failed to reveal file: {error}");
        }
    }

    /// Installed system font families (deduplicated, sorted case-insensitively,
    /// excluding `.`-prefixed private fonts).
    pub async fn fonts() -> Vec<String> {
        blocking(installed_families).await.unwrap_or_default()
    }

    /// Process memory usage (for benchmark scripts; 0 on release builds and unsupported platforms).
    pub fn memory_usage() -> MemoryUsage {
        #[cfg(debug_assertions)]
        {
            let (footprint, resident) = zeo_shell::memory_usage();
            MemoryUsage {
                footprint: footprint as f64,
                resident: resident as f64,
            }
        }
        #[cfg(not(debug_assertions))]
        MemoryUsage::default()
    }
}

/// System font families (font-enumeration: macOS CoreText, Windows DirectWrite,
/// Linux fontconfig): sorted, deduplicated, excluding `.`-prefixed private
/// fonts. Called on a background thread.
fn installed_families() -> Vec<String> {
    let Ok(collection) = font_enumeration::Collection::new() else {
        return Vec::new();
    };
    let mut list: Vec<String> = collection
        .take()
        .into_iter()
        .map(|f| f.family_name)
        .filter(|n| !n.trim().is_empty() && !n.starts_with('.'))
        .collect();
    list.sort_by_key(|n| n.to_lowercase());
    list.dedup();
    list
}

#[cfg(test)]
mod font_tests {
    #[test]
    fn lists_installed_families() {
        let list = super::installed_families();
        // macOS and Windows both ship with Arial.
        if cfg!(any(target_os = "macos", target_os = "windows")) {
            assert!(list.iter().any(|n| n == "Arial"), "{} families", list.len());
        }
        assert!(list.windows(2).all(|w| w[0] != w[1]), "deduplicated");
    }
}
