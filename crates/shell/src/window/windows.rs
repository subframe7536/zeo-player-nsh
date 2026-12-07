use std::sync::atomic::{AtomicIsize, AtomicU32, Ordering};
use std::time::Duration;

use windows_sys::Win32::Foundation::{HWND, LPARAM, LRESULT, WPARAM};
use windows_sys::Win32::System::Memory::{GetProcessHeap, HeapCompact};
use windows_sys::Win32::System::Threading::{
    GetCurrentProcess, GetCurrentProcessId, GetCurrentThreadId, SetProcessWorkingSetSize,
    TerminateProcess,
};
use windows_sys::Win32::UI::Input::KeyboardAndMouse::{
    VK_MEDIA_NEXT_TRACK, VK_MEDIA_PLAY_PAUSE, VK_MEDIA_PREV_TRACK, VK_MEDIA_STOP,
};
use windows_sys::Win32::UI::WindowsAndMessaging::{
    CallNextHookEx, CallWindowProcW, DispatchMessageW, EnumWindows, GW_OWNER, GWLP_WNDPROC,
    GetClassNameW, GetMessageW, GetWindow, GetWindowThreadProcessId, KBDLLHOOKSTRUCT, MSG,
    PostThreadMessageW, SetWindowLongPtrW, SetWindowsHookExW, TranslateMessage,
    UnhookWindowsHookEx, WH_KEYBOARD_LL, WM_ACTIVATE, WM_DESTROY, WM_KEYDOWN, WM_SYSKEYDOWN,
    WNDPROC,
};

static OLD_PROC: AtomicIsize = AtomicIsize::new(0);

/// Tell the hook thread to re-install the low-level keyboard hook (last-installed
/// hook runs first: each window activation moves our hook back to the head of the
/// chain to compete with players like AIMP that intercept media keys).
const WM_REHOOK_MEDIA: u32 = 0x8000 + 0x5A; // WM_APP + 0x5A
/// Thread ID of the keyboard hook thread (for `PostThreadMessage` re-hook).
static HOOK_TID: AtomicU32 = AtomicU32::new(0);

/// Low-level keyboard hook: intercepts the 4 media keys, dispatches engine commands,
/// and swallows them (issue #11 was caused by other players stealing keys with a
/// similar hook; `RegisterHotKey` loses to swallowing hooks, so we compete at the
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

/// Keyboard hook thread: installs `WH_KEYBOARD_LL` + message pump; `WM_REHOOK_MEDIA`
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

unsafe extern "system" fn proc(hwnd: HWND, msg: u32, w: WPARAM, l: LPARAM) -> LRESULT {
    // Window activated: move keyboard hook back to head of chain (reclaim media keys).
    if msg == WM_ACTIVATE && w != 0 {
        let tid = HOOK_TID.load(Ordering::Relaxed);
        if tid != 0 {
            // SAFETY: post private message to this process's hook thread.
            unsafe { PostThreadMessageW(tid, WM_REHOOK_MEDIA, 0, 0) };
        }
    }
    // SAFETY: original window procedure saved during subclassing.
    let result = unsafe {
        let old: WNDPROC = std::mem::transmute::<isize, WNDPROC>(OLD_PROC.load(Ordering::Relaxed));
        CallWindowProcW(old, hwnd, msg, w, l)
    };
    if msg == WM_DESTROY {
        exit_now();
    }
    result
}

/// Restart (see `window::restart`): spawn the new process first—NSH's
/// `spawn_after_exit` launches immediately on Windows (using the path saved by
/// `remember_program`) with `NSH_RESTART_AFTER` so it waits for this process
/// to exit before opening a window and checking single-instance; then hard-exit.
/// If spawning fails, stay running so the UI keeps showing "Restart & Update".
pub(crate) fn restart() {
    nsh_core::restart::run_at_exit();
    if nsh_core::restart::spawn_after_exit().is_ok() {
        exit_now();
    }
}

/// Main window destroyed: terminate the process immediately.
///
/// NSH 0.3.0 releases D3D/D2D devices in TLS destructors on UI thread exit.
/// Windows runs those under the loader lock, and some GPU drivers (Intel
/// `igd10umt64xe`) wait for their worker thread to exit, which also needs the
/// loader lock—deadlocking with window gone and process stuck. Bypass that path
/// here, after running the pre-exit hook once (`TerminateProcess` kills disk-write
/// threads immediately).
pub(crate) fn exit_now() {
    super::before_exit();
    // SAFETY: terminate this process without running TLS destructors or DLL unload callbacks.
    unsafe { TerminateProcess(GetCurrentProcess(), 0) };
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

/// Find NSH's window and subclass its wndproc (cross-thread SetWindowLongPtrW is valid in-process).
fn hook() -> bool {
    let mut found: HWND = std::ptr::null_mut();
    // SAFETY: callback only writes `found`.
    unsafe { EnumWindows(Some(find), &mut found as *mut HWND as LPARAM) };
    if found.is_null() {
        return false;
    }
    // SAFETY: in-process window; save old wndproc and replace.
    let old =
        unsafe { SetWindowLongPtrW(found, GWLP_WNDPROC, proc as *const () as usize as isize) };
    OLD_PROC.store(old, Ordering::Relaxed);
    // Engine's SMTC session also attaches to this window (`zeo_engine::media::smtc_thumbnail`).
    zeo_engine::set_hwnd(found as usize as u64);
    true
}

pub fn start() {
    // Global media keys: low-level keyboard hook thread (competes at the same
    // layer as AIMP and similar players, issue #11).
    std::thread::Builder::new()
        .name("zeo-player-kbhook".into())
        .spawn(media_hook_thread)
        .ok();
    // The window usually exists when the root component mounts (runner creates it
    // before mounting the app): subclass immediately for `WM_DESTROY` hard exit
    // (`exit_now`), media-key re-hooking, and SMTC thumbnail HWND. Poll if not found.
    if hook() {
        return;
    }
    std::thread::Builder::new()
        .name("zeo-player-window".into())
        .spawn(|| {
            for _ in 0..150 {
                if hook() {
                    return;
                }
                std::thread::sleep(Duration::from_millis(200));
            }
        })
        .ok();
}

pub fn trim_memory() {
    // SAFETY: compact the process heap first (coalesce adjacent free blocks and
    // decommit large free spans—Rust's default allocator uses this heap), then
    // trim the working set: pseudo-handle + two `usize::MAX` equals `EmptyWorkingSet`
    // (Windows only trims on minimize, not `SW_HIDE`).
    unsafe {
        HeapCompact(GetProcessHeap(), 0);
        SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX)
    };
}

/// Process memory `(PrivateUsage, WorkingSetSize)`: `PrivateUsage` is the
/// process-exclusive committed memory (best for leak detection);
/// `WorkingSetSize` is the resident set shown in Task Manager.
#[cfg(any(debug_assertions, test))]
pub fn memory_usage() -> (u64, u64) {
    use windows_sys::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
    };
    let mut counters: PROCESS_MEMORY_COUNTERS = unsafe { std::mem::zeroed() };
    counters.cb = std::mem::size_of::<PROCESS_MEMORY_COUNTERS>() as u32;
    // SAFETY: pseudo-handle + sized struct for the current process.
    let ok = unsafe { K32GetProcessMemoryInfo(GetCurrentProcess(), &mut counters, counters.cb) };
    if ok == 0 {
        return (0, 0);
    }
    (
        counters.PagefileUsage as u64,
        counters.WorkingSetSize as u64,
    )
}
