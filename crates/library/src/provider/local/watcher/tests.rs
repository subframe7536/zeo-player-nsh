use super::*;
use crate::config::ProviderId;

/// Create a track entry with only path, size, and mtime (all pairing uses).
fn track(path: &str, size: u64, modified: u64) -> TrackEntry {
    TrackEntry(std::sync::Arc::new(crate::config::TrackShared {
        provider: ProviderId::Local,
        path: path.to_owned(),
        file_name: Path::new(path)
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned(),
        album_artist: String::new(),
        genres: Vec::new(),
        artists: Vec::new(),
        size_bytes: size,
        modified,
        stamp: 0,
        meta: std::sync::Arc::new(zeo_metadata::MetaInfo::default()),
    }))
}

/// Write a file with known size and mtime (seconds), returning its path string.
fn write_file(dir: &Path, rel: &str, size: u64, modified: u64) -> String {
    let path = dir.join(rel);
    std::fs::create_dir_all(path.parent().unwrap()).unwrap();
    std::fs::write(&path, vec![0u8; size as usize]).unwrap();
    let times = std::fs::FileTimes::new()
        .set_modified(std::time::SystemTime::UNIX_EPOCH + Duration::from_secs(modified));
    std::fs::File::options()
        .write(true)
        .open(&path)
        .unwrap()
        .set_times(times)
        .unwrap();
    path.to_string_lossy().into_owned()
}

