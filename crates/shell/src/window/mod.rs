//! Window and tray: close interception (minimize to tray or quit), hide/show window,
//! tray icon and menu. The tray icon itself is a play/pause button: left-click toggles
//! playback, right-click opens the menu. macOS uses a template image (monochrome with
//! track title beside it); Windows matches the app icon (light-green gradient backdrop
//! with dark-green glyph, tooltip showing "Title — Artist").
//!
//! Close interception goes through NSH: `App()` sets `close_on_press(false)` and
//! registers `on_close_press`—clicking close hits [`close_requested`], and
//! [`CloseAction`] decides what to do. `Ask` keeps the window open and sets
//! [`take_close_request`] so the UI prompts; confirming quit goes through NSH's
//! `desktop::quit()` (same shutdown path as Cmd+Q / Quit menu). "Remember window
//! frame" also goes through NSH: the UI subscribes to `WindowRef::state`, saves
//! `placement` changes to config, and restores via `hide()` + `set_placement` on
//! the first render (the initial window state only arrives after first show, and
//! upstream clamps to current displays).
//!
//! Remaining platform code:
//!
//! - macOS: none. Dock "reopen" and Windows taskbar / Alt+Tab are reported by NSH;
//!   the UI subscribes to window state and calls [`shown_by_system`] when
//!   `visible` transitions from false to true.
//! - Windows: subclasses the NSH window (`NshWindow`) wndproc—on activate, moves the
//!   media key hook back to the head of the hook chain; on destroy, terminates the
//!   process directly (see `exit_now`); passes the HWND to the engine for SMTC
//!   thumbnails (`zeo_engine::set_hwnd`).

use std::sync::atomic::{AtomicBool, AtomicU8, AtomicU64, Ordering};

use zeo_types::config::CloseAction;

/// Minimum window width (points): with a 232pt expanded sidebar, this preserves
/// 768pt for content—enough for the track table's Album column threshold (760pt)
/// plus page padding. Applied via NSH `WindowAttributes::min_size`.
pub const MIN_WIDTH: f32 = 1000.0;

/// Minimum window height (points).
pub const MIN_HEIGHT: f32 = 720.0;

// App instance: distinguishes window event ownership under parallel hosts
// (e.g., UI tests running multiple engines in one process). The instance id is
// bound to the calling thread—events are produced and consumed on each instance's
// engine thread (`bind_instance` in `install`); unbound threads such as tray,
// main thread, and benchmark scripts use 0 (broadcast: any instance may handle it;
// real processes only have one instance).
thread_local! {
    static INSTANCE: std::cell::Cell<u64> = const { std::cell::Cell::new(0) };
    /// `WindowRef` of the main window (window model v2: `main_window()` is an
    /// invisible app host, so window requests must target the user window).
    /// `ShellHook` in `zeo-native` stores `current_window()` here; hide/show
    /// are called on the UI thread only.
    static MAIN_WINDOW: std::cell::RefCell<Option<nsh_core::element::desktop::WindowRef>> =
        const { std::cell::RefCell::new(None) };
}

/// Called by `ShellHook` in `zeo-native` inside the window content (where
/// `current_window()` is the actual user window rather than the host).
pub fn set_main_window(win: nsh_core::element::desktop::WindowRef) {
    MAIN_WINDOW.with(|w| *w.borrow_mut() = Some(win));
}

fn main_window() -> Option<nsh_core::element::desktop::WindowRef> {
    MAIN_WINDOW.with(|w| w.borrow().clone())
}
static INSTANCE_SEQ: AtomicU64 = AtomicU64::new(1);

/// Bind the current thread to an app instance (called on the engine thread by `ShellHook`).
pub fn bind_instance() -> u64 {
    let id = INSTANCE_SEQ.fetch_add(1, Ordering::Relaxed);
    INSTANCE.set(id);
    id
}

fn instance() -> u64 {
    INSTANCE.get()
}

/// Current close action (written by UI settings; stored in shared library config).
static MODE: AtomicU8 = AtomicU8::new(0);
/// Instances awaiting a response to a close click (0 = system-level call without
/// an instance id, any instance may claim it). Tracking ownership prevents
/// another instance in a parallel host from stealing the prompt.
static CLOSE_REQUESTED: std::sync::Mutex<std::collections::BTreeSet<u64>> =
    std::sync::Mutex::new(std::collections::BTreeSet::new());
