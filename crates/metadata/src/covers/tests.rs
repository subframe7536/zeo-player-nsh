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

/// Corpus `sine.flac` has embedded red cover and same-dir blue `sine.png`: local-first
/// picks blue (sidecar), embedded-first picks red (`read_artwork`).
#[test]
fn cover_source_respects_local_first() {
    let path = std::path::Path::new(concat!(
        env!("CARGO_MANIFEST_DIR"),
        "/../..",
        "/.nsh/tmp/zeo-player-test-music/sine.flac"
    ));
    if !path.is_file() || find_sidecar(path).is_none() {
        eprintln!("skip: corpus missing (run node scripts/make-test-music.mjs)");
        return;
    }
    let hue_of = |src: Option<CoverSrc>| match src? {
        CoverSrc::Img(img) => palette_hue(&img).map(|(h, _)| h),
        CoverSrc::Raw(..) => None,
    };
    let local = hue_of(cover_source_for(path, true)).expect("sidecar should have dominant hue");
    assert!(
        (0.55..0.75).contains(&local),
        "local-first should pick blue sidecar: {local:.3}"
    );
    let embedded =
        hue_of(cover_source_for(path, false)).expect("embedded cover should have dominant hue");
    assert!(
        !(0.55..0.75).contains(&embedded),
        "embedded-first should pick red cover instead of blue sidecar: {embedded:.3}"
    );
}

/// Real track from ~/Music (skipped if absent): generate thumbnail and hit cache.
#[test]
fn thumbnails_are_small_jpegs() {
    let Some(home) = dirs::home_dir() else { return };
    let Some(file) = walkdir::WalkDir::new(home.join("Music"))
        .max_depth(3)
        .into_iter()
        .flatten()
        .map(|e| e.into_path())
        .find(|p| p.extension().is_some_and(|e| e == "flac" || e == "mp3"))
    else {
        eprintln!("skip: no tracks in ~/Music");
        return;
    };
    // SAFETY (test): only this test reads/writes this env var.
    unsafe { std::env::set_var("ZEO_PLAYER_CACHE_DIR", "/tmp/zeo-player-test-cache") };
    let _ = std::fs::remove_dir_all("/tmp/zeo-player-test-cache");
    let started = std::time::Instant::now();
    let Some(thumb) = cover_file(&file, THUMB) else {
        eprintln!("skip: {} has no cover", file.display());
        return;
    };
    let first = started.elapsed();
    let img = image::open(&thumb).expect("thumbnail should be decodable");
    assert!(img.width() <= THUMB && img.height() <= THUMB);
    let size = std::fs::metadata(&thumb).unwrap().len();
    let again = std::time::Instant::now();
    assert_eq!(cover_file(&file, THUMB), Some(thumb));
    eprintln!(
        "{} -> {}x{} {size} B, first {first:?}, cached {:?}",
        file.display(),
        img.width(),
        img.height(),
        again.elapsed()
    );
}

/// Multiple subscribers receive cover-done broadcasts simultaneously without stealing from each other.
#[test]
fn subscribe_done_broadcasts_to_all_subscribers() {
    let rx1 = subscribe_done();
    let rx2 = subscribe_done();
    let target = "/nonexistent/zeo-player-broadcast-test.flac";
    request(target, TINY);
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
    assert_eq!(wait(&rx1), (target.to_owned(), TINY, None));
    assert_eq!(wait(&rx2), (target.to_owned(), TINY, None));
}
