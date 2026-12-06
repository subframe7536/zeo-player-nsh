//! 歌单存储（原 `playlists.json`）：歌单与手动歌单的曲目。歌单的逻辑（「我喜欢」
//! 置顶、去重、草稿、规则编辑）在上层；智能歌单的规则在这里只是 JSON 原文。
//! 每次写入 [`playlists_version`] +1，界面据此重读。

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use rusqlite::{Connection, OptionalExtension, params};

use crate::conn::with;

/// 一个歌单（存储形态）。
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlaylistRow {
    pub id: u64,
    pub name: String,
    /// 智能歌单（否则手动）。
    pub smart: bool,
    /// 固定的「我喜欢」歌单。
    pub favorite: bool,
    /// 智能歌单的规则（JSON 原文）。
    pub rule: Option<String>,
    /// 手动歌单的曲目路径（按加入顺序）。
    pub tracks: Vec<String>,
}

static VERSION: AtomicU64 = AtomicU64::new(0);

fn bump() {
    VERSION.fetch_add(1, Ordering::AcqRel);
}

/// 歌单存储的版本：任何写入都 +1。
pub fn playlists_version() -> u64 {
    VERSION.load(Ordering::Acquire)
}

pub(crate) fn load(conn: &Connection) -> rusqlite::Result<Vec<PlaylistRow>> {
    let mut lists: Vec<PlaylistRow> = conn
        .prepare("SELECT id, name, kind, favorite, rule FROM playlists ORDER BY position, id")?
        .query_map([], |r| {
            Ok(PlaylistRow {
                id: r.get::<_, i64>(0)? as u64,
                name: r.get(1)?,
                smart: r.get::<_, String>(2)? == "smart",
                favorite: r.get::<_, i64>(3)? != 0,
                rule: r.get(4)?,
                tracks: Vec::new(),
            })
        })?
        .collect::<Result<_, _>>()?;
    let mut stmt =
        conn.prepare("SELECT path FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position")?;
    for list in lists.iter_mut().filter(|l| !l.smart) {
        list.tracks = stmt
            .query_map([list.id as i64], |r| r.get::<_, String>(0))?
            .collect::<Result<_, _>>()?;
    }
    Ok(lists)
}

/// 全部歌单（侧栏顺序）。
pub fn playlists() -> Vec<PlaylistRow> {
    with("读取歌单", |conn| load(conn)).unwrap_or_default()
}

fn write_tracks(conn: &Connection, id: u64, tracks: &[String]) -> rusqlite::Result<()> {
    conn.execute(
        "DELETE FROM playlist_tracks WHERE playlist_id = ?1",
        [id as i64],
    )?;
    let mut stmt = conn
        .prepare("INSERT INTO playlist_tracks (playlist_id, position, path) VALUES (?1, ?2, ?3)")?;
    for (i, path) in tracks.iter().enumerate() {
        stmt.execute(params![id as i64, i as i64, path])?;
    }
    Ok(())
}

pub(crate) fn replace_in(conn: &mut Connection, lists: &[PlaylistRow]) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    tx.execute("DELETE FROM playlist_tracks", [])?;
    tx.execute("DELETE FROM playlists", [])?;
    for (pos, list) in lists.iter().enumerate() {
        tx.execute(
            "INSERT INTO playlists (id, name, kind, favorite, position, rule) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![
                list.id as i64,
                list.name,
                if list.smart { "smart" } else { "manual" },
                list.favorite as i64,
                pos as i64,
                list.rule
            ],
        )?;
        if !list.smart {
            write_tracks(&tx, list.id, &list.tracks)?;
        }
    }
    tx.commit()
}

/// 整体替换全部歌单（顺序即侧栏顺序）。
pub fn replace_playlists(lists: &[PlaylistRow]) {
    with("保存歌单", |conn| replace_in(conn, lists));
    bump();
}

/// 新建歌单，排在最后；返回 id（比现有的都大）。
pub fn create_playlist(name: &str, smart: bool, rule: Option<&str>, tracks: &[String]) -> u64 {
    let id = with("新建歌单", |conn| {
        let tx = conn.transaction()?;
        let (max_id, max_pos): (i64, i64) = tx.query_row(
            "SELECT COALESCE(MAX(id), 0), COALESCE(MAX(position), -1) FROM playlists",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )?;
        let id = (max_id + 1) as u64;
        tx.execute(
            "INSERT INTO playlists (id, name, kind, favorite, position, rule) VALUES (?1, ?2, ?3, 0, ?4, ?5)",
            params![id as i64, name, if smart { "smart" } else { "manual" }, max_pos + 1, rule],
        )?;
        if !smart {
            write_tracks(&tx, id, &dedup(tracks))?;
        }
        tx.commit()?;
        Ok(id)
    })
    .unwrap_or(0);
    bump();
    id
}

