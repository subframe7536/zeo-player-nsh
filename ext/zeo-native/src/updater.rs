//! Network layer for app self-updates (checking and downloading are handled by
//! NSH's `nsh/updater`): intercepts update requests via `set_updater_transport`,
//! rewriting GitHub URLs with the configured update mirror prefix and routing
//! through the configured proxy (`ureq`, following redirects, with resume
//! support). Mirror and proxy settings are read per request so changes take
//! effect immediately.

use std::io::Read;
use std::time::Duration;

use nsh_core::prelude::*;
use zeo_library::config::library_store;
use zeo_types::net::{ProxyConfig, normalize_update_mirror, resolve_proxy_url};

/// GitHub repository for the project (`updater.github` in `nsh.json`).
pub(crate) const REPO: &str = "subframe7536/zeo-player-nsh";

/// Rewrites `https://github.com/<user>/<repo>...` with `mirror` prefix; returns unchanged if empty or non-GitHub.
pub(crate) fn rewrite_github_url(url: &str, mirror: Option<&str>) -> String {
    let Some(base) = mirror.and_then(normalize_update_mirror) else {
        return url.to_owned();
    };
    let rest = url
        .strip_prefix("https://github.com/")
        .or_else(|| url.strip_prefix("http://github.com/"));
    match rest {
        Some(path) => format!("{base}/{path}"),
        None => url.to_owned(),
    }
}

