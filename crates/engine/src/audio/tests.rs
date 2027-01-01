use super::*;

#[test]
fn fade_ramps_over_the_configured_time() {
    // 200 ms @ 48 kHz: 9600 frames from 0 to 1.
    let step = fade_step(200, 48_000);
    assert!((1.0 / step - 9600.0).abs() < 0.5);
    assert_eq!(fade_step(0, 48_000), 1.0, "instant when fade is disabled");
    assert_eq!(fade_curve(0.0), 0.0);
    assert_eq!(fade_curve(1.0), 1.0);
    assert!((fade_curve(0.5) - 0.5).abs() < 1e-6);
    let shared = Shared {
        playing: AtomicBool::new(true),
        loading: AtomicBool::new(false),
        ready: AtomicBool::new(true),
        volume: AtomicU32::new(1f32.to_bits()),
        played: AtomicU64::new(0),
        listened: AtomicU64::new(0),
        dev_rate: AtomicU32::new(48_000),
        ring: {
            let ring = Ring::new();
            ring.init(48_000 * 2);
            assert_eq!(ring.push(&vec![1.0_f32; 48_000 * 2], 2), 48_000 * 2);
            ring
        },
        track: Mutex::new(Arc::new(TrackPublic::default())),
        fade_ms: AtomicU32::new(200),
        fade_target: AtomicU32::new(1f32.to_bits()),
        gain: AtomicU32::new(0f32.to_bits()),
        loop_mode: AtomicU8::new(0),
        cover_gen: AtomicU64::new(0),
        pause_on_device_change: AtomicBool::new(true),
        stats_min_percent: AtomicU32::new(DEFAULT_STATS_MIN_PERCENT),
        stats_min_secs: AtomicU32::new(DEFAULT_STATS_MIN_SECS),
        plays_gen: AtomicU64::new(0),
        rg_factor: AtomicU32::new(1f32.to_bits()),
        rg_config: Mutex::new(ReplayGainConfig::default()),
        eq_gen: AtomicU64::new(0),
        eq_config: Mutex::new(crate::eq::EqConfig::default()),
    };
    // Halfway after 100 ms (smoothstep(0.5) = 0.5), full after 200 ms.
    let mut eq = crate::eq::Equalizer::new();
    let mut starved = false;
    let mut buf = vec![0.0_f32; 4800 * 2];
    output_callback(&shared, &mut eq, &mut starved, &mut buf, 2);
    assert!(
        (buf[buf.len() - 1] - 0.5).abs() < 0.01,
        "{}",
        buf[buf.len() - 1]
    );
    assert!(
        buf.windows(2).all(|w| w[1] >= w[0] - 1e-6),
        "fade-in is monotonic"
    );
    output_callback(&shared, &mut eq, &mut starved, &mut buf, 2);
    assert!((buf[buf.len() - 1] - 1.0).abs() < 1e-3);
    // Fade out: target 0, silent after 200 ms.
    shared.fade_target.store(0f32.to_bits(), Ordering::Relaxed);
    let mut long = vec![0.0_f32; 9600 * 2];
    output_callback(&shared, &mut eq, &mut starved, &mut long, 2);
    assert!(
        long[long.len() - 1].abs() < 1e-6
            && f32::from_bits(shared.gain.load(Ordering::Relaxed)) == 0.0
    );
}

/// Play stats thresholds: either condition suffices; 0 disables; both 0 counts immediately.
#[test]
fn play_stats_threshold_rules() {
    // Default 60% / 30s on a 60s track.
    assert!(!counts_as_play(20.0, 60.0, 60, 30)); // 33% and <30s
    assert!(counts_as_play(30.0, 60.0, 60, 30)); // seconds reached
    assert!(counts_as_play(36.0, 60.0, 60, 30)); // 60% reached
    assert!(counts_as_play(60.0, 100.0, 60, 30)); // exact 60%
    // 0 = disable that condition.
    assert!(counts_as_play(1.0, 600.0, 0, 1)); // seconds only
    assert!(!counts_as_play(0.5, 600.0, 0, 1));
    assert!(counts_as_play(300.0, 600.0, 50, 0)); // percent only
    assert!(!counts_as_play(299.0, 600.0, 50, 0));
    // Both 0: counts on start.
    assert!(counts_as_play(0.0, 600.0, 0, 0));
    // Unknown/zero duration: percent disabled, seconds still apply.
    assert!(!counts_as_play(20.0, 0.0, 60, 30));
    assert!(counts_as_play(30.0, 0.0, 60, 30));
}

