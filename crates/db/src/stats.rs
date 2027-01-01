use std::sync::atomic::{AtomicU64, Ordering};

use rusqlite::{Connection, OptionalExtension, params};

use crate::conn::with;

// --- Per-track lyrics offset -------------------------------------------------

pub(crate) fn lyrics_offset_on(conn: &Connection, path: &str) -> rusqlite::Result<i64> {
    conn.query_row(
        "SELECT offset_ms FROM lyrics_offsets WHERE path = ?1",
        [path],
        |r| r.get(0),
    )
    .optional()
    .map(|v| v.unwrap_or(0))
}

pub(crate) fn set_lyrics_offset_on(
    conn: &Connection,
    path: &str,
    offset_ms: i64,
) -> rusqlite::Result<()> {
    if offset_ms == 0 {
        conn.execute("DELETE FROM lyrics_offsets WHERE path = ?1", [path])?;
    } else {
        conn.execute(
            "INSERT OR REPLACE INTO lyrics_offsets (path, offset_ms) VALUES (?1, ?2)",
            params![path, offset_ms],
        )?;
    }
    Ok(())
}

/// Manual lyrics offset for `path` (ms); 0 if absent.
pub fn lyrics_offset(path: &str) -> i64 {
    with("read lyrics offset", |conn| lyrics_offset_on(conn, path)).unwrap_or(0)
}

/// Set manual lyrics offset for `path` (ms; positive = earlier); 0 deletes the row.
pub fn set_lyrics_offset(path: &str, offset_ms: i64) {
    with("write lyrics offset", |conn| {
        set_lyrics_offset_on(conn, path, offset_ms)
    });
}

// --- Waveform cache ----------------------------------------------------------

/// Cached waveform bars for `path` (with fingerprint `stamp`, little-endian f32 sequence);
/// returns `None` if no row or fingerprint mismatch, or if blob length is not a multiple of 4.
pub(crate) fn waveform_bars_on(
    conn: &Connection,
    path: &str,
    stamp: u64,
) -> rusqlite::Result<Option<Vec<f32>>> {
    let blob: Option<Vec<u8>> = conn
        .query_row(
            "SELECT bars FROM waveforms WHERE path = ?1 AND stamp = ?2",
            params![path, stamp as i64],
            |r| r.get(0),
        )
        .optional()?;
    Ok(blob.and_then(|b| {
        (b.len() % 4 == 0).then(|| {
            b.chunks_exact(4)
                .map(|c| f32::from_le_bytes([c[0], c[1], c[2], c[3]]))
                .collect()
        })
    }))
}

pub(crate) fn set_waveform_bars_on(
    conn: &Connection,
    path: &str,
    stamp: u64,
    bars: &[f32],
) -> rusqlite::Result<()> {
    let bytes: Vec<u8> = bars.iter().flat_map(|f| f.to_le_bytes()).collect();
    conn.execute(
        "INSERT OR REPLACE INTO waveforms (path, stamp, bars) VALUES (?1, ?2, ?3)",
        params![path, stamp as i64, bytes],
    )?;
    Ok(())
}

/// Cached waveform bars for `path` (with fingerprint `stamp`); `None` if absent or fingerprint mismatch.
pub fn waveform_bars(path: &str, stamp: u64) -> Option<Vec<f32>> {
    with("read waveform", |conn| waveform_bars_on(conn, path, stamp)).flatten()
}

/// Write waveform bars cache for `path` (with fingerprint `stamp`).
pub fn set_waveform_bars(path: &str, stamp: u64, bars: &[f32]) {
    with("write waveform", |conn| {
        set_waveform_bars_on(conn, path, stamp, bars)
    });
}

// --- Play records ------------------------------------------------------------

pub(crate) fn record_play_on(
    conn: &Connection,
    path: &str,
    played_at: u64,
    listened: f64,
) -> rusqlite::Result<()> {
    conn.execute(
        "INSERT INTO plays (path, played_at, listened) VALUES (?1, ?2, ?3)",
        params![path, played_at as i64, listened],
    )?;
    Ok(())
}

/// Record a play (`played_at` in Unix seconds, `listened` in actual playback seconds).
/// Written by the engine when crossing the stats threshold; follows file move/rename via `move_meta`,
/// preserved on deletion and library rebuild (history kept).
pub fn record_play(path: &str, played_at: u64, listened: f64) {
    with("record play", |conn| {
        record_play_on(conn, path, played_at, listened)
    });
}

// --- Like timestamps ---------------------------------------------------------

