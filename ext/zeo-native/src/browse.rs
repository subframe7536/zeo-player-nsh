//! Browse queries: artist / album / genre grouping, group tracks, list sorting,
//! and home stats. Whole-library computation runs here (cached per library
//! snapshot `Arc`); TSX only receives group summaries and track ids.

use std::collections::{HashMap, HashSet};
use std::sync::{Arc, Mutex, OnceLock};

use nsh_core::prelude::*;
use zeo_library::config::library_store;
use zeo_types::config::TrackEntry;

use crate::ids;
use crate::library::{album_key, index};

/// Summary of a group (artist / album / genre).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct GroupJs {
    /// Group key (used for detail views and deep links).
    pub key: String,
    /// Display title (artist name / album title / genre).
    pub title: String,
    /// Subtitle (album artist for albums; empty otherwise).
    pub subtitle: String,
    /// Latest year among tracks in the group.
    pub year: Option<u32>,
    /// Number of albums.
    pub album_count: u32,
    /// Number of tracks.
    pub count: u32,
    /// Total duration in seconds.
    pub duration: f64,
    /// Path of the first track with artwork (used for cover lookup).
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

/// Column sort key (header click): `"title"` / `"album"` / `"format"` / `"size"` / `"duration"`.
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

/// Audio format of a file (uppercase extension); CUE virtual tracks (`album.cue#3`) return `"CUE"`.
pub(crate) fn audio_format(path: &str) -> String {
    std::path::Path::new(path)
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.split_once('#').map_or(e, |(ext, _)| ext))
        .map(|e| e.to_ascii_uppercase())
        .unwrap_or_default()
}

/// Totals for a batch of tracks.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct Totals {
    /// Number of tracks.
    pub count: u32,
    /// Total duration in seconds.
    pub duration: f64,
}

/// Track search result for the command palette.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct SearchHit {
    /// Track id.
    pub id: u32,
    /// Title (falls back to file name when missing).
    pub title: String,
    /// Artist.
    pub artist: String,
    /// Album.
    pub album: String,
    /// File name.
    pub file_name: String,
    /// Duration in seconds.
    pub duration: f64,
}

/// Library statistics shown in Settings -> Library.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct LibraryStats {
    /// Number of tracks.
    pub tracks: u32,
    /// Number of albums (deduplicated by album artist + album title).
    pub albums: u32,
    /// Number of artists (deduplicated by artist field).
    pub artists: u32,
    /// Total duration in seconds.
    pub duration: f64,
}

/// Home page statistics.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HomeStats {
    /// Seconds actually played this week.
    pub week_secs: f64,
    /// Tracks favorited this week.
    pub week_likes: f64,
    /// Consecutive listening days.
    pub streak: f64,
    /// Recently played tracks (up to 8, newest first; unplayed tracks ordered by added time at the end).
    pub recent: Vec<u32>,
    /// Newly added tracks (up to 10).
    pub new_added: Vec<u32>,
    /// Top artists (up to 8).
    pub hot_artists: Vec<HotArtist>,
}

/// An entry in the home page "Top Artists" list.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HotArtist {
    /// Artist name.
    pub name: String,
    /// Number of tracks in the library featuring this artist.
    pub count: u32,
    /// First track featuring this artist that has artwork (used as avatar).
    pub cover: Option<String>,
}

/// Splits `artist_plays` (raw artist tag, play count, last played timestamp) by
/// artist separators and merges entries: sums counts, takes latest timestamp,
/// and returns the top `n` names sorted by plays desc, last played desc, name asc.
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

/// Artist / album / genre grouping and home statistics.
#[module]
pub struct Browse;

#[module]
impl Browse {
    /// Returns all groups (`kind`: `"artists"` / `"albums"` / `"genres"`), sorted by title and subtitle.
    pub fn groups(kind: String) -> Vec<GroupJs> {
        groups_of(&kind).iter().map(|g| g.summary.clone()).collect()
    }

    /// Finds a group; for artists, falls back to splitting by artist separators (deep-linking to the first match).
    pub fn group(kind: String, key: String) -> Option<GroupJs> {
        Self::find(&kind, &key).map(|g| g.0)
    }

    /// Returns track ids in a group (ordered by album, disc number, track number).
    pub fn group_ids(kind: String, key: String) -> Vec<u32> {
        Self::find(&kind, &key).map(|g| g.1).unwrap_or_default()
    }

    /// Stably sorts track ids by column (`key`: `"title"` / `"album"` / `"format"` /
    /// `"size"` / `"duration"`; preserves original order on ties).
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

    /// Returns totals for a batch of tracks (skipping any not in the library).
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

    /// Randomly picks `n` tracks (Fisher-Yates shuffle, taking the first `n`).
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

    /// Returns track ids in a playlist (display order): manual playlists preserve
    /// insertion order and skip missing tracks; smart playlists evaluate rules
    /// against the library. Returns empty if the playlist does not exist.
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

    /// Selects tracks matching a smart playlist `Rule` JSON; returns empty if invalid.
    pub fn rule_ids(rule: String) -> Vec<u32> {
        let Ok(rule) = serde_json::from_str::<crate::rule::Rule>(&rule) else {
            return Vec::new();
        };
        let ix = index();
        let picked = rule.select(&ix.tracks, zeo_types::config::unix_now());
        ids::ids_of(picked.iter().map(|t| t.path.as_str()))
    }

    /// Returns the count of tracks currently matching a smart playlist rule (live count in editor dialog).
    pub fn rule_count(rule: String) -> u32 {
        Self::rule_ids(rule).len() as u32
    }

    /// Command palette track search: case-insensitive substring match against
    /// title / artist / album / file name, up to `limit` tracks.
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

    /// Command palette artist search: case-insensitive substring match, sorted by name, up to `limit`.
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

    /// Library statistics for Settings -> Library.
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

    /// Track counts per root directory (aligned with `roots`).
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

    /// Current local hour (0-23, used for greetings).
    pub fn local_hour() -> u32 {
        let now = zeo_types::config::unix_now();
        zeo_types::config::local_hour(now, zeo_types::config::local_offset_seconds())
    }

    /// Stats generation counter: increments whenever the engine records a play or
    /// the added table reconciles (used by the home page to refresh).
    pub fn stats_generation() -> f64 {
        (zeo_engine::Player::global().plays_generation() + zeo_db::added_generation()) as f64
    }

    /// Home page statistics (queried in the background).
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