/// Ring buffer: preserves order, wraps around, writes whole frames only, and `clear` discards unplayed.
#[test]
fn ring_keeps_order_frames_and_discards_on_clear() {
    let ring = Ring::new();
    assert_eq!(
        ring.push(&[1.0, 2.0], 2),
        0,
        "writes nothing when unallocated"
    );
    ring.init(8);
    assert_eq!(ring.push(&[1.0, 2.0, 3.0, 4.0, 5.0, 6.0], 2), 6);
    assert_eq!(
        ring.push(&[7.0, 8.0, 9.0], 2),
        2,
        "incomplete frame left for caller"
    );
    let mut got = Vec::new();
    assert_eq!(ring.pop(4, |_, s| got.push(s)), 4);
    assert_eq!(got, [1.0, 2.0, 3.0, 4.0]);
    // Wrap around to the beginning slots.
    assert_eq!(ring.push(&[9.0, 10.0, 11.0, 12.0], 2), 4);
    got.clear();
    ring.pop(usize::MAX, |_, s| got.push(s));
    assert_eq!(got, [5.0, 6.0, 7.0, 8.0, 9.0, 10.0, 11.0, 12.0]);
    // Only newly written samples remain after clear.
    ring.push(&[1.0, 1.0], 2);
    ring.clear();
    assert_eq!(ring.len(), 0);
    ring.push(&[2.0, 2.0], 2);
    got.clear();
    ring.pop(usize::MAX, |_, s| got.push(s));
    assert_eq!(got, [2.0, 2.0]);
}

/// Concurrent producer/consumer: consumer observes a contiguous sequence without drops or duplicates.
#[test]
fn ring_is_consistent_across_threads() {
    let ring = Arc::new(Ring::new());
    ring.init(1024);
    const TOTAL: usize = 200_000;
    let producer = {
        let ring = ring.clone();
        std::thread::spawn(move || {
            let mut next = 0usize;
            while next < TOTAL {
                let chunk: Vec<f32> = (next..(next + 100).min(TOTAL)).map(|v| v as f32).collect();
                next += ring.push(&chunk, 1);
                std::thread::yield_now();
            }
        })
    };
    let mut expected = 0usize;
    while expected < TOTAL {
        ring.pop(256, |_, s| {
            assert_eq!(s as usize, expected);
            expected += 1;
        });
        std::thread::yield_now();
    }
    producer.join().unwrap();
}

/// 44.1 kHz -> 48 kHz (common Windows shared-mode pair) with MP3/FLAC-like variable
/// packet sizes: output is continuous without silent gaps or jumps, and length matches ratio.
#[test]
fn resampling_odd_packets_is_continuous() {
    let (from, to, ch) = (44_100_u32, 48_000_u32, 2_usize);
    let freq = 1000.0_f32;
    let total = from as usize * 2; // 2 s
    let input: Vec<f32> = (0..total)
        .flat_map(|i| {
            let v = (i as f32 * freq * std::f32::consts::TAU / from as f32).sin() * 0.5;
            [v, v]
        })
        .collect();
    let mut r = ResamplerState::new(from, to, ch).unwrap();
    let mut out = Vec::new();
    let sizes = [1152_usize, 4096, 576, 1000, 4608, 17];
    let (mut at, mut k) = (0, 0);
    while at < total {
        let n = sizes[k % sizes.len()].min(total - at);
        r.push(&input[at * ch..(at + n) * ch], &mut out).unwrap();
        at += n;
        k += 1;
    }
    let frames = out.len() / ch;
    let expected = total as f64 * to as f64 / from as f64;
    assert!(
        (frames as f64) > expected - 3000.0 && (frames as f64) <= expected + 10.0,
        "{frames} vs {expected}"
    );
    // Skip initial filter delay; subsequent sample deltas stay within sine max slope (+ margin).
    let max_step = 0.5 * freq * std::f32::consts::TAU / to as f32 * 1.3;
    let left: Vec<f32> = out.iter().step_by(ch).copied().collect();
    let worst = left[2048..]
        .windows(2)
        .map(|w| (w[1] - w[0]).abs())
        .fold(0.0_f32, f32::max);
    assert!(worst < max_step, "jump {worst} >= {max_step}");
}

/// Device event plan: Rerouted does not rebuild; Lost always pauses when playing;
/// Invalidated always rebuilds and pauses per preference.
#[test]
fn device_plan_decides_rebuild_and_pause() {
    for ev in [
        DeviceEvent::Rerouted,
        DeviceEvent::Invalidated,
        DeviceEvent::Lost,
    ] {
        for playing in [false, true] {
            for pref in [false, true] {
                let (rebuild, pause) = device_plan(ev, playing, pref);
                assert_eq!(
                    rebuild,
                    ev != DeviceEvent::Rerouted,
                    "{ev:?} playing={playing} pref={pref}"
                );
                let want_pause = playing && (pref || ev == DeviceEvent::Lost);
                assert_eq!(pause, want_pause, "{ev:?} playing={playing} pref={pref}");
            }
        }
    }
    // Key assertions called out explicitly (covered above, kept as documentation).
    assert_eq!(
        device_plan(DeviceEvent::Invalidated, true, false),
        (true, false)
    );
    assert_eq!(device_plan(DeviceEvent::Lost, true, false), (true, true));
}

