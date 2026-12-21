//! Music provider trait and shared HTTP / cover download utilities.

pub mod kugou;
pub mod kuwo;
pub mod musicbrainz;
pub mod netease;
pub mod qqmusic;

use std::time::Duration;

use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use zeo_types::config::MatchSource;

use crate::model::MatchCandidate;

/// Unified provider interface: search tracks and fetch lyrics by platform ID.
pub trait MetadataProvider: Send + Sync {
    fn source(&self) -> MatchSource;

    /// Search candidate tracks by keyword (up to `limit` items).
    fn search(&self, keyword: &str, limit: usize) -> Result<Vec<MatchCandidate>, String>;

    /// Fetch LRC lyrics by candidate `source_id` / `ext_id` (`Ok(None)` if unavailable).
    fn fetch_lyric(&self, candidate: &MatchCandidate) -> Result<Option<String>, String>;
}

/// Build a `ureq::Agent` with unified timeouts (5s connect, 10s global).
pub fn build_agent() -> ureq::Agent {
    let cfg = ureq::config::Config::builder()
        .timeout_connect(Some(Duration::from_secs(5)))
        .timeout_global(Some(Duration::from_secs(10)))
        .http_status_as_error(false)
        .build();
    ureq::Agent::new_with_config(cfg)
}

/// URL query encoding.
pub fn encode_uri(s: &str) -> String {
    utf8_percent_encode(s, NON_ALPHANUMERIC).to_string()
}

/// Strip search highlight tags (`<em>...</em>`) returned by providers.
pub fn strip_em(s: &str) -> String {
    s.replace("<em>", "").replace("</em>", "")
}

/// Extract a 4-digit year from `YYYY-MM-DD` or similar date strings.
pub fn extract_year(raw: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.len() >= 4 && trimmed.as_bytes()[..4].iter().all(u8::is_ascii_digit) {
        let y = &trimmed[..4];
        if y != "0000" {
            return Some(y.to_owned());
        }
    }
    None
}

/// Estimate year from a Unix millisecond timestamp (avoids extra date crate).
pub fn year_from_unix_ms(ms: i64) -> Option<String> {
    if ms <= 0 {
        return None;
    }
    // Advance year from 1970-01-01 accounting for Gregorian leap years.
    let mut days = ms / 86_400_000;
    let mut year: i64 = 1970;
    loop {
        let leap = (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0);
        let year_days = if leap { 366 } else { 365 };
        if days < year_days {
            break;
        }
        days -= year_days;
        year += 1;
    }
    if (1900..=2100).contains(&year) {
        Some(year.to_string())
    } else {
        None
    }
}

/// Detect image MIME type from magic bytes (accepts common cover formats only).
pub fn detect_image_mime(bytes: &[u8]) -> Option<&'static str> {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        Some("image/png")
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        Some("image/jpeg")
    } else if bytes.len() >= 12 && &bytes[0..4] == b"RIFF" && &bytes[8..12] == b"WEBP" {
        Some("image/webp")
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        Some("image/gif")
    } else {
        None
    }
}

/// MIME type -> temp file extension.
pub fn mime_extension(mime: &str) -> &'static str {
    match mime {
        "image/png" => "png",
        "image/webp" => "webp",
        "image/gif" => "gif",
        _ => "jpg",
    }
}

/// Download online cover and return `(raw_bytes, MIME_type)` (10 MB limit).
pub fn download_cover_bytes(agent: &ureq::Agent, url: &str) -> Result<(Vec<u8>, String), String> {
    let url = url.trim();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        return Err("Invalid cover URL".to_owned());
    }
    let mut resp = agent
        .get(url)
        .header(
            "User-Agent",
            "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
        )
        .call()
        .map_err(|e| format!("Failed to download cover: {e}"))?;
    let status = resp.status().as_u16();
    if !(200..300).contains(&status) {
        return Err(format!("Failed to download cover: HTTP {status}"));
    }
    let bytes = resp
        .body_mut()
        .with_config()
        .limit(10 * 1024 * 1024)
        .read_to_vec()
        .map_err(|e| format!("Failed to read cover data: {e}"))?;
    let mime = detect_image_mime(&bytes)
        .ok_or_else(|| "Downloaded cover is not a valid image format".to_owned())?;
    Ok((bytes, mime.to_owned()))
}

/// Extract all leading `[mm:ss.xx]` / `[mm:ss.xxx]` timestamps from an LRC line.
/// Returns `((raw_tag, ms) list, remaining_body)`.
fn split_lrc_timestamps(line: &str) -> (Vec<(&str, u64)>, &str) {
    let mut times = Vec::new();
    let mut rest = line;
    while rest.starts_with('[') {
        let Some(tag_end) = rest.find(']') else {
            break;
        };
        if tag_end < 2 {
            break;
        }
        let tag = &rest[..=tag_end];
        let inner = &rest[1..tag_end];
        let Some(ms) = parse_lrc_time_ms(inner) else {
            break;
        };
        times.push((tag, ms));
        rest = &rest[tag_end + 1..];
    }
    (times, rest)
}

