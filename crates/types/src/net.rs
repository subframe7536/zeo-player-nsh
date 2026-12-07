//! Network proxy and update mirror configuration, validation, and cross-platform system proxy detection.

use serde::{Deserialize, Serialize};

/// Network proxy mode.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProxyMode {
    /// Follow system proxy (environment variables first, then OS proxy settings).
    #[default]
    System,
    /// Use a custom proxy server URL.
    Custom,
    /// Direct connection without any proxy.
    Direct,
}

/// Network proxy configuration (used only for checking and downloading app updates).
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
pub struct ProxyConfig {
    /// Proxy mode (system / custom / direct).
    #[serde(default)]
    pub mode: ProxyMode,
    /// Custom proxy URL (e.g. `http://127.0.0.1:7890`, `socks5://127.0.0.1:7891`).
    /// Preserved when switching back to `System` or `Direct` for convenience.
    #[serde(default, skip_serializing_if = "String::is_empty")]
    pub url: String,
}

impl ProxyConfig {
    /// Trim leading and trailing whitespace.
    pub fn normalized(mut self) -> Self {
        self.url = self.url.trim().to_owned();
        self
    }
}

/// Normalize a custom update mirror URL: trim whitespace and trailing `/`; returns `None` if empty.
pub fn normalize_update_mirror(raw: &str) -> Option<String> {
    let trimmed = raw.trim().trim_end_matches('/');
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

/// Validate and normalize a custom update mirror URL.
///
/// Empty means using the default official GitHub URL (returns `Ok(None)`);
/// non-empty must start with `http://` or `https://` and include a valid host.
pub fn validate_update_mirror(raw: &str) -> Result<Option<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if trimmed.chars().any(char::is_whitespace) {
        return Err("Update URL cannot contain whitespace".to_owned());
    }
    let rest = trimmed
        .strip_prefix("https://")
        .or_else(|| trimmed.strip_prefix("http://"));
    let Some(rest) = rest else {
        return Err("Update URL must start with http:// or https://".to_owned());
    };
    let host_part = rest.trim_end_matches('/');
    if host_part.is_empty() || host_part.starts_with('/') {
        return Err("Update URL is missing a valid host".to_owned());
    }
    Ok(Some(trimmed.trim_end_matches('/').to_owned()))
}

/// Validate and normalize a proxy server URL.
///
/// Supports `http://`, `https://`, `socks5://`, `socks5h://`, `socks4://`, `socks4a://`, and `socks://`;
/// defaults to `http://` when the scheme is omitted (e.g. `127.0.0.1:7890`).
pub fn validate_proxy_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("Please enter a proxy server URL".to_owned());
    }
    if trimmed.chars().any(char::is_whitespace) {
        return Err("Proxy URL cannot contain whitespace".to_owned());
    }
    if let Some((scheme, rest)) = trimmed.split_once("://") {
        let scheme_lower = scheme.to_ascii_lowercase();
        match scheme_lower.as_str() {
            "http" | "https" | "socks" | "socks4" | "socks4a" | "socks5" | "socks5h" => {}
            _ => {
                return Err(format!(
                    "Unsupported proxy scheme: {scheme} (supported: http / https / socks5)"
                ));
            }
        }
        if rest.is_empty() || rest.starts_with('/') || rest.starts_with(':') {
            return Err("Proxy URL is missing a valid host".to_owned());
        }
        Ok(format!("{scheme_lower}://{rest}"))
    } else {
        if trimmed.starts_with('/') || trimmed.starts_with(':') {
            return Err("Invalid proxy URL format".to_owned());
        }
        Ok(format!("http://{trimmed}"))
    }
}

/// Resolve the effective proxy URL from config (`Ok(None)` means direct connection).
pub fn resolve_proxy_url(cfg: &ProxyConfig) -> Result<Option<String>, String> {
    match cfg.mode {
        ProxyMode::Direct => Ok(None),
        ProxyMode::System => Ok(detect_system_proxy()),
        ProxyMode::Custom => {
            if cfg.url.trim().is_empty() {
                Ok(None)
            } else {
                validate_proxy_url(&cfg.url).map(Some)
            }
        }
    }
}

/// Detect system proxy: check environment variables (`HTTPS_PROXY` / `ALL_PROXY` / `HTTP_PROXY`) first,
/// falling back to OS network proxy settings (macOS `scutil --proxy` / Windows registry).
pub fn detect_system_proxy() -> Option<String> {
    if let Some(env_proxy) = detect_env_proxy() {
        return Some(env_proxy);
    }
    detect_os_proxy()
}

fn detect_env_proxy() -> Option<String> {
    const VARS: &[&str] = &[
        "HTTPS_PROXY",
        "https_proxy",
        "ALL_PROXY",
        "all_proxy",
        "HTTP_PROXY",
        "http_proxy",
    ];
    for key in VARS {
        if let Ok(val) = std::env::var(key) {
            let trimmed = val.trim();
            if !trimmed.is_empty()
                && let Ok(normalized) = validate_proxy_url(trimmed)
            {
                return Some(normalized);
            }
        }
    }
    None
}

