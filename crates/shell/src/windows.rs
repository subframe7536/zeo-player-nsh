//! Windows platform hooks: the low-level media-key hook (issue #11) and the
//! system media session's window attachment. NSH owns the window itself: no
//! wndproc is subclassed, and the UI asks for a re-hook through NSH's window
//! focus event (see [super::rehook_media_keys]).

use std::sync::OnceLock;
use std::sync::atomic::{AtomicU32, Ordering};
use std::time::Duration;

use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::Threading::{GetCurrentProcessId, GetCurrentThreadId};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK, VK_MEDIA_STOP,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, DispatchMessageW, EnumWindows, GW_OWNER, GetClassNameW, GetMessageW, GetWindow,
    GetWindowThreadProcessId, KBDLLHOOKSTRUCT, MSG, PostThreadMessageW, SetWindowsHookExW,
    TranslateMessage, UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_KEYDOWN, WM_SYSKEYDOWN,
};

/// Tell the hook thread to re-install the low-level keyboard hook (last-installed
/// hook runs first: each window activation moves our hook back to the head of the
/// chain to compete with players like AIMP that intercept media keys).
const WM_REHOOK_MEDIA: u32 = 0x8000 + 0x5A; // WM_APP + 0x5A
/// Thread ID of the keyboard hook thread (for PostThreadMessage re-hook).
static HOOK_TID: AtomicU32 = AtomicU32::new(0);

/// Low-level keyboard hook: intercepts the 4 media keys, dispatches engine commands,
/// and swallows them (issue #11 was caused by other players stealing keys with a
/// similar hook; RegisterHotKey loses to swallowing hooks, so we compete at the
/// same layer). Only called on the hook thread's message loop.
unsafe extern "system" fn media_hook(code: i32, w: WPARAM, l: LPARAM) -> LRESULT {
    // HC_ACTION == 0
    if code == 0 && (w as u32 == WM_KEYDOWN || w as u32 == WM_SYSKEYDOWN) {
        // SAFETY: l points to KBDLLHOOKSTRUCT.
        let vk = unsafe { (*(l as *const KBDLLHOOKSTRUCT)).vkCode } as u16;
        // Check vk before fetching player: every keystroke passes through this hook,
        // so avoid touching the global on the hot path.
        let player = match vk {
            VK_MEDIA_PLAY_PAUSE | VK_MEDIA_NEXT_TRACK | VK_MEDIA_PREV_TRACK | VK_MEDIA_STOP => {
                zeo_engine::Player::global()
            }
            // SAFETY: pass through all other input.
            _ => return unsafe { CallNextHookEx(std::ptr::null_mut(), code, w, l) },
        };
        match vk {
            VK_MEDIA_PLAY_PAUSE => player.toggle(),
            VK_MEDIA_NEXT_TRACK => player.next(),
            VK_MEDIA_PREV_TRACK => player.previous(),
            _ => player.stop(),
        }
        return 1;
    }
    // SAFETY: pass through all other input.
    unsafe { CallNextHookEx(std::ptr::null_mut(), code, w, l) }
}

/// Keyboard hook thread: installs WH_KEYBOARD_LL + message pump; WM_REHOOK_MEDIA
/// triggers re-hooking (unhook then re-install to return to the head of the chain).
fn media_hook_thread() {
    let tid = unsafe { GetCurrentThreadId() };
    HOOK_TID.store(tid, Ordering::Relaxed);
    // SAFETY: global low-level keyboard hook; callback runs on this thread's message loop.
    let mut hook =
        unsafe { SetWindowsHookExW(WH_KEYBOARD_LL, Some(media_hook), std::ptr::null_mut(), 0) };
    let mut msg = MSG::default();
    // SAFETY: standard message loop; hook handle is owned by this thread.
    unsafe {
        while GetMessageW(&mut msg, std::ptr::null_mut(), 0, 0) > 0 {
            if msg.message == WM_REHOOK_MEDIA {
                if !hook.is_null() {
                    UnhookWindowsHookEx(hook);
                }
                hook = SetWindowsHookExW(WH_KEYBOARD_LL, Some(media_hook), std::ptr::null_mut(), 0);
                continue;
            }
            TranslateMessage(&msg);
            DispatchMessageW(&msg);
        }
        if !hook.is_null() {
            UnhookWindowsHookEx(hook);
        }
    }
}

