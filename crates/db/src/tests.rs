use crate::conn::{SCHEMA, SCHEMA_VERSION, SQL_BASELINE_VERSION, complete_migration_on, migrate};
use crate::meta::*;
use crate::stats::*;
use rusqlite::{Connection, params};
use std::sync::Arc;
use zeo_types::meta::{CacheEntry, MetaInfo, ReplayGain};

/// In-memory DB + all migrations; check column existence in `tracks`.
fn columns(conn: &Connection) -> Vec<String> {
    conn.prepare("PRAGMA table_info(tracks)")
        .unwrap()
        .query_map([], |r| r.get::<_, String>(1))
        .unwrap()
        .collect::<Result<_, _>>()
        .unwrap()
}

fn version(conn: &Connection) -> i32 {
    conn.pragma_query_value(None, "user_version", |r| r.get(0))
        .unwrap()
}

/// Fresh DB gets the full baseline; migrating again is a no-op.
#[test]
fn fresh_db_gets_baseline() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    assert_eq!(version(&conn), SCHEMA_VERSION);
    let cols = columns(&conn);
    for col in ["art_hue", "rg_track_gain", "rating", "lyrics"] {
        assert!(cols.iter().any(|c| c == col), "missing column {col}");
    }
    track(&conn, "a.flac", "X");
    migrate(&conn).unwrap();
    let n: i64 = conn
        .query_row("SELECT count(*) FROM tracks", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
}

/// Last pre-beta schema (user_version 12) is identical to the baseline: all rows are kept.
#[test]
fn legacy_final_db_keeps_everything() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(SCHEMA).unwrap();
    conn.execute_batch("PRAGMA user_version = 12;").unwrap();
    track(&conn, "a.flac", "X");
    record_play_on(&conn, "a.flac", 1, 10.0).unwrap();
    migrate(&conn).unwrap();
    assert_eq!(version(&conn), SQL_BASELINE_VERSION);
    complete_migration_on(&conn, SCHEMA_VERSION).unwrap();
    assert_eq!(version(&conn), SCHEMA_VERSION);
    let n: i64 = conn
        .query_row("SELECT count(*) FROM tracks", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
    assert_eq!(play_stats_on(&conn, 0, 0, 0, 10).unwrap().total, 1);
}

/// Older pre-beta DB (here legacy v5): the `tracks` cache is rebuilt, user data is kept,
/// and missing tables are created.
#[test]
fn old_legacy_db_rebuilds_cache_keeps_user_data() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(
        "CREATE TABLE tracks (path TEXT PRIMARY KEY, stamp INTEGER NOT NULL);
         CREATE TABLE state (key TEXT PRIMARY KEY, value TEXT NOT NULL);
         CREATE TABLE lyrics_offsets (path TEXT PRIMARY KEY, offset_ms INTEGER NOT NULL);
         INSERT INTO tracks VALUES ('a.flac', 1);
         INSERT INTO lyrics_offsets VALUES ('a.flac', 100);
         PRAGMA user_version = 5;",
    )
    .unwrap();
    migrate(&conn).unwrap();
    assert_eq!(version(&conn), SQL_BASELINE_VERSION);
    complete_migration_on(&conn, SCHEMA_VERSION).unwrap();
    assert_eq!(version(&conn), SCHEMA_VERSION);
    assert!(columns(&conn).iter().any(|c| c == "rating"));
    let n: i64 = conn
        .query_row("SELECT count(*) FROM tracks", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
    assert_eq!(lyrics_offset_on(&conn, "a.flac").unwrap(), 100);
    record_play_on(&conn, "a.flac", 1, 10.0).unwrap();
    assert!(crate::playlists::load(&conn).unwrap().is_empty());
}

