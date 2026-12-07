/// macOS needs no platform hooks here: single-instance is handled by LaunchServices
/// (Dock / `open` activates the existing instance), and Dock reopen goes through
/// NSH's `reopen` event to show the window.
pub fn start() {}

pub fn trim_memory() {
    unsafe extern "C" {
        fn malloc_zone_pressure_relief(zone: *mut std::ffi::c_void, goal: usize) -> usize;
    }
    // SAFETY: NULL zone iterates all zones (NanoZone handles small objects while
    // large blocks go to szone—calling only the default zone misses them); goal 0
    // asks to release as many free pages as possible. Return value is always 0
    // even when dirty pages are reclaimed.
    unsafe { malloc_zone_pressure_relief(std::ptr::null_mut(), 0) };
}

/// Process memory `(phys_footprint, resident_size)`: `phys_footprint` matches
/// Activity Monitor's "Memory" column (including compressed and IOSurface),
/// `resident_size` is close to "Real Memory". Used by benchmark scripts.
#[cfg(any(debug_assertions, test))]
pub fn memory_usage() -> (u64, u64) {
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
