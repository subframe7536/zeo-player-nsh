//! NCM provider adapter.
//!
//! Reuses `SPlayer-Dev/SPlayer-Next`'s `eapi` client protocol (`interfacepc.music.163.com/eapi/*`,
//! AES-128-ECB + MD5 signing + client `header` / `NMTID` probe cache).

use std::fmt::Write;
use std::sync::Mutex;
use std::sync::atomic::{AtomicU64, Ordering};
use std::time::{Duration, SystemTime, UNIX_EPOCH};

use aes::Aes128;
use aes::cipher::{BlockCipherDecrypt, BlockCipherEncrypt, KeyInit};
use md5::{Digest, Md5};
use percent_encoding::{AsciiSet, NON_ALPHANUMERIC, utf8_percent_encode};
use serde_json::{Map, Value, json};
use zeo_types::config::MatchSource;

use crate::model::MatchCandidate;
use crate::provider::{MetadataProvider, merge_translation_lrc, year_from_unix_ms};

const EAPI_KEY: &[u8; 16] = b"e82ckenh8dichen8";
const EAPI_DOMAIN: &str = "https://interfacepc.music.163.com";
const EAPI_SEPARATOR: &str = "-36cd479b6b5-";
const USER_AGENT: &str = "NeteaseMusic 9.0.90/5038 (iPhone; iOS 16.2; zh_CN)";
const CLIENT_OS: &str = "pc";
const CLIENT_APPVER: &str = "3.1.29.205117";
const CLIENT_OSVER: &str = "Microsoft-Windows-10-Professional-build-19045-64bit";
const CLIENT_CHANNEL: &str = "netease";
const MAX_RETRY_ATTEMPTS: u64 = 3;

const COOKIE_ENCODE_SET: &AsciiSet = &NON_ALPHANUMERIC.remove(b'-').remove(b'_').remove(b'.');

struct NmtidProbe<S>(S);
struct Probing {
    retries_left: u8,
}
struct Resolved(String);

impl NmtidProbe<Probing> {
    fn new(retries_left: u8) -> Self {
        Self(Probing { retries_left })
    }

    fn resolve_with_fallback(self, fallback: impl FnOnce() -> String) -> NmtidProbe<Resolved> {
        let _ = self.0.retries_left;
        NmtidProbe(Resolved(fallback()))
    }

    fn record_issued(mut self, issued: Option<String>) -> NmtidMachine {
        match issued {
            Some(id) => NmtidMachine::Resolved(NmtidProbe(Resolved(id))),
            None => {
                self.0.retries_left = self.0.retries_left.saturating_sub(1);
                NmtidMachine::Probing(self)
            }
        }
    }
}

enum NmtidMachine {
    Probing(NmtidProbe<Probing>),
    Resolved(NmtidProbe<Resolved>),
    Transitioning,
}

impl NmtidMachine {
    fn resolve(&mut self) -> (Option<String>, bool) {
        match self {
            Self::Resolved(r) => (Some(r.0.0.clone()), false),
            Self::Probing(p) if p.0.retries_left > 0 => (None, true),
            Self::Probing(_) => {
                let Self::Probing(p) = std::mem::replace(self, Self::Transitioning) else {
                    unreachable!();
                };
                let fallback = format!("00O{}", generate_hex_id(38, false, "nmtid"));
                *self = Self::Resolved(p.resolve_with_fallback(|| fallback.clone()));
                (Some(fallback), false)
            }
            Self::Transitioning => unreachable!("NmtidMachine::Transitioning"),
        }
    }

    fn record_probe(&mut self, issued: Option<String>) {
        let cur = std::mem::replace(self, Self::Transitioning);
        *self = match cur {
            Self::Probing(p) => p.record_issued(issued),
            other => other,
        };
    }
}

pub struct NetEaseProvider {
    agent: ureq::Agent,
    device_id: String,
    nmtid: Mutex<NmtidMachine>,
    req_seq: AtomicU64,
}

impl NetEaseProvider {
    pub fn new(agent: ureq::Agent) -> Self {
        Self {
            agent,
            device_id: generate_hex_id(52, true, "device"),
            nmtid: Mutex::new(NmtidMachine::Probing(NmtidProbe::new(3))),
            req_seq: AtomicU64::new(0),
        }
    }

    fn resolve_nmtid(&self) -> (Option<String>, bool) {
        // Server only issues a valid `Set-Cookie: NMTID=...` on eapi requests without NMTID.
        self.nmtid
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .resolve()
    }

