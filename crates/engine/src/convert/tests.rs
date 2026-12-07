use super::*;
use crate::codec::Source;

/// Local ffmpeg; related tests skip if missing (CI machines may not have it).
fn ff() -> Option<PathBuf> {
    let found = find_in_path();
    if found.is_none() {
        eprintln!("Skipped: ffmpeg not found");
    }
    found
}

/// Write a `secs`-second 16-bit stereo PCM WAV (different L/R channels to catch interleave bugs).
fn write_wav(path: &Path, rate: u32, secs: u32) {
    let frames = rate * secs;
    let data_len = frames * 4;
    let mut b = Vec::new();
    b.extend_from_slice(b"RIFF");
    b.extend_from_slice(&(36 + data_len).to_le_bytes());
    b.extend_from_slice(b"WAVEfmt ");
    b.extend_from_slice(&16u32.to_le_bytes());
    b.extend_from_slice(&1u16.to_le_bytes());
    b.extend_from_slice(&2u16.to_le_bytes());
    b.extend_from_slice(&rate.to_le_bytes());
    b.extend_from_slice(&(rate * 4).to_le_bytes());
    b.extend_from_slice(&4u16.to_le_bytes());
    b.extend_from_slice(&16u16.to_le_bytes());
    b.extend_from_slice(b"data");
    b.extend_from_slice(&data_len.to_le_bytes());
    for i in 0..frames {
        let t = i as f32 / rate as f32;
        let l = ((t * 440.0 * std::f32::consts::TAU).sin() * 8000.0) as i16;
        let r = -l / 2;
        b.extend_from_slice(&l.to_le_bytes());
        b.extend_from_slice(&r.to_le_bytes());
    }
    std::fs::write(path, b).unwrap();
}

/// Decode all samples.
fn decode_all(path: &Path) -> (u32, usize, Vec<f32>) {
    let mut src = Source::open(path).unwrap_or_else(|e| panic!("{}: {e}", path.display()));
    let mut out = Vec::new();
    while let Some(block) = src.next_block().unwrap() {
        out.extend_from_slice(block);
    }
    (src.sample_rate, src.channels, out)
}

