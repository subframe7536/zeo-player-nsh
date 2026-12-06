//! 浏览类查询：艺术家 / 专辑 / 标签分组、分组曲目、列表排序、首页统计。全库
//! 计算都在这里（按曲库快照 `Arc` 缓存），TSX 只拿分组摘要与曲目 id。

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};

use nsh_core::prelude::*;
use zeo_library::config::library_store;
use zeo_types::config::TrackEntry;

use crate::ids;
use crate::library::{album_key, index};

/// 一个分组（艺术家 / 专辑 / 标签）的摘要。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct GroupJs {
    /// 分组键（详情页、深链用）。
    pub key: String,
    /// 标题（艺术家名 / 专辑名 / 标签）。
    pub title: String,
    /// 副标题（专辑的艺术家；其它为空）。
    pub subtitle: String,
    /// 曲目中最新的年份。
    pub year: Option<u32>,
    /// 专辑数。
    pub album_count: u32,
    /// 曲目数。
    pub count: u32,
    /// 总时长（秒）。
    pub duration: f64,
    /// 第一首有封面的曲目路径（取封面用）。
    pub cover: Option<String>,
}

struct Group {
    summary: GroupJs,
    tracks: Vec<u32>,
}

fn compare(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase().cmp(&b.to_lowercase())
}

fn by_disc_track(a: &TrackEntry, b: &TrackEntry) -> std::cmp::Ordering {
    (a.disk.unwrap_or(0), a.track.unwrap_or(0))
        .cmp(&(b.disk.unwrap_or(0), b.track.unwrap_or(0)))
        .then_with(|| compare(&a.title, &b.title))
}

fn group_by(
    tracks: &[TrackEntry],
    key: impl Fn(&TrackEntry) -> Vec<(String, String, String)>,
) -> Vec<Group> {
    let mut map: HashMap<String, (String, String, Vec<TrackEntry>)> = HashMap::new();
    for track in tracks {
        for (k, title, subtitle) in key(track) {
            map.entry(k)
                .or_insert_with(|| (title, subtitle, Vec::new()))
                .2
                .push(track.clone());
        }
    }
    let mut keyed: Vec<(String, String, Group)> = map
        .into_iter()
        .map(|(key, (title, subtitle, list))| {
            let mut decorated: Vec<(String, TrackEntry)> = list
                .into_iter()
                .map(|t| (t.album.to_lowercase(), t))
                .collect();
            decorated.sort_by(|(ka, a), (kb, b)| ka.cmp(kb).then_with(|| by_disc_track(a, b)));
            let list: Vec<TrackEntry> = decorated.into_iter().map(|(_, t)| t).collect();
            let summary = GroupJs {
                key,
                year: list.iter().filter_map(|t| t.year).max(),
                album_count: list
                    .iter()
                    .map(|t| t.display_album())
                    .collect::<HashSet<_>>()
                    .len() as u32,
                count: list.len() as u32,
                duration: list.iter().map(|t| t.duration).sum(),
                cover: list.iter().find(|t| t.has_art).map(|t| t.path.clone()),
                title: title.clone(),
                subtitle: subtitle.clone(),
            };
            let tracks = ids::ids_of(list.iter().map(|t| t.path.as_str()));
            (
                title.to_lowercase(),
                subtitle.to_lowercase(),
                Group { summary, tracks },
            )
        })
        .collect();
    keyed.sort_by(|(ta, sa, _), (tb, sb, _)| ta.cmp(tb).then_with(|| sa.cmp(sb)));
    keyed.into_iter().map(|(_, _, g)| g).collect()
}

fn build(kind: &str, tracks: &[TrackEntry]) -> Vec<Group> {
    match kind {
        "albums" => group_by(tracks, |t| {
            let artist = if t.album_artist.is_empty() {
                t.display_artist().to_owned()
            } else {
                t.album_artist.clone()
            };
            vec![(album_key(t), t.display_album().to_owned(), artist)]
        }),
        "genres" => group_by(tracks, |t| {
            t.genres
                .iter()
                .map(|g| (g.clone(), g.clone(), String::new()))
                .collect()
        }),
        _ => group_by(tracks, |t| {
            if t.artists.is_empty() {
                let artist = t.display_artist();
                vec![(artist.to_owned(), artist.to_owned(), String::new())]
            } else {
                t.artists
                    .iter()
                    .map(|a| (a.clone(), a.clone(), String::new()))
                    .collect()
            }
        }),
    }
}

