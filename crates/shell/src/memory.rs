//! Process memory: hand freed pages back to the OS once the UI is torn down
//! (hiding to the tray), and sample usage for benchmark scripts.

/// Return free memory to the OS (called after hiding to the tray): heap pages
/// freed when tearing down the UI stay in the working set / malloc zones, so OS
/// monitors won't drop until trimmed. Only reclaims pages already free at call
/// time, so the UI calls this periodically while hidden.
pub fn trim_memory() {
    #[cfg(target_os = "macos")]
    trim_macos();
    #[cfg(target_os = "windows")]
    trim_windows();
}

#[cfg(target_os = "macos")]
fn trim_macos() {
    unsafe extern "C" {
        fn malloc_zone_pressure_relief(zone: *mut std::ffi::c_void, goal: usize) -> usize;
    }
    // SAFETY: NULL zone iterates all zones (NanoZone handles small objects while
    // large blocks go to szone—calling only the default zone misses them); goal 0
    // asks to release as many free pages as possible. The return value is always 0
    // even when dirty pages are reclaimed.
    unsafe { malloc_zone_pressure_relief(std::ptr::null_mut(), 0) };
}

#[cfg(target_os = "windows")]
fn trim_windows() {
    use windows_sys::Win32::System::Memory::{GetProcessHeap, HeapCompact};
    use windows_sys::Win32::System::Threading::{GetCurrentProcess, SetProcessWorkingSetSize};
    // SAFETY: compact the process heap first (coalesce adjacent free blocks and
    // decommit large free spans—Rust's default allocator uses this heap), then
    // trim the working set: pseudo-handle + two `usize::MAX` equals
    // `EmptyWorkingSet` (Windows only trims on minimize, not `SW_HIDE`).
    unsafe {
        HeapCompact(GetProcessHeap(), 0);
        SetProcessWorkingSetSize(GetCurrentProcess(), usize::MAX, usize::MAX)
    };
}

/// Process memory sample for benchmarks: macOS returns `(phys_footprint,
/// resident_size)`, Windows returns `(PrivateUsage, WorkingSetSize)`; other
/// platforms return `(0, 0)`.
#[cfg(any(debug_assertions, test))]
pub fn memory_usage() -> (u64, u64) {
    #[cfg(target_os = "macos")]
    let sample = usage_macos();
    #[cfg(target_os = "windows")]
    let sample = usage_windows();
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    let sample = (0, 0);
    sample
}

/// `phys_footprint` matches Activity Monitor's "Memory" column (including
/// compressed and IOSurface), `resident_size` is close to "Real Memory".
#[cfg(all(any(debug_assertions, test), target_os = "macos"))]
fn usage_macos() -> (u64, u64) {
    // rusage_info_v4 (libproc.h): 16B uuid followed by 35 u64 fields—
    // ri_resident_size is the 7th u64 after uuid (9th overall including uuid),
    // ri_phys_footprint is the 8th. Over-allocate slightly so the kernel fills
    // its own struct size.
    #[repr(C)]
    struct RusageV4 {
        raw: [u64; 40],
    }
    unsafe extern "C" {
        fn proc_pid_rusage(pid: i32, flavor: i32, buffer: *mut RusageV4) -> i32;
    }
    const RUSAGE_INFO_V4: i32 = 4;
    let mut info = RusageV4 { raw: [0; 40] };
    // SAFETY: buffer is in this process's address space and at least as large as the output struct.
    let ok = unsafe { proc_pid_rusage(std::process::id() as i32, RUSAGE_INFO_V4, &mut info) };
    if ok != 0 {
        return (0, 0);
    }
    (info.raw[9], info.raw[8])
}

/// `PrivateUsage` is the process-exclusive committed memory (best for leak
/// detection); `WorkingSetSize` is the resident set shown in Task Manager.
#[cfg(all(any(debug_assertions, test), target_os = "windows"))]
fn usage_windows() -> (u64, u64) {
    use windows_sys::Win32::System::ProcessStatus::{
        K32GetProcessMemoryInfo, PROCESS_MEMORY_COUNTERS,
    };
    use windows_sys::Win32::System::Threading::GetCurrentProcess;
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
