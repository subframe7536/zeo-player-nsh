//! KGM provider adapter.
//!
//! Endpoints referenced from `xhongc/music-tag-web` (`kugou.py`) and `SPlayer-Dev/SPlayer-Next` (`kugou/search.ts`):
//! - Search: `https://complexsearch.kugou.com/v2/search/song` (MD5-signed)
//! - Lyrics (with translation): `https://krcs.kugou.com/search` + `https://lyrics.kugou.com/download?fmt=krc`
//! - Lyrics fallback (plain LRC): `https://m.kugou.com/app/i/krc.php?cmd=100&timelength=999999&hash={hash}`

use std::fmt::Write as _;
use std::io::Read;
use std::time::{SystemTime, UNIX_EPOCH};

use base64::Engine;
use flate2::read::ZlibDecoder;
use md5::{Digest, Md5};
use serde_json::Value;
use zeo_types::config::MatchSource;

use crate::model::MatchCandidate;
use crate::provider::{MetadataProvider, encode_uri, extract_year, strip_em};

const KUGOU_SIGN_SALT: &str = "NVPh5oo715z5DIWAeQlhMDsWXXQV4hwt";
const KRC_KEY: [u8; 16] = [
    0x40, 0x47, 0x61, 0x77, 0x5E, 0x32, 0x74, 0x47, 0x51, 0x36, 0x31, 0x2D, 0xCE, 0xD2, 0x6E, 0x69,
];

pub struct KugouProvider {
    agent: ureq::Agent,
}

impl KugouProvider {
    pub fn new(agent: ureq::Agent) -> Self {
        Self { agent }
    }

    fn fetch_krc_lyric(&self, candidate: &MatchCandidate) -> Option<String> {
        let dur = candidate.duration_ms.unwrap_or(0);
        let search_url = format!(
            "https://krcs.kugou.com/search?ver=1&man=yes&client=mobi&keyword={}&duration={dur}&hash={}",
            encode_uri(&candidate.title),
            encode_uri(&candidate.source_id),
        );
        let mut resp = self
            .agent
            .get(&search_url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            )
            .call()
            .ok()?;
        let text = resp.body_mut().read_to_string().ok()?;
        let v: Value = serde_json::from_str(&text).ok()?;
        let first = v.get("candidates")?.as_array()?.first()?;
        let id = first
            .get("id")
            .and_then(|v| {
                v.as_str()
                    .map(str::to_owned)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            })
            .filter(|s| !s.is_empty())?;
        let accesskey = first
            .get("accesskey")
            .and_then(Value::as_str)
            .filter(|s| !s.is_empty())?;

        let dl_url = format!(
            "https://lyrics.kugou.com/download?ver=1&client=pc&id={}&accesskey={}&fmt=krc&charset=utf8",
            encode_uri(&id),
            encode_uri(accesskey),
        );
        let mut dl_resp = self
            .agent
            .get(&dl_url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            )
            .call()
            .ok()?;
        let dl_text = dl_resp.body_mut().read_to_string().ok()?;
        let dl_val: Value = serde_json::from_str(&dl_text).ok()?;
        let content_b64 = dl_val.get("content")?.as_str()?.trim();
        let krc = decode_krc_bytes(content_b64).ok()?;
        krc_to_lrc(&krc)
    }

    fn fetch_plain_lrc(&self, candidate: &MatchCandidate) -> Result<Option<String>, String> {
        let url = format!(
            "https://m.kugou.com/app/i/krc.php?cmd=100&timelength=999999&hash={}",
            encode_uri(&candidate.source_id)
        );
        let mut resp = self
            .agent
            .get(&url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            )
            .call()
            .map_err(|e| format!("KGM lyric request failed: {e}"))?;
        let text = resp
            .body_mut()
            .read_to_string()
            .map_err(|e| format!("Failed to read KGM lyric response: {e}"))?;
        let trimmed = text.trim();
        if trimmed.is_empty() {
            Ok(None)
        } else {
            Ok(Some(trimmed.to_owned()))
        }
    }
}

pub(crate) fn sign_search(millis: &str, keyword: &str, pagesize: usize) -> String {
    let raw = format!(
        "{KUGOU_SIGN_SALT}bitrate=0clienttime={millis}clientver=2000dfid=-inputtype=0iscorrection=1isfuzzy=0keyword={keyword}mid={millis}page=1pagesize={pagesize}platform=WebFilterprivilege_filter=0srcappid=2919tag=emuserid=-1uuid={millis}{KUGOU_SIGN_SALT}"
    );
    let digest = Md5::digest(raw.as_bytes());
    let mut hex = String::with_capacity(32);
    for b in digest {
        use std::fmt::Write;
        let _ = write!(hex, "{b:02X}");
    }
    hex
}

