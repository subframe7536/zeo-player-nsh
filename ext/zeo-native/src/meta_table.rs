//! 「元数据」表格的数据（原 ui-view-metadata 的 table/cells.rs、sort.rs）：筛选、
//! 按列排序（空值恒在最后，数值列按数字）、可见窗口的单元格文本。值直接取曲库
//! 索引条目（写回后 `refresh_paths` 换新），不读磁盘。

use std::borrow::Cow;
use std::cell::RefCell;
use std::cmp::Ordering;
use std::collections::HashMap;

use nsh_core::prelude::*;
use zeo_types::config::TrackEntry;

use crate::ids;
use crate::library::index;

/// 数值比较的列（增益剥 ` dB` 尾解析，解析不出回落文本序；评分比星数）。
const NUMERIC: &[&str] = &[
    "year",
    "track_number",
    "track_total",
    "disc_number",
    "discs_total",
    "rating",
    "track_replay_gain",
    "track_replay_peak",
    "album_replay_gain",
    "album_replay_peak",
];

/// 歌词预览：第一条非空行，剥掉行首 `[..]`，截 40 字。
pub(crate) fn lyrics_preview(raw: &str) -> String {
    for line in raw.lines() {
        let mut s = line.trim();
        while let Some((_, rest)) = s.strip_prefix('[').and_then(|t| t.split_once(']')) {
            s = rest.trim_start();
        }
        if !s.is_empty() {
            return s.chars().take(40).collect();
        }
    }
    String::new()
}

/// 大小写无关的子串匹配。
fn contains_ignore_case(haystack: &str, needle: &str) -> bool {
    if needle.is_empty() {
        return true;
    }
    if haystack.is_ascii() && needle.is_ascii() {
        let n = needle.as_bytes();
        haystack.as_bytes().windows(n.len()).any(|w| {
            w.iter()
                .zip(n.iter())
                .all(|(h, n)| h.to_ascii_lowercase() == n.to_ascii_lowercase())
        })
    } else {
        haystack.to_lowercase().contains(&needle.to_lowercase())
    }
}

/// 按 `(path, stamp)` 缓存侧车封面存在性，避免滚动与排序重复 stat。
fn has_sidecar_cached(path: &str, stamp: u64) -> bool {
    thread_local! {
        static CACHE: RefCell<HashMap<String, (u64, bool)>> = RefCell::new(HashMap::new());
    }
    CACHE.with(|c| {
        let mut map = c.borrow_mut();
        if let Some(&(s, has)) = map.get(path)
            && s == stamp
        {
            return has;
        }
        let has = zeo_metadata::covers::find_sidecar(std::path::Path::new(path)).is_some();
        if map.len() > 20_000 {
            map.clear();
        }
        map.insert(path.to_owned(), (stamp, has));
        has
    })
}

/// 曲库索引条目对应列的文本。
pub(crate) fn cell<'a>(key: &str, t: &'a TrackEntry) -> Cow<'a, str> {
    let num = |v: Option<u32>| v.map_or(Cow::Borrowed(""), |n| Cow::Owned(n.to_string()));
    let gain = |v: Option<f32>| v.map_or(Cow::Borrowed(""), |v| Cow::Owned(format!("{v:.2} dB")));
    let peak = |v: Option<f32>| v.map_or(Cow::Borrowed(""), |v| Cow::Owned(format!("{v:.6}")));
    let list = |v: &'a [String]| match v.len() {
        0 => Cow::Borrowed(""),
        1 => Cow::Borrowed(v[0].as_str()),
        _ => Cow::Owned(v.join("; ")),
    };
    match key {
        "file_name" => {
            if zeo_metadata::cue::is_virtual(std::path::Path::new(&t.path)) {
                Cow::Owned(format!("[CUE] {}", t.file_name))
            } else {
                Cow::Borrowed(t.file_name.as_str())
            }
        }
        "title" => Cow::Borrowed(t.title.as_str()),
        "artist" => Cow::Borrowed(t.artist.as_str()),
        "album" => Cow::Borrowed(t.album.as_str()),
        "album_artist" => Cow::Borrowed(t.meta.album_artist.as_str()),
        "genre" => list(&t.genres),
        "year" => num(t.year),
        "track_number" => num(t.track),
        "track_total" => num(t.track_total),
        "disc_number" => num(t.disk),
        "discs_total" => num(t.disk_total),
        "composer" => list(&t.composers),
        "conductor" => Cow::Borrowed(t.conductor.as_deref().unwrap_or("")),
        "lyricist" => Cow::Borrowed(t.lyricist.as_deref().unwrap_or("")),
        "publisher" => Cow::Borrowed(t.publisher.as_deref().unwrap_or("")),
        "comment" => Cow::Borrowed(t.comment.as_deref().unwrap_or("")),
        "lyrics" => t
            .lyrics
            .as_deref()
            .map_or(Cow::Borrowed(""), |l| Cow::Owned(lyrics_preview(l))),
        "copyright" => Cow::Borrowed(t.copyright.as_deref().unwrap_or("")),
        "rating" => match t.rating {
            Some(n) if n > 0 => Cow::Owned("★".repeat(n as usize)),
            _ => Cow::Borrowed(""),
        },
        "pictures" => {
            if has_sidecar_cached(&t.path, t.stamp) {
                Cow::Borrowed(zeo_types::prefs::tr("文件", "File"))
            } else if t.has_art {
                Cow::Borrowed(zeo_types::prefs::tr("内嵌", "Embedded"))
            } else {
                Cow::Borrowed(zeo_types::prefs::tr("无", "None"))
            }
        }
        "track_replay_gain" => gain(t.replaygain.track_gain),
        "track_replay_peak" => peak(t.replaygain.track_peak),
        "album_replay_gain" => gain(t.replaygain.album_gain),
        "album_replay_peak" => peak(t.replaygain.album_peak),
        _ => Cow::Borrowed(""),
    }
}