/// 改名。
pub fn rename_playlist(id: u64, name: &str) {
    with("歌单改名", |conn| {
        conn.execute(
            "UPDATE playlists SET name = ?2 WHERE id = ?1",
            params![id as i64, name],
        )
    });
    bump();
}

/// 改智能歌单的规则（JSON 原文）。
pub fn set_playlist_rule(id: u64, rule: &str) {
    with("修改歌单规则", |conn| {
        conn.execute(
            "UPDATE playlists SET rule = ?2 WHERE id = ?1 AND kind = 'smart'",
            params![id as i64, rule],
        )
    });
    bump();
}

/// 删除歌单（连同曲目）。
pub fn delete_playlist(id: u64) {
    with("删除歌单", |conn| {
        let tx = conn.transaction()?;
        tx.execute(
            "DELETE FROM playlist_tracks WHERE playlist_id = ?1",
            [id as i64],
        )?;
        tx.execute("DELETE FROM playlists WHERE id = ?1", [id as i64])?;
        tx.commit()
    });
    bump();
}

/// 按 `ids` 的顺序重排（没列出的排在后面，保持原相对顺序）。
pub fn reorder_playlists(ids: &[u64]) {
    with("歌单排序", |conn| {
        let tx = conn.transaction()?;
        let all: Vec<i64> = tx
            .prepare("SELECT id FROM playlists ORDER BY position, id")?
            .query_map([], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        let mut order: Vec<i64> = ids
            .iter()
            .map(|&i| i as i64)
            .filter(|i| all.contains(i))
            .collect();
        order.extend(
            all.iter()
                .filter(|i| !order.contains(i))
                .copied()
                .collect::<Vec<_>>(),
        );
        for (pos, id) in order.iter().enumerate() {
            tx.execute(
                "UPDATE playlists SET position = ?2 WHERE id = ?1",
                params![id, pos as i64],
            )?;
        }
        tx.commit()
    });
    bump();
}

fn tracks_of(conn: &Connection, id: u64) -> rusqlite::Result<Vec<String>> {
    conn.prepare("SELECT path FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position")?
        .query_map([id as i64], |r| r.get::<_, String>(0))?
        .collect()
}

fn is_manual(conn: &Connection, id: u64) -> rusqlite::Result<bool> {
    Ok(conn
        .query_row(
            "SELECT kind FROM playlists WHERE id = ?1",
            [id as i64],
            |r| r.get::<_, String>(0),
        )
        .optional()?
        .is_some_and(|k| k == "manual"))
}

fn update_tracks(id: u64, what: &str, f: impl FnOnce(&mut Vec<String>)) {
    with(what, |conn| {
        let tx = conn.transaction()?;
        if is_manual(&tx, id)? {
            let mut tracks = tracks_of(&tx, id)?;
            f(&mut tracks);
            write_tracks(&tx, id, &tracks)?;
        }
        tx.commit()
    });
    bump();
}

/// 把曲目加到手动歌单末尾（已在里面的不重复加）。
pub fn add_playlist_tracks(id: u64, paths: &[String]) {
    update_tracks(id, "歌单加曲目", |tracks| {
        for p in paths {
            if !tracks.contains(p) {
                tracks.push(p.clone());
            }
        }
    });
}

/// 把曲目放到手动歌单最前面（已在里面的先移除）。
pub fn insert_playlist_track_front(id: u64, path: &str) {
    update_tracks(id, "歌单加曲目", |tracks| {
        tracks.retain(|p| p != path);
        tracks.insert(0, path.to_owned());
    });
}

/// 从手动歌单里移除这些曲目。
pub fn remove_playlist_tracks(id: u64, paths: &[String]) {
    update_tracks(id, "歌单移除曲目", |tracks| {
        tracks.retain(|p| !paths.contains(p));
    });
}

/// 整体替换一个手动歌单的曲目（顺序即显示顺序）。
pub fn set_playlist_tracks(id: u64, paths: &[String]) {
    update_tracks(id, "修改歌单曲目", |tracks| *tracks = dedup(paths));
}

/// `src` 移 / 改名到 `dest`：手动歌单里等于它或以 `src` + 分隔符为前缀的路径
/// 换成新前缀，曲目留在歌单里。
pub fn playlists_move_path(src: &str, dest: &str) {
    let sep = std::path::MAIN_SEPARATOR;
    let (src, dest) = (src.trim_end_matches(sep), dest.trim_end_matches(sep));
    if src == dest {
        return;
    }
    let under = format!("{src}{sep}");
    with("歌单路径改名", |conn| {
        let tx = conn.transaction()?;
        let rows: Vec<(i64, i64, String)> = tx
            .prepare("SELECT playlist_id, position, path FROM playlist_tracks")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
            .collect::<Result<_, _>>()?;
        for (id, pos, path) in rows {
            let next = if path == src {
                dest.to_owned()
            } else if let Some(rest) = path.strip_prefix(&under) {
                format!("{dest}{sep}{rest}")
            } else {
                continue;
            };
            tx.execute(
                "UPDATE playlist_tracks SET path = ?3 WHERE playlist_id = ?1 AND position = ?2",
                params![id, pos, next],
            )?;
        }
        tx.commit()
    });
    bump();
}

fn remove_where(what: &str, gone: impl Fn(&str) -> bool) {
    with(what, |conn| {
        let tx = conn.transaction()?;
        let ids: Vec<i64> = tx
            .prepare("SELECT id FROM playlists WHERE kind = 'manual'")?
            .query_map([], |r| r.get(0))?
            .collect::<Result<_, _>>()?;
        for id in ids {
            let tracks = tracks_of(&tx, id as u64)?;
            if tracks.iter().any(|p| gone(p)) {
                let kept: Vec<String> = tracks.into_iter().filter(|p| !gone(p)).collect();
                write_tracks(&tx, id as u64, &kept)?;
            }
        }
        tx.commit()
    });
    bump();
}

/// 删掉 `path` 下（含自身）的手动歌单条目（文件夹已删 / 记录被清）。
pub fn playlists_remove_under(path: &str) {
    let sep = std::path::MAIN_SEPARATOR;
    let trimmed = path.trim_end_matches(sep).to_owned();
    let under = format!("{trimmed}{sep}");
    remove_where("歌单移除目录", move |p| {
        p == trimmed || p.starts_with(&under)
    });
}

/// 从全部手动歌单里删掉这些路径。
pub fn playlists_remove_paths(paths: &[String]) {
    let set: std::collections::HashSet<&str> = paths.iter().map(String::as_str).collect();
    remove_where("歌单移除曲目", |p| set.contains(p));
}

fn dedup(paths: &[String]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    paths
        .iter()
        .filter(|p| seen.insert(p.as_str()))
        .cloned()
        .collect()
}

/// 老版本的 `playlists.json` 解析成存储形态；坏文件为 `None`。
pub(crate) fn parse_json(bytes: &[u8]) -> Option<Vec<PlaylistRow>> {
    let value: serde_json::Value = serde_json::from_slice(bytes).ok()?;
    let lists = value.get("playlists")?.as_array()?;
    let mut out = Vec::with_capacity(lists.len());
    for p in lists {
        let smart = match p.get("kind")?.as_str()? {
            "smart" => true,
            "manual" => false,
            _ => return None,
        };
        out.push(PlaylistRow {
            id: p.get("id")?.as_u64()?,
            name: p.get("name")?.as_str()?.to_owned(),
            smart,
            favorite: p.get("favorite").and_then(|f| f.as_bool()).unwrap_or(false),
            rule: if smart {
                Some(serde_json::to_string(p.get("rule")?).ok()?)
            } else {
                None
            },
            tracks: if smart {
                Vec::new()
            } else {
                p.get("tracks")?
                    .as_array()?
                    .iter()
                    .map(|t| t.as_str().map(str::to_owned))
                    .collect::<Option<_>>()?
            },
        });
    }
    Some(out)
}

/// 一次性迁移：歌单表还是空的、老的 `playlists.json` 在时导进来（一个事务），
/// 成功后把文件改名成 `playlists.json.bak`。坏文件不导、原样留着。重复调用无事。
pub(crate) fn import_json_once(conn: &Connection, file: &Path) -> bool {
    let empty = conn
        .query_row("SELECT COUNT(*) FROM playlists", [], |r| r.get::<_, i64>(0))
        .map(|n| n == 0)
        .unwrap_or(false);
    if !empty {
        return false;
    }
    let Ok(bytes) = std::fs::read(file) else {
        return false;
    };
    let Some(lists) = parse_json(&bytes) else {
        eprintln!("zeo-player: playlists.json 解析失败，未导入");
        return false;
    };
    // `replace_in` 要 `&mut`：迁移只在打开时跑一次，克隆一个同库连接不划算，
    // 直接用事务语句。
    let result = (|| -> rusqlite::Result<()> {
        conn.execute_batch("BEGIN")?;
        for (pos, list) in lists.iter().enumerate() {
            conn.execute(
                "INSERT INTO playlists (id, name, kind, favorite, position, rule) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    list.id as i64,
                    list.name,
                    if list.smart { "smart" } else { "manual" },
                    list.favorite as i64,
                    pos as i64,
                    list.rule
                ],
            )?;
            if !list.smart {
                write_tracks(conn, list.id, &list.tracks)?;
            }
        }
        conn.execute_batch("COMMIT")
    })();
    match result {
        Ok(()) => {
            let _ = std::fs::rename(file, file.with_extension("json.bak"));
            bump();
            true
        }
        Err(err) => {
            let _ = conn.execute_batch("ROLLBACK");
            eprintln!("zeo-player: 歌单导入失败: {err}");
            false
        }
    }
}