/// Move our media-key hook back to the head of the chain (called from the UI
/// when the window takes the focus).
pub fn rehook_media_keys() {
    let tid = HOOK_TID.load(Ordering::Relaxed);
    if tid != 0 {
        // SAFETY: post private message to this process's hook thread.
        unsafe { PostThreadMessageW(tid, WM_REHOOK_MEDIA, 0, 0) };
    }
}

unsafe extern "system" fn find(hwnd: HWND, out: LPARAM) -> i32 {
    unsafe {
        let mut pid = 0u32;
        GetWindowThreadProcessId(hwnd, &mut pid);
        if pid != GetCurrentProcessId() || !GetWindow(hwnd, GW_OWNER).is_null() {
            return 1;
        }
        let mut name = [0u16; 64];
        let n = GetClassNameW(hwnd, name.as_mut_ptr(), name.len() as i32);
        if String::from_utf16_lossy(&name[..n.max(0) as usize]) == "NshWindow" {
            *(out as *mut HWND) = hwnd;
            return 0;
        }
        1
    }
}

/// Hand NSH's window handle to the engine: the system media session (playwire)
/// must attach to a window on Windows, and NSH exposes no native handle
/// (upstream.md). Finds the top-level window of this process.
fn attach_smtc_window() -> bool {
    let mut found: HWND = std::ptr::null_mut();
    // SAFETY: callback only writes `found`.
    unsafe { EnumWindows(Some(find), &mut found as *mut HWND as LPARAM) };
    if found.is_null() {
        return false;
    }
    // The SMTC session attaches to this window (zeo_engine::media::smtc_thumbnail).
    zeo_engine::set_hwnd(found as usize as u64);
    true
}

/// Start the media-key hook thread and attach the system media session to the
/// app's window.
pub fn start() {
    std::thread::Builder::new()
        .name("zeo-player-kbhook".into())
        .spawn(media_hook_thread)
        .ok();
    // The window usually exists when the root component mounts (runner creates it
    // before mounting the app): attach immediately for the SMTC session. Poll if
    // not found.
    if attach_smtc_window() {
        return;
    }
    std::thread::Builder::new()
        .name("zeo-player-smtc".into())
        .spawn(|| {
            for _ in 0..150 {
                if attach_smtc_window() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        })
        .ok();
}

#[repr(C)]
struct OsVersionInfoW {
    dw_os_version_info_size: u32,
    dw_major_version: u32,
    dw_minor_version: u32,
    dw_build_number: u32,
    dw_platform_id: u32,
    sz_csd_version: [u16; 128],
}

#[link(name = "ntdll")]
unsafe extern "system" {
    fn RtlGetVersion(info: *mut OsVersionInfoW) -> i32;
}

/// Whether Windows supports system window backdrops (`DWMWA_SYSTEMBACKDROP_TYPE` requires
/// Windows 11 22H2+, build >= 22621).
pub fn supports_backdrop() -> bool {
    static SUPPORTED: OnceLock<bool> = OnceLock::new();
    *SUPPORTED.get_or_init(|| {
        let mut info = OsVersionInfoW {
            dw_os_version_info_size: std::mem::size_of::<OsVersionInfoW>() as u32,
            dw_major_version: 0,
            dw_minor_version: 0,
            dw_build_number: 0,
            dw_platform_id: 0,
            sz_csd_version: [0; 128],
        };
        // SAFETY: `dw_os_version_info_size` is initialized to the struct size; `RtlGetVersion`
        // fills the remaining fields without relying on the application manifest.
        let status = unsafe { RtlGetVersion(&mut info) };
        status == 0 && info.dw_build_number >= 22621
    })
}
