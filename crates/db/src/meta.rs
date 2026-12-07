use std::collections::HashSet;
use std::sync::Arc;

use rusqlite::{Connection, OptionalExtension, params};

use zeo_types::meta::{CacheEntry, MetaInfo};

use crate::conn::{COLUMNS, json, list, with};

// --- Track metadata ----------------------------------------------------------

/// Load all metadata (once at startup, and for full backfill of `entries` after hide-discard).
pub fn load_meta() -> Vec<(String, CacheEntry)> {
    with("load metadata", |conn| load_meta_from(conn)).unwrap_or_default()
}

pub(crate) fn meta_row(r: &rusqlite::Row) -> rusqlite::Result<(String, CacheEntry)> {
    let meta = MetaInfo {
        title: r.get(4)?,
        artist: r.get(5)?,
        album: r.get(6)?,
        album_artist: r.get(7)?,
        duration: r.get(8)?,
        has_art: r.get(9)?,
        bit_rate: r.get(10)?,
        bit_depth: r.get(11)?,
        sample_rate: r.get(12)?,
        channels: r.get(13)?,
        codec: r.get(14)?,
        quality: r.get(15)?,
        genres: list(r.get(16)?),
        year: r.get(17)?,
        track: r.get(18)?,
        track_total: r.get(19)?,
        disk: r.get(20)?,
        disk_total: r.get(21)?,
        album_artists: list(r.get(22)?),
        composers: list(r.get(23)?),
        art_hue: match (r.get::<_, Option<f64>>(24)?, r.get::<_, Option<f64>>(25)?) {
            (Some(h), Some(s)) => Some((h as f32, s as f32)),
            _ => None,
        },
        replaygain: zeo_types::meta::ReplayGain {
            track_gain: r.get::<_, Option<f64>>(26)?.map(|v| v as f32),
            track_peak: r.get::<_, Option<f64>>(27)?.map(|v| v as f32),
            album_gain: r.get::<_, Option<f64>>(28)?.map(|v| v as f32),
            album_peak: r.get::<_, Option<f64>>(29)?.map(|v| v as f32),
        },
        conductor: r.get(30)?,
        lyricist: r.get(31)?,
        publisher: r.get(32)?,
        copyright: r.get(33)?,
        comment: r.get(34)?,
        rating: r.get(35)?,
        lyrics: r.get(36)?,
    };
    let entry = CacheEntry {
        stamp: r.get::<_, i64>(1)? as u64,
        size: r.get::<_, i64>(2)? as u64,
        modified: r.get::<_, i64>(3)? as u64,
        value: Arc::new(meta),
    };
    Ok((r.get::<_, String>(0)?, entry))
}

pub(crate) fn load_meta_from(conn: &Connection) -> rusqlite::Result<Vec<(String, CacheEntry)>> {
    let mut stmt = conn.prepare(&format!("SELECT {COLUMNS} FROM tracks"))?;
    let rows = stmt.query_map([], meta_row)?;
    rows.collect()
}

/// Single metadata row (on-demand backfill of `entry` after in-memory cache was discarded on hide):
/// returns `None` if absent or on error, so the caller falls back to reading tags live.
pub fn load_meta_row(path: &str) -> Option<CacheEntry> {
    with("load metadata row", |conn| {
        conn.query_row(
            &format!("SELECT {COLUMNS} FROM tracks WHERE path = ?1"),
            [path],
            meta_row,
        )
        .optional()
    })
    .flatten()
    .map(|(_, e)| e)
}

/// Stored dominant cover color (`art_hue` queried from DB after in-memory entry was discarded on hide).
pub fn meta_hue(path: &str) -> Option<(f32, f32)> {
    with("read cover hue", |conn| {
        conn.query_row(
            "SELECT art_hue, art_sat FROM tracks WHERE path = ?1",
            [path],
            |r| Ok((r.get::<_, Option<f64>>(0)?, r.get::<_, Option<f64>>(1)?)),
        )
        .optional()
    })
    .flatten()
    .and_then(|(h, s)| h.zip(s))
    .map(|(h, s)| (h as f32, s as f32))
}

/// Write only the dominant cover color (writes directly to DB when in-memory entry was discarded
/// and `set_art_hue` has nowhere to land): `WHERE stamp` ensures it is still the same file
/// (same fingerprint check semantics as `set_art_hue`); missing rows or stale stamps are silently ignored.
pub fn set_meta_hue(path: &str, stamp: u64, hue: Option<(f32, f32)>) {
    let (h, s) = hue.map_or((None, None), |(h, s)| (Some(h as f64), Some(s as f64)));
    with("write cover hue", |conn| {
        conn.execute(
            "UPDATE tracks SET art_hue = ?2, art_sat = ?3 WHERE path = ?1 AND stamp = ?4",
            params![path, h, s, stamp as i64],
        )
        .map(|_| ())
    });
}