type Cache = HashMap<String, (Arc<Vec<TrackEntry>>, Arc<Vec<Group>>)>;

fn groups_of(kind: &str) -> Arc<Vec<Group>> {
    static CACHE: OnceLock<Mutex<Cache>> = OnceLock::new();
    let tracks = library_store().tracks();
    let mut cache = CACHE.get_or_init(Mutex::default).lock().unwrap();
    if let Some((t, g)) = cache.get(kind)
        && Arc::ptr_eq(t, &tracks)
    {
        return g.clone();
    }
    let groups = Arc::new(build(kind, &tracks));
    cache.insert(kind.to_owned(), (tracks, groups.clone()));
    groups
}

/// 列表排序的列（列头点选）：`"title"` / `"album"` / `"format"` / `"size"` / `"duration"`。
fn sort_key_cmp(key: &str, a: &TrackEntry, b: &TrackEntry) -> std::cmp::Ordering {
    match key {
        "album" => compare(a.display_album(), b.display_album()).then_with(|| {
            (a.disk.unwrap_or(0), a.track.unwrap_or(0))
                .cmp(&(b.disk.unwrap_or(0), b.track.unwrap_or(0)))
        }),
        "format" => audio_format(&a.path).cmp(&audio_format(&b.path)),
        "size" => a.size_bytes.cmp(&b.size_bytes),
        "duration" => a.duration.total_cmp(&b.duration),
        _ => compare(a.display_title(), b.display_title()),
    }
}

/// 文件的音频格式（扩展名大写）；CUE 分轨（`专辑.cue#3`）为 CUE。
pub(crate) fn audio_format(path: &str) -> String {
    std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.split_once('#').map_or(e, |(ext, _)| ext))
        .map(|e| e.to_ascii_uppercase())
        .unwrap_or_default()
}

/// 一批曲目的合计。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Totals {
    /// 曲目数。
    pub count: u32,
    /// 总时长（秒）。
    pub duration: f64,
}

/// 命令面板的曲目结果。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct SearchHit {
    /// 曲目 id。
    pub id: u32,
    /// 标题（缺失时文件名）。
    pub title: String,
    /// 艺术家。
    pub artist: String,
    /// 专辑。
    pub album: String,
    /// 文件名。
    pub file_name: String,
    /// 时长（秒）。
    pub duration: f64,
}

/// 设置 →「曲库」的统计。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct LibraryStats {
    /// 曲目数。
    pub tracks: u32,
    /// 专辑数（专辑艺术家 + 专辑名去重）。
    pub albums: u32,
    /// 艺术家数（艺术家字段去重）。
    pub artists: u32,
    /// 总时长（秒）。
    pub duration: f64,
}

/// 首页统计。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HomeStats {
    /// 本周实际播出的秒数。
    pub week_secs: f64,
    /// 本周新增收藏数。
    pub week_likes: f64,
    /// 连续收听天数。
    pub streak: f64,
    /// 最近播放（最多 8 首，最新在前；零播放的按入库时间在末）。
    pub recent: Vec<u32>,
    /// 最新入库（最多 10 首）。
    pub new_added: Vec<u32>,
    /// 热门艺术家（最多 8 位）。
    pub hot_artists: Vec<HotArtist>,
}

/// 首页「热门艺术家」的一位。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HotArtist {
    /// 名字。
    pub name: String,
    /// 曲库里含该艺术家的曲目数。
    pub count: u32,
    /// 含该艺术家且有封面的第一首曲目（头像用）。
    pub cover: Option<String>,
}

