use std::collections::{HashMap, HashSet};

use rusqlite::{Connection, params};

use crate::conn::with;

/// How many recent write-back batches to keep (older ones are deleted along with their snapshots).
/// Cover snapshots can be large, so history is bounded.
pub const KEEP_BATCHES: usize = 30;

/// Tag snapshot for a file before a write-back: contains only the old values of fields
/// touched in that batch (empty string = previously absent); cover is stored only if touched.
/// Field keys are caller-defined stable strings (the DB does not know `TagField`).
#[derive(Debug, Clone, PartialEq)]
pub struct TagSnapshot {
    pub path: String,
    pub fields: Vec<(String, String)>,
    /// `None` = cover not touched; `Some(None)` = touched, had no embedded cover;
    /// `Some(Some((bytes, MIME)))` = touched, previous embedded cover.
    pub cover: Option<Option<(Vec<u8>, String)>>,
}

/// A write-back batch (one row in the history list).
#[derive(Debug, Clone, PartialEq)]
pub struct TagBatch {
    pub id: i64,
    /// Unix seconds.
    pub created_at: u64,
    pub summary: String,
    /// Path of each file in the batch (used to compute "affects N selected tracks").
    pub paths: Vec<String>,
}

/// Lightweight detail of a single snapshot (omits cover binary; used for tag history display, search, and multi-select revert).
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TagSnapshotSummary {
    pub path: String,
    /// `(field ID, old value before write-back)`; empty string means previously absent.
    pub fields: Vec<(String, String)>,
    /// Whether the cover was modified in this write-back.
    pub cover_touched: bool,
    /// When cover was touched, whether an embedded cover existed before write-back.
    pub had_cover: bool,
}

/// Write-back batch with per-track old field value details.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct TagBatchDetail {
    pub id: i64,
    /// Unix seconds.
    pub created_at: u64,
    pub summary: String,
    pub snapshots: Vec<TagSnapshotSummary>,
}

pub(crate) fn add_tag_batch_on(
    conn: &mut Connection,
    summary: &str,
    created_at: u64,
    snaps: &[TagSnapshot],
) -> rusqlite::Result<i64> {
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO tag_batches (created_at, summary) VALUES (?1, ?2)",
        params![created_at as i64, summary],
    )?;
    let batch = tx.last_insert_rowid();
    {
        let mut insert = tx.prepare(
            "INSERT INTO tag_snapshots (batch, path, fields, cover_touched, cover, cover_mime) \
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
        )?;
        for snap in snaps {
            let fields = serde_json::to_string(&snap.fields).unwrap_or_else(|_| "[]".to_owned());
            let (touched, cover, mime) = match &snap.cover {
                None => (0, None, None),
                Some(None) => (1, None, None),
                Some(Some((bytes, mime))) => (1, Some(bytes.as_slice()), Some(mime.as_str())),
            };
            insert.execute(params![batch, snap.path, fields, touched, cover, mime])?;
        }
    }
    // Keep only the most recent KEEP_BATCHES batches.
    tx.execute(
        "DELETE FROM tag_snapshots WHERE batch NOT IN \
         (SELECT id FROM tag_batches ORDER BY id DESC LIMIT ?1)",
        [KEEP_BATCHES as i64],
    )?;
    tx.execute(
        "DELETE FROM tag_batches WHERE id NOT IN \
         (SELECT id FROM tag_batches ORDER BY id DESC LIMIT ?1)",
        [KEEP_BATCHES as i64],
    )?;
    tx.commit()?;
    Ok(batch)
}

pub(crate) fn tag_batches_on(conn: &Connection) -> rusqlite::Result<Vec<TagBatch>> {
    let mut by_batch: HashMap<i64, Vec<String>> = HashMap::new();
    {
        let mut stmt = conn.prepare_cached("SELECT batch, path FROM tag_snapshots ORDER BY id")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        for row in rows {
            let (batch, path) = row?;
            by_batch.entry(batch).or_default().push(path);
        }
    }
    let mut stmt =
        conn.prepare_cached("SELECT id, created_at, summary FROM tag_batches ORDER BY id DESC")?;
    let batches: Vec<TagBatch> = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)? as u64,
                r.get::<_, String>(2)?,
            ))
        })?
        .filter_map(|row| match row {
            Ok((id, created_at, summary)) => {
                let paths = by_batch.remove(&id)?;
                Some(Ok(TagBatch {
                    id,
                    created_at,
                    summary,
                    paths,
                }))
            }
            Err(e) => Some(Err(e)),
        })
        .collect::<Result<_, _>>()?;
    Ok(batches)
}

