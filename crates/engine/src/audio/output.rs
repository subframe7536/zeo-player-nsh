use super::*;

/// Active output: consumer + device format. Falls back to [`Sink::Null`] when no
/// device is available—keeps consuming the ring buffer at device pace (advancing
/// position, play stats, and gapless switching) until `retry_at` opens a real stream.
pub(crate) struct Output {
    pub(crate) sink: Option<Sink>,
    pub(crate) rate: u32,
    pub(crate) channels: usize,
    /// Whether the stream is running (`play()`/`pause()`). Paused when stopped to
    /// save idle CPU and keep Windows audio session inactive.
    pub(crate) running: bool,
    /// Device ID recorded when opening by specific endpoint on Windows, to detect default device switches.
    pub(crate) device_id: Option<cpal::DeviceId>,
}

impl Output {
    /// Real output device is running (cpal stream), not the null fallback.
    pub(crate) fn real(&self) -> bool {
        matches!(self.sink, Some(Sink::Cpal(_)))
    }
}

pub(crate) enum Sink {
    Cpal(cpal::Stream),
    /// Null fallback when no output device is available: consumes from the ring
    /// buffer at device pace so the output callback runs identically (EQ, gain,
    /// `played`, `listened`), keeping playback working on CI / headless machines.
    /// `running` tracks playback state and pauses consumption when stopped.
    Null(NullSink),
}

pub(crate) struct NullSink {
    pub(crate) running: Arc<AtomicBool>,
    pub(crate) quit: Arc<AtomicBool>,
    pub(crate) handle: Option<std::thread::JoinHandle<()>>,
}

impl NullSink {
    pub(crate) fn start(shared: Arc<Shared>, rate: u32, channels: usize) -> NullSink {
        let running = Arc::new(AtomicBool::new(true));
        let quit = Arc::new(AtomicBool::new(false));
        let handle = std::thread::Builder::new()
            .name("zeo-player-null-out".into())
            .spawn({
                let running = running.clone();
                let quit = quit.clone();
                move || null_output_loop(&shared, &running, &quit, rate, channels)
            })
            .ok();
        NullSink {
            running,
            quit,
            handle,
        }
    }
}

impl Drop for NullSink {
    fn drop(&mut self) {
        self.quit.store(true, Ordering::Relaxed);
        if let Some(h) = self.handle.take() {
            let _ = h.join();
        }
    }
}

/// Null output loop: pops one ~10ms chunk per tick (comparable to `OUTPUT_BUFFER_MS`)
/// paced against `Instant`—does not catch up after preemption so position reflects
/// real elapsed playback time.
pub(crate) fn null_output_loop(
    shared: &Arc<Shared>,
    running: &Arc<AtomicBool>,
    quit: &Arc<AtomicBool>,
    rate: u32,
    channels: usize,
) {
    let mut eq = crate::eq::Equalizer::new();
    let mut eq_seen = u64::MAX;
    let mut starved = false;
    let chunk_frames = (rate as usize / 100).max(1);
    let mut data = vec![0.0f32; chunk_frames * channels.max(1)];
    let mut tick = Instant::now();
    while !quit.load(Ordering::Relaxed) {
        if !running.load(Ordering::Relaxed) {
            tick = Instant::now();
            std::thread::sleep(Duration::from_millis(20));
            continue;
        }
        let g = shared.eq_gen.load(Ordering::Acquire);
        if g != eq_seen
            && let Ok(guard) = shared.eq_config.try_lock()
        {
            let cfg = *guard;
            drop(guard);
            eq.configure(&cfg, rate);
            eq_seen = g;
        }
        output_callback(shared, &mut eq, &mut starved, &mut data, channels);
        tick += Duration::from_secs_f64(chunk_frames as f64 / rate.max(1) as f64);
        let now = Instant::now();
        if tick > now {
            std::thread::sleep(tick - now);
        } else {
            tick = now;
        }
    }
}

/// Resolve the default output device: on Windows, open `Specific(IMMDevice)` by
/// the default device's endpoint ID to bypass cpal 0.18.2's WASAPI virtual
/// default-device path (RustAudio/cpal#1402: `DefaultDeviceNotificationImpl`
/// calls `CoInitializeEx(STA)` on a system thread-pool thread, colliding with
/// MTA/WinRT in `ActivateAudioInterfaceAsync` with `RPC_E_CHANGED_MODE` / `-2147417850`).
fn resolve_default_output() -> Option<(cpal::Device, Option<cpal::DeviceId>)> {
    let host = cpal::default_host();
    let default = host.default_output_device()?;
    #[cfg(target_os = "windows")]
    {
        if let Ok(id) = default.id()
            && let Some(specific) = host
                .output_devices()
                .ok()
                .and_then(|mut devs| devs.find(|d| d.id().ok().as_ref() == Some(&id)))
        {
            return Some((specific, Some(id)));
        }
        Some((default, None))
    }
    #[cfg(not(target_os = "windows"))]
    {
        Some((default, None))
    }
}