/// Parse `mm:ss`, `mm:ss.x`, `mm:ss.xx`, or `mm:ss.xxx` into milliseconds.
fn parse_lrc_time_ms(inner: &str) -> Option<u64> {
    let (mins, secs) = inner.split_once(':')?;
    if mins.is_empty() || mins.len() > 3 || !mins.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (int, frac) = match secs.split_once('.') {
        Some((int, frac)) => (int, Some(frac)),
        None => (secs, None),
    };
    if int.len() != 2 || !int.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let frac_ms = match frac {
        Some(f) if !f.is_empty() && f.len() <= 3 && f.bytes().all(|b| b.is_ascii_digit()) => {
            let val: u64 = f.parse().ok()?;
            match f.len() {
                1 => val * 100,
                2 => val * 10,
                _ => val,
            }
        }
        Some(_) => return None,
        None => 0,
    };
    let minutes: u64 = mins.parse().ok()?;
    let seconds: u64 = int.parse().ok()?;
    Some(minutes * 60_000 + seconds * 1000 + frac_ms)
}

/// Merge translated LRC lines into original LRC lines using identical timestamps.
///
/// The emitted translation line reuses the original line's exact timestamp tag so
/// `zeo_metadata::lyrics::parse_lyric` (exact `f64` equality) always pairs them.
/// Matches exact millisecond timestamps first, then falls back to the nearest
/// translation within 50 ms to handle centisecond/millisecond rounding differences.
pub fn merge_translation_lrc(origin: &str, trans: &str) -> String {
    use std::collections::BTreeMap;

    let mut trans_map: BTreeMap<u64, String> = BTreeMap::new();
    for line in trans.lines() {
        let line = line.trim_end_matches(['\r', '\n']);
        let (times, body) = split_lrc_timestamps(line);
        if times.is_empty() {
            continue;
        }
        let text = body.trim();
        // Skip empty lines and QQ Music "//" untranslated placeholders.
        if text.is_empty() || text == "//" {
            continue;
        }
        for (_, ms) in times {
            trans_map.entry(ms).or_insert_with(|| text.to_owned());
        }
    }
    if trans_map.is_empty() {
        return origin.to_owned();
    }

    let lookup = |ms: u64, orig_text: &str| -> Option<&str> {
        let found = trans_map.get(&ms).or_else(|| {
            const TOLERANCE_MS: u64 = 50;
            let lo = ms.saturating_sub(TOLERANCE_MS);
            let hi = ms.saturating_add(TOLERANCE_MS);
            trans_map
                .range(lo..=hi)
                .min_by_key(|(t, _)| t.abs_diff(ms))
                .map(|(_, v)| v)
        })?;
        let trimmed = found.trim();
        if trimmed.is_empty() || trimmed == orig_text {
            None
        } else {
            Some(trimmed)
        }
    };

    let mut out = String::with_capacity(origin.len() + trans.len());
    for line in origin.lines() {
        let line = line.trim_end_matches(['\r', '\n']);
        let (times, body) = split_lrc_timestamps(line);
        let orig_text = body.trim();
        if times.is_empty() || orig_text.is_empty() {
            out.push_str(line);
            out.push('\n');
            continue;
        }
        if times.len() == 1 {
            let (tag, ms) = times[0];
            out.push_str(line);
            out.push('\n');
            if let Some(tr) = lookup(ms, orig_text) {
                out.push_str(tag);
                out.push_str(tr);
                out.push('\n');
            }
        } else {
            // Split multi-timestamp lines so each occurrence pairs with its translation.
            for (tag, ms) in times {
                out.push_str(tag);
                out.push_str(orig_text);
                out.push('\n');
                if let Some(tr) = lookup(ms, orig_text) {
                    out.push_str(tag);
                    out.push_str(tr);
                    out.push('\n');
                }
            }
        }
    }
    out.trim_end_matches('\n').to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn merges_exact_and_near_timestamps() {
        let origin = "[ti:Song]\n[00:01.00]Hello\n[00:05.12]World\n[00:10.00]Same";
        let trans = "[00:01.00]你好\n[00:05.125]世界\n[00:10.00]Same";
        let merged = merge_translation_lrc(origin, trans);
        assert_eq!(
            merged,
            "[ti:Song]\n[00:01.00]Hello\n[00:01.00]你好\n[00:05.12]World\n[00:05.12]世界\n[00:10.00]Same"
        );
    }

    #[test]
    fn skips_qq_placeholders_and_handles_multi_timestamps() {
        let origin = "[00:01.00][00:20.00]Chorus\n[00:05.00]Solo";
        let trans = "[00:01.00]副歌\n[00:20.00]副歌\n[00:05.00]//";
        let merged = merge_translation_lrc(origin, trans);
        assert_eq!(
            merged,
            "[00:01.00]Chorus\n[00:01.00]副歌\n[00:20.00]Chorus\n[00:20.00]副歌\n[00:05.00]Solo"
        );
    }
}