/// Upsert rows (overwriting by path) in a single transaction.
pub fn save_meta(rows: &[(String, CacheEntry)]) {
    if rows.is_empty() {
        return;
    }
    with("save metadata", |conn| save_meta_to(conn, rows));
}

pub(crate) fn save_meta_to(
    conn: &mut Connection,
    rows: &[(String, CacheEntry)],
) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    {
        let mut stmt = tx.prepare_cached(&format!(
            "INSERT OR REPLACE INTO tracks ({COLUMNS}) VALUES \
             (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20, ?21, ?22, ?23, ?24, ?25, ?26, ?27, ?28, ?29, ?30, ?31, ?32, ?33, ?34, ?35, ?36, ?37)"
        ))?;
        for (path, entry) in rows {
            let m = &entry.value;
            stmt.execute(params![
                path,
                entry.stamp as i64,
                entry.size as i64,
                entry.modified as i64,
                m.title,
                m.artist,
                m.album,
                m.album_artist,
                m.duration,
                m.has_art,
                m.bit_rate,
                m.bit_depth,
                m.sample_rate,
                m.channels,
                m.codec,
                m.quality,
                json(&m.genres),
                m.year,
                m.track,
                m.track_total,
                m.disk,
                m.disk_total,
                json(&m.album_artists),
                json(&m.composers),
                m.art_hue.map(|(h, _)| h as f64),
                m.art_hue.map(|(_, s)| s as f64),
                m.replaygain.track_gain,
                m.replaygain.track_peak,
                m.replaygain.album_gain,
                m.replaygain.album_peak,
                m.conductor,
                m.lyricist,
                m.publisher,
                m.copyright,
                m.comment,
                m.rating,
                m.lyrics,
            ])?;
        }
    }
    tx.commit()
}

/// Keep only paths present in `keep` (prune deleted files after scan).
pub fn retain_meta(keep: &HashSet<String>) {
    with("prune metadata", |conn| {
        let tx = conn.transaction()?;
        let gone: Vec<String> = {
            let mut stmt = tx.prepare("SELECT path FROM tracks")?;
            let paths = stmt.query_map([], |r| r.get::<_, String>(0))?;
            paths
                .filter_map(Result::ok)
                .filter(|p| !keep.contains(p))
                .collect()
        };
        {
            let mut delete = tx.prepare("DELETE FROM tracks WHERE path = ?1")?;
            for path in &gone {
                delete.execute([path])?;
            }
        }
        {
            // "Recently Added" follows the track: once the file is gone, drop its added timestamp
            // (re-adding it later counts as newly added).
            let mut delete = tx.prepare("DELETE FROM added WHERE path = ?1")?;
            for path in &gone {
                delete.execute([path])?;
            }
        }
        tx.commit()
    });
}

pub(crate) fn remove_meta_on(conn: &Connection, path: &str) -> rusqlite::Result<()> {
    conn.execute("DELETE FROM tracks WHERE path = ?1", [path])?;
    conn.execute("DELETE FROM lyrics_offsets WHERE path = ?1", [path])?;
    conn.execute("DELETE FROM waveforms WHERE path = ?1", [path])?;
    conn.execute("DELETE FROM added WHERE path = ?1", [path])?;
    let removed_snaps = conn.execute("DELETE FROM tag_snapshots WHERE path = ?1", [path])?;
    if removed_snaps > 0 {
        conn.execute(
            "DELETE FROM tag_batches WHERE id NOT IN (SELECT DISTINCT batch FROM tag_snapshots)",
            [],
        )?;
    }
    Ok(())
}

pub(crate) fn remove_meta_under_on(conn: &Connection, path: &str) -> rusqlite::Result<()> {
    let sep = std::path::MAIN_SEPARATOR;
    let next_sep = char::from_u32(sep as u32 + 1).expect("valid next separator char");
    let trimmed = path.trim_end_matches(sep);
    let lower = format!("{trimmed}{sep}");
    let upper = format!("{trimmed}{next_sep}");
    let mut removed_snaps = 0;
    for table in [
        "tracks",
        "lyrics_offsets",
        "waveforms",
        "added",
        "tag_snapshots",
    ] {
        let n = conn.execute(
            &format!("DELETE FROM {table} WHERE path = ?1 OR (path >= ?2 AND path < ?3)"),
            params![trimmed, lower, upper],
        )?;
        if table == "tag_snapshots" {
            removed_snaps = n;
        }
    }
    if removed_snaps > 0 {
        conn.execute(
            "DELETE FROM tag_batches WHERE id NOT IN (SELECT DISTINCT batch FROM tag_snapshots)",
            [],
        )?;
    }
    Ok(())
}

/// Delete metadata row for `path` (UI "Delete Record").
pub fn remove_meta(path: &str) {
    with("remove metadata", |conn| {
        let tx = conn.transaction()?;
        remove_meta_on(&tx, path)?;
        tx.commit()
    });
}