    fn record_nmtid_probe(&self, issued: Option<String>) {
        self.nmtid
            .lock()
            .unwrap_or_else(|e| e.into_inner())
            .record_probe(issued);
    }

    fn build_header(&self, nmtid: Option<&str>) -> Vec<(&'static str, String)> {
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .unwrap_or_default();
        let millis = now.as_millis();
        let buildver = now.as_secs().to_string();
        let seq = self.req_seq.fetch_add(1, Ordering::Relaxed) % 1000;
        let request_id = format!("{millis}_{seq:04}");

        let mut fields = vec![
            ("osver", CLIENT_OSVER.to_owned()),
            ("deviceId", self.device_id.clone()),
            ("os", CLIENT_OS.to_owned()),
            ("appver", CLIENT_APPVER.to_owned()),
            ("versioncode", "140".to_owned()),
            ("mobilename", String::new()),
            ("buildver", buildver),
            ("resolution", "1920x1080".to_owned()),
            ("__csrf", String::new()),
            ("channel", CLIENT_CHANNEL.to_owned()),
            ("requestId", request_id),
        ];
        if let Some(id) = nmtid {
            fields.push(("NMTID", id.to_owned()));
        }
        fields
    }

    fn post_eapi(&self, uri: &str, mut params: Map<String, Value>) -> Result<String, String> {
        let Some(path) = uri.strip_prefix("/api/") else {
            return Err(format!("Invalid NCM API path: {uri}"));
        };
        let url = format!("{EAPI_DOMAIN}/eapi/{path}");
        let (nmtid, probing_nmtid) = self.resolve_nmtid();
        let header_fields = self.build_header(nmtid.as_deref());
        let cookie_header = serialize_cookie(&header_fields);

        let mut header_obj = Map::with_capacity(header_fields.len());
        for (k, v) in &header_fields {
            header_obj.insert((*k).to_owned(), Value::String(v.clone()));
        }
        params.insert("e_r".to_owned(), Value::Bool(false));
        params.insert("header".to_owned(), Value::Object(header_obj));

        let encrypted = eapi_encrypt(uri, &Value::Object(params).to_string());
        let body = format!("params={encrypted}");

        let mut resp = None;
        let mut last_err = String::new();
        for attempt in 1..=MAX_RETRY_ATTEMPTS {
            match self
                .agent
                .post(&url)
                .header("Content-Type", "application/x-www-form-urlencoded")
                .header("User-Agent", USER_AGENT)
                .header("Cookie", &cookie_header)
                .send(body.as_str())
            {
                Ok(r) => {
                    resp = Some(r);
                    break;
                }
                Err(e) => {
                    last_err = format!("NCM request failed: {e}");
                    if attempt < MAX_RETRY_ATTEMPTS {
                        std::thread::sleep(Duration::from_millis(attempt * 200));
                    }
                }
            }
        }
        let mut resp = resp.ok_or(last_err)?;

        if probing_nmtid {
            let issued = resp
                .headers()
                .get_all("set-cookie")
                .iter()
                .filter_map(|v| v.to_str().ok())
                .find_map(extract_nmtid);
            self.record_nmtid_probe(issued);
        }

        let status = resp.status().as_u16();
        let bytes = resp
            .body_mut()
            .read_to_vec()
            .map_err(|e| format!("Failed to read NCM response: {e}"))?;
        let (text, value) = decode_response_body(status, &bytes)?;
        check_business_status(status, &value)?;
        Ok(text)
    }

    fn sized_cover(url: &str, size: u32) -> String {
        let url = url.replace("http://", "https://");
        if url.contains("?param=") {
            url
        } else {
            format!("{url}?param={size}y{size}")
        }
    }
}

fn generate_hex_id(len: usize, upper: bool, salt: &str) -> String {
    static COUNTER: AtomicU64 = AtomicU64::new(1);
    let nanos = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let pid = std::process::id();
    let seq = COUNTER.fetch_add(1, Ordering::Relaxed);
    let mut hex = String::with_capacity(len);
    let mut round = 0u32;
    while hex.len() < len {
        let digest = Md5::digest(format!("{salt}:{nanos}:{pid}:{seq}:{round}").as_bytes());
        for b in digest {
            if upper {
                let _ = write!(hex, "{b:02X}");
            } else {
                let _ = write!(hex, "{b:02x}");
            }
        }
        round += 1;
    }
    hex.truncate(len);
    hex
}