/// True when actually quitting (tray "Quit" or user chose "Quit"): stop intercepting close.
static QUITTING: AtomicBool = AtomicBool::new(false);
/// Instances hidden to tray (0 = system-level call without an instance id, treats all as hidden).
static HIDDEN: std::sync::Mutex<std::collections::BTreeSet<u64>> =
    std::sync::Mutex::new(std::collections::BTreeSet::new());
/// Restore previous window size and position on reopen (written by UI settings).
static REMEMBER: AtomicBool = AtomicBool::new(false);
/// Per-instance wake channel for window events (close request, tray action, show/hide):
/// a single `Notify` would wake only one waiter and let one instance steal events,
/// so each instance gets its own `Notify` ([`listener`]) with independent permits.
static LISTENERS: std::sync::Mutex<Vec<std::sync::Weak<tokio::sync::Notify>>> =
    std::sync::Mutex::new(Vec::new());

/// Window event channel for this instance (acquired during `install`, awaited via `notified`).
/// Missed events are preserved because `Notify` stores one permit.
pub fn listener() -> std::sync::Arc<tokio::sync::Notify> {
    let notify = std::sync::Arc::new(tokio::sync::Notify::new());
    LISTENERS
        .lock()
        .unwrap()
        .push(std::sync::Arc::downgrade(&notify));
    notify
}

pub(crate) fn notify() {
    LISTENERS.lock().unwrap().retain(|w| match w.upgrade() {
        Some(n) => {
            n.notify_one();
            true
        }
        None => false,
    });
}

/// Window was re-shown by the system (macOS Dock click, Windows taskbar / Alt+Tab)
/// rather than [`show`]: counts as shown so the UI remounts (otherwise the window
/// stays empty). Called when `visible` transitions from false to true; clears
/// only the calling thread's instance so other parallel instances stay hidden.
pub fn shown_by_system() {
    let mut hidden = HIDDEN.lock().unwrap();
    let removed = hidden.remove(&instance()) | hidden.remove(&0);
    drop(hidden);
    if removed {
        notify();
    }
}

fn mode() -> CloseAction {
    match MODE.load(Ordering::Relaxed) {
        1 => CloseAction::Tray,
        2 => CloseAction::Quit,
        _ => CloseAction::Ask,
    }
}

/// Set "Remember window size and position": only stores the flag; reporting,
/// persistence, and startup restore are handled by the UI's `WindowRef::state`
/// effect. Saved frame is cleared by `config::set_remember_frame` when turned off.
pub fn set_remember_frame(on: bool) {
    REMEMBER.store(on, Ordering::Relaxed);
}

/// Whether "Remember window size and position" is enabled.
pub fn remembered() -> bool {
    REMEMBER.load(Ordering::Relaxed)
}

pub fn set_close_action(action: CloseAction) {
    MODE.store(
        match action {
            CloseAction::Ask => 0,
            CloseAction::Tray => 1,
            CloseAction::Quit => 2,
        },
        Ordering::Relaxed,
    );
}

/// Returns whether this instance has an unanswered close request (clears on read).
/// Requests for other instances are untouched.
pub fn take_close_request() -> bool {
    let mut requested = CLOSE_REQUESTED.lock().unwrap();
    requested.remove(&instance()) || requested.remove(&0)
}

pub fn is_hidden() -> bool {
    let hidden = HIDDEN.lock().unwrap();
    hidden.contains(&instance()) || hidden.contains(&0)
}

/// Whether the main window is currently visible and focused (not hidden to tray,
/// minimized, or covered). Falls back to `!is_hidden()` before window state is available.
pub fn is_active() -> bool {
    if is_hidden() {
        return false;
    }
    match main_window().and_then(|w| nsh_core::prelude::untracked(|| w.state())) {
        Some(state) => state.visible && !state.minimized && state.focused,
        None => true,
    }
}

/// User clicked close (NSH `on_close_press` or benchmark [`simulate_close`]):
/// returns true to proceed with closing (quit).
pub fn close_requested() -> bool {
    if QUITTING.load(Ordering::Relaxed) {
        return true;
    }
    match mode() {
        CloseAction::Quit => true,
        CloseAction::Tray => {
            hide();
            false
        }
        CloseAction::Ask => {
            CLOSE_REQUESTED.lock().unwrap().insert(instance());
            notify();
            false
        }
    }
}

/// User requested quit (Cmd+Q / Ctrl+Q, app menu "Quit", macOS Dock "Quit";
/// NSH `on_quit_request`): when the window is visible, follows the close action
/// (ask / tray / quit); when already hidden to tray, quits directly since there
/// is no window left to hide. System shutdown/logout does not go through here.
/// Returns true to proceed with quitting.
pub fn quit_requested() -> bool {
    is_hidden() || close_requested()
}