/// Record a like (`liked_at` in Unix seconds; re-liking counts as a new like).
pub fn record_like(path: &str, liked_at: u64) {
    with("write like timestamp", |conn| {
        conn.execute(
            "INSERT OR REPLACE INTO likes (path, liked_at) VALUES (?1, ?2)",
            params![path, liked_at as i64],
        )?;
        Ok(())
    });
}

/// Remove a like.
pub fn remove_like(path: &str) {
    with("remove like timestamp", |conn| {
        conn.execute("DELETE FROM likes WHERE path = ?1", params![path])?;
        Ok(())
    });
}

/// Backfill pre-upgrade liked paths into the table (`liked_at = 0`: recorded, not counted as new).
pub fn backfill_likes(paths: &[String]) {
    if paths.is_empty() {
        return;
    }
    with("backfill like timestamps", |conn| {
        let tx = conn.transaction()?;
        {
            let mut stmt =
                tx.prepare_cached("INSERT OR IGNORE INTO likes (path, liked_at) VALUES (?1, 0)")?;
            for p in paths {
                stmt.execute(params![p])?;
            }
        }
        tx.commit()
    });
}

// --- Added timestamps --------------------------------------------------------

/// Generation counter of the `added` table: home reloads "Recently Added" when it changes (`db::later` writes asynchronously).
static ADDED_GEN: AtomicU64 = AtomicU64::new(0);

/// Number of times the `added` table has changed.
pub fn added_generation() -> u64 {
    ADDED_GEN.load(Ordering::Relaxed)
}

/// Post-scan reconciliation: paths not yet in the table are recorded with `now` (only first sight counts as added),
/// and rows not in `paths` are removed (re-adding a deleted file counts as newly added). Runs on `db::later`.
pub fn reconcile_added(paths: &[String], now: u64) {
    let done = with("reconcile added timestamps", |conn| {
        let tx = conn.transaction()?;
        {
            let mut ins =
                tx.prepare_cached("INSERT OR IGNORE INTO added (path, added_at) VALUES (?1, ?2)")?;
            for p in paths {
                ins.execute(params![p, now as i64])?;
            }
        }
        {
            tx.execute_batch(
                "CREATE TEMP TABLE IF NOT EXISTS added_keep (path TEXT PRIMARY KEY);
                 DELETE FROM added_keep;",
            )?;
            let mut keep =
                tx.prepare_cached("INSERT OR IGNORE INTO added_keep (path) VALUES (?1)")?;
            for p in paths {
                keep.execute(params![p])?;
            }
            tx.execute(
                "DELETE FROM added WHERE path NOT IN (SELECT path FROM added_keep)",
                [],
            )?;
        }
        tx.commit()
    });
    if done.is_some() {
        ADDED_GEN.fetch_add(1, Ordering::Relaxed);
    }
}

pub(crate) fn update_added_on(
    conn: &mut rusqlite::Connection,
    added: &[String],
    removed: &[String],
    now: u64,
) -> rusqlite::Result<()> {
    let tx = conn.transaction()?;
    if !added.is_empty() {
        let mut ins =
            tx.prepare_cached("INSERT OR IGNORE INTO added (path, added_at) VALUES (?1, ?2)")?;
        for p in added {
            ins.execute(params![p, now as i64])?;
        }
    }
    if !removed.is_empty() {
        let mut del = tx.prepare_cached("DELETE FROM added WHERE path = ?1")?;
        for p in removed {
            del.execute(params![p])?;
        }
    }
    tx.commit()
}

/// Incremental `added` table update for watcher file changes: inserts newly seen paths and deletes
/// removed paths without rebuilding a temp keep table across the entire library. Runs on `db::later`.
pub fn update_added(added: &[String], removed: &[String], now: u64) {
    if added.is_empty() && removed.is_empty() {
        return;
    }
    let done = with("update added timestamps", |conn| {
        update_added_on(conn, added, removed, now)
    });
    if done.is_some() {
        ADDED_GEN.fetch_add(1, Ordering::Relaxed);
    }
}

/// Backfill pre-upgrade tracks using file mtime as an approximate added timestamp (`INSERT OR IGNORE`
/// leaves already-recorded tracks untouched). `entries = (path, file_modified)`.
pub fn backfill_added(entries: &[(String, u64)]) {
    if entries.is_empty() {
        return;
    }
    let done = with("backfill added timestamps", |conn| {
        let tx = conn.transaction()?;
        {
            let mut stmt =
                tx.prepare_cached("INSERT OR IGNORE INTO added (path, added_at) VALUES (?1, ?2)")?;
            for (p, modified) in entries {
                stmt.execute(params![p, *modified as i64])?;
            }
        }
        tx.commit()
    });
    if done.is_some() {
        ADDED_GEN.fetch_add(1, Ordering::Relaxed);
    }
}