/// Target fill never exceeds 2/3 of ring capacity even after switching to a higher-spec device.
#[test]
fn device_target_never_exceeds_capacity() {
    let capacity = 48_000 * 3 * 2;
    let target = target_for_spec(192_000, 8, capacity);
    assert!(target > 0);
    assert!(
        target <= capacity * 2 / 3,
        "{target} > {}",
        capacity * 2 / 3
    );
}

#[test]
fn tail_typestate_transitions() {
    let mut tail = Tail::streaming();
    assert!(!tail.is_draining());
    assert_eq!(tail.boundary(), None);
    assert!(tail.drain_mut().is_none());
    assert!(tail.promote().is_none());

    // Streaming -> Draining when no next track is available.
    assert!(!tail.on_eof(128, 1000, 2, || None));
    assert!(tail.is_draining());
    assert_eq!(tail.boundary(), None);
    assert_eq!(tail.drain_mut().map(|d| d.len), Some(128));
    assert!(tail.promote().is_none());

    // Cancel prefetch in Streaming/Draining is a no-op.
    tail.cancel_prefetch();
    assert!(tail.is_draining());

    // Direct typestate transitions on TailState<Streaming> -> Draining.
    let s = TailState::<Streaming>::new();
    let d = s.into_draining(64);
    assert_eq!(d.0.drain.len, 64);
}

/// ReplayGain factor: mode fallbacks, preamp, peak limiting, and upper clamp.
#[test]
fn replaygain_factor_follows_mode_and_fallbacks() {
    use crate::audio::ReplayGainMode::*;
    use zeo_metadata::ReplayGain;
    let cfg = |mode, preamp, fallback, clip| ReplayGainConfig {
        mode,
        preamp_db: preamp,
        fallback_db: fallback,
        clip_protect: clip,
    };
    let rg = |tg, tp, ag, ap| ReplayGain {
        track_gain: tg,
        track_peak: tp,
        album_gain: ag,
        album_peak: ap,
    };
    let near = |got: f32, want: f32, what: &str| {
        assert!((got - want).abs() < 1e-3, "{what}: {got} != {want}");
    };
    // Off -> 1.0; Track -6.02 dB -> ~0.5.
    assert_eq!(
        replaygain_factor(&cfg(Off, 0.0, 0.0, true), &rg(Some(-6.0), None, None, None)),
        1.0
    );
    near(
        replaygain_factor(
            &cfg(Track, 0.0, 0.0, true),
            &rg(Some(-6.02), None, None, None),
        ),
        0.5,
        "track -6.02dB",
    );
    // Album mode without album gain -> falls back to track gain.
    near(
        replaygain_factor(
            &cfg(Album, 0.0, 0.0, true),
            &rg(Some(-6.02), None, None, None),
        ),
        0.5,
        "album fallback to track",
    );
    // Album mode with album gain -> uses album gain.
    near(
        replaygain_factor(
            &cfg(Album, 0.0, 0.0, true),
            &rg(Some(-6.0), None, Some(-12.0), None),
        ),
        10f32.powf(-12.0 / 20.0),
        "album gain",
    );
    // Neither -> fallback_db.
    near(
        replaygain_factor(&cfg(Track, 0.0, -3.0, true), &rg(None, None, None, None)),
        10f32.powf(-3.0 / 20.0),
        "fallback",
    );
    // Preamp +6 dB cancels Track -6 dB -> ~1.
    near(
        replaygain_factor(
            &cfg(Track, 6.0, 0.0, true),
            &rg(Some(-6.0), None, None, None),
        ),
        1.0,
        "preamp combined",
    );
    // Clip protect: +6 dB gain with peak 0.8 -> clamped to 1/0.8.
    near(
        replaygain_factor(
            &cfg(Track, 0.0, 0.0, true),
            &rg(Some(6.0), Some(0.8), None, None),
        ),
        1.0 / 0.8,
        "clip protect",
    );
    // Without clip protect -> full +6 dB.
    near(
        replaygain_factor(
            &cfg(Track, 0.0, 0.0, false),
            &rg(Some(6.0), Some(0.8), None, None),
        ),
        10f32.powf(6.0 / 20.0),
        "no clip protect",
    );
    // Upper clamp at 4.0 (+12 dB).
    assert_eq!(
        replaygain_factor(
            &cfg(Track, 0.0, 0.0, false),
            &rg(Some(30.0), None, None, None)
        ),
        4.0
    );
}

