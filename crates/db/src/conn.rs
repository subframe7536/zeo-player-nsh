use std::path::Path;
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

use rusqlite::Connection;

/// Current schema version (`PRAGMA user_version`). Increment when changing tables and migrate in [`migrate`].
pub(crate) const SCHEMA_VERSION: i32 = 12;

pub(crate) const SCHEMA_V1: &str = "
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
    composers TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS state (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);
";

pub(crate) const COLUMNS: &str = "path, stamp, size, modified, title, artist, album, album_artist, duration, has_art, \
    bit_rate, bit_depth, sample_rate, channels, codec, quality, genres, year, track, track_total, disk, disk_total, \
    album_artists, composers, art_hue, art_sat, rg_track_gain, rg_track_peak, rg_album_gain, rg_album_peak, \
    conductor, lyricist, publisher, copyright, comment, rating, lyrics";

pub(crate) fn db() -> Option<&'static Mutex<Connection>> {
    static DB: OnceLock<Option<Mutex<Connection>>> = OnceLock::new();
    DB.get_or_init(|| {
        // Unit tests must not touch the real data directory (except tests that explicitly set ZEO_PLAYER_DATA_DIR).
        if cfg!(test) && std::env::var_os("ZEO_PLAYER_DATA_DIR").is_none() {
            return None;
        }
        let dir = zeo_types::config::data_dir();
        let _ = std::fs::create_dir_all(&dir);
        match open(&dir.join("zeo-player.db")) {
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
    let version: i32 = conn.pragma_query_value(None, "user_version", |row| row.get(0))?;
    if version < 1 {
        conn.execute_batch(SCHEMA_V1)?;
    }
    if version < 2 {
        // Cover dominant color (computed by covers worker during scan; NULL on older rows = not computed).
        conn.execute_batch(
            "ALTER TABLE tracks ADD COLUMN art_hue REAL;
             ALTER TABLE tracks ADD COLUMN art_sat REAL;",
        )?;
    }
    if version < 3 {
        // Lyrics are no longer stored in the global cache / DB (embedded lyrics are read on demand
        // and only cached near the playback position): clear old lyrics text; keep column, write NULL for new rows.
        conn.execute_batch("UPDATE tracks SET lyrics = NULL")?;
    }
    if version < 4 {
        // ReplayGain tags stored on scan; NULL on pre-migration rows so the engine falls back
        // to reading tags live (`metadata::read_replaygain`).
        conn.execute_batch(
            "ALTER TABLE tracks ADD COLUMN rg_track_gain REAL;
             ALTER TABLE tracks ADD COLUMN rg_track_peak REAL;
             ALTER TABLE tracks ADD COLUMN rg_album_gain REAL;
             ALTER TABLE tracks ADD COLUMN rg_album_peak REAL;",
        )?;
    }
    if version < 5 {
        // Per-track manual lyrics offset (ms; positive = earlier). Follows file moves;
        // preserved across library rebuilds.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS lyrics_offsets (
                path TEXT PRIMARY KEY,
                offset_ms INTEGER NOT NULL
            );",
        )?;
    }
    if version < 6 {
        // Play records: one row written when crossing the stats threshold. Follows file moves;
        // preserved on file deletion and library rebuilds.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS plays (
                id INTEGER PRIMARY KEY,
                path TEXT NOT NULL,
                played_at INTEGER NOT NULL,
                listened REAL NOT NULL
            );
            CREATE INDEX IF NOT EXISTS plays_path ON plays(path);
            CREATE INDEX IF NOT EXISTS plays_time ON plays(played_at);",
        )?;
    }
    if version < 7 {
        // Like timestamps (needed by home "Newly Liked"): mirrors the "Favorites" playlist;
        // pre-upgrade likes are backfilled with `liked_at = 0` at startup (not counted as new).
        // Added timestamps (needed by home "Recently Added"): records `added_at` when a path is first seen;
        // pre-upgrade tracks are backfilled with file mtime at startup.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS likes (
                path TEXT PRIMARY KEY,
                liked_at INTEGER NOT NULL
            );
            CREATE TABLE IF NOT EXISTS added (
                path TEXT PRIMARY KEY,
                added_at INTEGER NOT NULL
            );",
        )?;
    }
    if version < 8 {
        // Persist conductor, lyricist, publisher, copyright, comment, and rating
        // so the metadata view can read SQLite directly; NULL on older rows = absent.
        conn.execute_batch(
            "ALTER TABLE tracks ADD COLUMN conductor TEXT;
             ALTER TABLE tracks ADD COLUMN lyricist TEXT;
             ALTER TABLE tracks ADD COLUMN publisher TEXT;
             ALTER TABLE tracks ADD COLUMN copyright TEXT;
             ALTER TABLE tracks ADD COLUMN comment TEXT;
             ALTER TABLE tracks ADD COLUMN rating INTEGER;",
        )?;
    }
    if version < 9 {
        // Waveform bar cache: keyed by path + file fingerprint, invalidated automatically when fingerprint changes;
        // follows file moves/renames, cleared on delete; preserved across library rebuilds (like lyrics offsets).
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS waveforms (
                path TEXT PRIMARY KEY,
                stamp INTEGER NOT NULL,
                bars BLOB NOT NULL
            );",
        )?;
    }
    if version < 10 {
        // Tag write-back history: one batch per write-back, storing a pre-write snapshot per file
        // (only touched fields; cover bytes included only if cover was touched) for "Revert".
        // Follows file moves, cleared on file deletion; keeps only recent batches (`history::KEEP_BATCHES`).
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS tag_batches (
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
            CREATE INDEX IF NOT EXISTS tag_snapshots_path ON tag_snapshots(path);",
        )?;
    }
    if version < 11 {
        conn.execute_batch(
            "CREATE INDEX IF NOT EXISTS likes_time ON likes(liked_at);
             CREATE INDEX IF NOT EXISTS added_time ON added(added_at DESC, path);",
        )?;
    }
    if version < 12 {
        // Playlists (replacing playlists.json): ordered by sidebar position; manual playlist tracks
        // ordered by insertion; smart playlist rules stored as raw JSON (upper-layer `Rule` serde form).
        // Imported once from the legacy file on first open by `playlists::import_json_once`.
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS playlists (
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
            CREATE INDEX IF NOT EXISTS playlist_tracks_path ON playlist_tracks(path);",
        )?;
    }
    if version < SCHEMA_VERSION {
        conn.pragma_update(None, "user_version", SCHEMA_VERSION)?;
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

pub(crate) fn list(raw: String) -> Vec<String> {
    serde_json::from_str(&raw).unwrap_or_default()
}

pub(crate) fn json(values: &[String]) -> String {
    serde_json::to_string(values).unwrap_or_else(|_| "[]".to_owned())
}
