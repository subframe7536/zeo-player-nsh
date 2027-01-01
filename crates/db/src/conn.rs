use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::{Duration, Instant};

use rusqlite::{Connection, OpenFlags};

/// Current schema version (`PRAGMA user_version`). The beta baseline is 1; when changing tables
/// increment it and append an `if version < N` step in [`migrate`] (never edit [`SCHEMA`] in place).
pub(crate) const SCHEMA_VERSION: i32 = 2;

/// SQL schema baseline version (v1 = all tables; v2 = flat cover cache migration completed).
pub(crate) const SQL_BASELINE_VERSION: i32 = 1;

/// Last schema version of the pre-beta builds (0.0.x). Its tables are identical to [`SCHEMA`].
const LEGACY_FINAL: i32 = 12;

/// `PRAGMA application_id` stamped on beta-baseline DBs ("ZEO1"). Pre-beta DBs left it 0, which
/// keeps their `user_version` (1..=12) from being confused with beta versions.
pub(crate) const APP_ID: i32 = 0x5A45_4F31;

/// Full baseline schema (beta v1). Idempotent (`IF NOT EXISTS`).
pub(crate) const SCHEMA: &str = "
CREATE TABLE IF NOT EXISTS tracks (
    path TEXT PRIMARY KEY,
    stamp INTEGER NOT NULL,
    size INTEGER NOT NULL,
    modified INTEGER NOT NULL,
    title TEXT NOT NULL,
    artist TEXT NOT NULL,
    album TEXT NOT NULL,
    album_artist TEXT NOT NULL,
    duration REAL NOT NULL,
    has_art INTEGER NOT NULL,
    lyrics TEXT,
    bit_rate INTEGER,
    bit_depth INTEGER,
    sample_rate INTEGER,
    channels INTEGER,
    codec TEXT,
    quality TEXT,
    genres TEXT NOT NULL,
    year INTEGER,
    track INTEGER,
    track_total INTEGER,
    disk INTEGER,
    disk_total INTEGER,
    album_artists TEXT NOT NULL,
    composers TEXT NOT NULL,
    -- Cover dominant color (computed by covers worker during scan; NULL = not computed).
    art_hue REAL,
    art_sat REAL,
    -- ReplayGain tags stored on scan; NULL = engine falls back to reading tags live.
    rg_track_gain REAL,
    rg_track_peak REAL,
    rg_album_gain REAL,
    rg_album_peak REAL,
    -- Extended fields for the metadata view; NULL = absent.
    conductor TEXT,
    lyricist TEXT,
    publisher TEXT,
    copyright TEXT,
    comment TEXT,
    rating INTEGER
);
CREATE TABLE IF NOT EXISTS state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
-- Per-track manual lyrics offset (ms; positive = earlier). Follows file moves; preserved across library rebuilds.
CREATE TABLE IF NOT EXISTS lyrics_offsets (
    path TEXT PRIMARY KEY,
    offset_ms INTEGER NOT NULL
);
-- Play records: one row written when crossing the stats threshold. Follows file moves;
-- preserved on file deletion and library rebuilds.
CREATE TABLE IF NOT EXISTS plays (
    id INTEGER PRIMARY KEY,
    path TEXT NOT NULL,
    played_at INTEGER NOT NULL,
    listened REAL NOT NULL
);
CREATE INDEX IF NOT EXISTS plays_path ON plays(path);
CREATE INDEX IF NOT EXISTS plays_time ON plays(played_at);
-- Like timestamps (home \"Newly Liked\"), mirroring the \"Favorites\" playlist.
CREATE TABLE IF NOT EXISTS likes (
    path TEXT PRIMARY KEY,
    liked_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS likes_time ON likes(liked_at);
-- Added timestamps (home \"Recently Added\"): recorded when a path is first seen.
CREATE TABLE IF NOT EXISTS added (
    path TEXT PRIMARY KEY,
    added_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS added_time ON added(added_at DESC, path);
-- Waveform bar cache keyed by path + file fingerprint. Follows moves, cleared on delete,
-- preserved across library rebuilds.
CREATE TABLE IF NOT EXISTS waveforms (
    path TEXT PRIMARY KEY,
    stamp INTEGER NOT NULL,
    bars BLOB NOT NULL
);
-- Tag write-back history: one batch per write-back with a pre-write snapshot per file
-- (only touched fields; cover bytes only if touched) for \"Revert\". Keeps recent batches only.
CREATE TABLE IF NOT EXISTS tag_batches (
    id INTEGER PRIMARY KEY,
    created_at INTEGER NOT NULL,
    summary TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS tag_snapshots (
    id INTEGER PRIMARY KEY,
    batch INTEGER NOT NULL,
    path TEXT NOT NULL,
    fields TEXT NOT NULL,
    cover_touched INTEGER NOT NULL,
    cover BLOB,
    cover_mime TEXT
);
CREATE INDEX IF NOT EXISTS tag_snapshots_batch ON tag_snapshots(batch);
CREATE INDEX IF NOT EXISTS tag_snapshots_path ON tag_snapshots(path);
-- Playlists ordered by sidebar position; manual tracks ordered by insertion; smart rules as raw JSON.
-- Imported once from the legacy playlists.json by `playlists::import_json_once`.
CREATE TABLE IF NOT EXISTS playlists (
    id INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    kind TEXT NOT NULL CHECK(kind IN ('manual','smart')),
    favorite INTEGER NOT NULL DEFAULT 0,
    position INTEGER NOT NULL,
    rule TEXT
);
CREATE TABLE IF NOT EXISTS playlist_tracks (
    playlist_id INTEGER NOT NULL REFERENCES playlists(id) ON DELETE CASCADE,
    position INTEGER NOT NULL,
    path TEXT NOT NULL,
    PRIMARY KEY (playlist_id, position)
);
CREATE INDEX IF NOT EXISTS playlist_tracks_path ON playlist_tracks(path);
";

/// Tables added after the baseline that old builds can safely ignore. Idempotent; run on
/// every open by [`migrate`].
pub(crate) const ADDITIVE: &str = "
-- Shuffle skip penalties: one row per track manually skipped in Random mode. `penalty` is the
-- level at `updated_at` (Unix seconds) and decays with time. Follows file moves.
CREATE TABLE IF NOT EXISTS skips (
    path TEXT PRIMARY KEY,
    penalty REAL NOT NULL,
    updated_at INTEGER NOT NULL
);
";

pub(crate) const COLUMNS: &str = "path, stamp, size, modified, title, artist, album, album_artist, duration, has_art, \
    bit_rate, bit_depth, sample_rate, channels, codec, quality, genres, year, track, track_total, disk, disk_total, \
    album_artists, composers, art_hue, art_sat, rg_track_gain, rg_track_peak, rg_album_gain, rg_album_peak, \
    conductor, lyricist, publisher, copyright, comment, rating, lyrics";

fn db_path() -> Option<PathBuf> {
    // Unit tests must not touch the real data directory (except tests that explicitly set ZEO_PLAYER_DATA_DIR).
    if cfg!(test) && std::env::var_os("ZEO_PLAYER_DATA_DIR").is_none() {
        return None;
    }
    Some(zeo_types::config::data_dir().join("zeo-player.db"))
}

pub(crate) fn db() -> Option<&'static Mutex<Connection>> {
    static DB: OnceLock<Option<Mutex<Connection>>> = OnceLock::new();
    DB.get_or_init(|| {
        let path = db_path()?;
        let dir = path.parent()?;
        let _ = std::fs::create_dir_all(dir);
        match open(&path) {
            Ok(conn) => {
                crate::playlists::import_json_once(&conn, &dir.join("playlists.json"));
                Some(Mutex::new(conn))
            }
            Err(err) => {
                eprintln!("zeo-player: failed to open database: {err}");
                None
            }
        }
    })
    .as_ref()
}

/// Current database schema version (`PRAGMA user_version`), or `None` if no DB is available.
pub fn user_version() -> Option<i32> {
    with("read user_version", |conn| {
        conn.pragma_query_value(None, "user_version", |row| row.get(0))
    })
}

pub(crate) fn complete_migration_on(conn: &Connection, target: i32) -> rusqlite::Result<()> {
    let current: i32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if current < target {
        conn.pragma_update(None, "user_version", target)?;
    }
    Ok(())
}

/// Record completion of an app-level migration step up to `target` (never downgrades).
pub fn complete_migration(target: i32) {
    with("complete migration", |conn| {
        complete_migration_on(conn, target)
    });
}

pub(crate) fn open(path: &Path) -> rusqlite::Result<Connection> {
    let conn = Connection::open(path)?;
    conn.busy_timeout(Duration::from_secs(2))?;
    // WAL + NORMAL: avoids per-transaction fsync; a crash may lose at most the last few commits without corrupting the DB.
    conn.pragma_update_and_check(None, "journal_mode", "WAL", |row| row.get::<_, String>(0))?;
    conn.pragma_update(None, "synchronous", "NORMAL")?;
    migrate(&conn)?;
    Ok(conn)
}

pub(crate) fn migrate(conn: &Connection) -> rusqlite::Result<()> {
    let app_id: i32 = conn.pragma_query_value(None, "application_id", |row| row.get(0))?;
    let orig_version: i32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    let is_fresh = app_id == 0 && orig_version == 0;
    let mut version = orig_version;
    if app_id != APP_ID && version > 0 {
        // Pre-beta DB: bring it to the beta baseline.
        if version < LEGACY_FINAL {
            // Older builds lack `tracks` columns. `tracks` is only a metadata cache (missing rows
            // are re-read from disk), so rebuild it; user data tables are kept and completed below.
            conn.execute_batch("DROP TABLE IF EXISTS tracks")?;
        }
        version = 0;
    }
    if version < 1 {
        conn.execute_batch(SCHEMA)?;
        conn.pragma_update(None, "application_id", APP_ID)?;
    }
    // Additive tables: `IF NOT EXISTS` on every open, independent of `user_version`
    // (older builds ignore unknown tables, so no version bump is needed).
    conn.execute_batch(ADDITIVE)?;
    // Fresh DBs have no legacy files to migrate and jump straight to SCHEMA_VERSION;
    // existing pre-v2 DBs stay at version 1 until startup finishes `covers::migrate_cache`
    // and calls `complete_migration(2)`.
    let target = if is_fresh {
        SCHEMA_VERSION
    } else {
        SQL_BASELINE_VERSION
    };
    if version < target {
        conn.pragma_update(None, "user_version", target)?;
    }
    Ok(())
}

/// Run `f` on the connection; returns `None` if no DB is available or on error (logged to stderr).
pub(crate) fn with<T>(
    what: &str,
    f: impl FnOnce(&mut Connection) -> rusqlite::Result<T>,
) -> Option<T> {
    let mut conn = db()?.lock().unwrap_or_else(|e| e.into_inner());
    match f(&mut conn) {
        Ok(value) => Some(value),
        Err(err) => {
            eprintln!("zeo-player: database {what} failed: {err}");
            None
        }
    }
}

/// Run `f` on the database writer thread (in submission order, without blocking the caller).
pub fn later(f: impl FnOnce() + Send + 'static) {
    type Job = Box<dyn FnOnce() + Send>;
    static WRITER: OnceLock<Mutex<std::sync::mpsc::Sender<Job>>> = OnceLock::new();
    let tx = WRITER.get_or_init(|| {
        let (tx, rx) = std::sync::mpsc::channel::<Job>();
        let _ = std::thread::Builder::new()
            .name("zeo-player-db".into())
            .spawn(move || {
                for job in rx {
                    job();
                }
            });
        Mutex::new(tx)
    });
    let _ = tx
        .lock()
        .unwrap_or_else(|e| e.into_inner())
        .send(Box::new(f));
}

/// Wait for the writer thread to finish all tasks previously queued via [`later`] (called before exit; waits up to `timeout`).
/// Must not be called from within a writer-thread task (would wait for the full timeout). Returns whether it finished in time.
pub fn flush(timeout: Duration) -> bool {
    let (tx, rx) = std::sync::mpsc::channel();
    later(move || {
        let _ = tx.send(());
    });
    rx.recv_timeout(timeout).is_ok()
}

/// Shrink SQLite's page cache and preallocation (called when hiding to tray): frees idle pages
/// held by the connection, actually reducing committed memory. Runs on the writer thread without blocking UI.
pub fn shrink_memory() {
    later(|| {
        with("shrink memory", |conn| {
            conn.execute_batch("PRAGMA shrink_memory")
        });
    });
}

pub(crate) fn optimize_file(path: &Path) -> rusqlite::Result<()> {
    let conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    conn.busy_timeout(Duration::from_secs(2))?;
    conn.execute_batch(
        "PRAGMA analysis_limit = 400; PRAGMA optimize(0x10002); PRAGMA wal_checkpoint(PASSIVE);",
    )
}

static LAST_OPTIMIZE: Mutex<Option<Instant>> = Mutex::new(None);
static OPTIMIZING: AtomicBool = AtomicBool::new(false);
const OPTIMIZE_INTERVAL: Duration = Duration::from_secs(24 * 60 * 60);

fn record_optimize() {
    *LAST_OPTIMIZE.lock().unwrap_or_else(|e| e.into_inner()) = Some(Instant::now());
}

fn spawn_optimize() {
    let Some(path) = db_path().filter(|p| p.is_file()) else {
        return;
    };
    if OPTIMIZING.swap(true, Ordering::AcqRel) {
        return;
    }
    let res = std::thread::Builder::new()
        .name("zeo-player-db-opt".into())
        .spawn(move || {
            struct Reset;
            impl Drop for Reset {
                fn drop(&mut self) {
                    OPTIMIZING.store(false, Ordering::Release);
                }
            }
            let _reset = Reset;
            if let Err(err) = optimize_file(&path) {
                eprintln!("zeo-player: database optimize failed: {err}");
            }
        });
    if res.is_err() {
        OPTIMIZING.store(false, Ordering::Release);
    }
}

/// Offload bounded `PRAGMA optimize` to a background thread with a separate connection
/// (never blocks the main thread or holds the shared DB mutex). Called after library scans.
pub fn optimize() {
    record_optimize();
    spawn_optimize();
}

/// Offload bounded `PRAGMA optimize` at most once every 24 hours (called when hiding to tray).
pub fn optimize_throttled() {
    {
        let mut last = LAST_OPTIMIZE.lock().unwrap_or_else(|e| e.into_inner());
        let now = Instant::now();
        if let Some(prev) = *last
            && now.duration_since(prev) < OPTIMIZE_INTERVAL
        {
            return;
        }
        *last = Some(now);
    }
    spawn_optimize();
}

pub(crate) fn list(raw: String) -> Vec<String> {
    serde_json::from_str(&raw).unwrap_or_default()
}

pub(crate) fn json(values: &[String]) -> String {
    serde_json::to_string(values).unwrap_or_else(|_| "[]".to_owned())
}
