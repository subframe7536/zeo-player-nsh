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
    assert_eq!(fs::read(&updated).unwrap(), bytes);
    assert_eq!(fs::read_dir(updated.parent().unwrap()).unwrap().count(), 1);
    evict(&track);
    assert!(!updated.exists());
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