enum SortKey {
    Empty,
    Number(f64),
    Text(String, String),
}

fn compare_keys(a: &SortKey, b: &SortKey, asc: bool) -> Ordering {
    let ord = match (a, b) {
        (SortKey::Empty, SortKey::Empty) => return Ordering::Equal,
        (SortKey::Empty, _) => return Ordering::Greater,
        (_, SortKey::Empty) => return Ordering::Less,
        (SortKey::Number(x), SortKey::Number(y)) => x.partial_cmp(y).unwrap_or(Ordering::Equal),
        (SortKey::Text(la, oa), SortKey::Text(lb, ob)) => la.cmp(lb).then_with(|| oa.cmp(ob)),
        _ => Ordering::Equal,
    };
    if asc { ord } else { ord.reverse() }
}

/// 单元格文本 → 排序键：空值单列（恒在最后），数值列解析数字（增益剥 ` dB`），
/// 其余不分大小写的文本。
fn key_of(key: &str, val: Cow<'_, str>) -> SortKey {
    if val.is_empty() {
        SortKey::Empty
    } else if NUMERIC.contains(&key) {
        match val.trim_end_matches(" dB").parse::<f64>().ok() {
            Some(n) => SortKey::Number(n),
            None => SortKey::Text(val.to_lowercase(), val.into_owned()),
        }
    } else {
        SortKey::Text(val.to_lowercase(), val.into_owned())
    }
}

/// 「元数据」表格的数据。
#[module]
pub struct MetaTable;

#[module]
impl MetaTable {
    /// 当前显示序：筛选（文件名 / 标题 / 艺术家 / 专辑 / 专辑艺术家 / 标签，不分大小写）+
    /// 排序（`sort_key` 为空 = 曲库序）。
    pub fn query(filter: String, sort_key: Option<String>, ascending: bool) -> Vec<u32> {
        let ix = index();
        let q = filter.trim().to_lowercase();
        let mut list: Vec<&TrackEntry> = ix
            .tracks
            .iter()
            .filter(|t| {
                q.is_empty()
                    || contains_ignore_case(&t.file_name, &q)
                    || contains_ignore_case(&t.title, &q)
                    || contains_ignore_case(&t.artist, &q)
                    || contains_ignore_case(&t.album, &q)
                    || contains_ignore_case(&t.album_artist, &q)
                    || t.genres.iter().any(|g| contains_ignore_case(g, &q))
            })
            .collect();
        if let Some(key) = sort_key.filter(|k| !k.is_empty()) {
            let mut keyed: Vec<(SortKey, &TrackEntry)> = list
                .into_iter()
                .map(|t| {
                    let k = key_of(&key, cell(&key, t));
                    (k, t)
                })
                .collect();
            keyed.sort_by(|(a, _), (b, _)| compare_keys(a, b, ascending));
            list = keyed.into_iter().map(|(_, t)| t).collect();
        }
        ids::ids_of(list.iter().map(|t| t.path.as_str()))
    }

    /// 一批行的单元格文本：外层按 `ids`，内层按 `keys`（不在曲库的行全空）。
    pub fn cells(ids: Vec<u32>, keys: Vec<String>) -> Vec<Vec<String>> {
        let ix = index();
        ids.iter()
            .map(|&id| {
                let t = ids::path_of(id).and_then(|p| ix.get(&p).cloned());
                keys.iter()
                    .map(|k| {
                        t.as_ref()
                            .map(|t| cell(k, t).into_owned())
                            .unwrap_or_default()
                    })
                    .collect()
            })
            .collect()
    }