/// `artist_plays`（艺术家标签原文、播放次数、最近播放时间）按艺术家分隔符拆开
/// 合并：同名累计次数、取最近时间，按次数降序、时间降序、名字升序取前 `n` 个名。
pub(crate) fn rank_artists(
    rows: &[(String, u64, u64)],
    separators: &[String],
    n: usize,
) -> Vec<String> {
    let mut map: HashMap<String, (u64, u64)> = HashMap::new();
    for (raw, plays, last) in rows {
        for name in zeo_library::config::split_artists(raw, separators) {
            let e = map.entry(name).or_insert((0, 0));
            e.0 += plays;
            e.1 = e.1.max(*last);
        }
    }
    let mut out: Vec<(String, u64, u64)> = map
        .into_iter()
        .map(|(name, (plays, last))| (name, plays, last))
        .collect();
    out.sort_by(|a, b| {
        b.1.cmp(&a.1)
            .then_with(|| b.2.cmp(&a.2))
            .then_with(|| a.0.cmp(&b.0))
    });
    out.truncate(n);
    out.into_iter().map(|(name, _, _)| name).collect()
}

fn in_library<'a>(paths: impl Iterator<Item = &'a String>, n: usize) -> Vec<u32> {
    let ix = index();
    let kept: Vec<&str> = paths
        .filter(|p| ix.get(p).is_some())
        .take(n)
        .map(String::as_str)
        .collect();
    ids::ids_of(kept)
}

/// 艺术家 / 专辑 / 标签分组与首页统计。
#[module]
pub struct Browse;

#[module]
impl Browse {
    /// 全部分组（`kind`：`"artists"` / `"albums"` / `"genres"`），按标题、副标题排序。
    pub fn groups(kind: String) -> Vec<GroupJs> {
        groups_of(&kind).iter().map(|g| g.summary.clone()).collect()
    }

    /// 一个分组；艺术家键找不到时按艺术家分隔符拆开再找（组合名深链到第一位）。
    pub fn group(kind: String, key: String) -> Option<GroupJs> {
        Self::find(&kind, &key).map(|g| g.0)
    }

    /// 分组里的曲目（按专辑、碟号、曲目号）。
    pub fn group_ids(kind: String, key: String) -> Vec<u32> {
        Self::find(&kind, &key).map(|g| g.1).unwrap_or_default()
    }

    /// 按列稳定排序（`key`：`"title"` / `"album"` / `"format"` / `"size"` /
    /// `"duration"`；相等的保持原顺序）。
    pub fn sort_ids(ids: Vec<u32>, key: String, desc: bool) -> Vec<u32> {
        let ix = index();
        let mut rows: Vec<(u32, Option<&TrackEntry>)> = ids
            .iter()
            .map(|&id| (id, crate::ids::path_of(id).and_then(|p| ix.get(&p))))
            .collect();
        rows.sort_by(|(_, a), (_, b)| match (a, b) {
            (Some(a), Some(b)) => {
                if desc {
                    sort_key_cmp(&key, b, a)
                } else {
                    sort_key_cmp(&key, a, b)
                }
            }
            _ => std::cmp::Ordering::Equal,
        });
        rows.into_iter().map(|(id, _)| id).collect()
    }

    /// 一批曲目的合计（不在曲库的跳过）。
    pub fn totals(ids: Vec<u32>) -> Totals {
        let ix = index();
        let mut out = Totals::default();
        for p in ids.iter().filter_map(|&id| crate::ids::path_of(id)) {
            if let Some(t) = ix.get(&p) {
                out.count += 1;
                out.duration += t.duration;
            }
        }
        out
    }

