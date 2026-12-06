//! 歌单存储面向 TSX 的接口（SQLite，`zeo_db` 的歌单表）。歌单的逻辑——「我
//! 喜欢」置顶、去重、草稿、规则编辑——在 TS（`src/playlists`、`src/store`）。

use std::time::Duration;

use nsh_core::element::create_root;
use nsh_core::prelude::*;

/// 一个歌单（存储形态）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PlaylistJs {
    /// 歌单 id。
    pub id: u32,
    /// 名称。
    pub name: String,
    /// `"manual"` / `"smart"`。
    pub kind: String,
    /// 固定的「我喜欢」歌单。
    pub favorite: bool,
    /// 智能歌单的规则（`Rule` 的 JSON；手动歌单为 `null`）。
    pub rule: Option<String>,
    /// 手动歌单的曲目路径（按加入顺序）。
    pub tracks: Vec<String>,
}

fn js(row: zeo_db::PlaylistRow) -> PlaylistJs {
    PlaylistJs {
        id: row.id as u32,
        name: row.name,
        kind: if row.smart { "smart" } else { "manual" }.to_owned(),
        favorite: row.favorite,
        rule: row.rule,
        tracks: row.tracks,
    }
}

fn row(p: PlaylistJs) -> zeo_db::PlaylistRow {
    zeo_db::PlaylistRow {
        id: p.id as u64,
        name: p.name,
        smart: p.kind == "smart",
        favorite: p.favorite,
        rule: p.rule,
        tracks: p.tracks,
    }
}

#[derive(Clone, Copy, Default)]
struct Slot(Option<Signal<f64>>);

fn version_signal() -> Signal<f64> {
    let slot = global::<Slot>();
    if let Some(s) = slot.with_untracked(|s| s.0) {
        return s;
    }
    let (_owner, s) = create_root(|| {
        let s = signal(zeo_db::playlists_version() as f64);
        spawn(async move {
            loop {
                timer(Duration::from_millis(120)).await;
                s.set(zeo_db::playlists_version() as f64);
            }
        });
        s
    });
    slot.set(Slot(Some(s)));
    s
}

fn favorites_id() -> Option<u64> {
    zeo_db::playlists()
        .into_iter()
        .find(|p| p.favorite && !p.smart)
        .map(|p| p.id)
}

/// 歌单存储。
#[module]
pub struct Playlists;

#[module]
impl Playlists {
    /// 全部歌单（侧栏顺序）。
    pub fn all() -> Vec<PlaylistJs> {
        zeo_db::playlists().into_iter().map(js).collect()
    }

    /// 存储版本：任何写入（本界面、别的实例）都会变；变了就重读 `all()`。
    pub fn version(_cx: &mut ModuleCx) -> Signal<f64> {
        version_signal()
    }

    /// 存储版本的当前值（同步读）。
    pub fn version_now() -> f64 {
        zeo_db::playlists_version() as f64
    }

    /// 整体替换全部歌单（顺序即侧栏顺序；补建「我喜欢」、批量改动时用）。
    pub fn replace_all(lists: Vec<PlaylistJs>) {
        zeo_db::replace_playlists(&lists.into_iter().map(row).collect::<Vec<_>>());
    }

    /// 新建歌单（排在最后）；`kind` 为 `"smart"` 时用 `rule`（JSON），否则用
    /// `tracks`（去重）。返回新 id。
    pub fn create(name: String, kind: String, rule: Option<String>, tracks: Vec<String>) -> u32 {
        zeo_db::create_playlist(&name, kind == "smart", rule.as_deref(), &tracks) as u32
    }

    /// 改名。
    pub fn rename(id: u32, name: String) {
        zeo_db::rename_playlist(id as u64, &name);
    }

    /// 改智能歌单的规则（JSON）。
    pub fn set_rule(id: u32, rule: String) {
        zeo_db::set_playlist_rule(id as u64, &rule);
    }

    /// 删除歌单。
    pub fn delete(id: u32) {
        zeo_db::delete_playlist(id as u64);
    }

    /// 按 `ids` 的顺序重排。
    pub fn reorder(ids: Vec<u32>) {
        zeo_db::reorder_playlists(&ids.into_iter().map(u64::from).collect::<Vec<_>>());
    }

    /// 把曲目加到手动歌单末尾（已在里面的不重复加）；加进「我喜欢」的同时记收藏时间。
    pub fn add_tracks(id: u32, paths: Vec<String>) {
        let favorite = favorites_id() == Some(id as u64);
        let before: std::collections::HashSet<String> = if favorite {
            Self::favorites().into_iter().collect()
        } else {
            Default::default()
        };
        zeo_db::add_playlist_tracks(id as u64, &paths);
        if favorite {
            let now = zeo_types::config::unix_now();
            let added: Vec<String> = paths.into_iter().filter(|p| !before.contains(p)).collect();
            zeo_db::later(move || {
                for p in &added {
                    zeo_db::record_like(p, now);
                }
            });
        }
    }

    /// 从手动歌单里移除这些曲目；从「我喜欢」移除的同时清收藏记录。
    pub fn remove_tracks(id: u32, paths: Vec<String>) {
        let favorite = favorites_id() == Some(id as u64);
        zeo_db::remove_playlist_tracks(id as u64, &paths);
        if favorite {
            zeo_db::later(move || {
                for p in &paths {
                    zeo_db::remove_like(p);
                }
            });
        }
    }

    /// 喜欢 / 取消喜欢：加到「我喜欢」最前面，或从中移除（同步收藏记录）。返回
    /// 之后是否喜欢。
    pub fn toggle_like(path: String) -> bool {
        let Some(id) = favorites_id() else {
            return false;
        };
        let liked = Self::favorites().contains(&path);
        if liked {
            zeo_db::remove_playlist_tracks(id, std::slice::from_ref(&path));
            zeo_db::later(move || zeo_db::remove_like(&path));
        } else {
            zeo_db::insert_playlist_track_front(id, &path);
            let now = zeo_types::config::unix_now();
            zeo_db::later(move || zeo_db::record_like(&path, now));
        }
        !liked
    }

    /// 「我喜欢」的曲目路径（按歌单顺序）。
    pub fn favorites() -> Vec<String> {
        zeo_db::playlists()
            .into_iter()
            .find(|p| p.favorite && !p.smart)
            .map(|p| p.tracks)
            .unwrap_or_default()
    }
}
