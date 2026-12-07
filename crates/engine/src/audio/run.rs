use super::*;

pub(crate) fn run(
    rx: std::sync::mpsc::Receiver<EngineCmd>,
    tx: std::sync::mpsc::Sender<EngineCmd>,
    shared: Arc<Shared>,
    media: MediaSession,
) {
    let mut out = open_output(&shared, &tx, (48_000, 2));
    shared.dev_rate.store(out.rate, Ordering::Relaxed);
    // Ring capacity can only be allocated once: size to max(needed, 3s of 48k stereo);
    // switching to higher-spec devices later keeps capacity and clamps target_for.
    shared.ring.init(
        (out.rate as usize * RING_CAPACITY_SECS * out.channels)
            .max(48_000 * RING_CAPACITY_SECS * 2),
    );
    let mut target = target_for(&out, shared.ring.capacity());
    raise_thread_priority();

    let mut loaded: Option<Loaded> = None;
    // Original queue order (passed to `Load`). `track.queue` is reordered by loop
    // mode; mode switches rebuild from here.
    let mut base_queue: Arc<Vec<String>> = Arc::new(Vec::new());
    let mut media_tick = Instant::now();
    // Command received during the previous wait (`recv_timeout` wakes immediately on commands).
    let mut waiting: Option<EngineCmd> = None;
    // Next retry timestamp when device is disconnected (`Some` retries every second).
    // Also set if no device exists at startup (null fallback) so plugging in picks it up.
    let mut retry_at: Option<Instant> =
        (!out.real()).then(|| Instant::now() + Duration::from_secs(1));

    loop {
        // 0. Device retry: probe for a real device every second while on null sink;
        //    when it returns, swap streams and restore position without touching null
        //    sink if probing fails.
        if let Some(at) = retry_at
            && Instant::now() >= at
        {
            match probe_stream(&shared, &tx) {
                Some((stream, rate, channels, device_id)) => {
                    drop(out.sink.take());
                    out.sink = Some(Sink::Cpal(stream));
                    out.rate = rate;
                    out.channels = channels;
                    out.running = true;
                    out.device_id = device_id;
                    sync_stream(&mut out, shared.playing.load(Ordering::Relaxed));
                    restore_after_rebuild(&shared, &out, &mut loaded);
                    retry_at = None;
                    target = target_for(&out, shared.ring.capacity());
                }
                None => retry_at = Some(Instant::now() + Duration::from_secs(1)),
            }
        }
        // 1. Commands (drain batch and coalesce consecutive Seeks to avoid drag/repeat backlog)
        let mut pending_cmds = Vec::new();
        while let Some(cmd) = waiting.take().or_else(|| rx.try_recv().ok()) {
            if matches!(cmd, EngineCmd::Seek(_))
                && matches!(pending_cmds.last(), Some(EngineCmd::Seek(_)))
            {
                *pending_cmds.last_mut().unwrap() = cmd;
            } else {
                pending_cmds.push(cmd);
            }
        }
        for cmd in pending_cmds {
            // Interrupting operations: fade out to silence first, then fade back in
            // (Pause/Stop stay silent).
            let playing = shared.playing.load(Ordering::Relaxed);
            let interrupts = match &cmd {
                EngineCmd::Load { .. }
                | EngineCmd::Cue { .. }
                | EngineCmd::Seek(_)
                | EngineCmd::SeekBy(_)
                | EngineCmd::Next
                | EngineCmd::Previous
                | EngineCmd::Jump(_)
                | EngineCmd::Stop
                | EngineCmd::Pause => true,
                EngineCmd::Toggle => playing,
                _ => false,
            };
            if interrupts {
                fade_out(&shared, &mut loaded, target, out.channels);
            }
            match cmd {
                EngineCmd::Device(ev) => {
                    retry_at = handle_device(ev, &shared, &media, &tx, &mut out, &mut loaded);
                    target = target_for(&out, shared.ring.capacity());
                }
                cmd => handle_cmd(
                    &shared,
                    &media,
                    &mut loaded,
                    &mut base_queue,
                    cmd,
                    out.rate,
                    out.channels,
                ),
            }
            if !shared.playing.load(Ordering::Relaxed) {
                // Stopped: next start will fade in from silence.
                shared.gain.store(0f32.to_bits(), Ordering::Relaxed);
            }
            shared.fade_target.store(1f32.to_bits(), Ordering::Relaxed);
        }
        // Play state may have changed this tick: sync stream (pause when stopped,
        // start before fading in from 0).
        let want_playing = shared.playing.load(Ordering::Relaxed);
        #[cfg(target_os = "windows")]
        if want_playing && !out.running && poll_default_device_change(&out).is_some() {
            // System default output changed while paused: silently switch to the new
            // device before starting instead of pausing right after starting.
            drop(out.sink.take());
            let fallback = (out.rate, out.channels);
            out = open_output(&shared, &tx, fallback);
            if out.real() {
                restore_after_rebuild(&shared, &out, &mut loaded);
                retry_at = None;
            } else {
                retry_at = Some(Instant::now() + Duration::from_secs(1));
            }
            target = target_for(&out, shared.ring.capacity());
        }
        sync_stream(&mut out, want_playing);
        // 2. Decode & fill ring buffer
        let playing = shared.playing.load(Ordering::Relaxed);
        let mut track_done = false;
        if let Some(l) = loaded.as_mut() {
            if playing && l.drain.is_none() {
                let mut result = Ok(false);
                for _ in 0..MAX_PACKETS_PER_TICK {
                    if shared.ring.len() >= target {
                        break;
                    }
                    result = fill_ring(l, &shared, out.channels);
                    match result {
                        Ok(false) => continue,
                        Err(_) => break,
                        Ok(true) => {
                            if l.eof {
                                // Prefetched source also hit EOF (very short track):
                                // wait for promotion, then prefetch the one after next.
                                l.drain = Some(Drain {
                                    len: shared.ring.len(),
                                    since: Instant::now(),
                                });
                            } else if let Some(next) =
                                prefetch_next(&shared, out.rate, out.channels)
                            {
                                // Current track hit EOF with next ready: record boundary
                                // and keep pushing into the same buffer for gapless switch.
                                let left = (shared.ring.len() / out.channels.max(1)) as u64;
                                l.boundary = Some(shared.played.load(Ordering::Relaxed) + left);
                                l.next = Some(next);
                                l.eof = true;
                                continue;
                            } else {
                                // No next track / failed to open: fall back to drain-and-switch.
                                l.drain = Some(Drain {
                                    len: shared.ring.len(),
                                    since: Instant::now(),
                                });
                            }
                            break;
                        }
                    }
                }
                if let Err(err) = result {
                    set_error(&shared, &err);
                    shared.playing.store(false, Ordering::Relaxed);
                }
            }
            // Gapless switch boundary: promote `next` once tail finishes (or immediately
            // if output is stalled).
            if l.boundary.is_some()
                && (out.sink.is_none()
                    || shared.played.load(Ordering::Relaxed) >= l.boundary.unwrap_or(0))
            {
                complete_switch(l, &shared, &media);
            }
            // Defer cover generation until ring buffer is half full (first load reads
            // tags, resizes, and blurs, which can take hundreds of ms under CPU load).
            if l.cover_pending && (!playing || l.drain.is_some() || shared.ring.len() >= target / 2)
            {
                l.cover_pending = false;
                load_covers(&shared, &media);
            }
            // File decoded to EOF: wait for buffered tail to finish before switching
            // tracks (unless output is missing or stalled for >1s).
            if let Some(drain) = l.drain.as_mut() {
                let len = shared.ring.len();
                if !playing || len < drain.len {
                    drain.len = len;
                    drain.since = Instant::now();
                }
                track_done = playing
                    && (len == 0
                        || out.sink.is_none()
                        || drain.since.elapsed() > Duration::from_secs(1));
            }
            // Play stats: record as soon as thresholds are crossed (don't wait for EOF).
            // `listened` only counts frames actually output by the callback, not seeks.
            if playing && !l.counted {
                let rate = shared.dev_rate.load(Ordering::Relaxed).max(1) as f64;
                let listened = shared.listened.load(Ordering::Relaxed) as f64 / rate;
                if counts_as_play(
                    listened,
                    l.duration,
                    shared.stats_min_percent.load(Ordering::Relaxed),
                    shared.stats_min_secs.load(Ordering::Relaxed),
                ) {
                    l.counted = true;
                    let path = shared.track.lock().unwrap().path.clone();
                    if let Some(path) = path {
                        let at = zeo_types::config::unix_now();
                        zeo_db::later(move || zeo_db::record_play(&path, at, listened));
                        shared.plays_gen.fetch_add(1, Ordering::Relaxed);
                    }
                }
            }
        }
        if track_done {
            let (queue, index) = {
                let t = shared.track.lock().unwrap();
                (t.queue.clone(), t.queue_index)
            };
            let next = advance(index, queue.len(), shared.loop_mode(), true);
            if let Some((next_index, next_path)) =
                next.and_then(|i| queue.get(i as usize).cloned().map(|p| (i, p)))
            {
                load_track(
                    &shared,
                    &media,
                    &mut loaded,
                    PathBuf::from(next_path),
                    queue,
                    next_index,
                    out.rate,
                    out.channels,
                );
                shared.playing.store(true, Ordering::Relaxed);
                publish_media(&shared, &media, true);
            } else {
                shared.playing.store(false, Ordering::Relaxed);
                loaded = None;
                shared.ready.store(false, Ordering::Relaxed);
                publish_media(&shared, &media, true);
                sync_stream(&mut out, false);
            }
            continue;
        }
        // 3. Media session position heartbeat (while playing, ~1s)
        if media_tick.elapsed() >= Duration::from_secs(1) {
            media_tick = Instant::now();
            if shared.playing.load(Ordering::Relaxed) {
                publish_media(&shared, &media, false);
                #[cfg(target_os = "windows")]
                if let Some(ev) = poll_default_device_change(&out) {
                    retry_at = handle_device(ev, &shared, &media, &tx, &mut out, &mut loaded);
                    target = target_for(&out, shared.ring.capacity());
                }
            }
        }
        // 4. Wait for next tick: sleep when buffer is full, wake immediately on commands.
        //    Don't sleep if buffer is low (just seeked or hit packet cap).
        let behind = playing
            && loaded.as_ref().is_some_and(|l| l.drain.is_none())
            && shared.ring.len() < target / 2;
        let cover_pending = loaded.as_ref().is_some_and(|l| l.cover_pending);
        if !playing && retry_at.is_none() && !cover_pending {
            // Block directly on commands when completely idle to avoid waking a
            // high-priority thread every 100ms while paused.
            match rx.recv() {
                Ok(cmd) => waiting = Some(cmd),
                Err(_) => std::thread::sleep(IDLE_TICK),
            }
        } else {
            let wait = if behind {
                Duration::ZERO
            } else if playing {
                PLAYING_TICK
            } else if let Some(at) = retry_at {
                at.saturating_duration_since(Instant::now()).min(IDLE_TICK)
            } else {
                IDLE_TICK
            };
            match rx.recv_timeout(wait) {
                Ok(cmd) => waiting = Some(cmd),
                Err(std::sync::mpsc::RecvTimeoutError::Timeout) => {}
                // Handle dropped (process exiting): no more commands, sleep normally.
                Err(std::sync::mpsc::RecvTimeoutError::Disconnected) => std::thread::sleep(wait),
            }
        }
    }
}