fn serialize_cookie(fields: &[(&str, String)]) -> String {
    fields
        .iter()
        .map(|(k, v)| {
            format!(
                "{}={}",
                utf8_percent_encode(k, COOKIE_ENCODE_SET),
                utf8_percent_encode(v, COOKIE_ENCODE_SET)
            )
        })
        .collect::<Vec<_>>()
        .join("; ")
}

pub(crate) fn extract_nmtid(set_cookie: &str) -> Option<String> {
    set_cookie
        .split(';')
        .map(str::trim)
        .find_map(|part| part.strip_prefix("NMTID="))
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .map(str::to_owned)
}

fn aes_ecb_encrypt(key: &[u8; 16], plain: &[u8]) -> Vec<u8> {
    let pad = 16 - (plain.len() % 16);
    let mut buf = Vec::with_capacity(plain.len() + pad);
    buf.extend_from_slice(plain);
    buf.resize(plain.len() + pad, pad as u8);

    let cipher = Aes128::new(key.into());
    for chunk in buf.chunks_exact_mut(16) {
        let block: &mut [u8; 16] = chunk.try_into().unwrap();
        cipher.encrypt_block(block.into());
    }
    buf
}

fn aes_ecb_decrypt(key: &[u8; 16], encrypted: &[u8]) -> Option<Vec<u8>> {
    if encrypted.is_empty() || !encrypted.chunks_exact(16).remainder().is_empty() {
        return None;
    }
    let mut buf = encrypted.to_vec();
    let cipher = Aes128::new(key.into());
    for chunk in buf.chunks_exact_mut(16) {
        let block: &mut [u8; 16] = chunk.try_into().unwrap();
        cipher.decrypt_block(block.into());
    }
    let pad = *buf.last()? as usize;
    if pad == 0 || pad > 16 || pad > buf.len() {
        return None;
    }
    if !buf[buf.len() - pad..].iter().all(|&b| b as usize == pad) {
        return None;
    }
    buf.truncate(buf.len() - pad);
    Some(buf)
}

pub(crate) fn eapi_encrypt(uri: &str, payload_json: &str) -> String {
    let message = format!("nobody{uri}use{payload_json}md5forencrypt");
    let digest = Md5::digest(message.as_bytes());
    let mut digest_hex = String::with_capacity(32);
    for b in digest {
        let _ = write!(digest_hex, "{b:02x}");
    }
    let plain = format!("{uri}{EAPI_SEPARATOR}{payload_json}{EAPI_SEPARATOR}{digest_hex}");
    let encrypted = aes_ecb_encrypt(EAPI_KEY, plain.as_bytes());
    let mut hex = String::with_capacity(encrypted.len() * 2);
    for b in encrypted {
        let _ = write!(hex, "{b:02X}");
    }
    hex
}

pub(crate) fn decode_response_body(status: u16, bytes: &[u8]) -> Result<(String, Value), String> {
    if let Ok(text) = std::str::from_utf8(bytes)
        && let Ok(val) = serde_json::from_str::<Value>(text)
        && val.is_object()
    {
        return Ok((text.to_owned(), val));
    }
    // A few nodes still return eapi-encrypted bytes even with e_r=false; fall back to decrypting.
    if let Some(plain) = aes_ecb_decrypt(EAPI_KEY, bytes)
        && let Ok(text) = String::from_utf8(plain)
        && let Ok(val) = serde_json::from_str::<Value>(&text)
        && val.is_object()
    {
        return Ok((text, val));
    }
    Err(format!("Failed to parse NCM JSON (HTTP {status})"))
}