impl MetadataProvider for KugouProvider {
    fn source(&self) -> MatchSource {
        MatchSource::Kugou
    }

    fn search(&self, keyword: &str, limit: usize) -> Result<Vec<MatchCandidate>, String> {
        let pagesize = limit.clamp(1, 20);
        let millis = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map(|d| d.as_millis())
            .unwrap_or(0)
            .to_string();
        let signature = sign_search(&millis, keyword, pagesize);
        let url = format!(
            "https://complexsearch.kugou.com/v2/search/song?keyword={}&page=1&pagesize={pagesize}&bitrate=0&isfuzzy=0&tag=em&inputtype=0&platform=WebFilter&userid=-1&clientver=2000&iscorrection=1&privilege_filter=0&srcappid=2919&clienttime={millis}&mid={millis}&uuid={millis}&dfid=-&signature={signature}",
            encode_uri(keyword)
        );
        let mut resp = self
            .agent
            .get(&url)
            .header(
                "User-Agent",
                "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36",
            )
            .call()
            .map_err(|e| format!("KGM search failed: {e}"))?;
        let text = resp
            .body_mut()
            .read_to_string()
            .map_err(|e| format!("Failed to read KGM response: {e}"))?;
        parse_search_response(&text)
    }

    fn fetch_lyric(&self, candidate: &MatchCandidate) -> Result<Option<String>, String> {
        if let Some(lrc) = self.fetch_krc_lyric(candidate) {
            return Ok(Some(lrc));
        }
        self.fetch_plain_lrc(candidate)
    }
}

pub(crate) fn parse_search_response(body: &str) -> Result<Vec<MatchCandidate>, String> {
    let v: Value =
        serde_json::from_str(body).map_err(|e| format!("Failed to parse KGM JSON: {e}"))?;
    let Some(list) = v.pointer("/data/lists").and_then(Value::as_array) else {
        return Ok(Vec::new());
    };
    let mut out = Vec::with_capacity(list.len());
    for item in list {
        let hash = item
            .get("FileHash")
            .and_then(Value::as_str)
            .unwrap_or_default()
            .trim();
        let title = strip_em(
            item.get("SongName")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        )
        .trim()
        .to_owned();
        if hash.is_empty() || title.is_empty() {
            continue;
        }
        let singer_raw = strip_em(
            item.get("SingerName")
                .and_then(Value::as_str)
                .unwrap_or_default(),
        );
        let artists: Vec<String> = singer_raw
            .split(['、', ',', '/'])
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .collect();
        let album = item
            .get("AlbumName")
            .and_then(Value::as_str)
            .map(strip_em)
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        let img = item
            .get("Image")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty());
        let cover_thumb_url =
            img.map(|u| u.replace("{size}", "240").replace("http://", "https://"));
        let cover_original_url =
            img.map(|u| u.replace("{size}", "480").replace("http://", "https://"));
        let duration_ms = item
            .get("Duration")
            .and_then(Value::as_u64)
            .filter(|&d| d > 0)
            .map(|d| d * 1000);
        let year = item
            .get("PublishTime")
            .and_then(Value::as_str)
            .and_then(extract_year);
        out.push(MatchCandidate {
            source: MatchSource::Kugou,
            source_id: hash.to_owned(),
            ext_id: item.get("AlbumID").and_then(|v| {
                v.as_str()
                    .map(str::to_owned)
                    .or_else(|| v.as_u64().map(|n| n.to_string()))
            }),
            title,
            artists,
            album,
            album_artist: None,
            year,
            track_number: None,
            disc_number: None,
            duration_ms,
            cover_thumb_url,
            cover_original_url,
        });
    }
    Ok(out)
}

/// Decode Base64-encoded KRC payload (`krc1` header + XOR + zlib).
pub(crate) fn decode_krc_bytes(content_b64: &str) -> Result<String, String> {
    let raw = base64::engine::general_purpose::STANDARD
        .decode(content_b64)
        .map_err(|e| format!("Failed to Base64-decode KRC: {e}"))?;
    if raw.len() < 4 || &raw[..4] != b"krc1" {
        return Err("Invalid KRC magic header".to_owned());
    }
    let xored: Vec<u8> = raw[4..]
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ KRC_KEY[i % KRC_KEY.len()])
        .collect();
    let mut decoder = ZlibDecoder::new(xored.as_slice());
    let mut plain = String::new();
    decoder
        .read_to_string(&mut plain)
        .map_err(|e| format!("Failed to decompress KRC: {e}"))?;
    Ok(plain)
}