/// Raise the engine thread's scheduling priority so decoding keeps the ring
/// buffer filled under CPU load. (The output callback thread gets real-time
/// priority from cpal/OS—MMCSS "Pro Audio" on WASAPI via cpal's `realtime`
/// feature, and HAL IO thread on macOS; this thread feeds it.)
pub(crate) fn raise_thread_priority() {
    #[cfg(target_os = "macos")]
    {
        unsafe extern "C" {
            fn pthread_set_qos_class_self_np(qos_class: u32, relative_priority: i32) -> i32;
        }
        const QOS_CLASS_USER_INTERACTIVE: u32 = 0x21;
        // SAFETY: only changes QoS class of the calling thread using a system constant.
        unsafe {
            pthread_set_qos_class_self_np(QOS_CLASS_USER_INTERACTIVE, 0);
        }
    }
    #[cfg(target_os = "windows")]
    {
        use windows_sys::Win32::System::Threading::{
            GetCurrentThread, SetThreadPriority, THREAD_PRIORITY_TIME_CRITICAL,
        };
        // SAFETY: GetCurrentThread returns a pseudo-handle for the calling thread; no close needed.
        unsafe {
            SetThreadPriority(GetCurrentThread(), THREAD_PRIORITY_TIME_CRITICAL);
        }
    }
}