/// Round-trip CacheEntry with ReplayGain.
#[test]
fn replaygain_db_roundtrip() {
    let mut conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    let rg = ReplayGain {
        track_gain: Some(-6.0),
        track_peak: Some(0.5),
        album_gain: Some(-3.0),
        album_peak: None,
    };
    let entry = CacheEntry {
        stamp: 1,
        size: 1,
        modified: 1,
        value: Arc::new(MetaInfo {
            replaygain: rg,
            ..Default::default()
        }),
    };
    save_meta_to(&mut conn, &[("a.flac".to_owned(), entry)]).unwrap();
    let rows = load_meta_from(&conn).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "a.flac");
    assert_eq!(rows[0].1.value.replaygain, rg);
}

/// Round-trip extended metadata fields (conductor, lyricist, publisher, copyright, comment, rating, lyrics).
#[test]
fn extended_meta_db_roundtrip() {
    let mut conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    let meta = MetaInfo {
        conductor: Some("Karajan".into()),
        lyricist: Some("Lin Xi".into()),
        publisher: Some("Sony Music".into()),
        copyright: Some("© 2026".into()),
        comment: Some("Classic edition".into()),
        rating: Some(5),
        lyrics: Some("[00:01.00]Lyrics".into()),
        ..Default::default()
    };
    let entry = CacheEntry {
        stamp: 10,
        size: 2048,
        modified: 100,
        value: Arc::new(meta),
    };
    save_meta_to(&mut conn, &[("track.flac".to_owned(), entry)]).unwrap();
    let rows = load_meta_from(&conn).unwrap();
    assert_eq!(rows.len(), 1);
    assert_eq!(rows[0].0, "track.flac");
    assert_eq!(rows[0].1.value.conductor.as_deref(), Some("Karajan"));
    assert_eq!(rows[0].1.value.lyricist.as_deref(), Some("Lin Xi"));
    assert_eq!(rows[0].1.value.publisher.as_deref(), Some("Sony Music"));
    assert_eq!(rows[0].1.value.copyright.as_deref(), Some("© 2026"));
    assert_eq!(rows[0].1.value.comment.as_deref(), Some("Classic edition"));
    assert_eq!(rows[0].1.value.rating, Some(5));
    assert_eq!(rows[0].1.value.lyrics.as_deref(), Some("[00:01.00]Lyrics"));
}

/// Per-track lyrics offset: round-trip; setting to 0 deletes the row.
#[test]
fn lyric_offset_roundtrip() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    set_lyrics_offset_on(&conn, "/m/a.flac", 500).unwrap();
    assert_eq!(lyrics_offset_on(&conn, "/m/a.flac").unwrap(), 500);
    set_lyrics_offset_on(&conn, "/m/a.flac", 0).unwrap();
    assert_eq!(lyrics_offset_on(&conn, "/m/a.flac").unwrap(), 0);
    let n: i64 = conn
        .query_row("SELECT count(*) FROM lyrics_offsets", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 0);
}

/// File move/rename moves the offset to the new path.
#[test]
fn lyric_offset_follows_move() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    set_lyrics_offset_on(&conn, "/m/a.flac", 500).unwrap();
    move_meta_on(
        &conn,
        &[("/m/a.flac".to_owned(), "/n/a.flac".to_owned(), 1, 1)],
    )
    .unwrap();
    assert_eq!(lyrics_offset_on(&conn, "/m/a.flac").unwrap(), 0);
    assert_eq!(lyrics_offset_on(&conn, "/n/a.flac").unwrap(), 500);
}

/// Folder deletion removes offsets under it, leaving outside ones untouched.
#[test]
fn lyric_offset_removed_under_folder() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    let dir = format!(
        "{}m{}x",
        std::path::MAIN_SEPARATOR,
        std::path::MAIN_SEPARATOR
    );
    let inside = format!("{dir}{}a.flac", std::path::MAIN_SEPARATOR);
    let outside = format!(
        "{}m{}y.flac",
        std::path::MAIN_SEPARATOR,
        std::path::MAIN_SEPARATOR
    );
    set_lyrics_offset_on(&conn, &inside, 300).unwrap();
    set_lyrics_offset_on(&conn, &outside, 400).unwrap();
    remove_meta_under_on(&conn, &dir).unwrap();
    assert_eq!(lyrics_offset_on(&conn, &inside).unwrap(), 0);
    assert_eq!(lyrics_offset_on(&conn, &outside).unwrap(), 400);
}

