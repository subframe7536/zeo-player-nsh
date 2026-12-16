//! Platform shell: process memory and Windows platform hooks. The window itself
//! is NSH's (`nsh/desktop`): `src/App.tsx` declares it, and `src/features/window/index.ts`
//! owns the close / hide-to-tray policy, so nothing here patches a window's
//! behavior.

mod memory;

#[cfg(target_os = "windows")]
mod windows;

#[cfg(any(debug_assertions, test))]
pub use memory::memory_usage;
pub use memory::trim_memory;

/// Starts platform integrations (Windows: the low-level media-key hook and the
/// system media session's window attachment). Idempotent.
pub fn start() {
    static STARTED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);
    if STARTED.swap(true, std::sync::atomic::Ordering::AcqRel) {
        return;
    }
    #[cfg(target_os = "windows")]
    windows::start();
}

/// Moves the Windows media-key hook back to the head of the hook chain: the
/// last installed low-level hook runs first, and players like AIMP re-install
/// theirs when they activate. The UI calls this when the window takes the
/// focus; no-op elsewhere.
pub fn rehook_media_keys() {
    #[cfg(target_os = "windows")]
    windows::rehook_media_keys();
}

/// Whether the OS supports system window backdrop materials (macOS, or Windows 11 22H2+
/// build >= 22621).
pub fn supports_backdrop() -> bool {
    #[cfg(target_os = "windows")]
    {
        windows::supports_backdrop()
    }
    #[cfg(target_os = "macos")]
    {
        true
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        false
    }
}