/// Added timestamp for a single track (used in metadata panel "Audio Info"; returns `None` if unrecorded —
/// `optional` prevents missing rows from logging errors).
pub fn added_at(path: &str) -> Option<u64> {
    with("read added timestamp", |conn| {
        conn.query_row("SELECT added_at FROM added WHERE path = ?1", [path], |r| {
            r.get::<_, i64>(0)
        })
        .optional()
    })
    .flatten()
    .map(|v| v.max(0) as u64)
}

/// Play statistics summary (for Home).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct PlayStats {
    /// Total play count (including historical records for tracks no longer in the library).
    pub total: u64,
    /// Play count with `played_at > since`.
    pub since: u64,
    /// `(path, count)` sorted descending by count, only for tracks still in the library;
    /// zero-play tracks are ordered at the end by added time (0-play tracks still appear).
    pub top_tracks: Vec<(String, u64)>,
    /// `(raw artist tag, play count, last played_at)` sorted by raw artist tag: `artist`
    /// is the raw tag string (may be combined like `A; B` — grouped by raw string without splitting);
    /// `last` is the max `played_at` in the group, or 0 for zero plays. Home "Top Artists"
    /// splits by separators and merges rankings itself.
    pub artist_plays: Vec<(String, u64, u64)>,
    /// Recently played paths (deduplicated, newest first), only for tracks still in the library;
    /// zero-play tracks are ordered at the end by added time.
    pub recent: Vec<String>,
    /// Total actual playback seconds with `played_at >= week_start`.
    pub week_secs: f64,
    /// Likes count with `liked_at >= week_start` (legacy likes with `liked_at = 0` are excluded).
    pub week_likes: u64,
    /// Consecutive listening days (local calendar days): if not listened today, counts streak up to yesterday.
    pub streak: u64,
    /// Most recently added paths (`added_at` descending, only for tracks still in the library).
    pub new_added: Vec<String>,
}

/// Consecutive days: descending deduplicated local day indices counted backward from `today`
/// (or yesterday if nothing played today), stopping at the first gap. `days` is DESC.
#[cfg(test)]
pub(crate) fn streak_days(days: &[i64], today: i64) -> u64 {
    let mut expected = if days.first().is_some_and(|&d| d >= today) {
        today
    } else {
        today - 1
    };
    let mut n = 0u64;
    for &d in days {
        if d > expected {
            continue; // Skip future timestamps (clock skew).
        }
        if d < expected {
            break;
        }
        n += 1;
        expected -= 1;
    }
    n
}