/// After opening by specific endpoint on Windows, cpal stops pushing default-device
/// switch events; poll whether the current default endpoint ID diverges from
/// `out.device_id` and return the corresponding [`DeviceEvent`].
#[cfg(target_os = "windows")]
pub(crate) fn poll_default_device_change(out: &Output) -> Option<DeviceEvent> {
    let opened = out.device_id.as_ref()?;
    match cpal::default_host()
        .default_output_device()
        .and_then(|d| d.id().ok())
    {
        Some(cur) if &cur == opened => None,
        Some(_) => Some(DeviceEvent::Invalidated),
        None => Some(DeviceEvent::Lost),
    }
}

/// Try opening an output stream on the default device: returns the stream and
/// actual format on success; logs any error and returns `None` (caller falls back to null).
pub(crate) fn probe_stream(
    shared: &Arc<Shared>,
    tx: &std::sync::mpsc::Sender<EngineCmd>,
) -> Option<(cpal::Stream, u32, usize, Option<cpal::DeviceId>)> {
    let Some((device, device_id)) = resolve_default_output() else {
        set_error(shared, "No audio output device available");
        return None;
    };
    let config = match device.default_output_config() {
        Ok(config) => config,
        Err(err) => {
            set_error(
                shared,
                &format!("Failed to read audio device config: {err}"),
            );
            return None;
        }
    };
    let rate = config.sample_rate();
    let channels = config.channels() as usize;
    let mut stream_config = config.config();
    stream_config.buffer_size = desired_buffer_size(config.buffer_size(), rate);
    let build = build_stream(&device, stream_config, shared, tx, rate, channels).or_else(|first| {
        // Device rejected requested buffer size: fall back to system default.
        eprintln!("zeo-player cpal: {first} (falling back to default buffer)");
        build_stream(&device, config.config(), shared, tx, rate, channels)
    });
    match build {
        Ok(s) => (s.play().is_ok()).then_some((s, rate, channels, device_id)),
        Err(err) => {
            set_error(shared, &format!("Failed to open audio output: {err}"));
            None
        }
    }
}

/// Open output: uses a real stream if default device works, otherwise falls back
/// to [`Sink::Null`] (keeping `fallback` format; consumption continues seamlessly).
pub(crate) fn open_output(
    shared: &Arc<Shared>,
    tx: &std::sync::mpsc::Sender<EngineCmd>,
    fallback: (u32, usize),
) -> Output {
    match probe_stream(shared, tx) {
        Some((stream, rate, channels, device_id)) => Output {
            sink: Some(Sink::Cpal(stream)),
            rate,
            channels,
            running: true,
            device_id,
        },
        None => {
            let (rate, channels) = fallback;
            Output {
                sink: Some(Sink::Null(NullSink::start(shared.clone(), rate, channels))),
                rate,
                channels,
                running: true,
                device_id: None,
            }
        }
    }
}

/// Desired device buffer (`StreamConfig::buffer_size`): targets [`OUTPUT_BUFFER_MS`]
/// ms—many devices default to ~10ms and underflow under CPU load. Clamps to
/// reported range; for `Unknown` (common on WASAPI), requests the fixed value
/// anyway and `open_output` falls back to `Default` on failure.
pub(crate) fn desired_buffer_size(
    range: &cpal::SupportedBufferSize,
    rate: u32,
) -> cpal::BufferSize {
    let want = (rate * OUTPUT_BUFFER_MS / 1000).max(1);
    match range {
        // `clamp` panics if min > max: guard against inverted ranges from buggy drivers.
        cpal::SupportedBufferSize::Range { min, max } => {
            cpal::BufferSize::Fixed(want.clamp(*min, (*max).max(*min)))
        }
        cpal::SupportedBufferSize::Unknown => cpal::BufferSize::Fixed(want),
    }
}

/// Build an output stream (shared by both `open_output` attempts: fixed buffer, then default).
pub(crate) fn build_stream(
    device: &cpal::Device,
    config: cpal::StreamConfig,
    shared: &Arc<Shared>,
    tx: &std::sync::mpsc::Sender<EngineCmd>,
    rate: u32,
    channels: usize,
) -> Result<cpal::Stream, cpal::Error> {
    device.build_output_stream(
        config,
        {
            let shared = shared.clone();
            let mut eq = crate::eq::Equalizer::new();
            // Generation sentinel: force reading config on the first block (never reaches MAX).
            let mut eq_seen = u64::MAX;
            // Previous block ended with underrun: soften the start of the next block.
            let mut starved = false;
            move |data: &mut [f32], _| {
                let g = shared.eq_gen.load(Ordering::Acquire);
                if g != eq_seen
                    && let Ok(guard) = shared.eq_config.try_lock()
                {
                    let cfg = *guard;
                    drop(guard);
                    eq.configure(&cfg, rate);
                    eq_seen = g;
                }
                output_callback(&shared, &mut eq, &mut starved, data, channels)
            }
        },
        {
            let tx = tx.clone();
            move |err| {
                eprintln!("zeo-player cpal: {err}");
                let event = match err.kind() {
                    cpal::ErrorKind::DeviceChanged => DeviceEvent::Rerouted,
                    cpal::ErrorKind::StreamInvalidated => DeviceEvent::Invalidated,
                    cpal::ErrorKind::DeviceNotAvailable => DeviceEvent::Lost,
                    _ => return,
                };
                let _ = tx.send(EngineCmd::Device(event));
            }
        },
        None,
    )
}