    /// 一首在曲库索引里的字段值（字段 id → 值），单选面板首帧与批量面板的现有值。
    pub fn entry_fields(path: String) -> Vec<String> {
        let ix = index();
        let Some(t) = ix.get(&path) else {
            return Vec::new();
        };
        zeo_metadata::write::TagField::ALL
            .iter()
            .map(|&f| entry_field_of(t, f))
            .collect()
    }
}

/// 索引条目在某字段上的值（与写回读出的格式一致）。
pub(crate) fn entry_field_of(t: &TrackEntry, field: zeo_metadata::write::TagField) -> String {
    use zeo_metadata::write::TagField;
    match field {
        TagField::Title => t.title.clone(),
        TagField::Artist => t.artist.clone(),
        TagField::Album => t.album.clone(),
        TagField::AlbumArtist => t.meta.album_artist.clone(),
        TagField::Genre => t.genres.join("; "),
        TagField::Year => t.year.map(|n| n.to_string()).unwrap_or_default(),
        TagField::Track => t.track.map(|n| n.to_string()).unwrap_or_default(),
        TagField::TrackTotal => t.track_total.map(|n| n.to_string()).unwrap_or_default(),
        TagField::Disc => t.disk.map(|n| n.to_string()).unwrap_or_default(),
        TagField::DiscTotal => t.disk_total.map(|n| n.to_string()).unwrap_or_default(),
        TagField::Composer => t.composers.join("; "),
        TagField::Conductor => t.conductor.clone().unwrap_or_default(),
        TagField::Lyricist => t.lyricist.clone().unwrap_or_default(),
        TagField::Publisher => t.publisher.clone().unwrap_or_default(),
        TagField::Copyright => t.copyright.clone().unwrap_or_default(),
        TagField::Comment => t.comment.clone().unwrap_or_default(),
        TagField::Rating => t.rating.map(|r| r.to_string()).unwrap_or_default(),
        TagField::Lyrics => t.lyrics.clone().unwrap_or_default(),
        TagField::TrackGain => t
            .replaygain
            .track_gain
            .map(|g| format!("{g:.2}"))
            .unwrap_or_default(),
        TagField::TrackPeak => t
            .replaygain
            .track_peak
            .map(|p| format!("{p:.6}"))
            .unwrap_or_default(),
        TagField::AlbumGain => t
            .replaygain
            .album_gain
            .map(|g| format!("{g:.2}"))
            .unwrap_or_default(),
        TagField::AlbumPeak => t
            .replaygain
            .album_peak
            .map(|p| format!("{p:.6}"))
            .unwrap_or_default(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cmp(key: &str, a: &str, b: &str, asc: bool) -> Ordering {
        compare_keys(&key_of(key, a.into()), &key_of(key, b.into()), asc)
    }

    /// 歌词预览：剥 LRC 时间戳与标记段，取第一条非空行，截 40 字。
    #[test]
    fn lyrics_preview_strips_lrc_marks() {
        assert_eq!(
            lyrics_preview("[00:01.00]第一行\n[00:02.00]第二行"),
            "第一行"
        );
        assert_eq!(
            lyrics_preview("[ti:标题]\n[ar:艺术家]\n[00:01.00]正文"),
            "正文"
        );
        assert_eq!(lyrics_preview("\n  \n纯文本行"), "纯文本行");
        assert_eq!(lyrics_preview(""), "");
        assert_eq!(lyrics_preview(&"长".repeat(50)).chars().count(), 40);
    }

    #[test]
    fn contains_ignore_case_matches() {
        assert!(contains_ignore_case("Sine.flac", "sine"));
        assert!(contains_ignore_case("Sine.flac", "FLAC"));
        assert!(!contains_ignore_case("Sine.flac", "wav"));
        assert!(contains_ignore_case("测试歌曲.flac", "测试"));
        assert!(contains_ignore_case("Hello World", ""));
    }

    /// 排序：数值列按数字（增益剥 ` dB`），文本列不分大小写，空值恒排最后。
    #[test]
    fn sort_orders_values() {
        assert_eq!(cmp("track_number", "9", "12", true), Ordering::Less);
        assert_eq!(cmp("track_number", "9", "12", false), Ordering::Greater);
        assert_eq!(
            cmp("track_replay_gain", "-6.50 dB", "-3.00 dB", true),
            Ordering::Less
        );
        assert_eq!(cmp("year", "abc", "abd", true), Ordering::Less);
        assert_eq!(cmp("title", "Beta", "alpha", true), Ordering::Greater);
        assert_eq!(cmp("title", "Beta", "alpha", false), Ordering::Less);
        assert_eq!(cmp("title", "", "a", true), Ordering::Greater);
        assert_eq!(cmp("title", "", "a", false), Ordering::Greater);
        assert_eq!(cmp("title", "a", "", false), Ordering::Less);
        assert_eq!(cmp("title", "", "", true), Ordering::Equal);
        assert_eq!(cmp("rating", "★★★★★", "★★★★", true), Ordering::Greater);
    }
}