fn temp(tag: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("zeo-watch-test-{}-{tag}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

#[test]
fn is_under_checks_segments() {
    let sep = std::path::MAIN_SEPARATOR;
    assert!(is_under(
        &format!("{sep}m{sep}a{sep}b"),
        &format!("{sep}m{sep}a")
    ));
    assert!(!is_under(
        &format!("{sep}m{sep}ab"),
        &format!("{sep}m{sep}a")
    ));
    assert!(!is_under(
        &format!("{sep}m{sep}a"),
        &format!("{sep}m{sep}a")
    ));
}

#[test]
fn file_move_pairs_by_size_and_mtime() {
    let dir = temp(&line!().to_string());
    let to = write_file(&dir, "b.flac", 1234, 1700000000);
    let tracks = vec![track("/m/a.flac", 1234, 1700000000)];
    assert_eq!(
        find_dest("/m/a.flac", std::slice::from_ref(&to), &[], &tracks).as_deref(),
        Some(to.as_str())
    );
    // Size or mtime mismatch = not the same file.
    let tracks = vec![track("/m/a.flac", 1234, 1)];
    assert_eq!(
        find_dest("/m/a.flac", std::slice::from_ref(&to), &[], &tracks),
        None
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn ambiguous_candidates_do_not_pair() {
    let dir = temp(&line!().to_string());
    // Ambiguous when two destinations have identical stamps; leave to rescan.
    let a = write_file(&dir, "b.flac", 99, 1700000000);
    let b = write_file(&dir, "c.flac", 99, 1700000000);
    let tracks = vec![track("/m/a.flac", 99, 1700000000)];
    assert_eq!(find_dest("/m/a.flac", &[a, b], &[], &tracks), None);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn folder_move_pairs_when_children_match() {
    let dir = temp(&line!().to_string());
    let to = dir.join("renamed");
    let sep = std::path::MAIN_SEPARATOR;
    write_file(&to, &format!("a.flac"), 10, 1700000000);
    write_file(&to, &format!("sub{sep}b.flac"), 20, 1700000001);
    let to_str = to.to_string_lossy().into_owned();
    let tracks = vec![
        track(&format!("{sep}m{sep}album{sep}a.flac"), 10, 1700000000),
        track(
            &format!("{sep}m{sep}album{sep}sub{sep}b.flac"),
            20,
            1700000001,
        ),
    ];
    assert_eq!(
        find_dest(
            &format!("{sep}m{sep}album"),
            std::slice::from_ref(&to_str),
            &[],
            &tracks
        )
        .as_deref(),
        Some(to_str.as_str())
    );
    // Missing one child fails the folder pair.
    let tracks = vec![
        track(&format!("{sep}m{sep}album{sep}a.flac"), 10, 1700000000),
        track(&format!("{sep}m{sep}album{sep}gone.flac"), 30, 2),
    ];
    assert_eq!(
        find_dest(&format!("{sep}m{sep}album"), &[to_str], &[], &tracks),
        None
    );
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn pair_moves_covers_subtree_and_reports_leftovers() {
    let dir = temp(&line!().to_string());
    let sep = std::path::MAIN_SEPARATOR;
    let to = dir.join("renamed");
    let to_a = write_file(&to, "a.flac", 10, 1700000000);
    let stray = write_file(&dir, "new.flac", 5, 1700000000);
    let to_str = to.to_string_lossy().into_owned();
    let from_dir = format!("{sep}m{sep}album");
    let tracks = vec![track(&format!("{from_dir}{sep}a.flac"), 10, 1700000000)];
    // Folder + child each emit an Any event, plus one newly arriving file.
    let mut gones = vec![from_dir.clone(), format!("{from_dir}{sep}a.flac")];
    let presents = vec![to_str.clone(), to_a, stray];
    let (pairs, dirty) = pair_moves(&mut gones, &presents, &tracks);
    assert_eq!(pairs, vec![(from_dir, to_str)]);
    assert!(dirty, "unpaired new file should trigger rescan");
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn only_audio_and_folders_trigger() {
    assert!(relevant(Path::new("/m/a.flac")));
    assert!(relevant(Path::new("/m/a.MP3")));
    assert!(relevant(Path::new("/m/New Album")));
    assert!(!relevant(Path::new("/m/.DS_Store")));
    assert!(!relevant(Path::new("/m/cover.jpg")));
    assert!(!relevant(Path::new("/m/a.lrc")));
    assert!(!relevant(Path::new("/m/.a.flac.tmp")));
}

/// `cargo test -- --ignored watcher_rescans`: add, modify, and delete real files in a temp root.
#[test]
#[ignore = "touches the file system and waits for FSEvents"]
fn watcher_rescans_after_changes() {
    let music = dirs::audio_dir().expect("~/Music");
    let Some(sample) = walkdir::WalkDir::new(&music)
        .max_depth(3)
        .into_iter()
        .flatten()
        .map(|e| e.into_path())
        .find(|p| p.extension().is_some_and(|e| e == "flac"))
    else {
        return;
    };
    let root = PathBuf::from("/tmp/zeo-player-watch-root");
    let _ = std::fs::remove_dir_all(&root);
    std::fs::create_dir_all(&root).unwrap();
    // SAFETY(test): only this test reads/writes this env var.
    unsafe { std::env::set_var("ZEO_PLAYER_DATA_DIR", "/tmp/zeo-player-test-data-watch") };
    let _ = std::fs::remove_dir_all("/tmp/zeo-player-test-data-watch");
    let lib = library_store();
    lib.add_root(&root.to_string_lossy()).unwrap();
    let root = PathBuf::from(&lib.roots()[0]);
    assert_eq!(lib.scan(), 0);
    lib.set_watch(true);
    assert_eq!(status().roots, 1);
    let wait = |want: usize| {
        let deadline = Instant::now() + Duration::from_secs(10);
        while Instant::now() < deadline {
            if !lib.is_scanning() && lib.tracks().len() == want && status().last_rescan.is_some() {
                return true;
            }
            std::thread::sleep(Duration::from_millis(100));
        }
        false
    };
    // Added
    std::fs::copy(&sample, root.join("one.flac")).unwrap();
    std::fs::create_dir_all(root.join("sub")).unwrap();
    std::fs::copy(&sample, root.join("sub/two.flac")).unwrap();
    assert!(
        wait(2),
        "auto-scan after add: {} tracks",
        lib.tracks().len()
    );
    // Content changed: overwrite file, mtime changes -> re-read
    // (`std::fs::copy` preserves source mtime, which also verifies stamps check more than mtime.)
    let before = lib
        .tracks()
        .iter()
        .find(|t| t.path.ends_with("one.flac"))
        .unwrap()
        .stamp;
    std::fs::copy(&sample, root.join("one.flac")).unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    let mut after = before;
    while Instant::now() < deadline && after == before {
        std::thread::sleep(Duration::from_millis(100));
        after = lib
            .tracks()
            .iter()
            .find(|t| t.path.ends_with("one.flac"))
            .map_or(before, |t| t.stamp);
    }
    assert_ne!(after, before, "re-scanned after content change");
    // Deleted folder
    std::fs::remove_dir_all(root.join("sub")).unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline && lib.tracks().len() != 1 {
        std::thread::sleep(Duration::from_millis(100));
    }
    assert_eq!(lib.tracks().len(), 1, "auto-scan after delete");
    // Renamed: FSEvents doesn't correlate sides, pairs by stamp and updates
    // index path directly without a full rescan (track count unchanged).
    std::fs::rename(root.join("one.flac"), root.join("renamed.flac")).unwrap();
    let deadline = Instant::now() + Duration::from_secs(10);
    while Instant::now() < deadline
        && !lib
            .tracks()
            .iter()
            .any(|t| t.path.ends_with("renamed.flac"))
    {
        std::thread::sleep(Duration::from_millis(100));
    }
    assert!(
        lib.tracks()
            .iter()
            .any(|t| t.path.ends_with("renamed.flac")),
        "index path updated directly after rename"
    );
    assert!(
        !lib.tracks().iter().any(|t| t.path.ends_with("one.flac")),
        "old path removed from index"
    );
    // Stop watching: no longer scans
    lib.set_watch(false);
    assert_eq!(status().roots, 0);
    std::fs::copy(&sample, root.join("three.flac")).unwrap();
    std::thread::sleep(QUIET + Duration::from_secs(2));
    assert_eq!(lib.tracks().len(), 1, "does not scan when stopped");
}