/// Device buffer request: targets ~40ms; clamps to reported range, or requests fixed when Unknown.
#[test]
fn output_buffer_size_targets_forty_ms() {
    use cpal::{BufferSize, SupportedBufferSize};
    // 48 kHz -> 1920 frames (40ms), within range.
    assert_eq!(
        desired_buffer_size(&SupportedBufferSize::Range { min: 15, max: 4096 }, 48_000),
        BufferSize::Fixed(1920)
    );
    // Clamps to max or min when out of range.
    assert_eq!(
        desired_buffer_size(
            &SupportedBufferSize::Range {
                min: 128,
                max: 1024
            },
            48_000
        ),
        BufferSize::Fixed(1024)
    );
    assert_eq!(
        desired_buffer_size(
            &SupportedBufferSize::Range {
                min: 4096,
                max: 8192
            },
            44_100
        ),
        BufferSize::Fixed(4096)
    );
    // Unknown range (common on WASAPI) also requests fixed; caller falls back to default on error.
    assert_eq!(
        desired_buffer_size(&SupportedBufferSize::Unknown, 48_000),
        BufferSize::Fixed(1920)
    );
}

/// Peak limiting keeps output within 1.0.
#[test]
fn replaygain_factor_never_clips() {
    let cfg = ReplayGainConfig {
        mode: ReplayGainMode::Track,
        preamp_db: 0.0,
        fallback_db: 0.0,
        clip_protect: true,
    };
    let rg = zeo_metadata::ReplayGain {
        track_gain: Some(6.0),
        track_peak: Some(0.8),
        ..Default::default()
    };
    let factor = replaygain_factor(&cfg, &rg);
    assert!(
        (factor - 1.0 / 0.8).abs() < 1e-3,
        "{factor} != {}",
        1.0 / 0.8
    );
    assert!(factor <= 4.0);
}

/// Smart shuffle: deterministic for same seed/input; valid permutation; spreads
/// same-artist tracks apart.
#[test]
fn spread_order_is_deterministic_and_spreads_artists() {
    let artists: Vec<&str> = (0..30).map(|i| ["A", "B", "C"][i % 3]).collect();
    let order = spread_order(30, |i| artists[i], |_| 0.0, 42);
    assert_eq!(
        order,
        spread_order(30, |i| artists[i], |_| 0.0, 42),
        "must be deterministic for same seed"
    );
    let mut sorted = order.clone();
    sorted.sort();
    assert_eq!(
        sorted,
        (0..30).collect::<Vec<_>>(),
        "must be a full permutation"
    );
    // Longest same-artist run: pure random across 30 tracks / 3 artists often hits >=4; spread should be <=2.
    let mut run = 1;
    let mut worst = 1;
    for w in order.windows(2) {
        run = if artists[w[0]] == artists[w[1]] {
            run + 1
        } else {
            1
        };
        worst = worst.max(run);
    }
    assert!(worst <= 2, "longest same-artist run {worst} > 2");
    // Different seed should produce a different order.
    let other = spread_order(30, |i| artists[i], |_| 0.0, 7);
    assert_ne!(
        order, other,
        "different seed should produce different order"
    );
}

/// Weighted within group by `rand * (score + 1)`: higher-scored tracks appear
/// earlier more often (aggregated across multiple seeds).
#[test]
fn spread_order_weights_high_score_first_within_group() {
    // 4 tracks by one artist: index 0 has score 100, others 0.
    let artists = vec!["S"; 4];
    let mut first = 0usize;
    for seed in 0..64u64 {
        let order = spread_order(
            4,
            |i| artists[i],
            |i| if i == 0 { 100.0 } else { 0.0 },
            seed,
        );
        if order[0] == 0 {
            first += 1;
        }
    }
    assert!(
        first >= 40,
        "high-score track was first {first}/64 times; should bias earlier"
    );
}