/// Waveform cache: round-trip; fingerprint mismatch returns None.
#[test]
fn waveform_roundtrip() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    let bars = [0.1_f32, 0.5, 0.9];
    set_waveform_bars_on(&conn, "/m/a.flac", 7, &bars).unwrap();
    assert_eq!(
        waveform_bars_on(&conn, "/m/a.flac", 7).unwrap(),
        Some(bars.to_vec())
    );
    assert_eq!(waveform_bars_on(&conn, "/m/a.flac", 8).unwrap(), None);
}

/// File move/rename moves waveform cache to the new path.
#[test]
fn waveform_follows_move() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    set_waveform_bars_on(&conn, "/m/a.flac", 7, &[0.2]).unwrap();
    move_meta_on(
        &conn,
        &[("/m/a.flac".to_owned(), "/n/a.flac".to_owned(), 1, 1)],
    )
    .unwrap();
    assert_eq!(waveform_bars_on(&conn, "/m/a.flac", 7).unwrap(), None);
    assert_eq!(
        waveform_bars_on(&conn, "/n/a.flac", 7).unwrap(),
        Some(vec![0.2])
    );
}

/// Deleting file metadata also removes its waveform row.
#[test]
fn waveform_removed_with_file() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    set_waveform_bars_on(&conn, "/m/a.flac", 7, &[0.2]).unwrap();
    remove_meta_on(&conn, "/m/a.flac").unwrap();
    assert_eq!(waveform_bars_on(&conn, "/m/a.flac", 7).unwrap(), None);
}

/// Insert a minimal track row into `tracks`.
fn track(conn: &Connection, path: &str, artist: &str) {
    conn.execute(
        "INSERT INTO tracks (path, stamp, size, modified, title, artist, album, \
         album_artist, duration, has_art, genres, album_artists, composers) \
         VALUES (?1, 1, 1, 1, 't', ?2, 'al', 'aa', 1.0, 0, '[]', '[]', '[]')",
        params![path, artist],
    )
    .unwrap();
}

/// Play stats: counts and ordering; historical paths not in library count toward total but not rankings.
/// Artist and recent lists include zero-play tracks (at the end); top tracks also include them at the end.
#[test]
fn play_stats_counts_and_orders() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    track(&conn, "a", "X");
    track(&conn, "b", "X");
    track(&conn, "c", "Y");
    track(&conn, "d", "Z"); // zero plays
    // a*3, c*2, b*1, plus an orphan record (file no longer in library).
    for (p, at) in [
        ("a", 1),
        ("c", 2),
        ("a", 3),
        ("b", 4),
        ("c", 5),
        ("a", 6),
        ("gone", 7),
    ] {
        record_play_on(&conn, p, at, 1.0).unwrap();
    }
    let s = play_stats_on(&conn, 4, 0, 0, 10).unwrap();
    assert_eq!(s.total, 7);
    assert_eq!(s.since, 3); // played_at 5, 6, 7
    assert_eq!(s.week_secs, 7.0); // all played_at >= 0 count
    // Zero-play track d appears at the end with count 0.
    assert_eq!(
        s.top_tracks,
        vec![
            ("a".to_owned(), 3),
            ("c".to_owned(), 2),
            ("b".to_owned(), 1),
            ("d".to_owned(), 0)
        ]
    );
    // Artist play breakdown grouped by raw tag (not truncated): X = a*3 + b*1, last 6;
    // Y = c*2, last 5; zero-play Z has count 0 and last 0 at the end.
    assert_eq!(
        s.artist_plays,
        vec![
            ("X".to_owned(), 4, 6),
            ("Y".to_owned(), 2, 5),
            ("Z".to_owned(), 0, 0)
        ]
    );
    // Deduplicated, newest first; zero-play d is last.
    assert_eq!(s.recent, vec!["a", "c", "b", "d"]);
}

