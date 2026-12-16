use super::*;

/// Palette extraction: solid color yields dominant hue; gray yields no accent color.
#[test]
fn palette_hue_picks_the_saturated_color() {
    let red = image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
        64,
        64,
        image::Rgb([220, 30, 40]),
    ));
    let (h, s) = palette_hue(&red).expect("red image should have dominant hue");
    assert!((h - 0.0).abs() < 0.02 || h > 0.98, "red hue near 0: {h}");
    assert!(s > 0.5, "saturation should be high: {s}");
    let gray = image::DynamicImage::ImageRgb8(image::RgbImage::from_pixel(
        64,
        64,
        image::Rgb([128, 128, 128]),
    ));
    assert_eq!(palette_hue(&gray), None, "gray image yields no accent");
}

/// sRGB -> HSL reference primaries and grays.
#[test]
fn hsl_of_primaries_and_grays() {
    let (h, s, l) = hsl_of(255, 0, 0);
    assert!((h - 0.0).abs() < 1e-6 && (s - 1.0).abs() < 1e-6 && (l - 0.5).abs() < 1e-6);
    let (h, _, l) = hsl_of(0, 255, 0);
    assert!((h - 1.0 / 3.0).abs() < 1e-6 && (l - 0.5).abs() < 1e-6);
    let (h, _, l) = hsl_of(0, 0, 255);
    assert!((h - 2.0 / 3.0).abs() < 1e-6 && (l - 0.5).abs() < 1e-6);
    let (_, s, l) = hsl_of(255, 255, 255);
    assert_eq!((s, l), (0.0, 1.0));
    let (_, s, l) = hsl_of(128, 128, 128);
    assert_eq!(s, 0.0);
    assert!((l - 128.0 / 255.0).abs() < 1e-6);
}

/// Corpus `sine.flac` (embedded red cover): read tags -> has_art -> read cover -> dominant hue.
#[test]
fn corpus_cover_pipeline() {
    let path = std::path::Path::new(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../..",
        "/.nsh/tmp/zeo-player-test-music/sine.flac"
    ));
    if !path.is_file() {
        eprintln!("skip: corpus missing (run node scripts/make-test-music.mjs)");
        return;
    }
    let info = crate::read_meta(path).expect("read_meta");
    assert!(info.has_art, "sine.flac should have embedded cover");
    let (bytes, mime) = crate::read_artwork(path).expect("read_artwork");
    let img = image::load_from_memory(&bytes).expect("decode cover");
    let hue = palette_hue(&img);
    assert!(
        hue.is_some(),
        "red cover should have dominant hue (mime={mime:?})"
    );
}

/// Sidecars are passed through; embedded previews share a single byte-exact
/// original with playback. Each test track gets its own isolated cache key.
#[test]
fn originals_follow_source_and_replace_old_versions() {
    let corpus = Path::new(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../.nsh/tmp/zeo-player-test-music/sine.flac"
    ));
    if !corpus.is_file() || find_sidecar(corpus).is_none() {
        return;
    }
    let dir = std::env::temp_dir().join(format!("zeo-originals-{}", std::process::id()));
    fs::create_dir_all(&dir).unwrap();
    let track = dir.join("track.flac");
    let local = track.with_extension("png");
    fs::copy(corpus, &track).unwrap();
    fs::copy(find_sidecar(corpus).unwrap(), &local).unwrap();
    let (bytes, _) = crate::read_artwork(&track).unwrap();
    assert_eq!(files::resolve(&track, true).unwrap(), local);
    let original = files::resolve(&track, false).unwrap();
    assert_eq!(original.parent(), Some(cache_dir().as_path()));
    assert_eq!(fs::read(&original).unwrap(), bytes);
    assert_eq!(embedded_cover_file(&track).unwrap(), original);
    fs::remove_file(&local).unwrap();
    assert_eq!(files::resolve(&track, true).unwrap(), original);
    use std::io::Write;
    fs::OpenOptions::new()
        .append(true)
        .open(&track)
        .unwrap()
        .write_all(&[0])
        .unwrap();
    let updated = embedded_cover_file(&track).unwrap();
    assert_ne!(original, updated);
    assert!(updated.exists());
    assert_eq!(updated.parent(), Some(cache_dir().as_path()));
    let stem = updated.file_stem().and_then(|s| s.to_str()).unwrap();
    assert_eq!(stem.len(), 16);
    assert!(stem.bytes().all(|b| b.is_ascii_hexdigit()));
    assert_eq!(fs::read(&updated).unwrap(), bytes);
    evict(&track);
    assert!(!updated.exists());
    let _ = fs::remove_file(&original);
    fs::remove_dir_all(dir).unwrap();
}