/// Batch-delete metadata rows for multiple paths (merged into a single transaction).
pub fn remove_meta_batch(paths: &[String]) {
    if paths.is_empty() {
        return;
    }
    with("batch remove metadata", |conn| {
        let tx = conn.transaction()?;
        let mut removed_snaps = 0usize;
        {
            let mut del_tracks = tx.prepare_cached("DELETE FROM tracks WHERE path = ?1")?;
            let mut del_lyrics = tx.prepare_cached("DELETE FROM lyrics_offsets WHERE path = ?1")?;
            let mut del_wave = tx.prepare_cached("DELETE FROM waveforms WHERE path = ?1")?;
            let mut del_added = tx.prepare_cached("DELETE FROM added WHERE path = ?1")?;
            let mut del_snaps = tx.prepare_cached("DELETE FROM tag_snapshots WHERE path = ?1")?;
            for path in paths {
                del_tracks.execute([path])?;
                del_lyrics.execute([path])?;
                del_wave.execute([path])?;
                del_added.execute([path])?;
                removed_snaps += del_snaps.execute([path])?;
            }
        }
        if removed_snaps > 0 {
            tx.execute(
                "DELETE FROM tag_batches WHERE id NOT IN (SELECT DISTINCT batch FROM tag_snapshots)",
                [],
            )?;
        }
        tx.commit()
    });
}

/// Delete metadata rows under `path` (inclusive; folder delete / root removal).
pub fn remove_meta_under(path: &str) {
    with("remove metadata", |conn| {
        let tx = conn.transaction()?;
        remove_meta_under_on(&tx, path)?;
        tx.commit()
    });
}

/// Update only the two dominant cover color columns (avoids 37-column full-row INSERT OR REPLACE).
pub fn update_art_hue_batch(rows: &[(String, u64, f32, f32)]) {
    if rows.is_empty() {
        return;
    }
    with("update cover hue", |conn| {
        let tx = conn.transaction()?;
        {
            let mut stmt = tx.prepare_cached(
                "UPDATE tracks SET art_hue = ?2, art_sat = ?3 WHERE path = ?1 AND stamp = ?4",
            )?;
            for (path, stamp, hue, sat) in rows {
                stmt.execute(params![path, *hue as f64, *sat as f64, *stamp as i64])?;
            }
        }
        tx.commit()
    });
}

pub(crate) fn move_meta_on(
    conn: &Connection,
    rows: &[(String, String, u64, u64)],
) -> rusqlite::Result<()> {
    {
        let mut stmt = conn.prepare_cached(
            "UPDATE tracks SET path = ?1, stamp = ?2, modified = ?3 WHERE path = ?4",
        )?;
        for (old, new, stamp, modified) in rows {
            stmt.execute(params![new, *stamp as i64, *modified as i64, old])?;
        }
    }
    {
        // Per-track lyrics offset follows file move/rename.
        let mut stmt =
            conn.prepare_cached("UPDATE lyrics_offsets SET path = ?1 WHERE path = ?2")?;
        for (old, new, ..) in rows {
            stmt.execute(params![new, old])?;
        }
    }
    {
        // Waveform cache also follows (still hits if fingerprint is unchanged, avoiding recomputation).
        let mut stmt = conn.prepare_cached("UPDATE waveforms SET path = ?1 WHERE path = ?2")?;
        for (old, new, ..) in rows {
            stmt.execute(params![new, old])?;
        }
    }
    {
        // Play records follow file move/rename (history preserved, only path key updated).
        let mut stmt = conn.prepare_cached("UPDATE plays SET path = ?1 WHERE path = ?2")?;
        for (old, new, ..) in rows {
            stmt.execute(params![new, old])?;
        }
    }
    {
        // Like timestamps also follow (same as plays).
        let mut stmt = conn.prepare_cached("UPDATE likes SET path = ?1 WHERE path = ?2")?;
        for (old, new, ..) in rows {
            stmt.execute(params![new, old])?;
        }
    }
    {
        // Added timestamps also follow.
        let mut stmt = conn.prepare_cached("UPDATE added SET path = ?1 WHERE path = ?2")?;
        for (old, new, ..) in rows {
            stmt.execute(params![new, old])?;
        }
    }
    {
        // Tag history snapshots follow (still revertible by new path after rename).
        let mut stmt = conn.prepare_cached("UPDATE tag_snapshots SET path = ?1 WHERE path = ?2")?;
        for (old, new, ..) in rows {
            stmt.execute(params![new, old])?;
        }
    }
    Ok(())
}

/// `rows = (old_path, new_path, new_stamp, new_modified)`: move metadata rows to new paths
/// after file/folder move or rename (content unchanged, tags not re-read).
pub fn move_meta(rows: &[(String, String, u64, u64)]) {
    if rows.is_empty() {
        return;
    }
    with("move metadata path", |conn| {
        let tx = conn.transaction()?;
        move_meta_on(&tx, rows)?;
        tx.commit()
    });
}

/// Delete all metadata (library rebuild).
pub fn clear_meta() {
    with("clear metadata", |conn| {
        conn.execute("DELETE FROM tracks", []).map(|_| ())
    });
}