/// File move/rename: play records move to the new path.
#[test]
fn play_stats_follow_move() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    track(&conn, "/m/a.flac", "X");
    record_play_on(&conn, "/m/a.flac", 1, 10.0).unwrap();
    move_meta_on(
        &conn,
        &[("/m/a.flac".to_owned(), "/n/a.flac".to_owned(), 1, 1)],
    )
    .unwrap();
    let s = play_stats_on(&conn, 0, 0, 0, 10).unwrap();
    assert_eq!(s.total, 1);
    // Metadata row and play records move together to the new path.
    assert_eq!(s.top_tracks, vec![("/n/a.flac".to_owned(), 1)]);
    assert_eq!(s.recent, vec!["/n/a.flac"]);
}

/// Skip penalties: upsert, delete at 0, follow moves; existing v2 DBs gain the table.
#[test]
fn skip_penalties_roundtrip_and_follow_move() {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch(SCHEMA).unwrap();
    conn.pragma_update(None, "application_id", crate::conn::APP_ID)
        .unwrap();
    conn.pragma_update(None, "user_version", SCHEMA_VERSION)
        .unwrap();
    migrate(&conn).unwrap();
    assert_eq!(version(&conn), SCHEMA_VERSION);
    set_skip_penalty_on(&conn, "/m/a.flac", 1.0, 10).unwrap();
    set_skip_penalty_on(&conn, "/m/a.flac", 2.0, 20).unwrap();
    set_skip_penalty_on(&conn, "/m/b.flac", 1.0, 30).unwrap();
    set_skip_penalty_on(&conn, "/m/b.flac", 0.0, 40).unwrap();
    move_meta_on(
        &conn,
        &[("/m/a.flac".to_owned(), "/n/a.flac".to_owned(), 1, 1)],
    )
    .unwrap();
    assert_eq!(
        skip_penalties_on(&conn).unwrap(),
        vec![("/n/a.flac".to_owned(), 2.0, 20)]
    );
}

/// Like timestamps: weekly new count, unlike, 0-backfill, move tracking.
#[test]
fn likes_week_and_follow_move() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    conn.execute(
        "INSERT INTO likes (path, liked_at) VALUES
         ('a', 100), ('b', 200), ('old', 0)",
        [],
    )
    .unwrap();
    conn.execute("DELETE FROM likes WHERE path = 'b'", [])
        .unwrap();
    // week_start=150: a(100) and old(0) are excluded.
    let s = play_stats_on(&conn, 0, 150, 0, 10).unwrap();
    assert_eq!(s.week_likes, 0);
    let s = play_stats_on(&conn, 0, 50, 0, 10).unwrap();
    assert_eq!(s.week_likes, 1, "only a with liked_at>=50 counts as new");
    // Like path follows move_meta.
    move_meta_on(&conn, &[("a".to_owned(), "/n/a".to_owned(), 1, 1)]).unwrap();
    let n: i64 = conn
        .query_row("SELECT COUNT(*) FROM likes WHERE path = '/n/a'", [], |r| {
            r.get(0)
        })
        .unwrap();
    assert_eq!(n, 1);
}

/// "Recently Added": `added_at` descending, tracks not in library excluded, follows move.
#[test]
fn new_added_orders_and_follows_move() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    track(&conn, "old", "X");
    track(&conn, "new", "X");
    conn.execute(
        "INSERT INTO added (path, added_at) VALUES ('new', 200), ('old', 100), ('gone', 300)",
        [],
    )
    .unwrap();
    let s = play_stats_on(&conn, 0, 0, 0, 10).unwrap();
    assert_eq!(
        s.new_added,
        vec!["new", "old"],
        "gone is not in library and excluded"
    );
    move_meta_on(&conn, &[("new".to_owned(), "/n/new".to_owned(), 1, 1)]).unwrap();
    let s = play_stats_on(&conn, 0, 0, 0, 10).unwrap();
    assert_eq!(
        s.new_added[0], "/n/new",
        "added timestamp follows move_meta"
    );
}