/// Builds a `ureq::Agent` from proxy config (follows redirects; 15s connect / 30s response headers / 60s per-read timeout; no overall timeout so large packages don't abort).
fn build_agent(proxy: &ProxyConfig) -> Result<ureq::Agent, String> {
    let proxy = match resolve_proxy_url(proxy)? {
        Some(url) => Some(
            ureq::Proxy::new(&url)
                .map_err(|e| format!("Invalid proxy configuration ({url}): {e}"))?,
        ),
        None => None,
    };
    let cfg = ureq::config::Config::builder()
        .http_status_as_error(false)
        .max_redirects(20)
        .timeout_connect(Some(Duration::from_secs(15)))
        .timeout_recv_response(Some(Duration::from_secs(30)))
        .timeout_per_read(Some(Duration::from_secs(60)))
        .proxy(proxy)
        .build();
    Ok(ureq::Agent::new_with_config(cfg))
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ContentRange {
    start: u64,
    len: u64,
    total: Option<u64>,
}

/// Parses RFC 9110 `Content-Range: bytes <start>-<end>/<total|*>`.
fn parse_content_range(value: &str) -> Option<ContentRange> {
    let parse_digits = |s: &str| -> Option<u64> {
        (!s.is_empty() && s.bytes().all(|b| b.is_ascii_digit()))
            .then(|| s.parse().ok())
            .flatten()
    };
    let (unit, rest) = value.trim().split_once(' ')?;
    if !unit.eq_ignore_ascii_case("bytes") {
        return None;
    }
    let (range, total) = rest.trim_start().split_once('/')?;
    let (start, end) = range.split_once('-')?;
    let start = parse_digits(start)?;
    let end = parse_digits(end)?;
    if start > end {
        return None;
    }
    let len = end.checked_sub(start)?.checked_add(1)?;
    let total = if total == "*" {
        None
    } else {
        let total = parse_digits(total)?;
        if end >= total {
            return None;
        }
        Some(total)
    };
    Some(ContentRange { start, len, total })
}

/// Executes one update request using the given `ureq::Agent` (extracted for unit testing).
fn fetch_with_agent(
    agent: &ureq::Agent,
    url: &str,
    from: u64,
    sink: nsh_core::runtime::UpdaterSink<'_>,
) -> Result<(), String> {
    // Disable transparent compression: resume offsets and SHA-256 are computed on raw bytes (matching NSH's built-in HTTP).
    let mut req = agent.get(url).header("Accept-Encoding", "identity");
    if from > 0 {
        req = req.header("Range", format!("bytes={from}-"));
    }
    let response = req.call().map_err(|e| match e {
        ureq::Error::TooManyRedirects => "too many redirects".to_owned(),
        other => format!("GET {url}: {other}"),
    })?;
    let status = response.status().as_u16();
    let header = |name: &str| {
        response
            .headers()
            .get(name)
            .and_then(|v| v.to_str().ok())
            .map(|s| s.trim().to_owned())
    };
    let content_length = header("content-length").and_then(|v| v.parse::<u64>().ok());

    let (expected_body, mut offset, total) = if from > 0 && status == 206 {
        let valid = header("content-range")
            .as_deref()
            .and_then(parse_content_range)
            .filter(|r| r.start == from && content_length.is_none_or(|cl| cl == r.len));
        match valid {
            Some(range) => (Some(range.len), range.start, range.total),
            // On range mismatch, skip writing chunks so nsh-core treats it as an empty body and restarts.
            None => return Ok(()),
        }
    } else if from > 0 && status == 416 {
        return Ok(());
    } else if status == 200 {
        (content_length, 0, content_length)
    } else {
        // Keep the `HTTP <code>` prefix so nsh-core's `is_transient` can distinguish 4xx from 5xx.
        return Err(format!("HTTP {status}"));
    };

    let mut received_body = 0u64;
    let mut reader = response.into_body().into_reader();
    let mut buf = vec![0u8; 64 * 1024];
    loop {
        let n = reader
            .read(&mut buf)
            .map_err(|e| format!("GET {url}: {e}"))?;
        if n == 0 {
            if let Some(expected) = expected_body
                && received_body < expected
            {
                return Err(format!(
                    "truncated response ({received_body} of {expected} bytes)"
                ));
            }
            return Ok(());
        }
        received_body = received_body.saturating_add(n as u64);
        sink(offset, &buf[..n], total)?;
        offset = offset.saturating_add(n as u64);
    }
}

/// Update request handler: rewrites URL, applies proxy, fetches from byte `from` (`Range`), and passes chunks to `sink`.
fn transport(url: &str, from: u64, sink: nsh_core::runtime::UpdaterSink<'_>) -> Result<(), String> {
    let cfg = library_store().config();
    let url = rewrite_github_url(url, cfg.update_mirror.as_deref());
    let agent = build_agent(&cfg.proxy)?;
    fetch_with_agent(&agent, &url, from, sink)
}

/// Installs the update transport on startup (only the first call takes effect).
pub(crate) fn install_transport() {
    nsh_core::runtime::set_updater_transport(transport);
}

/// Update settings validation and proxy detection.
#[module]
pub struct Updater;

#[module]
impl Updater {
    /// Validates the update mirror prefix: empty becomes `null` (official GitHub); returns the normalized prefix if valid.
    pub fn validate_mirror(raw: String) -> Result<Option<String>, String> {
        zeo_types::net::validate_update_mirror(&raw)
    }

    /// Validates a proxy URL (defaults to `http://` if scheme is omitted) and returns the normalized URL.
    pub fn validate_proxy(raw: String) -> Result<String, String> {
        zeo_types::net::validate_proxy_url(&raw)
    }

    /// Detects the system proxy in the background.
    pub async fn detect_system_proxy() -> Option<String> {
        blocking(zeo_types::net::detect_system_proxy)
            .await
            .ok()
            .flatten()
    }

    /// Returns the update manifest URL with the mirror prefix applied; `null` if empty or invalid.
    pub fn mirror_preview(raw: String) -> Option<String> {
        let base = zeo_types::net::validate_update_mirror(&raw)
            .ok()
            .flatten()?;
        Some(format!(
            "{base}/{REPO}/releases/latest/download/latest.json"
        ))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn rewrite_github_url_handles_mirrors() {
        let src =
            "https://github.com/subframe7536/zeo-player-nsh/releases/latest/download/latest.json";
        assert_eq!(rewrite_github_url(src, None), src);
        assert_eq!(
            rewrite_github_url(src, Some("https://gh-proxy.com/https://github.com/")),
            "https://gh-proxy.com/https://github.com/subframe7536/zeo-player-nsh/releases/latest/download/latest.json"
        );
        assert_eq!(
            rewrite_github_url(src, Some("https://mirror.example.com///")),
            "https://mirror.example.com/subframe7536/zeo-player-nsh/releases/latest/download/latest.json"
        );
        let other = "https://example.com/a.zip";
        assert_eq!(
            rewrite_github_url(other, Some("https://mirror.example.com/")),
            other
        );
    }

    #[test]
    fn content_range_parsing() {
        assert_eq!(
            parse_content_range("bytes 100-199/1000"),
            Some(ContentRange {
                start: 100,
                len: 100,
                total: Some(1000),
            })
        );
        assert_eq!(
            parse_content_range("bytes 0-1/*"),
            Some(ContentRange {
                start: 0,
                len: 2,
                total: None,
            })
        );
        assert_eq!(parse_content_range("bytes */1000"), None);
        assert_eq!(parse_content_range("bytes 100-99/1000"), None);
        assert_eq!(parse_content_range("bytes 100-1000/1000"), None);
    }

    fn serve_once(raw_response: &'static [u8]) -> (String, std::thread::JoinHandle<()>) {
        use std::io::{Read as _, Write as _};
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        let addr = listener.local_addr().unwrap();
        let handle = std::thread::spawn(move || {
            let (mut stream, _) = listener.accept().unwrap();
            let mut req = [0u8; 1024];
            let _ = stream.read(&mut req);
            let _ = stream.write_all(raw_response);
            let _ = stream.shutdown(std::net::Shutdown::Both);
        });
        (format!("http://{addr}/asset"), handle)
    }

    #[test]
    fn fetch_handles_status_range_and_truncation() {
        let agent = build_agent(&ProxyConfig::default()).unwrap();

        // 416 on resume succeeds with no chunks written.
        let (url, h) = serve_once(
            b"HTTP/1.1 416 Range Not Satisfiable\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
        );
        let mut chunks = Vec::new();
        fetch_with_agent(&agent, &url, 10, &mut |at, b, total| {
            chunks.push((at, b.to_vec(), total));
            Ok(())
        })
        .unwrap();
        h.join().unwrap();
        assert!(chunks.is_empty());

        // 404 returns `HTTP 404` so nsh-core's `is_transient` skips retries.
        let (url, h) =
            serve_once(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
        let err = fetch_with_agent(&agent, &url, 0, &mut |_, _, _| Ok(())).unwrap_err();
        h.join().unwrap();
        assert_eq!(err, "HTTP 404");

        // 206 with mismatched start drops response (no chunks) instead of corrupting offset.
        let (url, h) = serve_once(
            b"HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 0-3/10\r\nContent-Length: 4\r\nConnection: close\r\n\r\nabcd",
        );
        let mut called = false;
        fetch_with_agent(&agent, &url, 5, &mut |_, _, _| {
            called = true;
            Ok(())
        })
        .unwrap();
        h.join().unwrap();
        assert!(!called);

        // 206 with matching start streams at `from` with total.
        let (url, h) = serve_once(
            b"HTTP/1.1 206 Partial Content\r\nContent-Range: bytes 5-8/10\r\nContent-Length: 4\r\nConnection: close\r\n\r\nefgh",
        );
        let mut got = Vec::new();
        fetch_with_agent(&agent, &url, 5, &mut |at, b, total| {
            got.push((at, b.to_vec(), total));
            Ok(())
        })
        .unwrap();
        h.join().unwrap();
        assert_eq!(got, vec![(5, b"efgh".to_vec(), Some(10))]);

        // Truncated 200 body errors (from ureq or our EOF check) so nsh-core can retry from disk.
        let (url, h) =
            serve_once(b"HTTP/1.1 200 OK\r\nContent-Length: 10\r\nConnection: close\r\n\r\nabc");
        let err = fetch_with_agent(&agent, &url, 0, &mut |_, _, _| Ok(())).unwrap_err();
        h.join().unwrap();
        assert!(
            err.starts_with("truncated response") || err.starts_with("GET "),
            "unexpected error: {err}"
        );
    }
}