/// Convert decoded KRC text (including optional `[language:...]` translation) into bilingual LRC.
pub(crate) fn krc_to_lrc(krc: &str) -> Option<String> {
    let mut trans_lines: Vec<String> = Vec::new();
    let mut timed: Vec<(u64, String)> = Vec::new();

    for raw_line in krc.lines() {
        let line = raw_line.trim_end_matches(['\r', '\n']);
        if let Some(rest) = line.strip_prefix("[language:")
            && let Some(b64) = rest.strip_suffix(']')
            && let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(b64.trim())
            && let Ok(v) = serde_json::from_slice::<Value>(&bytes)
            && let Some(items) = v.get("content").and_then(Value::as_array)
        {
            for item in items {
                // type 1 = translation, type 0 = romanization/pronunciation
                if item.get("type").and_then(Value::as_u64) == Some(1)
                    && let Some(rows) = item.get("lyricContent").and_then(Value::as_array)
                {
                    trans_lines = rows
                        .iter()
                        .map(|r| {
                            r.as_array()
                                .map(|parts| {
                                    parts.iter().filter_map(Value::as_str).collect::<String>()
                                })
                                .unwrap_or_default()
                                .trim()
                                .to_owned()
                        })
                        .collect();
                    break;
                }
            }
            continue;
        }

        if let Some(rest) = line.strip_prefix('[')
            && let Some((head, body)) = rest.split_once(']')
            && let Some((start_str, _dur_str)) = head.split_once(',')
            && let Ok(start_ms) = start_str.parse::<u64>()
        {
            let text = strip_krc_word_tags(body);
            timed.push((start_ms, text));
        }
    }

    if timed.is_empty() {
        return None;
    }

    let mut out = String::new();
    for (idx, (ms, text)) in timed.iter().enumerate() {
        let mins = ms / 60_000;
        let rem_secs = (ms % 60_000) / 1000;
        let centis = (ms % 1000) / 10;
        let _ = writeln!(out, "[{mins:02}:{rem_secs:02}.{centis:02}]{text}");
        if let Some(tr) = trans_lines.get(idx)
            && !tr.is_empty()
            && !text.is_empty()
            && tr != text
        {
            let _ = writeln!(out, "[{mins:02}:{rem_secs:02}.{centis:02}]{tr}");
        }
    }
    let trimmed = out.trim();
    (!trimmed.is_empty()).then(|| trimmed.to_owned())
}

fn strip_krc_word_tags(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut in_tag = false;
    for ch in s.chars() {
        match ch {
            '<' => in_tag = true,
            '>' if in_tag => in_tag = false,
            _ if !in_tag => out.push(ch),
            _ => {}
        }
    }
    out.trim().to_owned()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_kugou_search_fixture() {
        let fixture = r#"{
            "data": {
                "lists": [{
                    "FileHash": "ABCDEF123456",
                    "SongName": "<em>晴天</em>",
                    "SingerName": "<em>周杰伦</em>",
                    "AlbumName": "叶惠美",
                    "AlbumID": "12345",
                    "Image": "http://imge.kugou.com/stdmusic/{size}/test.jpg",
                    "Duration": 269,
                    "PublishTime": "2003-07-31"
                }]
            }
        }"#;
        let list = parse_search_response(fixture).unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].title, "晴天");
        assert_eq!(list[0].artists, vec!["周杰伦"]);
        assert_eq!(list[0].duration_ms, Some(269_000));
        assert_eq!(
            list[0].cover_thumb_url.as_deref(),
            Some("https://imge.kugou.com/stdmusic/240/test.jpg")
        );
    }

    #[test]
    fn decodes_krc_with_translation() {
        use flate2::Compression;
        use flate2::write::ZlibEncoder;
        use std::io::Write;

        let lang_json = r#"{"content":[{"type":1,"lyricContent":[["你好"],["世界"]]}]}"#;
        let lang_b64 = base64::engine::general_purpose::STANDARD.encode(lang_json);
        let krc = format!(
            "[language:{lang_b64}]\n[1000,2000]<0,500,0>Hello<500,500,0> \n[5000,1500]<0,500,0>World"
        );
        let mut enc = ZlibEncoder::new(Vec::new(), Compression::default());
        enc.write_all(krc.as_bytes()).unwrap();
        let compressed = enc.finish().unwrap();
        let mut payload = b"krc1".to_vec();
        payload.extend(
            compressed
                .iter()
                .enumerate()
                .map(|(i, b)| b ^ KRC_KEY[i % KRC_KEY.len()]),
        );
        let b64 = base64::engine::general_purpose::STANDARD.encode(payload);
        let decoded = decode_krc_bytes(&b64).unwrap();
        let lrc = krc_to_lrc(&decoded).unwrap();
        assert_eq!(
            lrc,
            "[00:01.00]Hello\n[00:01.00]你好\n[00:05.00]World\n[00:05.00]世界"
        );
    }
}