#[test]
fn update_added_inserts_ignores_existing_and_deletes_removed() {
    let mut conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    update_added_on(&mut conn, &["/m/a.flac".to_owned()], &[], 100).unwrap();
    // Second insert for existing path must preserve original timestamp 100.
    update_added_on(
        &mut conn,
        &["/m/a.flac".to_owned(), "/m/b.flac".to_owned()],
        &[],
        200,
    )
    .unwrap();
    let a_ts: i64 = conn
        .query_row(
            "SELECT added_at FROM added WHERE path = '/m/a.flac'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    let b_ts: i64 = conn
        .query_row(
            "SELECT added_at FROM added WHERE path = '/m/b.flac'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(a_ts, 100);
    assert_eq!(b_ts, 200);

    update_added_on(&mut conn, &[], &["/m/a.flac".to_owned()], 300).unwrap();
    let count_a: i64 = conn
        .query_row(
            "SELECT count(*) FROM added WHERE path = '/m/a.flac'",
            [],
            |r| r.get(0),
        )
        .unwrap();
    assert_eq!(count_a, 0);
}

/// Consecutive listening days: deduplicated local day indices; counts to yesterday if not played today, resets on gap.
#[test]
fn streak_counts_consecutive_days() {
    // `days` is DESC-ordered local day indices.
    assert_eq!(streak_days(&[], 10), 0);
    assert_eq!(streak_days(&[10, 9, 8], 10), 3);
    assert_eq!(
        streak_days(&[9, 8, 7], 10),
        3,
        "not played today: yesterday's streak still counts"
    );
    assert_eq!(
        streak_days(&[8, 7], 10),
        0,
        "not played yesterday either: streak broken"
    );
    assert_eq!(
        streak_days(&[10, 8], 10),
        1,
        "gap in middle: only count most recent segment"
    );
    assert_eq!(streak_days(&[12, 11, 10, 9], 10), 2, "skip future days");
}

/// Clearing metadata (library rebuild / file deletion) preserves play records.
#[test]
fn play_stats_survive_clear() {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    track(&conn, "a", "X");
    record_play_on(&conn, "a", 1, 10.0).unwrap();
    conn.execute("DELETE FROM tracks", []).unwrap();
    let n: i64 = conn
        .query_row("SELECT count(*) FROM plays", [], |r| r.get(0))
        .unwrap();
    assert_eq!(n, 1);
    let s = play_stats_on(&conn, 0, 0, 0, 10).unwrap();
    assert_eq!(s.total, 1); // History remains
    assert!(s.top_tracks.is_empty()); // Rankings only show tracks still in library
}

/// Tag history: round-trip batches & snapshots, path filtering, three cover states,
/// eviction of oldest batches beyond retention limit, and move/delete tracking.
#[test]
fn tag_history_roundtrip_retention_and_follow() {
    use crate::history::*;
    use std::collections::HashSet;
    let mut conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    let snap = |path: &str, cover| TagSnapshot {
        path: path.to_owned(),
        fields: vec![("Artist".to_owned(), format!("old {path}"))],
        cover,
    };
    let b = add_tag_batch_on(
        &mut conn,
        "Artist",
        100,
        &[
            snap("a.flac", None),
            snap("b.flac", Some(None)),
            snap(
                "c.flac",
                Some(Some((vec![1, 2, 3], "image/png".to_owned()))),
            ),
        ],
    )
    .unwrap();
    let batches = tag_batches_on(&conn).unwrap();
    assert_eq!(batches.len(), 1);
    assert_eq!(batches[0].id, b);
    assert_eq!(batches[0].summary, "Artist");
    assert_eq!(batches[0].paths.len(), 3);

    let details = tag_batch_details_on(&conn).unwrap();
    assert_eq!(details.len(), 1);
    assert_eq!(details[0].snapshots.len(), 3);
    assert!(!details[0].snapshots[0].cover_touched);
    assert!(!details[0].snapshots[0].had_cover);
    assert!(details[0].snapshots[1].cover_touched);
    assert!(!details[0].snapshots[1].had_cover);
    assert!(details[0].snapshots[2].cover_touched);
    assert!(details[0].snapshots[2].had_cover);
    assert_eq!(
        details[0].snapshots[0].fields,
        vec![("Artist".to_owned(), "old a.flac".to_owned())]
    );

    let only: HashSet<String> = ["a.flac", "c.flac"].iter().map(|s| s.to_string()).collect();
    let snaps = tag_snapshots_on(&conn, b, &only).unwrap();
    assert_eq!(snaps.len(), 2);
    assert_eq!(snaps[0].cover, None);
    assert_eq!(
        snaps[1].cover,
        Some(Some((vec![1, 2, 3], "image/png".to_owned())))
    );
    assert_eq!(
        snaps[0].fields,
        vec![("Artist".to_owned(), "old a.flac".to_owned())]
    );
    let all: HashSet<String> = ["b.flac"].iter().map(|s| s.to_string()).collect();
    assert_eq!(
        tag_snapshots_on(&conn, b, &all).unwrap()[0].cover,
        Some(None)
    );

    // Move follows, delete clears; emptied batches are no longer listed.
    conn.execute(
        "UPDATE tag_snapshots SET path = 'z.flac' WHERE path = 'a.flac'",
        [],
    )
    .unwrap();
    remove_meta_on(&conn, "b.flac").unwrap();
    remove_meta_on(&conn, "c.flac").unwrap();
    assert_eq!(
        tag_batches_on(&conn).unwrap()[0].paths,
        vec!["z.flac".to_owned()]
    );
    remove_meta_on(&conn, "z.flac").unwrap();
    assert!(tag_batches_on(&conn).unwrap().is_empty());

    // Keep only the most recent KEEP_BATCHES batches.
    for i in 0..(KEEP_BATCHES + 5) {
        add_tag_batch_on(
            &mut conn,
            &format!("b{i}"),
            i as u64,
            &[snap("p.flac", None)],
        )
        .unwrap();
    }
    let batches = tag_batches_on(&conn).unwrap();
    assert_eq!(batches.len(), KEEP_BATCHES);
    assert_eq!(batches[0].summary, format!("b{}", KEEP_BATCHES + 4));
}

/// `flush` waits for the writer thread to finish previously queued tasks (relied upon before exit).
#[test]
fn flush_waits_for_queued_jobs() {
    use std::sync::atomic::{AtomicBool, Ordering};
    let done = Arc::new(AtomicBool::new(false));
    let flag = done.clone();
    crate::later(move || {
        std::thread::sleep(std::time::Duration::from_millis(50));
        flag.store(true, Ordering::SeqCst);
    });
    assert!(crate::flush(std::time::Duration::from_secs(2)));
    assert!(done.load(Ordering::SeqCst));
}

// --- Playlists ---------------------------------------------------------------

fn playlist_db() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    migrate(&conn).unwrap();
    conn
}

const PLAYLISTS_JSON: &str = r#"{"playlists":[
  {"id":3,"name":"Favorites","kind":"manual","tracks":["/m/b.flac","/m/a.flac"],"favorite":true},
  {"id":1,"name":"Manual","kind":"manual","tracks":["/m/x/1.mp3","/m/x/2.mp3","/m/y.mp3"]},
  {"id":7,"name":"Smart","kind":"smart","rule":{"match_all":false,"conditions":[{"field":"bit_rate","op":"greater","value":"256"}],"sort":"year_desc","limit":25}}
]}"#;