#[cfg(target_os = "macos")]
fn detect_os_proxy() -> Option<String> {
    let output = std::process::Command::new("scutil")
        .arg("--proxy")
        .output()
        .ok()?;
    if !output.status.success() {
        return None;
    }
    let text = String::from_utf8_lossy(&output.stdout);
    parse_macos_scutil_proxy(&text)
}

#[cfg(target_os = "windows")]
fn detect_os_proxy() -> Option<String> {
    use windows_sys::Win32::System::Registry::{
        HKEY, HKEY_CURRENT_USER, KEY_READ, REG_DWORD, REG_SZ, RegCloseKey, RegOpenKeyExW,
        RegQueryValueExW,
    };

    fn to_wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    let subkey = to_wide("Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings");
    let mut hkey: HKEY = std::ptr::null_mut();
    // SAFETY: Read-only Win32 registry query; the handle is closed via RegCloseKey before returning.
    let open_status =
        unsafe { RegOpenKeyExW(HKEY_CURRENT_USER, subkey.as_ptr(), 0, KEY_READ, &mut hkey) };
    if open_status != 0 {
        return None;
    }

    let result = (|| -> Option<String> {
        let enable_name = to_wide("ProxyEnable");
        let mut reg_type: u32 = 0;
        let mut enable: u32 = 0;
        let mut size: u32 = std::mem::size_of::<u32>() as u32;
        let status = unsafe {
            RegQueryValueExW(
                hkey,
                enable_name.as_ptr(),
                std::ptr::null_mut(),
                &mut reg_type,
                (&mut enable as *mut u32).cast::<u8>(),
                &mut size,
            )
        };
        if status != 0 || reg_type != REG_DWORD || enable != 1 {
            return None;
        }

        let server_name = to_wide("ProxyServer");
        let mut buf_bytes: u32 = 0;
        let status = unsafe {
            RegQueryValueExW(
                hkey,
                server_name.as_ptr(),
                std::ptr::null_mut(),
                &mut reg_type,
                std::ptr::null_mut(),
                &mut buf_bytes,
            )
        };
        if status != 0 || reg_type != REG_SZ || buf_bytes < 2 {
            return None;
        }
        let mut wide = vec![0u16; (buf_bytes as usize).div_ceil(2)];
        let status = unsafe {
            RegQueryValueExW(
                hkey,
                server_name.as_ptr(),
                std::ptr::null_mut(),
                &mut reg_type,
                wide.as_mut_ptr().cast::<u8>(),
                &mut buf_bytes,
            )
        };
        if status != 0 {
            return None;
        }
        let len = wide.iter().position(|&c| c == 0).unwrap_or(wide.len());
        let raw = String::from_utf16_lossy(&wide[..len]);
        parse_windows_proxy_server(&raw)
    })();

    unsafe {
        RegCloseKey(hkey);
    }
    result
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn detect_os_proxy() -> Option<String> {
    None
}

/// Parse macOS `scutil --proxy` output and extract the proxy URL in HTTPS -> HTTP -> SOCKS order.
pub fn parse_macos_scutil_proxy(output: &str) -> Option<String> {
    let mut http_enable = false;
    let mut http_host = None::<String>;
    let mut http_port = None::<String>;
    let mut https_enable = false;
    let mut https_host = None::<String>;
    let mut https_port = None::<String>;
    let mut socks_enable = false;
    let mut socks_host = None::<String>;
    let mut socks_port = None::<String>;

    for line in output.lines() {
        let Some((k, v)) = line.split_once(':') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        match key {
            "HTTPEnable" => http_enable = val == "1",
            "HTTPProxy" if !val.is_empty() => http_host = Some(val.to_owned()),
            "HTTPPort" if !val.is_empty() => http_port = Some(val.to_owned()),
            "HTTPSEnable" => https_enable = val == "1",
            "HTTPSProxy" if !val.is_empty() => https_host = Some(val.to_owned()),
            "HTTPSPort" if !val.is_empty() => https_port = Some(val.to_owned()),
            "SOCKSEnable" => socks_enable = val == "1",
            "SOCKSProxy" if !val.is_empty() => socks_host = Some(val.to_owned()),
            "SOCKSPort" if !val.is_empty() => socks_port = Some(val.to_owned()),
            _ => {}
        }
    }

    let format_host_port = |scheme: &str, host: String, port: Option<String>| -> String {
        let host = if host.contains(':') && !host.starts_with('[') {
            format!("[{host}]")
        } else {
            host
        };
        match port.filter(|p| !p.is_empty() && p != "0") {
            Some(p) => format!("{scheme}://{host}:{p}"),
            None => format!("{scheme}://{host}"),
        }
    };

    if https_enable && let Some(host) = https_host {
        return Some(format_host_port("http", host, https_port));
    }
    if http_enable && let Some(host) = http_host {
        return Some(format_host_port("http", host, http_port));
    }
    if socks_enable && let Some(host) = socks_host {
        return Some(format_host_port("socks5", host, socks_port));
    }
    None
}

/// Parse Windows registry `ProxyServer` value (supports single address `127.0.0.1:7890` or
/// per-protocol list `http=...;https=...;socks=...`).
pub fn parse_windows_proxy_server(raw: &str) -> Option<String> {
    let raw = raw.trim();
    if raw.is_empty() {
        return None;
    }
    if !raw.contains('=') {
        return validate_proxy_url(raw).ok();
    }
    let mut https_val = None;
    let mut http_val = None;
    let mut socks_val = None;
    for entry in raw.split(';') {
        let entry = entry.trim();
        let Some((proto, addr)) = entry.split_once('=') else {
            continue;
        };
        let addr = addr.trim();
        if addr.is_empty() {
            continue;
        }
        match proto.trim().to_ascii_lowercase().as_str() {
            "https" => https_val = Some(addr),
            "http" => http_val = Some(addr),
            "socks" | "socks5" => socks_val = Some(addr),
            _ => {}
        }
    }
    if let Some(addr) = https_val.or(http_val) {
        return validate_proxy_url(addr).ok();
    }
    if let Some(addr) = socks_val {
        let with_scheme = if addr.contains("://") {
            addr.to_owned()
        } else {
            format!("socks5://{addr}")
        };
        return validate_proxy_url(&with_scheme).ok();
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn update_mirror_validation() {
        assert_eq!(validate_update_mirror("").unwrap(), None);
        assert_eq!(validate_update_mirror("   ").unwrap(), None);
        assert_eq!(
            validate_update_mirror("https://gh-proxy.com/https://github.com/").unwrap(),
            Some("https://gh-proxy.com/https://github.com".to_owned())
        );
        assert_eq!(
            validate_update_mirror("  https://mirror.example.com/// ").unwrap(),
            Some("https://mirror.example.com".to_owned())
        );
        assert!(validate_update_mirror("mirror.example.com").is_err());
        assert!(validate_update_mirror("https://").is_err());
        assert!(validate_update_mirror("https://a.com/ path").is_err());
    }

    #[test]
    fn proxy_url_validation() {
        assert_eq!(
            validate_proxy_url("127.0.0.1:7890").unwrap(),
            "http://127.0.0.1:7890"
        );
        assert_eq!(
            validate_proxy_url("HTTPS://proxy.local:8443").unwrap(),
            "https://proxy.local:8443"
        );
        assert_eq!(
            validate_proxy_url("socks5://127.0.0.1:7891").unwrap(),
            "socks5://127.0.0.1:7891"
        );
        assert_eq!(
            validate_proxy_url("socks5h://user:pass@127.0.0.1:1080").unwrap(),
            "socks5h://user:pass@127.0.0.1:1080"
        );
        assert!(validate_proxy_url("").is_err());
        assert!(validate_proxy_url("ftp://127.0.0.1:21").is_err());
        assert!(validate_proxy_url("http://").is_err());
        assert!(validate_proxy_url("http://127.0.0.1:7890 extra").is_err());
    }

    #[test]
    fn macos_scutil_parsing() {
        let sample = r#"
<dictionary> {
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7890
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7891
  SOCKSProxy : 127.0.0.1
}
"#;
        assert_eq!(
            parse_macos_scutil_proxy(sample).as_deref(),
            Some("http://127.0.0.1:7890")
        );

        let socks_only = r#"
<dictionary> {
  HTTPEnable : 0
  HTTPSEnable : 0
  SOCKSEnable : 1
  SOCKSPort : 1080
  SOCKSProxy : 127.0.0.1
}
"#;
        assert_eq!(
            parse_macos_scutil_proxy(socks_only).as_deref(),
            Some("socks5://127.0.0.1:1080")
        );

        assert_eq!(
            parse_macos_scutil_proxy("<dictionary> { HTTPEnable : 0 }"),
            None
        );
    }

    #[test]
    fn windows_proxy_server_parsing() {
        assert_eq!(
            parse_windows_proxy_server("127.0.0.1:7890").as_deref(),
            Some("http://127.0.0.1:7890")
        );
        assert_eq!(
            parse_windows_proxy_server(
                "http=127.0.0.1:7890;https=127.0.0.1:7899;socks=127.0.0.1:7891"
            )
            .as_deref(),
            Some("http://127.0.0.1:7899")
        );
        assert_eq!(
            parse_windows_proxy_server("socks=127.0.0.1:1080").as_deref(),
            Some("socks5://127.0.0.1:1080")
        );
        assert_eq!(parse_windows_proxy_server(""), None);
    }

    #[test]
    fn resolve_direct_and_custom() {
        let direct = ProxyConfig {
            mode: ProxyMode::Direct,
            url: "http://127.0.0.1:7890".into(),
        };
        assert_eq!(resolve_proxy_url(&direct).unwrap(), None);

        let custom = ProxyConfig {
            mode: ProxyMode::Custom,
            url: "127.0.0.1:7890".into(),
        };
        assert_eq!(
            resolve_proxy_url(&custom).unwrap().as_deref(),
            Some("http://127.0.0.1:7890")
        );

        let custom_empty = ProxyConfig {
            mode: ProxyMode::Custom,
            url: "  ".into(),
        };
        assert_eq!(resolve_proxy_url(&custom_empty).unwrap(), None);
    }
}