#[test]
fn shuffle_paths_produce_identical_order_for_fixed_seed() {
    use std::collections::HashMap;
    use zeo_library::config::{ProviderId, TrackEntry, TrackShared};
    use zeo_library::index::Index;

    let make = |i: usize, artist: &str, album_artist: &str| {
        TrackEntry(Arc::new(TrackShared {
            provider: ProviderId::Local,
            path: format!("/m/t{i}.flac"),
            file_name: format!("t{i}.flac"),
            album_artist: album_artist.to_owned(),
            genres: Vec::new(),
            artists: Vec::new(),
            size_bytes: 0,
            modified: 0,
            stamp: 0,
            meta: Arc::new(zeo_metadata::MetaInfo {
                artist: artist.to_owned(),
                album_artist: album_artist.to_owned(),
                ..Default::default()
            }),
        }))
    };

    let tracks: Vec<TrackEntry> = (0..40)
        .map(|i| match i % 4 {
            0 => make(i, "Artist A", ""),
            1 => make(i, "", "Album Artist B"),
            2 => make(i, "Artist C", "Ignored"),
            _ => make(i, "", ""),
        })
        .collect();

    let base: Vec<String> = (0..10).map(|i| format!("/m/t{}.flac", i * 3)).collect();
    let short = shuffled_from_tracks(&base, &tracks, 999, true);
    let full = shuffled_from_tracks(&base, &tracks, 999, false);

    let by_path: HashMap<String, usize> = tracks
        .iter()
        .enumerate()
        .map(|(i, t)| (t.path.clone(), i))
        .collect();
    let ix = Index {
        tracks: Arc::new(tracks),
        by_path,
    };
    let warm_order = spread_order(
        base.len(),
        |i| {
            ix.get(base[i].as_str()).map_or("", |t| {
                if t.artist.is_empty() {
                    t.album_artist.as_str()
                } else {
                    t.artist.as_str()
                }
            })
        },
        |_| 3.0,
        999,
    );
    let warm: Vec<String> = warm_order.into_iter().map(|i| base[i].clone()).collect();

    assert_eq!(short, full);
    assert_eq!(warm, full);
}

fn write_wav(path: &std::path::Path, first_frame: &[i16]) {
    let channels = first_frame.len() as u16;
    let block_align = channels * 2;
    let frames: u32 = 4800;
    let data_bytes: u32 = frames * u32::from(block_align);
    let riff_size: u32 = 36 + data_bytes;
    let mut buf = Vec::with_capacity(44 + data_bytes as usize);
    buf.extend_from_slice(b"RIFF");
    buf.extend_from_slice(&riff_size.to_le_bytes());
    buf.extend_from_slice(b"WAVEfmt ");
    buf.extend_from_slice(&16u32.to_le_bytes());
    buf.extend_from_slice(&1u16.to_le_bytes()); // PCM
    buf.extend_from_slice(&channels.to_le_bytes());
    buf.extend_from_slice(&48_000u32.to_le_bytes());
    buf.extend_from_slice(&(48_000u32 * u32::from(block_align)).to_le_bytes());
    buf.extend_from_slice(&block_align.to_le_bytes());
    buf.extend_from_slice(&16u16.to_le_bytes());
    buf.extend_from_slice(b"data");
    buf.extend_from_slice(&data_bytes.to_le_bytes());
    for sample in first_frame {
        buf.extend_from_slice(&sample.to_le_bytes());
    }
    buf.resize(44 + data_bytes as usize, 0);
    std::fs::write(path, buf).unwrap();
}

