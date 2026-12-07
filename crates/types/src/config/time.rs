/// Current time (Unix seconds).
pub fn unix_now() -> u64 {
    std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map_or(0, |d| d.as_secs())
}

/// Local timezone offset from UTC in seconds. Uses the current value — approximating
/// historical DST transition timestamps is sufficient (home stats use daily granularity).
pub fn local_offset_seconds() -> i64 {
    #[cfg(target_os = "macos")]
    {
        // NSTimeZone.localTimeZone.secondsFromGMT provides the offset in seconds directly.
        objc2_foundation::NSTimeZone::localTimeZone().secondsFromGMT() as i64
    }
    #[cfg(target_os = "windows")]
    {
        // GetTimeZoneInformation's Bias is "local + N minutes = UTC", so negate it;
        // add DaylightBias during DST. Return value is a raw u32
        // (windows-sys 0.61 only exports the INVALID constant): 1=STANDARD 2=DAYLIGHT.
        use windows_sys::Win32::System::Time::{GetTimeZoneInformation, TIME_ZONE_INFORMATION};
        unsafe {
            let mut info: TIME_ZONE_INFORMATION = std::mem::zeroed();
            let id = GetTimeZoneInformation(&mut info);
            let extra = match id {
                2 => info.DaylightBias,
                1 => info.StandardBias,
                _ => 0,
            };
            -((info.Bias + extra) as i64) * 60
        }
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        0
    }
}

/// Local day index for `unix` seconds (local calendar day starts at `unix + offset`).
pub fn local_day(unix: u64, offset: i64) -> i64 {
    (unix as i64 + offset).div_euclid(86_400)
}

/// Local hour (0-23) for `unix` seconds.
pub fn local_hour(unix: u64, offset: i64) -> u32 {
    ((unix as i64 + offset).rem_euclid(86_400) / 3600) as u32
}

/// Unix seconds at the start of the local week (Monday 00:00) containing `unix`.
pub fn local_week_start(unix: u64, offset: i64) -> u64 {
    let day = local_day(unix, offset);
    // Epoch 1970-01-01 was a Thursday: (day + 3) mod 7 yields 0 for Monday.
    let monday = day - (day + 3).rem_euclid(7);
    (monday * 86_400 - offset).max(0) as u64
}

/// `unix` seconds -> local `"YYYY-MM-DD HH:MM"` (used for modified/added timestamps in metadata panel).
pub fn format_local_datetime(unix: u64) -> String {
    format_local_at(unix, local_offset_seconds())
}

/// `unix` seconds + offset -> `"YYYY-MM-DD HH:MM"` (offset injectable for tests).
pub fn format_local_at(unix: u64, offset: i64) -> String {
    let t = unix as i64 + offset;
    let (y, m, d) = civil_from_days(t.div_euclid(86_400));
    let secs = t.rem_euclid(86_400);
    format!(
        "{:04}-{:02}-{:02} {:02}:{:02}",
        y,
        m,
        d,
        secs / 3600,
        secs % 3600 / 60
    )
}

/// Days since epoch -> (year, month, day) (Hinnant's `civil_from_days`, Gregorian).
fn civil_from_days(z: i64) -> (i64, u32, u32) {
    let z = z + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097); // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; // [0, 399]
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32; // [1, 31]
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32; // [1, 12]
    (if m <= 2 { y + 1 } else { y }, m, d)
}
