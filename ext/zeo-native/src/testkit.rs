//! In-process hooks for UI tests (`tests/*.test.tsx`): the player and library
//! store are process-level singletons, and test files run on separate engines
//! in the same process. Play-sensitive tests serialize via [`TestKit::lock`],
//! and shared state that needs resetting between cases is mutated directly here.
//! Registered only in debug builds (`nsh run` / `nsh test`), absent in release.

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use nsh_core::prelude::*;
use zeo_library::config::library_store;
use zeo_types::config::{CloseAction, SidebarSection, ThemeColor};

/// Playback lock: only one test case touches the shared player at a time.
static LOCKED: AtomicBool = AtomicBool::new(false);

/// Test hooks (debug builds only).
#[module]
pub struct TestKit;

#[module]
impl TestKit {
    /// Acquires the playback lock (the player is a process-wide singleton); call `unlock()` before the test ends.
    pub async fn lock() {
        while LOCKED
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            timer(Duration::from_millis(20)).await;
        }
    }

    /// Releases the playback lock.
    pub fn unlock() {
        LOCKED.store(false, Ordering::Release);
    }

    /// Whether the shared player is currently playing.
    pub fn is_playing() -> bool {
        zeo_engine::Player::global().state().is_playing
    }

    /// Pauses the shared player.
    pub fn pause() {
        zeo_engine::Player::global().pause();
    }

    /// Seeks the shared player to `seconds`.
    pub fn seek(seconds: f64) {
        zeo_engine::Player::global().seek(seconds);
    }

    /// Play history generation counter (increments by 1 per recorded play).
    pub fn plays_generation() -> f64 {
        zeo_engine::Player::global().plays_generation() as f64
    }

    /// Resets the equalizer to defaults (updates both player and config).
    pub fn reset_eq() {
        let default = zeo_engine::eq::EqConfig::default();
        zeo_engine::Player::global().set_eq(default);
        library_store().set_eq(default);
    }

    /// Sidebar bottom section: `"playlists"` / `"tags"` / `"folders"`.
    pub fn set_sidebar_section(section: String) {
        library_store().set_sidebar_section(match section.as_str() {
            "tags" => SidebarSection::Tags,
            "folders" => SidebarSection::Folders,
            _ => SidebarSection::Playlists,
        });
    }

    /// Sets whether the welcome guide has been completed.
    pub fn set_welcome_done(done: bool) {
        library_store().set_welcome_done(done);
    }

    /// Theme color: `"neutral"` / `"cover"` / `"#rrggbb"`.
    pub fn theme_color() -> String {
        match library_store().config().theme_color {
            ThemeColor::Neutral => "neutral".to_owned(),
            ThemeColor::Cover => "cover".to_owned(),
            ThemeColor::Custom(rgb) => format!("#{rgb:06x}"),
        }
    }

    /// Sets the theme color (same values as [`TestKit::theme_color`]).
    pub fn set_theme_color(color: String) {
        let color = match color.as_str() {
            "neutral" => ThemeColor::Neutral,
            "cover" => ThemeColor::Cover,
            hex => u32::from_str_radix(hex.trim_start_matches('#'), 16)
                .map(ThemeColor::Custom)
                .unwrap_or(ThemeColor::Neutral),
        };
        library_store().set_theme_color(color);
    }

    /// Clears a custom keybind for an action (reverts to default).
    pub fn clear_keybind(action: String) {
        library_store().set_keybind(&action, None);
    }

    /// Close window action: `"ask"` / `"tray"` / `"quit"`.
    pub fn close_action() -> String {
        match library_store().close_action() {
            CloseAction::Ask => "ask",
            CloseAction::Tray => "tray",
            CloseAction::Quit => "quit",
        }
        .to_owned()
    }

    /// Sets the close window action (same values as [`TestKit::close_action`]).
    pub fn set_close_action(action: String) {
        library_store().set_close_action(match action.as_str() {
            "tray" => CloseAction::Tray,
            "quit" => CloseAction::Quit,
            _ => CloseAction::Ask,
        });
    }

    /// Whether the file's cover has a usable dominant hue (for cover-following accent color).
    pub fn art_hue(path: String) -> bool {
        zeo_engine::Meta::art_hue(&path).is_some()
    }

    /// In-memory library config (`library.json` shape as a JSON string).
    pub fn config() -> String {
        serde_json::to_string(&*library_store().config()).unwrap_or_default()
    }

    /// Reads a file from the data directory (`library.json`, etc.); `null` if missing.
    pub fn read_data_file(name: String) -> Option<String> {
        std::fs::read_to_string(zeo_types::config::data_dir().join(name)).ok()
    }

    /// Removes a directory and its contents (no-op if missing). Restricted to
    /// fixture and test-data paths to prevent accidental deletion.
    pub fn remove_dir(path: String) -> Result<(), String> {
        let path = std::path::Path::new(&path);
        let allowed = path
            .components()
            .any(|c| c.as_os_str() == ".nsh" || c.as_os_str() == "zeo-player-test-music");
        if !allowed {
            return Err(format!("refuse to remove {}", path.display()));
        }
        match std::fs::remove_dir_all(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }

    /// Title of the current track (empty string if none).
    pub fn current_title() -> String {
        zeo_engine::Player::global().state().track.title.clone()
    }

    /// Track paths in the Favorites playlist (in playlist order).
    pub fn favorites() -> Vec<String> {
        zeo_db::playlists()
            .into_iter()
            .find(|p| p.favorite)
            .map(|p| p.tracks)
            .unwrap_or_default()
    }
}