/// Sync output stream state with playback state: pauses when stopped (saves
/// idle CPU and keeps Windows audio session inactive; originally added for
/// issue #11—harmless to keep). Fade-out already finished in command handling.
pub(crate) fn sync_stream(out: &mut Output, playing: bool) {
    if playing == out.running {
        return;
    }
    match out.sink.as_ref() {
        Some(Sink::Cpal(stream)) => {
            let ok = if playing {
                stream.play().map_err(|e| e.to_string())
            } else {
                stream.pause().map_err(|e| e.to_string())
            };
            match ok {
                Ok(()) => out.running = playing,
                Err(err) => eprintln!("zeo-player cpal: {err}"),
            }
        }
        Some(Sink::Null(null)) => {
            null.running.store(playing, Ordering::Relaxed);
            out.running = playing;
        }
        None => {}
    }
}

/// Fill target: device-format target capped at 2/3 of ring capacity (capacity
/// is fixed once, so switching to higher rate/channels reduces buffered seconds).
pub(crate) fn target_for(out: &Output, capacity: usize) -> usize {
    ring_target(out.rate, out.channels)
        .min(capacity * 2 / 3)
        .max(1)
}

/// Decide whether to rebuild the output stream and/or pause after a device event
/// (pure decision logic for tests).
pub(crate) fn device_plan(ev: DeviceEvent, playing: bool, pause_pref: bool) -> (bool, bool) {
    let rebuild = matches!(ev, DeviceEvent::Invalidated | DeviceEvent::Lost);
    // Always pause on device loss; follow preference on device switch.
    let pause = playing && (pause_pref || ev == DeviceEvent::Lost);
    (rebuild, pause)
}

/// Restore after stream rebuild: update shared device format, rebuild resampler
/// for the new format if a track is loaded, seek back to position, and reset
/// ring baseline (read `current_time` using the old `dev_rate` first).
pub(crate) fn restore_after_rebuild(
    shared: &Arc<Shared>,
    out: &Output,
    loaded: &mut Option<Loaded>,
) {
    let at = shared.current_time();
    shared.dev_rate.store(out.rate, Ordering::Relaxed);
    if let Some(l) = loaded.as_mut() {
        l.resampler = if l.source.sample_rate != out.rate {
            match ResamplerState::new(l.source.sample_rate, out.rate, out.channels) {
                Ok(r) => Some(r),
                Err(err) => {
                    set_error(shared, &format!("Failed to create resampler: {err}"));
                    None
                }
            }
        } else {
            None
        };
        l.reset_buffers();
        let actual = l.source.seek(at).unwrap_or(at);
        reset_ring(shared, actual, out.rate);
    } else {
        reset_ring(shared, at, out.rate);
    }
}

/// Handle a device event: pause per plan, rebuild stream if needed (drop old
/// before opening new). Returns `Some(retry_at)` if device is still unavailable.
pub(crate) fn handle_device(
    ev: DeviceEvent,
    shared: &Arc<Shared>,
    media: &MediaSession,
    tx: &std::sync::mpsc::Sender<EngineCmd>,
    out: &mut Output,
    loaded: &mut Option<Loaded>,
) -> Option<Instant> {
    let (rebuild, pause) = device_plan(
        ev,
        shared.playing.load(Ordering::Relaxed),
        shared.pause_on_device_change.load(Ordering::Relaxed),
    );
    if pause {
        shared.playing.store(false, Ordering::Relaxed);
        shared.gain.store(0f32.to_bits(), Ordering::Relaxed);
        publish_media(shared, media, true);
    }
    if !rebuild {
        return None;
    }
    drop(out.sink.take());
    let fallback = (out.rate, out.channels);
    *out = open_output(shared, tx, fallback);
    // New consumer (real stream or null) starts running; sync immediately when paused
    // so real stream stays inactive and null sink stops popping to save CPU.
    sync_stream(out, shared.playing.load(Ordering::Relaxed));
    if out.real() {
        restore_after_rebuild(shared, out, loaded);
        None
    } else {
        Some(Instant::now() + Duration::from_secs(1))
    }
}