/// Migration collapses nested `<id>/<stamp>.<ext>` dirs into single-layer `<hash>.<ext>`,
/// drops legacy thumbnails and markers, and is idempotent.
#[test]
fn migrate_cache_flattens_subdirs_and_drops_legacy_thumbnails() {
    let dir = std::env::temp_dir().join(format!("zeo-migrate-cache-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    let id1 = 0x0123_4567_89ab_cdef_u64;
    let stamp1 = 0xfedc_ba98_7654_3210_u64;

    let sub = dir.join(format!("{id1:016x}"));
    fs::create_dir_all(&sub).unwrap();
    fs::write(sub.join(format!("{stamp1:016x}.jpg")), b"cover-bytes").unwrap();
    fs::write(sub.join(".writing"), b"partial").unwrap();

    fs::write(dir.join("1111222233334444-96.jpg"), b"thumb").unwrap();
    fs::write(dir.join("0027291ef4d8acec-224.jpg"), b"thumb-224").unwrap();
    fs::write(dir.join("07c25b865260ca48-160.jpg"), b"thumb-160").unwrap();
    fs::write(dir.join(".originals"), b"").unwrap();
    let already_single = dir.join("9999888877776666.webp");
    fs::write(&already_single, b"keep-me").unwrap();

    migrate_cache_in(&dir);

    let single1 = dir.join(format!("{:016x}.jpg", cover_hash(id1, stamp1)));
    assert_eq!(fs::read(&single1).unwrap(), b"cover-bytes");
    assert!(!sub.exists());
    assert!(!dir.join("1111222233334444-96.jpg").exists());
    assert!(!dir.join("0027291ef4d8acec-224.jpg").exists());
    assert!(!dir.join("07c25b865260ca48-160.jpg").exists());
    assert!(!dir.join(".originals").exists());
    assert!(!dir.join(".flat").exists());
    assert_eq!(fs::read(&already_single).unwrap(), b"keep-me");

    // Idempotent rerun: does not fail or touch migrated single-layer files.
    migrate_cache_in(&dir);
    assert_eq!(fs::read(&single1).unwrap(), b"cover-bytes");
    fs::remove_dir_all(dir).unwrap();
}

/// Multiple subscribers receive cover-done broadcasts simultaneously without stealing from each other.
#[test]
fn subscribe_done_broadcasts_to_all_subscribers() {
    let rx1 = subscribe_done();
    let rx2 = subscribe_done();
    let target = "/nonexistent/zeo-player-broadcast-test.flac";
    request(target);
    let wait = |rx: &std::sync::mpsc::Receiver<CoverDone>| {
        let deadline = std::time::Instant::now() + std::time::Duration::from_secs(2);
        loop {
            let left = deadline.saturating_duration_since(std::time::Instant::now());
            let item = rx
                .recv_timeout(left)
                .expect("should receive cover-done broadcast");
            if item.0 == target {
                return item;
            }
        }
    };
    assert_eq!(wait(&rx1), (target.to_owned(), None));
    assert_eq!(wait(&rx2), (target.to_owned(), None));
}

#[test]
fn prune_removes_orphans_and_stale_stamps() {
    use std::collections::HashSet;

    let dir = std::env::temp_dir().join(format!("zeo-prune-cache-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();

    let keep_hash1 = 0x1111_2222_3333_4444_u64;
    let keep_hash2 = 0x5555_6666_7777_8888_u64;
    let orphan_hash = 0xffff_eeee_dddd_cccc_u64;

    let keep_file = dir.join("keep.txt");
    let keep_exact = dir.join(format!("{keep_hash1:016x}.jpg"));
    let keep_cue = dir.join(format!("{keep_hash2:016x}.png"));
    let orphan = dir.join(format!("{orphan_hash:016x}.webp"));
    let fresh_tmp = dir.join(".writing-0123456789abcdef");

    for p in [&keep_file, &keep_exact, &keep_cue, &orphan, &fresh_tmp] {
        fs::write(p, b"x").unwrap();
    }

    let valid: HashSet<u64> = [keep_hash1, keep_hash2].into_iter().collect();
    prune_in(&dir, &valid);

    assert!(keep_file.exists());
    assert!(keep_exact.exists());
    assert!(keep_cue.exists());
    assert!(!orphan.exists());
    assert!(fresh_tmp.exists());
    fs::remove_dir_all(dir).unwrap();
}

#[test]
fn evict_with_stamp_removes_single_layer_cover() {
    let corpus = Path::new(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../../.nsh/tmp/zeo-player-test-music/sine.flac"
    ));
    if !corpus.is_file() {
        return;
    }
    let dir = std::env::temp_dir().join(format!("zeo-evict-stamp-{}", std::process::id()));
    let _ = fs::remove_dir_all(&dir);
    fs::create_dir_all(&dir).unwrap();
    let track = dir.join("track.flac");
    fs::copy(corpus, &track).unwrap();
    let (stamp, _) = crate::cue::stamp(&track).unwrap();
    let extracted = embedded_cover_file(&track).unwrap();
    assert!(extracted.exists());

    // Even after the source file is gone, evict_with_stamp removes its single-layer cover.
    fs::remove_file(&track).unwrap();
    evict_with_stamp(&track, stamp);
    assert!(!extracted.exists());
    fs::remove_dir_all(dir).unwrap();
}
