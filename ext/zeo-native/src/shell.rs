//! TSX bindings for the platform shell (`zeo_shell`): window close / hide-to-tray /
//! quit state machine (prompt / minimize to tray / quit per close-action
//! setting), Windows platform hooks, memory trimming, file-manager reveal, and
//! system fonts.
//! reveal, and font list. The window itself is declared with `<Window>` in
//! `App.tsx`; [`ShellHook`] mounts inside it to register the window with the
//! shell.

use std::cell::Cell;
use std::rc::Rc;
use std::time::Duration;

use nsh_core::element::desktop::current_window;
use nsh_core::element::{Callback, Stop};
use nsh_core::prelude::*;
use zeo_library::config::library_store;

/// Mounted inside the main window content (renders an empty view): registers
/// the window with the shell (so hide / show / close route to it) and binds
/// this UI instance to the current engine thread (close requests and hidden
/// state are per-instance so parallel headless tests don't interfere).
#[component]
pub fn ShellHook() -> impl IntoElement {
    zeo_shell::bind_instance();
    zeo_shell::set_main_window(current_window());
    view()
}

/// Pre-exit cleanup (injected via `zeo_shell::set_before_exit`, runs
/// synchronously on exit): flushes debounced config writes, saves the current
/// playback position, and waits up to 2s for the DB writer thread to drain.
pub(crate) fn flush_before_exit() {
    library_store().flush_pending();
    zeo_engine::Player::global().remember_now();
    let _ = zeo_db::flush(Duration::from_secs(2));
}

/// Window events: close requests and hidden state in one wakeup.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ShellEvent {
    /// User clicked close and the close-action setting is "ask" (show prompt).
    pub close_prompt: bool,
    /// Window is currently hidden to the tray.
    pub hidden: bool,
}

/// Process memory (bytes): on macOS (physical footprint, resident); on Windows (private bytes, working set).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct MemoryUsage {
    /// Physical footprint / private bytes.
    pub footprint: f64,
    /// Resident / working set.
    pub resident: f64,
}

/// Window & app lifecycle and platform hooks.
#[module]
pub struct Shell;

#[module]
impl Shell {
    /// Starts platform integrations (Windows window subclassing, media key hook,
    /// SMTC) and exit cleanup; syncs "close action" and "remember frame" settings.
    /// Safe to call multiple times.
    pub fn start() {
        zeo_shell::set_before_exit(flush_before_exit);
        zeo_library::config::set_window_apply_hook(Box::new(|apply| match apply {
            zeo_library::config::WindowApply::CloseAction(a) => zeo_shell::set_close_action(a),
            zeo_library::config::WindowApply::RememberFrame(on) => {
                zeo_shell::set_remember_frame(on)
            }
        }));
        zeo_shell::set_close_action(library_store().close_action());
        zeo_shell::set_remember_frame(library_store().remember_frame());
        zeo_shell::start();
    }

    /// Subscribes to window events (close requests, hide/show);
    /// posts current state immediately. Returns a stop function.
    pub fn on(#[args(event)] listener: Callback<ShellEvent>, _cx: &mut ModuleCx) -> Stop {
        let notify = zeo_shell::listener();
        let stopped = Rc::new(Cell::new(false));
        let flag = stopped.clone();
        spawn(async move {
            loop {
                let event = ShellEvent {
                    close_prompt: zeo_shell::take_close_request(),
                    hidden: zeo_shell::is_hidden(),
                };
                if flag.get() {
                    return;
                }
                listener.post(event);
                notify.notified().await;
                if flag.get() {
                    return;
                }
            }
        });
        Stop::new(move || stopped.set(true))
    }

    /// User clicked the window close button: prompts / minimizes to tray / quits
    /// according to the close-action setting.
    pub fn close_press(_cx: &mut ModuleCx) {
        if zeo_shell::close_requested() {
            zeo_shell::quit();
        }
    }

    /// User requested quit (Cmd+Q / Ctrl+Q, Quit menu): behaves like close when
    /// visible, or quits immediately when hidden to the tray.
    pub fn quit_request(_cx: &mut ModuleCx) {
        if zeo_shell::quit_requested() {
            zeo_shell::quit();
        }
    }

    /// Shows and activates the main window (Dock / second instance, tray "Show").
    pub fn show(_cx: &mut ModuleCx) {
        zeo_shell::show();
    }

    /// Hides the main window to the tray (playback continues).
    pub fn hide(_cx: &mut ModuleCx) {
        zeo_shell::hide();
    }

    /// Quits the app (same cleanup path as Cmd+Q).
    pub fn quit(_cx: &mut ModuleCx) {
        zeo_shell::quit();
    }

    /// Restarts the app (after an update is installed or a setting requires restart).
    pub fn restart(_cx: &mut ModuleCx) {
        zeo_shell::restart();
    }

    /// Whether the window is hidden to the tray.
    pub fn is_hidden() -> bool {
        zeo_shell::is_hidden()
    }

    /// Window was restored by the OS (macOS Dock click, Windows taskbar /
    /// Alt+Tab): updates hidden state when `visible` transitions from false to true.
    pub fn shown_by_system(_cx: &mut ModuleCx) {
        zeo_shell::shown_by_system();
    }

    /// Called on hide to tray: drops process-level caches (cover requests,
    /// artwork LRU, lyrics, waveforms, in-memory metadata table, SQLite page
    /// cache); after 1s (once UI unmounts and releases images), clears the
    /// decoded image budget. Followed by `trimMemory` every 30s from the UI.
    pub fn release_memory(_cx: &mut ModuleCx) {
        crate::covers::forget();
        zeo_metadata::covers::clear_artwork();
        zeo_engine::Meta::clear_lyrics();
        zeo_engine::waveform::clear();
        zeo_metadata::MetaCache::global().drop_in_memory();
        zeo_db::shrink_memory();
        spawn(async {
            timer(Duration::from_secs(1)).await;
            if zeo_shell::is_hidden() {
                nsh_core::image::budget().clear();
            }
        });
    }

    /// Returns free heap pages to the OS (called periodically while hidden to tray).
    pub fn trim_memory() {
        zeo_shell::trim_memory();
    }

    /// Reveals a file in the system file manager.
    pub fn reveal(path: String) {
        zeo_shell::reveal(&path);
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

    /// SVG data URI for the app icon (title bar logo): `size` pt square (declared size is rasterization size).
    pub fn logo_uri(size: f64) -> String {
        zeo_icons::logo_uri(size as f32).to_string()
    }

    /// For benchmark scripts (debug): simulates clicking the window close button.
    pub fn simulate_close() {
        #[cfg(debug_assertions)]
        zeo_shell::simulate_close();
    }

    /// Minimum window width (pt).
    pub fn min_width() -> f64 {
        zeo_shell::MIN_WIDTH as f64
    }

    /// Minimum window height (pt).
    pub fn min_height() -> f64 {
        zeo_shell::MIN_HEIGHT as f64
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