    /// 随机抽 `n` 首（Fisher–Yates 洗牌取前 n）。
    pub fn pick(n: u32) -> Vec<u32> {
        let ix = index();
        let mut out: Vec<&TrackEntry> = ix.tracks.iter().collect();
        let mut seed = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_nanos() as u64)
            .unwrap_or(0)
            | 0x9e37_79b9_7f4a_7c15;
        for i in (1..out.len()).rev() {
            seed ^= seed << 13;
            seed ^= seed >> 7;
            seed ^= seed << 17;
            let j = (seed % (i as u64 + 1)) as usize;
            out.swap(i, j);
        }
        out.truncate(n as usize);
        ids::ids_of(out.iter().map(|t| t.path.as_str()))
    }

    /// 歌单里的曲目（显示顺序）：手动歌单按加入顺序、跳过不在曲库的路径；智能歌单
    /// 按规则从曲库选出。歌单不在时为空。
    pub fn playlist_ids(id: u32) -> Vec<u32> {
        let Some(row) = zeo_db::playlists().into_iter().find(|p| p.id == id as u64) else {
            return Vec::new();
        };
        if row.smart {
            return row
                .rule
                .as_deref()
                .map(|r| Self::rule_ids(r.to_owned()))
                .unwrap_or_default();
        }
        in_library(row.tracks.iter(), usize::MAX)
    }

    /// 按智能歌单规则（`Rule` 的 JSON）从曲库选出的曲目；规则不合法时为空。
    pub fn rule_ids(rule: String) -> Vec<u32> {
        let Ok(rule) = serde_json::from_str::<crate::rule::Rule>(&rule) else {
            return Vec::new();
        };
        let ix = index();
        let picked = rule.select(&ix.tracks, zeo_types::config::unix_now());
        ids::ids_of(picked.iter().map(|t| t.path.as_str()))
    }

    /// 智能歌单规则当前匹配的曲目数（编辑弹窗的实时计数）。
    pub fn rule_count(rule: String) -> u32 {
        Self::rule_ids(rule).len() as u32
    }

    /// 命令面板的曲目搜索：标题 / 艺术家 / 专辑 / 文件名包含查询（不分大小写），最多 `limit` 首。
    pub fn search(query: String, limit: u32) -> Vec<SearchHit> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return Vec::new();
        }
        let ix = index();
        let hits: Vec<&TrackEntry> = ix
            .tracks
            .iter()
            .filter(|t| {
                [&t.title, &t.artist, &t.album, &t.file_name]
                    .iter()
                    .any(|f| f.to_lowercase().contains(&q))
            })
            .take(limit as usize)
            .collect();
        let ids = ids::ids_of(hits.iter().map(|t| t.path.as_str()));
        hits.iter()
            .zip(ids)
            .map(|(t, id)| SearchHit {
                id,
                title: if t.title.is_empty() {
                    t.file_name.clone()
                } else {
                    t.title.clone()
                },
                artist: t.artist.clone(),
                album: t.album.clone(),
                file_name: t.file_name.clone(),
                duration: t.duration,
            })
            .collect()
    }

    /// 命令面板的艺术家：名字包含查询（不分大小写），按名排序取前 `limit` 个。
    pub fn search_artists(query: String, limit: u32) -> Vec<String> {
        let q = query.trim().to_lowercase();
        if q.is_empty() {
            return Vec::new();
        }
        let ix = index();
        ix.tracks
            .iter()
            .flat_map(|t| t.artists.iter())
            .filter(|a| a.to_lowercase().contains(&q))
            .cloned()
            .collect::<std::collections::BTreeSet<_>>()
            .into_iter()
            .take(limit as usize)
            .collect()
    }

    /// 设置 →「曲库」的统计。
    pub fn library_stats() -> LibraryStats {
        let ix = index();
        let t = &ix.tracks;
        LibraryStats {
            tracks: t.len() as u32,
            albums: t
                .iter()
                .map(|t| (t.album_artist.as_str(), t.album.as_str()))
                .collect::<HashSet<_>>()
                .len() as u32,
            artists: t
                .iter()
                .map(|t| t.artist.as_str())
                .collect::<HashSet<_>>()
                .len() as u32,
            duration: t.iter().map(|t| t.duration).sum(),
        }
    }

    /// 每个根目录下的曲目数（与 `roots` 对齐）。
    pub fn root_counts(roots: Vec<String>) -> Vec<u32> {
        let sep = std::path::MAIN_SEPARATOR;
        let ix = index();
        roots
            .iter()
            .map(|r| {
                let prefix = format!("{}{sep}", r.trim_end_matches(sep));
                ix.tracks
                    .iter()
                    .filter(|t| t.path.starts_with(&prefix))
                    .count() as u32
            })
            .collect()
    }

    /// 本地时间的小时（0–23，问候语用）。
    pub fn local_hour() -> u32 {
        let now = zeo_types::config::unix_now();
        zeo_types::config::local_hour(now, zeo_types::config::local_offset_seconds())
    }

    /// 统计数据的代次：引擎每记一次播放、入库表每对账一次都会变（首页据此重读）。
    pub fn stats_generation() -> f64 {
        (zeo_engine::Player::global().plays_generation() + zeo_db::added_generation()) as f64
    }

    /// 首页统计（后台读库）。
    pub async fn home_stats() -> HomeStats {
        let stats = blocking(|| {
            let now = zeo_types::config::unix_now();
            let offset = zeo_types::config::local_offset_seconds();
            let since = now.saturating_sub(7 * 86400);
            let week_start = zeo_types::config::local_week_start(now, offset);
            zeo_db::play_stats(since, week_start, offset, 10)
        })
        .await
        .unwrap_or_default();
        let seps = library_store().config().artist_separators.clone();
        let ix = index();
        let hot_artists = rank_artists(&stats.artist_plays, &seps, 8)
            .into_iter()
            .map(|name| {
                let mine = |t: &&TrackEntry| t.artists.contains(&name);
                HotArtist {
                    count: ix.tracks.iter().filter(mine).count() as u32,
                    cover: ix
                        .tracks
                        .iter()
                        .find(|t| mine(t) && t.has_art)
                        .map(|t| t.path.clone()),
                    name,
                }
            })
            .collect();
        HomeStats {
            week_secs: stats.week_secs,
            week_likes: stats.week_likes as f64,
            streak: stats.streak as f64,
            recent: in_library(stats.recent.iter(), 8),
            new_added: in_library(stats.new_added.iter(), usize::MAX),
            hot_artists,
        }
    }
}

