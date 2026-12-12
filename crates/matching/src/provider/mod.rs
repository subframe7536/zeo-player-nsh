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