pub(crate) fn tag_snapshots_on(
    conn: &Connection,
    batch: i64,
    only: &HashSet<String>,
) -> rusqlite::Result<Vec<TagSnapshot>> {
    if only.is_empty() {
        return Ok(Vec::new());
    }
    let mut stmt = conn.prepare_cached(
        "SELECT path, fields, cover_touched, cover, cover_mime \
         FROM tag_snapshots WHERE batch = ?1 ORDER BY id",
    )?;
    let mut rows = stmt.query([batch])?;
    let mut out = Vec::new();
    while let Some(r) = rows.next()? {
        let path: String = r.get(0)?;
        if !only.contains(&path) {
            continue;
        }
        let fields: String = r.get(1)?;
        let touched: i64 = r.get(2)?;
        let cover: Option<Vec<u8>> = r.get(3)?;
        let mime: Option<String> = r.get(4)?;
        out.push(TagSnapshot {
            path,
            fields: serde_json::from_str(&fields).unwrap_or_default(),
            cover: (touched != 0).then(|| cover.map(|bytes| (bytes, mime.unwrap_or_default()))),
        });
    }
    Ok(out)
}

/// Record a write-back batch (`created_at` in Unix seconds); returns the batch ID. Skips if `snaps` is empty.
pub fn add_tag_batch(summary: &str, created_at: u64, snaps: &[TagSnapshot]) -> Option<i64> {
    if snaps.is_empty() {
        return None;
    }
    with("write tag history", |conn| {
        add_tag_batch_on(conn, summary, created_at, snaps)
    })
}

pub(crate) fn tag_batch_details_on(conn: &Connection) -> rusqlite::Result<Vec<TagBatchDetail>> {
    let mut by_batch: HashMap<i64, Vec<TagSnapshotSummary>> = HashMap::new();
    {
        let mut stmt = conn.prepare_cached(
            "SELECT batch, path, fields, cover_touched, cover IS NOT NULL \
             FROM tag_snapshots ORDER BY id",
        )?;
        let rows = stmt.query_map([], |r| {
            let batch: i64 = r.get(0)?;
            let path: String = r.get(1)?;
            let fields_json: String = r.get(2)?;
            let cover_touched: i64 = r.get(3)?;
            let had_cover: i64 = r.get(4)?;
            Ok((
                batch,
                TagSnapshotSummary {
                    path,
                    fields: serde_json::from_str(&fields_json).unwrap_or_default(),
                    cover_touched: cover_touched != 0,
                    had_cover: had_cover != 0,
                },
            ))
        })?;
        for row in rows {
            let (batch, snap) = row?;
            by_batch.entry(batch).or_default().push(snap);
        }
    }
    let mut stmt =
        conn.prepare_cached("SELECT id, created_at, summary FROM tag_batches ORDER BY id DESC")?;
    let batches: Vec<TagBatchDetail> = stmt
        .query_map([], |r| {
            Ok((
                r.get::<_, i64>(0)?,
                r.get::<_, i64>(1)? as u64,
                r.get::<_, String>(2)?,
            ))
        })?
        .filter_map(|row| match row {
            Ok((id, created_at, summary)) => {
                let snapshots = by_batch.remove(&id)?;
                Some(Ok(TagBatchDetail {
                    id,
                    created_at,
                    summary,
                    snapshots,
                }))
            }
            Err(e) => Some(Err(e)),
        })
        .collect::<Result<_, _>>()?;
    Ok(batches)
}

/// Recent write-back batches (newest first, with affected paths).
pub fn tag_batches() -> Vec<TagBatch> {
    with("read tag history", |conn| tag_batches_on(conn)).unwrap_or_default()
}

/// Recent write-back batches with per-track old field details (newest first, without cover binary).
pub fn tag_batch_details() -> Vec<TagBatchDetail> {
    with("read tag history details", |conn| {
        tag_batch_details_on(conn)
    })
    .unwrap_or_default()
}

/// Snapshots in `batch` belonging to files in `only` (for revert).
pub fn tag_snapshots(batch: i64, only: &HashSet<String>) -> Vec<TagSnapshot> {
    with("read tag snapshots", |conn| {
        tag_snapshots_on(conn, batch, only)
    })
    .unwrap_or_default()
}