#[test]
fn playlists_json_imports_once_and_round_trips() {
    let dir = std::env::temp_dir().join(format!("zeo-db-pl-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("playlists.json");
    std::fs::write(&file, PLAYLISTS_JSON).unwrap();
    let conn = playlist_db();
    assert!(crate::playlists::import_json_once(&conn, &file));
    assert!(!file.exists(), "renamed after import");
    assert!(dir.join("playlists.json.bak").exists());
    let lists = crate::playlists::load(&conn).unwrap();
    assert_eq!(
        lists.iter().map(|l| l.id).collect::<Vec<_>>(),
        vec![3, 1, 7],
        "preserve file order"
    );
    assert!(lists[0].favorite && !lists[0].smart);
    assert_eq!(lists[0].tracks, vec!["/m/b.flac", "/m/a.flac"]);
    assert_eq!(lists[1].tracks.len(), 3);
    let rule: serde_json::Value = serde_json::from_str(lists[2].rule.as_deref().unwrap()).unwrap();
    assert_eq!(rule["sort"], "year_desc");
    assert_eq!(rule["limit"], 25);
    assert!(lists[2].tracks.is_empty());
    // Second run: table is non-empty, no longer imports (.bak is not treated as source either).
    std::fs::write(&file, PLAYLISTS_JSON).unwrap();
    assert!(!crate::playlists::import_json_once(&conn, &file));
    assert!(file.exists());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn corrupt_playlists_json_is_left_alone() {
    let dir = std::env::temp_dir().join(format!("zeo-db-pl-bad-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let file = dir.join("playlists.json");
    std::fs::write(&file, "{not json").unwrap();
    let conn = playlist_db();
    assert!(!crate::playlists::import_json_once(&conn, &file));
    assert!(file.exists(), "corrupt file left intact");
    assert!(crate::playlists::load(&conn).unwrap().is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn playlist_rows_replace_and_parse() {
    let lists = crate::playlists::parse_json(PLAYLISTS_JSON.as_bytes()).unwrap();
    let mut conn = playlist_db();
    crate::playlists::replace_in(&mut conn, &lists).unwrap();
    assert_eq!(crate::playlists::load(&conn).unwrap(), lists);
    assert!(crate::playlists::parse_json(br#"{"playlists":[{"id":1}]}"#).is_none());
}

#[test]
fn wal_db_optimize_on_separate_connection() {
    let dir = std::env::temp_dir().join(format!("zeo-db-opt-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let db_path = dir.join("zeo-player.db");
    let conn = crate::conn::open(&db_path).unwrap();
    for i in 0..50 {
        record_play_on(&conn, &format!("/m/track-{i}.flac"), i, 120.0).unwrap();
    }

    // Optimize via a separate connection while the main connection remains open.
    crate::conn::optimize_file(&db_path).unwrap();

    let stat_rows: i64 = conn
        .query_row("SELECT count(*) FROM sqlite_stat1", [], |r| r.get(0))
        .unwrap();
    assert!(stat_rows > 0, "sqlite_stat1 should be populated");
    assert_eq!(play_stats_on(&conn, 0, 0, 0, 100).unwrap().total, 50);

    drop(conn);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn migrate_keeps_upgraded_dbs_pending_until_completed() {
    // Fresh DB jumps straight to SCHEMA_VERSION (no legacy cover cache to migrate).
    let fresh = Connection::open_in_memory().unwrap();
    migrate(&fresh).unwrap();
    assert_eq!(version(&fresh), SCHEMA_VERSION);

    // Existing beta v1 DB stays at 1 until cover migration calls complete_migration(2).
    let v1 = Connection::open_in_memory().unwrap();
    v1.execute_batch(SCHEMA).unwrap();
    v1.pragma_update(None, "application_id", crate::conn::APP_ID)
        .unwrap();
    v1.pragma_update(None, "user_version", 1).unwrap();
    migrate(&v1).unwrap();
    assert_eq!(version(&v1), SQL_BASELINE_VERSION);
    complete_migration_on(&v1, SCHEMA_VERSION).unwrap();
    assert_eq!(version(&v1), SCHEMA_VERSION);
    // Never downgrades.
    complete_migration_on(&v1, 1).unwrap();
    assert_eq!(version(&v1), SCHEMA_VERSION);

    // Pre-beta DB (application_id = 0, user_version = 12) also lands at 1 until completed.
    let legacy = Connection::open_in_memory().unwrap();
    legacy.execute_batch(SCHEMA).unwrap();
    legacy.pragma_update(None, "user_version", 12).unwrap();
    migrate(&legacy).unwrap();
    assert_eq!(version(&legacy), SQL_BASELINE_VERSION);
    complete_migration_on(&legacy, SCHEMA_VERSION).unwrap();
    assert_eq!(version(&legacy), SCHEMA_VERSION);
}