pub(crate) fn play_stats_on(
    conn: &Connection,
    since: u64,
    week_start: u64,
    offset: i64,
    limit: usize,
) -> rusqlite::Result<PlayStats> {
    let limit = limit as i64;
    let total = conn.query_row("SELECT COUNT(*) FROM plays", [], |r| r.get::<_, i64>(0))? as u64;
    let recent_n = conn.query_row(
        "SELECT COUNT(*) FROM plays WHERE played_at > ?1",
        [since as i64],
        |r| r.get::<_, i64>(0),
    )? as u64;
    let week_secs = conn.query_row(
        "SELECT COALESCE(SUM(listened), 0) FROM plays WHERE played_at >= ?1",
        [week_start as i64],
        |r| r.get::<_, f64>(0),
    )?;
    let week_likes = conn.query_row(
        "SELECT COUNT(*) FROM likes WHERE liked_at >= ?1",
        [week_start as i64],
        |r| r.get::<_, i64>(0),
    )? as u64;
    // Stream-iterate plays_time index in reverse to compute consecutive listening days, stopping at the first gap.
    let today = zeo_types::config::local_day(zeo_types::config::unix_now(), offset);
    let streak = {
        let mut stmt =
            conn.prepare_cached("SELECT played_at FROM plays ORDER BY played_at DESC")?;
        let mut rows = stmt.query([])?;
        let mut expected: Option<i64> = None;
        let mut n = 0u64;
        while let Some(row) = rows.next()? {
            let played_at: i64 = row.get(0)?;
            let d = (played_at + offset) / 86400;
            let exp = *expected.get_or_insert_with(|| if d >= today { today } else { today - 1 });
            if d > exp {
                continue;
            }
            if d < exp {
                break;
            }
            n += 1;
            expected = Some(exp - 1);
        }
        n
    };
    let ranked = |sql: &str| -> rusqlite::Result<Vec<(String, u64)>> {
        conn.prepare(sql)?
            .query_map([limit], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)? as u64))
            })?
            .collect()
    };
    // All three lists include zero-play tracks (LEFT JOIN): played tracks are ordered by count/time first,
    // zero-play tracks are ordered at the end by added time.
    let top_tracks = ranked(
        "SELECT t.path, COUNT(p.id) c FROM tracks t \
         LEFT JOIN plays p ON p.path = t.path \
         LEFT JOIN added a ON a.path = t.path \
         GROUP BY t.path \
         ORDER BY c DESC, MAX(p.played_at) DESC, COALESCE(a.added_at, 0) DESC, t.path \
         LIMIT ?1",
    )?;
    // Artist play breakdown is not truncated (Home splits and merges before taking top N): return all sorted by raw tag.
    let artist_plays = conn
        .prepare(
            "SELECT t.artist, COUNT(p.id), COALESCE(MAX(p.played_at), 0) \
             FROM tracks t LEFT JOIN plays p ON p.path = t.path \
             GROUP BY t.artist ORDER BY t.artist",
        )?
        .query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, i64>(1)? as u64,
                r.get::<_, i64>(2)? as u64,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    let recent = conn
        .prepare(
            "SELECT t.path FROM tracks t \
             LEFT JOIN plays p ON p.path = t.path \
             LEFT JOIN added a ON a.path = t.path \
             GROUP BY t.path \
             ORDER BY MAX(p.played_at) DESC, COALESCE(a.added_at, 0) DESC, t.path \
             LIMIT ?1",
        )?
        .query_map([limit], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    let new_added = conn
        .prepare(
            "SELECT a.path FROM added a JOIN tracks t ON t.path = a.path \
             ORDER BY a.added_at DESC, a.path LIMIT ?1",
        )?
        .query_map([limit], |r| r.get::<_, String>(0))?
        .collect::<Result<Vec<_>, _>>()?;
    Ok(PlayStats {
        total,
        since: recent_n,
        top_tracks,
        artist_plays,
        recent,
        week_secs,
        week_likes,
        streak,
        new_added,
    })
}

/// Play statistics summary (`since` / `week_start` in Unix seconds, `offset` in local timezone
/// offset seconds, `limit` for per-list entry cap); returns all zeros if DB is unavailable.
pub fn play_stats(since: u64, week_start: u64, offset: i64, limit: usize) -> PlayStats {
    with("read play stats", |conn| {
        play_stats_on(conn, since, week_start, offset, limit)
    })
    .unwrap_or_default()
}

// --- Playback state ----------------------------------------------------------

// --- Shuffle skip penalties --------------------------------------------------

pub(crate) fn skip_penalties_on(conn: &Connection) -> rusqlite::Result<Vec<(String, f64, u64)>> {
    let mut stmt = conn.prepare("SELECT path, penalty, updated_at FROM skips")?;
    stmt.query_map([], |r| {
        Ok((
            r.get::<_, String>(0)?,
            r.get::<_, f64>(1)?,
            r.get::<_, i64>(2)?.max(0) as u64,
        ))
    })?
    .collect()
}

pub(crate) fn set_skip_penalty_on(
    conn: &Connection,
    path: &str,
    penalty: f64,
    updated_at: u64,
) -> rusqlite::Result<()> {
    if penalty > 0.0 {
        conn.execute(
            "INSERT OR REPLACE INTO skips (path, penalty, updated_at) VALUES (?1, ?2, ?3)",
            params![path, penalty, updated_at as i64],
        )?;
    } else {
        conn.execute("DELETE FROM skips WHERE path = ?1", [path])?;
    }
    Ok(())
}

/// All shuffle skip penalties as `(path, penalty, updated_at)` (`updated_at` in Unix seconds).
pub fn skip_penalties() -> Vec<(String, f64, u64)> {
    with("read skip penalties", |conn| skip_penalties_on(conn)).unwrap_or_default()
}

/// Store the skip penalty for `path` as of `updated_at`; `penalty <= 0` deletes the row.
pub fn set_skip_penalty(path: &str, penalty: f64, updated_at: u64) {
    with("write skip penalty", |conn| {
        set_skip_penalty_on(conn, path, penalty, updated_at)
    });
}

/// Delete all shuffle skip penalties.
pub fn clear_skip_penalties() {
    with("clear skip penalties", |conn| {
        conn.execute("DELETE FROM skips", []).map(|_| ())
    });
}