fn temp_dir(name: &str) -> PathBuf {
    let dir = std::env::temp_dir().join(format!("zeo-convert-{name}-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    dir
}

/// Lossless formats (FLAC / ALAC / WAV / AIFF) round-trip: samples match and tags copy over.
#[test]
fn lossless_formats_round_trip() {
    let Some(ff) = ff() else { return };
    let dir = temp_dir("lossless");
    let src = dir.join("src.wav");
    write_wav(&src, 22_050, 2);
    // Write a title to the source file first to verify tag copying.
    let edits = zeo_metadata::write::TagEdits {
        fields: vec![(
            zeo_metadata::write::TagField::Title,
            zeo_metadata::write::Edit::Set("RoundTrip".into()),
        )],
        ..Default::default()
    };
    zeo_metadata::write::write_tags(&src, &edits).unwrap();
    let (_, _, original) = decode_all(&src);
    let cancel = AtomicBool::new(false);
    for format in [Format::Flac, Format::Alac, Format::Wav, Format::Aiff] {
        let opts = Options {
            format,
            out_dir: Some(dir.join("out")),
            ..Options::default()
        };
        let dest = output_path(&src, &opts);
        assert_eq!(dest, dir.join("out").join(format!("src.{}", format.ext())));
        let outcome = convert_one(&src, &dest, &opts, Some(&ff), &cancel);
        assert_eq!(outcome, Outcome::Done { warning: None }, "{format:?}");
        let (rate, channels, samples) = decode_all(&dest);
        assert_eq!((rate, channels), (22_050, 2), "{format:?}");
        assert_eq!(samples.len(), original.len(), "{format:?}");
        let worst = samples
            .iter()
            .zip(&original)
            .map(|(a, b)| (a - b).abs())
            .fold(0.0f32, f32::max);
        assert!(worst < 1e-6, "{format:?}: max error {worst}");
        let meta = zeo_metadata::read_meta(&dest).unwrap();
        assert_eq!(meta.title, "RoundTrip", "{format:?}");
        assert_eq!(meta.bit_depth, Some(16), "{format:?}");
        // Second run skips when overwrite=false; no leftover temp files.
        assert!(matches!(
            convert_one(&src, &dest, &opts, Some(&ff), &cancel),
            Outcome::Skipped(_)
        ));
    }
    let leftovers: Vec<_> = std::fs::read_dir(dir.join("out"))
        .unwrap()
        .filter_map(|e| e.ok())
        .filter(|e| e.file_name().to_string_lossy().contains("zeo-part"))
        .collect();
    assert!(leftovers.is_empty());
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn bit_depth_24_and_same_path_guard() {
    let Some(ff) = ff() else { return };
    let dir = temp_dir("depth");
    let src = dir.join("a.wav");
    write_wav(&src, 8000, 1);
    let cancel = AtomicBool::new(false);
    let opts = Options {
        format: Format::Flac,
        bit_depth: BitDepth::B24,
        ..Options::default()
    };
    let dest = output_path(&src, &opts);
    assert_eq!(dest, dir.join("a.flac"));
    assert_eq!(
        convert_one(&src, &dest, &opts, Some(&ff), &cancel),
        Outcome::Done { warning: None }
    );
    assert_eq!(zeo_metadata::read_meta(&dest).unwrap().bit_depth, Some(24));
    // WAV -> WAV in same dir: destination is source, must not overwrite itself.
    let same = Options {
        format: Format::Wav,
        overwrite: true,
        ..Options::default()
    };
    assert!(matches!(
        convert_one(&src, &output_path(&src, &same), &same, Some(&ff), &cancel),
        Outcome::Skipped(_)
    ));
    // Fails immediately when ffmpeg is missing.
    let mp3 = Options {
        format: Format::Mp3,
        ..Options::default()
    };
    assert!(matches!(
        convert_one(&src, &output_path(&src, &mp3), &mp3, None, &cancel),
        Outcome::Failed(_)
    ));
    let _ = std::fs::remove_dir_all(&dir);
}

/// Lossy formats: decodable, accurate duration, 2 channels.
#[test]
fn lossy_formats_convert() {
    let Some(ff) = ff() else { return };
    let dir = temp_dir("ffmpeg");
    let src = dir.join("src.wav");
    write_wav(&src, 44_100, 2);
    let cancel = AtomicBool::new(false);
    for format in [Format::Mp3, Format::Aac, Format::Alac, Format::Opus] {
        let opts = Options {
            format,
            bitrate_kbps: format.default_bitrate(),
            ..Options::default()
        };
        let dest = output_path(&src, &opts);
        let outcome = convert_one(&src, &dest, &opts, Some(&ff), &cancel);
        assert!(
            matches!(outcome, Outcome::Done { .. }),
            "{format:?}: {outcome:?}"
        );
        let meta = zeo_metadata::read_meta(&dest).unwrap();
        assert!(
            (meta.duration - 2.0).abs() < 0.1,
            "{format:?}: {}",
            meta.duration
        );
        let (_, channels, samples) = decode_all(&dest);
        assert_eq!(channels, 2, "{format:?}");
        assert!(!samples.is_empty(), "{format:?}");
        let _ = std::fs::remove_file(&dest);
    }
    let _ = std::fs::remove_dir_all(&dir);
}

/// CUE tracks: named `"<track> - <title>"`, slices only track range, takes tags from CUE.
#[test]
fn cue_tracks_get_numbered_names() {
    let Some(ff) = ff() else { return };
    let dir = temp_dir("cue");
    write_wav(&dir.join("Album.wav"), 8000, 4);
    let cue = dir.join("Album.cue");
    std::fs::write(
        &cue,
        "TITLE \"A\"\nFILE \"Album.wav\" WAVE\nTRACK 01 AUDIO\nTITLE \"One/Two\"\nINDEX 01 00:00:00\n\
TRACK 02 AUDIO\nTITLE \"Three\"\nINDEX 01 00:01:00\n",
    )
    .unwrap();
    let track = PathBuf::from(zeo_metadata::cue::virtual_path(&cue, 2));
    let opts = Options::default();
    let dest = output_path(&track, &opts);
    assert_eq!(dest, dir.join("02 - Three.flac"));
    let cancel = AtomicBool::new(false);
    assert_eq!(
        convert_one(&track, &dest, &opts, Some(&ff), &cancel),
        Outcome::Done { warning: None }
    );
    let meta = zeo_metadata::read_meta(&dest).unwrap();
    assert_eq!(meta.title, "Three");
    assert_eq!(meta.album, "A");
    assert!((meta.duration - 3.0).abs() < 0.01, "{}", meta.duration);
    // Range: seconds 1..4, frame count matches.
    let (rate, channels, samples) = decode_all(&dest);
    assert_eq!(samples.len(), (rate * 3) as usize * channels);
    // Slash in title is sanitized so it doesn't create a subdirectory.
    let first = output_path(Path::new(&zeo_metadata::cue::virtual_path(&cue, 1)), &opts);
    assert_eq!(first.parent(), Some(dir.as_path()));
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn summary_describes_results() {
    let s = Summary {
        converted: 3,
        skipped: 1,
        failed: vec![("/m/x.flac".into(), "corrupt".into())],
        cancelled: true,
        ..Summary::default()
    };
    assert_eq!(
        s.describe(),
        "Converted 3, skipped 1 (already exists), failed 1 (x.flac: corrupt), cancelled"
    );
}