/// For benchmark scripts: simulate clicking the window close button (on the main
/// thread without NSH's `performClose`, which runs a nested event loop mid-update).
#[cfg(any(debug_assertions, test))]
pub fn simulate_close() {
    #[cfg(target_os = "macos")]
    dispatch2::DispatchQueue::main().exec_async(|| {
        if close_requested() {
            quit();
        }
    });
    #[cfg(not(target_os = "macos"))]
    if close_requested() {
        quit();
    }
}

/// Start shell integration: install close interception and tray setup (idempotent).
pub fn start() {
    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.swap(true, Ordering::AcqRel) {
        return;
    }
    platform::start();
}

/// Hide window (playback continues).
pub fn hide() {
    HIDDEN.lock().unwrap().insert(instance());
    notify();
    if let Some(window) = main_window() {
        window.hide();
    }
}

/// Show and focus window.
pub fn show() {
    let mut hidden = HIDDEN.lock().unwrap();
    hidden.remove(&instance());
    hidden.remove(&0);
    drop(hidden);
    notify();
    if let Some(window) = main_window() {
        window.show();
        window.focus();
    }
}

/// Pre-exit flush hook (debounced config and latest playback position): injected
/// via [`set_before_exit`] so this crate does not depend on the storage layer.
static BEFORE_EXIT: std::sync::OnceLock<fn()> = std::sync::OnceLock::new();
/// Run the exit hook only once (`WM_DESTROY` on Windows also calls `exit_now` after `quit`).
static EXIT_FLUSHED: AtomicBool = AtomicBool::new(false);

/// Inject pre-exit hook (called by `Shell.start` in `zeo-native`; first call wins).
pub fn set_before_exit(hook: fn()) {
    let _ = BEFORE_EXIT.set(hook);
}

/// Run the pre-exit hook once (before [`quit`], [`restart`], or Windows hard exit).
pub(crate) fn before_exit() {
    if EXIT_FLUSHED.swap(true, Ordering::AcqRel) {
        return;
    }
    if let Some(hook) = BEFORE_EXIT.get() {
        hook();
    }
}

/// Quit the app (stops playback): same shutdown path as Cmd+Q / Quit menu
/// (NSH `desktop::quit` does not re-enter close interception). On Windows,
/// destroying the window still goes through `exit_now` after forwarding
/// `WM_DESTROY` to the upstream wndproc so the tray icon is removed.
pub fn quit() {
    QUITTING.store(true, Ordering::Relaxed);
    before_exit();
    #[cfg(any(target_os = "macos", target_os = "windows"))]
    nsh_core::element::desktop::quit();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    std::process::exit(0);
}

/// Restart the app (e.g., after installing an update). On Windows, avoids NSH's
/// `desktop::restart` because that waits for normal runner teardown, whereas
/// this app hard-exits in `WM_DESTROY` (`exit_now`) and would stall or let
/// `singleInstance` hand off to the old process. Instead, spawn the new process
/// first (it waits for this process to exit) and then hard-exit. macOS uses NSH.
pub fn restart() {
    // Windows runs `before_exit` in `exit_now` (if spawning fails, stay running).
    #[cfg(target_os = "windows")]
    platform::restart();
    #[cfg(not(target_os = "windows"))]
    {
        before_exit();
        nsh_core::element::desktop::restart();
    }
}

/// Return free memory to the OS (called after hiding to tray): heap pages freed
/// when tearing down the UI stay in the working set / malloc zones, so OS monitors
/// won't drop until trimmed. Only reclaims pages already free at call time, so the
/// UI calls this periodically while hidden (`store` hidden cleanup loop).
pub fn trim_memory() {
    platform::trim_memory();
}

/// Process memory sample for benchmarks: macOS returns `(phys_footprint, resident_size)`,
/// Windows returns `(PrivateUsage, WorkingSetSize)`; other platforms return `(0, 0)`.
#[cfg(any(debug_assertions, test))]
pub fn memory_usage() -> (u64, u64) {
    platform::memory_usage()
}

// --- macOS ---------------------------------------------------------------------

#[cfg(target_os = "macos")]
#[path = "macos.rs"]
mod platform;

// --- Windows -------------------------------------------------------------------

#[cfg(target_os = "windows")]
#[path = "windows.rs"]
mod platform;

// --- Other platforms: no tray, close quits immediately ----------------------

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
#[path = "other.rs"]
mod platform;