fn check_business_status(status: u16, value: &Value) -> Result<(), String> {
    if let Some(code) = value.get("code").and_then(|c| {
        c.as_i64()
            .or_else(|| c.as_str().and_then(|s| s.parse().ok()))
    }) && code != 200
    {
        let msg = value
            .get("msg")
            .or_else(|| value.get("message"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        return match msg {
            Some(m) => Err(format!("NCM API error ({code}): {m}")),
            None => Err(format!("NCM API error ({code})")),
        };
    }
    if !(200..300).contains(&status) {
        return Err(format!("NCM HTTP {status}"));
    }
    Ok(())
}

impl MetadataProvider for NetEaseProvider {
    fn source(&self) -> MatchSource {
        MatchSource::NetEase
    }

    fn search(&self, keyword: &str, limit: usize) -> Result<Vec<MatchCandidate>, String> {
        let mut params = Map::new();
        params.insert("s".to_owned(), json!(keyword));
        params.insert("type".to_owned(), json!(1));
        params.insert("limit".to_owned(), json!(limit.clamp(1, 30)));
        params.insert("offset".to_owned(), json!(0));
        params.insert("total".to_owned(), json!(true));
        let text = self.post_eapi("/api/cloudsearch/pc", params)?;
        parse_search_response(&text)
    }

    fn fetch_lyric(&self, candidate: &MatchCandidate) -> Result<Option<String>, String> {
        let id: i64 = candidate
            .source_id
            .parse()
            .map_err(|_| "Invalid NCM song ID".to_owned())?;
        let mut params = Map::new();
        params.insert("id".to_owned(), json!(id));
        params.insert("tv".to_owned(), json!(-1));
        params.insert("lv".to_owned(), json!(-1));
        params.insert("rv".to_owned(), json!(-1));
        params.insert("kv".to_owned(), json!(-1));
        params.insert("_nmclfl".to_owned(), json!(1));
        let text = self.post_eapi("/api/song/lyric", params)?;
        parse_lyric_response(&text)
    }
}

pub(crate) fn parse_search_response(body: &str) -> Result<Vec<MatchCandidate>, String> {
    let v: Value =
        serde_json::from_str(body).map_err(|e| format!("Failed to parse NCM JSON: {e}"))?;
    check_business_status(200, &v)?;
    let Some(songs) = v.pointer("/result/songs").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::with_capacity(songs.len());
    for song in songs {
        let Some(id) = song.get("id").and_then(Value::as_i64) else {
            continue;
        };
        let title = song
            .get("name")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim();
        if title.is_empty() {
            continue;
        }
        let artists: Vec<String> = song
            .get("ar")
            .or_else(|| song.get("artists"))
            .and_then(Value::as_array)
            .map(|arr| {
                arr.iter()
                    .filter_map(|a| a.get("name").and_then(Value::as_str))
                    .map(str::trim)
                    .filter(|s| !s.is_empty())
                    .map(str::to_owned)
                    .collect()
            })
            .unwrap_or_default();
        let album_obj = song.get("al").or_else(|| song.get("album"));
        let album = album_obj
            .and_then(|a| a.get("name"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned);
        let pic_url = album_obj
            .and_then(|a| a.get("picUrl"))
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let year = song
            .get("publishTime")
            .or_else(|| album_obj.and_then(|a| a.get("publishTime")))
            .and_then(Value::as_i64)
            .and_then(year_from_unix_ms);
        let duration_ms = song
            .get("dt")
            .or_else(|| song.get("duration"))
            .and_then(Value::as_u64)
            .filter(|&d| d > 0);
        let track_number = song
            .get("no")
            .and_then(Value::as_u64)
            .filter(|&n| n > 0)
            .map(|n| n as u32);
        let disc_number = song
            .get("cd")
            .and_then(Value::as_str)
            .and_then(|s| s.trim().parse::<u32>().ok())
            .filter(|&n| n > 0);
        out.push(MatchCandidate {
            source: MatchSource::NetEase,
            source_id: id.to_string(),
            ext_id: None,
            title: title.to_owned(),
            artists,
            album,
            album_artist: None,
            year,
            track_number,
            disc_number,
            duration_ms,
            cover_thumb_url: pic_url.map(|u| NetEaseProvider::sized_cover(u, 300)),
            cover_original_url: pic_url.map(|u| NetEaseProvider::sized_cover(u, 1024)),
        });
    }
    Ok(out)
}

pub(crate) fn parse_lyric_response(body: &str) -> Result<Option<String>, String> {
    let v: Value =
        serde_json::from_str(body).map_err(|e| format!("Failed to parse NCM lyric JSON: {e}"))?;
    check_business_status(200, &v)?;
    let Some(lrc) = v
        .pointer("/lrc/lyric")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty())
    else {
        return Ok(None);
    };
    let trans = v
        .pointer("/tlyric/lyric")
        .and_then(Value::as_str)
        .map(str::trim)
        .filter(|s| !s.is_empty());
    Ok(Some(match trans {
        Some(t) => merge_translation_lrc(lrc, t),
        None => lrc.to_owned(),
    }))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hex_decode(hex: &str) -> Vec<u8> {
        hex.as_bytes()
            .chunks_exact(2)
            .map(|pair| u8::from_str_radix(std::str::from_utf8(pair).unwrap(), 16).unwrap())
            .collect()
    }

    #[test]
    fn parses_netease_search_fixture() {
        let fixture = r#"{
            "result": {
                "songs": [{
                    "id": 186016,
                    "name": "晴天",
                    "ar": [{"id": 6452, "name": "周杰伦"}],
                    "al": {"id": 18905, "name": "叶惠美", "picUrl": "http://p1.music.126.net/test.jpg"},
                    "dt": 269000,
                    "publishTime": 1059580800000,
                    "no": 3,
                    "cd": "01"
                }]
            }
        }"#;
        let list = parse_search_response(fixture).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].source_id, "186016");
        assert_eq!(list[0].year.as_deref(), Some("2003"));
        assert_eq!(list[0].track_number, Some(3));
        assert_eq!(list[0].disc_number, Some(1));
        assert_eq!(
            list[0].cover_original_url.as_deref(),
            Some("https://p1.music.126.net/test.jpg?param=1024y1024")
        );
    }

    #[test]
    fn eapi_encrypt_round_trips_with_valid_digest() {
        let uri = "/api/cloudsearch/pc";
        let payload = r#"{"s":"晴天","type":1,"e_r":false}"#;
        let encrypted_hex = eapi_encrypt(uri, payload);
        assert_eq!(encrypted_hex.len() % 32, 0);
        assert!(
            encrypted_hex
                .chars()
                .all(|c| c.is_ascii_hexdigit() && !c.is_ascii_lowercase())
        );

        let decrypted = aes_ecb_decrypt(EAPI_KEY, &hex_decode(&encrypted_hex)).unwrap();
        let plain = String::from_utf8(decrypted).unwrap();
        let parts: Vec<&str> = plain.split(EAPI_SEPARATOR).collect();
        assert_eq!(parts.len(), 3);
        assert_eq!(parts[0], uri);
        assert_eq!(parts[1], payload);
        assert_eq!(parts[2].len(), 32);
        assert!(parts[2].chars().all(|c| c.is_ascii_hexdigit()));
    }

    #[test]
    fn decodes_plain_and_encrypted_eapi_responses() {
        let raw_json = r#"{"code":200,"result":{"songs":[]}}"#;
        let (text, val) = decode_response_body(200, raw_json.as_bytes()).unwrap();
        assert_eq!(text, raw_json);
        assert_eq!(val["code"], 200);

        let encrypted = aes_ecb_encrypt(EAPI_KEY, raw_json.as_bytes());
        let (dec_text, dec_val) = decode_response_body(200, &encrypted).unwrap();
        assert_eq!(dec_text, raw_json);
        assert_eq!(dec_val["code"], 200);

        let err = decode_response_body(200, b"<html>gateway error</html>").unwrap_err();
        assert!(err.contains("HTTP 200"));
    }

    #[test]
    fn extracts_nmtid_from_set_cookie() {
        let header =
            "NMTID=00Oabc123; Max-Age=315360000; Expires=Tue, 19 Jan 2038 03:14:07 GMT; Path=/";
        assert_eq!(extract_nmtid(header).as_deref(), Some("00Oabc123"));
        assert_eq!(extract_nmtid("Path=/; HttpOnly"), None);
    }

    #[test]
    fn rejects_non_200_business_code() {
        let err = parse_search_response(r#"{"code":400,"msg":"bad request"}"#).unwrap_err();
        assert!(err.contains("400"));
        assert!(err.contains("bad request"));
    }

    #[test]
    fn parses_netease_lyric_fixture() {
        let fixture = r#"{"code":200,"lrc":{"lyric":"[00:00.00]晴天"}}"#;
        let lrc = parse_lyric_response(fixture).unwrap();
        assert_eq!(lrc.as_deref(), Some("[00:00.00]晴天"));

        let bilingual = r#"{"code":200,"lrc":{"lyric":"[00:01.00]Hello\n[00:05.00]World"},"tlyric":{"lyric":"[00:01.00]你好\n[00:05.00]世界"}}"#;
        let merged = parse_lyric_response(bilingual).unwrap();
        assert_eq!(
            merged.as_deref(),
            Some("[00:01.00]Hello\n[00:01.00]你好\n[00:05.00]World\n[00:05.00]世界")
        );
    }
}
