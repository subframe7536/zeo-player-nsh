//! Playlist storage (replacing `playlists.json`): playlists and manual playlist tracks.
//! Playlist logic ("Favorites" pinned, deduplication, drafts, rule editing) lives in the
//! upper layer; smart playlist rules are stored here as raw JSON.
//! Every write increments [`playlists_version`] by 1 so the UI can reload.

use std::path::Path;
use std::sync::atomic::{AtomicU64, Ordering};

use rusqlite::{Connection, OptionalExtension, params};

use crate::conn::with;

/// A playlist (storage representation).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlaylistRow {
    pub id: u64,
    pub name: String,
    /// Smart playlist (otherwise manual).
    pub smart: bool,
    /// Pinned "Favorites" playlist.
    pub favorite: bool,
    /// Smart playlist rule (raw JSON).
    pub rule: Option<String>,
    /// Manual playlist track paths (in insertion order).
    pub tracks: Vec<String>,
}

static VERSION: AtomicU64 = AtomicU64::new(0);

fn bump() {
    VERSION.fetch_add(1, Ordering::AcqRel);
}

/// Playlist storage version: incremented by 1 on every write.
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

/// All playlists (in sidebar order).
pub fn playlists() -> Vec<PlaylistRow> {
    with("load playlists", |conn| load(conn)).unwrap_or_default()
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

/// Replace all playlists (order is sidebar order).
pub fn replace_playlists(lists: &[PlaylistRow]) {
    with("save playlists", |conn| replace_in(conn, lists));
    bump();
}

/// Create a new playlist at the end; returns its id (greater than all existing ones).
pub fn create_playlist(name: &str, smart: bool, rule: Option<&str>, tracks: &[String]) -> u64 {
    let id = with("create playlist", |conn| {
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

/// Rename a playlist.
pub fn rename_playlist(id: u64, name: &str) {
    with("rename playlist", |conn| {
        conn.execute(
            "UPDATE playlists SET name = ?2 WHERE id = ?1",
            params![id as i64, name],
        )
    });
    bump();
}

/// Update a smart playlist's rule (raw JSON).
pub fn set_playlist_rule(id: u64, rule: &str) {
    with("update playlist rule", |conn| {
        conn.execute(
            "UPDATE playlists SET rule = ?2 WHERE id = ?1 AND kind = 'smart'",
            params![id as i64, rule],
        )
    });
    bump();
}

/// Delete a playlist (along with its tracks).
pub fn delete_playlist(id: u64) {
    with("delete playlist", |conn| {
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

/// Reorder playlists by `ids` (unlisted ones follow in their original relative order).
pub fn reorder_playlists(ids: &[u64]) {
    with("reorder playlists", |conn| {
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

/// Append tracks to the end of a manual playlist (skipping duplicates already present).
pub fn add_playlist_tracks(id: u64, paths: &[String]) {
    update_tracks(id, "add playlist tracks", |tracks| {
        for p in paths {
            if !tracks.contains(p) {
                tracks.push(p.clone());
            }
        }
    });
}

/// Insert a track at the front of a manual playlist (removing any existing occurrence first).
pub fn insert_playlist_track_front(id: u64, path: &str) {
    update_tracks(id, "insert playlist track at front", |tracks| {
        tracks.retain(|p| p != path);
        tracks.insert(0, path.to_owned());
    });
}

/// Remove tracks from a manual playlist.
pub fn remove_playlist_tracks(id: u64, paths: &[String]) {
    update_tracks(id, "remove playlist tracks", |tracks| {
        tracks.retain(|p| !paths.contains(p));
    });
}

/// Replace all tracks in a manual playlist (order is display order).
pub fn set_playlist_tracks(id: u64, paths: &[String]) {
    update_tracks(id, "set playlist tracks", |tracks| *tracks = dedup(paths));
}

/// `src` moved/renamed to `dest`: rewrite manual playlist paths equal to `src`
/// or prefixed with `src` + separator to the new prefix, keeping tracks in playlists.
pub fn playlists_move_path(src: &str, dest: &str) {
    let sep = std::path::MAIN_SEPARATOR;
    let (src, dest) = (src.trim_end_matches(sep), dest.trim_end_matches(sep));
    if src == dest {
        return;
    }
    let under = format!("{src}{sep}");
    with("rename playlist path", |conn| {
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

/// Remove manual playlist entries under `path` (inclusive; folder deleted / records cleared).
pub fn playlists_remove_under(path: &str) {
    let sep = std::path::MAIN_SEPARATOR;
    let trimmed = path.trim_end_matches(sep).to_owned();
    let under = format!("{trimmed}{sep}");
    remove_where("remove playlist folder", move |p| {
        p == trimmed || p.starts_with(&under)
    });
}

/// Remove these paths from all manual playlists.
pub fn playlists_remove_paths(paths: &[String]) {
    let set: std::collections::HashSet<&str> = paths.iter().map(String::as_str).collect();
    remove_where("remove playlist tracks", |p| set.contains(p));
}

fn dedup(paths: &[String]) -> Vec<String> {
    let mut seen = std::collections::HashSet::new();
    paths
        .iter()
        .filter(|p| seen.insert(p.as_str()))
        .cloned()
        .collect()
}

/// Parse legacy `playlists.json` into storage rows; returns `None` if corrupt.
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

/// One-time migration: if the playlists table is empty and legacy `playlists.json` exists,
/// import it in one transaction and rename the file to `playlists.json.bak` on success.
/// Corrupt files are left untouched and not imported. Idempotent across repeated calls.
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
        eprintln!("zeo-player: failed to parse playlists.json, skipping import");
        return false;
    };
    // `replace_in` requires `&mut`; migration runs once at open, so opening a second handle
    // is not worthwhile — run transaction statements directly.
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
            eprintln!("zeo-player: failed to import playlists: {err}");
            false
        }
    }
}