#[test]
fn single_loop_repeats_on_natural_advance_but_switches_on_next_and_previous() {
    assert_eq!(advance(0, 0, LoopMode::Single), None);
    assert_eq!(advance(-1, 3, LoopMode::Single), None);
    assert_eq!(advance(1, 3, LoopMode::Single), Some(1));
    assert_eq!(advance(2, 3, LoopMode::List), Some(0));
    assert_eq!(advance(2, 3, LoopMode::Random), Some(0));

    assert_eq!(step(0, 0, true), None);
    assert_eq!(step(-1, 3, true), None);
    assert_eq!(step(0, 3, true), Some(1));
    assert_eq!(step(2, 3, true), Some(0));
    assert_eq!(step(0, 3, false), Some(2));
    assert_eq!(step(1, 3, false), Some(0));

    let dir = std::env::temp_dir().join(format!("zeo-engine-single-loop-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let paths: Vec<String> = ["a.wav", "b.wav", "c.wav"]
        .into_iter()
        .map(|name| {
            let p = dir.join(name);
            write_wav(&p, &[0, 0]);
            p.to_string_lossy().into_owned()
        })
        .collect();

    let queue = Arc::new(paths);
    let shared = Arc::new(Shared {
        playing: AtomicBool::new(false),
        loading: AtomicBool::new(false),
        ready: AtomicBool::new(false),
        volume: AtomicU32::new(1f32.to_bits()),
        played: AtomicU64::new(0),
        listened: AtomicU64::new(0),
        dev_rate: AtomicU32::new(48_000),
        ring: Ring::new(),
        track: Mutex::new(Arc::new(TrackPublic {
            path: Some(queue[0].clone()),
            queue: queue.clone(),
            queue_index: 0,
            ..Default::default()
        })),
        fade_ms: AtomicU32::new(0),
        fade_target: AtomicU32::new(0f32.to_bits()),
        gain: AtomicU32::new(0f32.to_bits()),
        loop_mode: AtomicU8::new(LoopMode::Single as u8),
        cover_gen: AtomicU64::new(0),
        pause_on_device_change: AtomicBool::new(true),
        stats_min_percent: AtomicU32::new(DEFAULT_STATS_MIN_PERCENT),
        stats_min_secs: AtomicU32::new(DEFAULT_STATS_MIN_SECS),
        plays_gen: AtomicU64::new(0),
        rg_factor: AtomicU32::new(1f32.to_bits()),
        rg_config: Mutex::new(ReplayGainConfig::default()),
        eq_gen: AtomicU64::new(0),
        eq_config: Mutex::new(crate::eq::EqConfig::default()),
    });
    let media = MediaSession::default();
    let mut loaded = None;
    let mut base_queue = queue.clone();

    handle_cmd(
        &shared,
        &media,
        &mut loaded,
        &mut base_queue,
        EngineCmd::Next,
        48_000,
        2,
    );
    {
        let t = shared.track.lock().unwrap();
        assert_eq!(t.queue_index, 1);
        assert_eq!(t.path.as_deref(), Some(queue[1].as_str()));
    }
    assert_eq!(shared.loop_mode(), LoopMode::Single);

    handle_cmd(
        &shared,
        &media,
        &mut loaded,
        &mut base_queue,
        EngineCmd::Previous,
        48_000,
        2,
    );
    handle_cmd(
        &shared,
        &media,
        &mut loaded,
        &mut base_queue,
        EngineCmd::Previous,
        48_000,
        2,
    );
    {
        let t = shared.track.lock().unwrap();
        assert_eq!(t.queue_index, 2);
        assert_eq!(t.path.as_deref(), Some(queue[2].as_str()));
    }
    assert_eq!(shared.loop_mode(), LoopMode::Single);
    drop(loaded);
    let _ = std::fs::remove_dir_all(&dir);
}

// --- Channel mapping (issue #40) ---------------------------------------------

fn layout(n: usize) -> zeo_codec::ChannelLayout {
    zeo_codec::ChannelLayout::from_count(n)
}

fn layout_5_1_side() -> zeo_codec::ChannelLayout {
    use zeo_codec::Speaker::*;
    zeo_codec::ChannelLayout::new(vec![
        FrontLeft,
        FrontRight,
        FrontCenter,
        Lfe,
        SideLeft,
        SideRight,
    ])
}

/// Output frame for a unit impulse on source channel `ch`.
fn impulse(map: &ChannelMap, ch: usize) -> Vec<f32> {
    let mut frame = vec![0.0; map.src_channels()];
    frame[ch] = 1.0;
    let mut out = Vec::new();
    map.apply(&frame, &mut out);
    out
}

fn mix(map: &ChannelMap, input: &[f32]) -> Vec<f32> {
    let mut out = Vec::new();
    map.apply(input, &mut out);
    out
}

#[test]
fn surround_to_stereo_keeps_sides_and_drops_lfe() {
    for (src, surrounds) in [
        (layout(6), vec![4, 5]),
        (layout_5_1_side(), vec![4, 5]),
        (layout(8), vec![4, 5, 6, 7]),
    ] {
        let n = src.len();
        let map = ChannelMap::new(src, 2);
        assert!(!map.is_passthrough());
        let fl = impulse(&map, 0);
        assert!(fl[0] > 0.0 && fl[1] == 0.0, "FL only on L: {fl:?}");
        let fr = impulse(&map, 1);
        assert!(fr[0] == 0.0 && fr[1] > 0.0, "FR only on R: {fr:?}");
        // Centre feeds both sides equally at -3 dB relative to the fronts.
        let c = impulse(&map, 2);
        assert_eq!(c[0], c[1]);
        assert!((c[0] / fl[0] - std::f32::consts::FRAC_1_SQRT_2).abs() < 1e-5);
        assert_eq!(impulse(&map, 3), vec![0.0, 0.0], "LFE excluded");
        for &ch in &surrounds {
            let s = impulse(&map, ch);
            let left = ch % 2 == 0;
            assert_eq!(s[if left { 1 } else { 0 }], 0.0, "ch{ch} stays on its side");
            let own = s[if left { 0 } else { 1 }];
            assert!((own / fl[0] - std::f32::consts::FRAC_1_SQRT_2).abs() < 1e-5);
        }
        // Full-scale in-phase input never clips.
        let out = mix(&map, &vec![1.0; n * 4]);
        assert!(out.iter().all(|s| s.abs() <= 1.0 + 1e-6), "{out:?}");
        assert!(
            (out[0] - 1.0).abs() < 1e-5,
            "normalised to exactly full scale"
        );
    }
}

#[test]
fn stereo_to_surround_feeds_fronts_only() {
    for n in [6, 8] {
        let map = ChannelMap::new(layout(2), n);
        let l = impulse(&map, 0);
        let r = impulse(&map, 1);
        let mut want_l = vec![0.0; n];
        want_l[0] = 1.0;
        let mut want_r = vec![0.0; n];
        want_r[1] = 1.0;
        assert_eq!(l, want_l);
        assert_eq!(r, want_r);
    }
}

#[test]
fn surround_layouts_convert_by_position() {
    // 5.1 back -> 7.1: back surrounds keep their slots, sides stay silent.
    let map = ChannelMap::new(layout(6), 8);
    for ch in 0..6 {
        let out = impulse(&map, ch);
        let hot: Vec<usize> = (0..8).filter(|&i| out[i] != 0.0).collect();
        assert_eq!(hot, vec![ch]);
        assert_eq!(out[ch], 1.0);
    }
    // 5.1 side -> 7.1: side surrounds go to the 7.1 side slots.
    let map = ChannelMap::new(layout_5_1_side(), 8);
    assert_eq!(impulse(&map, 4)[6], 1.0);
    assert_eq!(impulse(&map, 5)[7], 1.0);
    // 7.1 -> 5.1: same-side surrounds merge into one channel.
    let map = ChannelMap::new(layout(8), 6);
    let bl = impulse(&map, 4);
    let sl = impulse(&map, 6);
    assert_eq!(bl, vec![0.0, 0.0, 0.0, 0.0, 0.5, 0.0]);
    assert_eq!(sl, vec![0.0, 0.0, 0.0, 0.0, 0.5, 0.0]);
    assert_eq!(impulse(&map, 7)[5], 0.5);
    assert_eq!(impulse(&map, 3)[3], 1.0, "LFE kept when the device has one");
    let out = mix(&map, &[1.0; 8]);
    assert!(out.iter().all(|s| s.abs() <= 1.0));
}

#[test]
fn same_layout_passes_through_and_same_count_permutes() {
    for n in [1, 2, 6, 8] {
        assert!(ChannelMap::new(layout(n), n).is_passthrough());
    }
    let input = [0.25f32, -0.5, 0.75, -1.0];
    let map = ChannelMap::new(layout(2), 2);
    assert_eq!(mix(&map, &input), input, "stereo passthrough is exact");

    use zeo_codec::Speaker::*;
    let swapped = zeo_codec::ChannelLayout::new(vec![FrontRight, FrontLeft]);
    let map = ChannelMap::new(swapped, 2);
    assert!(!map.is_passthrough());
    assert_eq!(mix(&map, &input), [-0.5, 0.25, -1.0, 0.75]);
    // 5.1 side on a 6-channel device (inferred as 5.1 back): surrounds stay in place.
    let map = ChannelMap::new(layout_5_1_side(), 6);
    assert_eq!(impulse(&map, 4), vec![0.0, 0.0, 0.0, 0.0, 1.0, 0.0]);
}

#[test]
fn unknown_layouts_map_channels_by_index() {
    // 3-channel source (no standard layout) on stereo: first two channels pass, third dropped.
    let map = ChannelMap::new(layout(3), 2);
    assert_eq!(mix(&map, &[0.1, 0.2, 0.3]), [0.1, 0.2]);
    // Stereo on a 3-channel device: L/R on the first two, the extra channel silent.
    let map = ChannelMap::new(layout(2), 3);
    assert_eq!(mix(&map, &[0.1, 0.2]), [0.1, 0.2, 0.0]);
}

#[test]
fn mono_pcm_wav_plays_at_full_gain_on_both_fronts() {
    let path = std::env::temp_dir().join(format!("zeo-engine-mono-{}.wav", std::process::id()));
    write_wav(&path, &[16384]);
    let mut source = Source::open(&path).unwrap();
    let layout = source.layout.clone();
    let sample = source.next_block().unwrap().unwrap()[0];
    drop(source);
    std::fs::remove_file(path).unwrap();

    assert_eq!(sample, 0.5);
    assert_eq!(
        mix(&ChannelMap::new(layout.clone(), 2), &[sample]),
        [0.5, 0.5]
    );
    assert_eq!(mix(&ChannelMap::new(layout, 1), &[sample]), [0.5]);
}

#[test]
fn mono_stereo_conversion_unchanged() {
    let map = ChannelMap::new(layout(1), 2);
    assert_eq!(mix(&map, &[0.5, -0.25]), [0.5, 0.5, -0.25, -0.25]);
    let map = ChannelMap::new(layout(2), 1);
    assert_eq!(mix(&map, &[0.5, 0.25, 1.0, 1.0]), [0.375, 1.0]);
    let map = ChannelMap::new(layout(6), 1);
    let out = mix(&map, &[1.0; 6]);
    assert!((out[0] - 1.0).abs() < 1e-5);
}

#[test]
fn channel_map_retargets_on_device_change() {
    let mut map = ChannelMap::new(layout(6), 6);
    assert!(map.is_passthrough());
    map.retarget(2);
    assert!(!map.is_passthrough());
    assert_eq!(impulse(&map, 3), vec![0.0, 0.0]);
}

/// Skip penalties: weight halves per level with a floor; levels decay by half-life.
#[test]
fn skip_penalty_weight_and_decay() {
    assert_eq!(skips::weight_of(0.0), 1.0);
    assert_eq!(skips::weight_of(1.0), 0.5);
    assert_eq!(skips::weight_of(10.0), skips::weight_of(skips::MAX_PENALTY));
    assert!(
        skips::weight_of(10.0) > 0.0,
        "skipped tracks must stay reachable"
    );
    let p = skips::Penalty {
        level: 2.0,
        at: 1000,
    };
    assert_eq!(p.level_at(1000), 2.0);
    let week = skips::HALF_LIFE_SECS as u64;
    assert!((p.level_at(1000 + week) - 1.0).abs() < 1e-9);
    // Clock going backwards never increases the penalty.
    assert_eq!(p.level_at(0), 2.0);
}

/// Leaving after 80% or within the last 10 s is a full listen, not a skip.
#[test]
fn near_end_excludes_almost_finished_tracks() {
    assert!(!skips::near_end(5.0, 200.0));
    assert!(!skips::near_end(150.0, 200.0));
    assert!(skips::near_end(160.0, 200.0));
    assert!(skips::near_end(191.0, 200.0));
    // Short track: the last-10-seconds rule wins.
    assert!(skips::near_end(3.0, 12.0));
    // Unknown duration: never a full listen.
    assert!(!skips::near_end(500.0, 0.0));
}

/// Deferral keeps the anchor's index, keeps unpenalized items in order, and puts
/// penalized items right before the anchor (ring order), most penalized last.
#[test]
fn defer_low_weight_moves_penalized_tracks_to_the_end() {
    let order: Vec<usize> = vec![4, 7, 1, 0, 6, 3, 5, 2];
    // 1 and 3 are penalized so heavily they are always deferred (weight 0 for the test).
    let weight = |i: usize| match i {
        1 => 0.0,
        3 => 0.0,
        _ => 1.0,
    };
    // No anchor: penalized items go to the end, stable among equal weights.
    let out = skips::defer_low_weight(order.clone(), None, weight, 1);
    assert_eq!(out, vec![4, 7, 0, 6, 5, 2, 1, 3]);
    // Anchor 0 (index 3) keeps its index; upcoming from it: 6 5 2 4 7, then the
    // deferred 3 1 in the order they were reached.
    let out = skips::defer_low_weight(order.clone(), Some(0), weight, 1);
    assert_eq!(out[3], 0);
    let upcoming: Vec<usize> = out[4..].iter().chain(&out[..3]).copied().collect();
    assert_eq!(upcoming, vec![6, 5, 2, 4, 7, 3, 1]);
    // The anchor itself is never deferred, even when penalized.
    let out = skips::defer_low_weight(order.clone(), Some(1), weight, 1);
    assert_eq!(out[2], 1);
    // Lower weight goes later among deferred items.
    let graded = |i: usize| match i {
        1 => 0.0,
        3 => 0.0 + f64::EPSILON,
        _ => 1.0,
    };
    let out = skips::defer_low_weight(order.clone(), None, graded, 1);
    assert_eq!(&out[6..], &[3, 1]);
    // Always a permutation; deterministic per seed.
    let half = |i: usize| if i % 2 == 0 { 0.5 } else { 1.0 };
    let a = skips::defer_low_weight(order.clone(), Some(6), half, 9);
    assert_eq!(a, skips::defer_low_weight(order.clone(), Some(6), half, 9));
    let mut sorted = a.clone();
    sorted.sort();
    assert_eq!(sorted, (0..8).collect::<Vec<_>>());
}

/// Statistically, a weight-0.125 track lands in the second half of the upcoming
/// order far more often than an unpenalized one would (~50%).
#[test]
fn defer_low_weight_biases_late_positions() {
    let n = 40;
    let order: Vec<usize> = (0..n).collect();
    let mut late = 0;
    for seed in 0..200u64 {
        // Rotate so the penalized track starts at varying positions.
        let mut o = order.clone();
        o.rotate_left((seed as usize) % n);
        let out = skips::defer_low_weight(o, None, |i| if i == 5 { 0.125 } else { 1.0 }, seed);
        if out.iter().position(|&i| i == 5).unwrap() >= n / 2 {
            late += 1;
        }
    }
    assert!(late >= 160, "penalized track was late {late}/200 times");
}
