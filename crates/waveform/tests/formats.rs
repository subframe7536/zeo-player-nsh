use std::path::Path;
use zeo_codec::Source;

/// 2s sample per format (from `scripts/make-test-music.mjs` `zeo-player-test-formats`):
/// opens, decodes enough frames, seeks accurately at 1.0s, matches title/quality,
/// and generates waveform successfully.
#[test]
fn decodes_every_supported_format() {
    let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
        .join("../..")
        .join(".nsh/tmp/zeo-player-test-formats");
    if !dir.is_dir() {
        eprintln!("Skipped: missing {} test fixtures", dir.display());
        return;
    }
    // (filename, expected title, expected quality)
    let cases = [
        ("aac.m4a", "格式 aac", "Lossy"),
        ("alac.m4a", "格式 alac", "Lossless"),
        ("raw.aac", "", "Lossy"),
        ("vorbis.ogg", "格式 vorbis", "Lossy"),
        ("opus.opus", "格式 opus", "Lossy"),
        ("opus_in_ogg.ogg", "格式 ogg opus", "Lossy"),
        ("lossless.wv", "格式 wv", "Lossless"),
        ("pcm.aiff", "格式 pcm", "Lossless"),
        ("rg.flac", "格式 rg", "Lossless"),
    ];
    for (name, title, quality) in cases {
        let path = dir.join(name);
        let mut src = Source::open(&path).unwrap_or_else(|e| panic!("{name}: Source::open: {e}"));
        let channels = src.channels;
        let mut frames = 0usize;
        while let Some(block) = src
            .next_block()
            .unwrap_or_else(|e| panic!("{name}: next_block: {e}"))
        {
            frames += block.len() / channels;
        }
        assert!(
            frames as f64 >= src.sample_rate as f64 * 1.5,
            "{name}: insufficient decoded frames {frames} (sample_rate {})",
            src.sample_rate
        );
        match src.seek(1.0) {
            Ok(at) => assert!(
                (0.9..=1.05).contains(&at),
                "{name}: seek(1.0) landed at {at}"
            ),
            // Raw ADTS streams lack an index, so symphonia skips accurate seek—allow only here.
            Err(_) if name == "raw.aac" => {}
            Err(e) => panic!("{name}: seek(1.0): {e}"),
        }
        let meta =
            zeo_metadata::read_meta(&path).unwrap_or_else(|e| panic!("{name}: read_meta: {e}"));
        assert_eq!(meta.title, title, "{name}: title mismatch");
        assert_eq!(
            meta.quality.as_deref(),
            Some(quality),
            "{name}: quality mismatch"
        );
        zeo_waveform::waveform(&path).unwrap_or_else(|e| panic!("{name}: waveform: {e}"));
    }
}

/// Write a `secs`-second 16-bit mono PCM WAV: samples in second n equal n * 1000.
fn write_wav(path: &Path, rate: u32, secs: u32) {
    let frames = rate * secs;
    let mut bytes = Vec::new();
    let data_len = frames * 2;
    bytes.extend_from_slice(b"RIFF");
    bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
    bytes.extend_from_slice(b"WAVEfmt ");
    bytes.extend_from_slice(&16u32.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&1u16.to_le_bytes());
    bytes.extend_from_slice(&rate.to_le_bytes());
    bytes.extend_from_slice(&(rate * 2).to_le_bytes());
    bytes.extend_from_slice(&2u16.to_le_bytes());
    bytes.extend_from_slice(&16u16.to_le_bytes());
    bytes.extend_from_slice(b"data");
    bytes.extend_from_slice(&data_len.to_le_bytes());
    for i in 0..frames {
        let v = ((i / rate + 1) * 1000) as i16;
        bytes.extend_from_slice(&v.to_le_bytes());
    }
    std::fs::write(path, bytes).unwrap();
}

#[test]
fn decodes_cue_virtual_tracks() {
    let dir = std::env::temp_dir().join(format!("zeo-cue-test-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let rate = 8000;
    // CUE referencing a different extension still resolves by stem (intentionally .flac here).
    write_wav(&dir.join("Album.wav"), rate, 6);
    let cue = dir.join("Album.cue");
    std::fs::write(
        &cue,
        "PERFORMER \"Band\"\nTITLE \"Album\"\nREM DATE 2001\nFILE \"Album.flac\" WAVE\n\
TRACK 01 AUDIO\nTITLE \"One\"\nINDEX 01 00:00:00\n\
TRACK 02 AUDIO\nTITLE \"Two\"\nINDEX 01 00:02:00\n\
TRACK 03 AUDIO\nTITLE \"Three\"\nPERFORMER \"Guest\"\nINDEX 01 00:05:00\n",
    )
    .unwrap();

    let (tracks, audio) = zeo_metadata::cue::expand(&cue);
    assert_eq!(tracks.len(), 3);
    assert_eq!(audio, vec![dir.join("Album.wav")]);

    let two = Path::new(&tracks[1]);
    assert!(zeo_metadata::cue::exists(two));
    let meta = zeo_metadata::read_meta(two).unwrap();
    assert_eq!(meta.title, "Two");
    assert_eq!(meta.artist, "Band");
    assert_eq!(meta.album, "Album");
    assert_eq!(meta.year, Some(2001));
    assert_eq!(meta.track, Some(2));
    assert_eq!(meta.track_total, Some(3));
    assert!((meta.duration - 3.0).abs() < 0.01, "{}", meta.duration);
    let three = zeo_metadata::read_meta(Path::new(&tracks[2])).unwrap();
    assert_eq!(three.artist, "Guest");
    assert!((three.duration - 1.0).abs() < 0.01, "{}", three.duration);

    // Decoding outputs only this track's range: seconds 2..5 (samples 3000 / 4000 / 5000).
    let mut src = Source::open(two).unwrap();
    let mut samples = Vec::new();
    while let Some(block) = src.next_block().unwrap() {
        samples.extend_from_slice(block);
    }
    assert_eq!(samples.len(), (rate * 3) as usize);
    let level = |s: f32| (s * 32768.0).round() as i32;
    assert_eq!(level(samples[0]), 3000);
    assert_eq!(level(*samples.last().unwrap()), 5000);

    // Seek is relative to track start.
    let at = src.seek(1.5).unwrap();
    assert!((0.0..=1.5).contains(&at) && at > 1.0, "{at}");
    let block = src.next_block().unwrap().unwrap();
    assert_eq!(level(block[0]), 4000);

    let entry = zeo_metadata::MetaCache::global().entry(two).unwrap();
    assert!(entry.size > 0);
    assert!(zeo_waveform::waveform(two).is_ok());

    let _ = std::fs::remove_dir_all(&dir);
}