impl Browse {
    fn find(kind: &str, key: &str) -> Option<(GroupJs, Vec<u32>)> {
        let groups = groups_of(kind);
        let hit = |k: &str| {
            groups
                .iter()
                .find(|g| g.summary.key == k)
                .map(|g| (g.summary.clone(), g.tracks.clone()))
        };
        hit(key).or_else(|| {
            if kind != "artists" {
                return None;
            }
            let seps = library_store().config().artist_separators.clone();
            zeo_library::config::split_artists(key, &seps)
                .into_iter()
                .find_map(|part| hit(&part))
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rows(v: &[(&str, u64, u64)]) -> Vec<(String, u64, u64)> {
        v.iter()
            .map(|(a, c, l)| ((*a).to_owned(), *c, *l))
            .collect()
    }

    #[test]
    fn rank_artists_merges_split_names() {
        let seps = vec![";".to_owned()];
        let r = rows(&[("A; B", 3, 10), ("A", 2, 20), ("B", 1, 5)]);
        assert_eq!(rank_artists(&r, &seps, 8), vec!["A", "B"]);
    }

    #[test]
    fn rank_artists_tie_breaks() {
        let r = rows(&[("B", 2, 5), ("A", 2, 5), ("C", 2, 9)]);
        assert_eq!(rank_artists(&r, &[], 8), vec!["C", "A", "B"]);
    }

    #[test]
    fn rank_artists_skips_empty_and_limits() {
        let seps = vec![";".to_owned()];
        let r = rows(&[("", 5, 3), (" ; ", 4, 2), ("A", 1, 1), ("B", 1, 2)]);
        assert_eq!(rank_artists(&r, &seps, 1), vec!["B"]);
        assert_eq!(rank_artists(&r, &seps, 8), vec!["B", "A"]);
    }

    #[test]
    fn audio_format_handles_cue() {
        assert_eq!(audio_format("/m/a.flac"), "FLAC");
        assert_eq!(audio_format("/m/album.cue#3"), "CUE");
        assert_eq!(audio_format("/m/noext"), "");
    }
}
