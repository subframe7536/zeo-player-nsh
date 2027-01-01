use super::*;

// Queue navigation changes the track without changing playback intent.
fn switch_track(
    shared: &Arc<Shared>,
    media: &MediaSession,
    loaded: &mut Option<Loaded>,
    path: PathBuf,
    queue: Arc<Vec<String>>,
    index: i64,
    dev_rate: u32,
    dev_channels: usize,
) {
    load_track(
        shared,
        media,
        loaded,
        path,
        queue,
        index,
        dev_rate,
        dev_channels,
    );
    publish_media(shared, media, true);
}

fn apply_queue_order(
    shared: &Arc<Shared>,
    base_queue: &Arc<Vec<String>>,
    mode: LoopMode,
    loaded: &mut Option<Loaded>,
) {
    let current = shared.track.lock().unwrap().path.clone();
    replace_queue_order(shared, ordered_queue(base_queue, mode, current.as_deref()));
    // Order changed: prefetched "next" may no longer be next, so drop and re-prefetch.
    if let Some(l) = loaded.as_mut() {
        l.tail.cancel_prefetch();
    }
}

fn replace_queue_order(shared: &Shared, queue: Arc<Vec<String>>) {
    let mut slot = shared.track.lock().unwrap();
    let mut track = (**slot).clone();
    set_track_queue(&mut track, queue);
    *slot = Arc::new(track);
}

fn set_track_queue(track: &mut TrackPublic, queue: Arc<Vec<String>>) {
    if let Some(path) = &track.path {
        track.queue_index = queue
            .iter()
            .position(|p| p == path)
            .map(|i| i as i64)
            .unwrap_or(track.queue_index.max(0));
    }
    track.queue = queue;
}

fn reshuffle_queue(
    shared: &Arc<Shared>,
    media: &MediaSession,
    base_queue: &Arc<Vec<String>>,
    loaded: &mut Option<Loaded>,
    dev_rate: u32,
) {
    if shared.loop_mode() != LoopMode::Random || base_queue.len() < 2 {
        return;
    }
    let (previous, current) = {
        let t = shared.track.lock().unwrap();
        (t.queue.clone(), t.path.clone())
    };
    let mut queue = ordered_queue(base_queue, LoopMode::Random, current.as_deref());
    if queue == previous {
        // An identical draw is common for short queues. Rotate to change the displayed
        // order without losing the spread between artists.
        Arc::make_mut(&mut queue).rotate_left(1);
        if queue == previous {
            return;
        }
    }
    if let Some(l) = loaded.as_mut()
        && let Some(boundary) = l.tail.boundary()
    {
        if shared.played.load(Ordering::Relaxed) >= boundary {
            // The next track is already audible; promote it before remapping its index.
            complete_switch(l, shared, media);
        } else if let Ok(actual) = l.source.seek(shared.current_time()) {
            // The ring may contain samples from the old next track as well as this one.
            reset_ring(shared, actual, dev_rate);
            l.reset_buffers();
        } else {
            // Keep the staged audio if the decoder cannot seek. Its promotion must
            // carry the new queue, rather than restoring the order it was loaded with.
            let next = match &mut l.tail {
                Tail::Gapless(s) => &mut s.0.next,
                Tail::GaplessDraining(s) => &mut s.0.next,
                _ => unreachable!("a gapless boundary requires a prefetched track"),
            };
            set_track_queue(&mut next.public, queue.clone());
        }
    }
    replace_queue_order(shared, queue);
}

pub(crate) fn handle_cmd(
    shared: &Arc<Shared>,
    media: &MediaSession,
    loaded: &mut Option<Loaded>,
    base_queue: &mut Arc<Vec<String>>,
    cmd: EngineCmd,
    dev_rate: u32,
    dev_channels: usize,
) {
    match cmd {
        EngineCmd::Load { path, queue } => {
            *base_queue = Arc::new(queue);
            let anchor = path.to_string_lossy().into_owned();
            let queue = ordered_queue(base_queue, shared.loop_mode(), Some(anchor.as_str()));
            let index = queue
                .iter()
                .position(|p| *p == anchor)
                .map(|i| i as i64)
                .unwrap_or(0);
            load_track(
                shared,
                media,
                loaded,
                path,
                queue,
                index,
                dev_rate,
                dev_channels,
            );
            shared.playing.store(true, Ordering::Relaxed);
            publish_media(shared, media, true);
        }
        EngineCmd::Cue { path, queue, time } => {
            *base_queue = Arc::new(queue);
            let anchor = path.to_string_lossy().into_owned();
            let queue = ordered_queue(base_queue, shared.loop_mode(), Some(anchor.as_str()));
            let index = queue
                .iter()
                .position(|p| *p == anchor)
                .map(|i| i as i64)
                .unwrap_or(0);
            shared.playing.store(false, Ordering::Relaxed);
            load_track(
                shared,
                media,
                loaded,
                path,
                queue,
                index,
                dev_rate,
                dev_channels,
            );
            if time > 0.0
                && let Some(l) = loaded.as_mut()
                && let Ok(actual) = l.source.seek(time)
            {
                reset_ring(shared, actual, dev_rate);
                l.reset_buffers();
            }
            publish_media(shared, media, true);
        }
        EngineCmd::Play => {
            if loaded.is_some() {
                shared.playing.store(true, Ordering::Relaxed);
                publish_media(shared, media, true);
            }
        }
        EngineCmd::Pause => {
            shared.playing.store(false, Ordering::Relaxed);
            publish_media(shared, media, true);
        }
        EngineCmd::Toggle => {
            let now = !shared.playing.load(Ordering::Relaxed);
            if now && loaded.is_some() {
                shared.playing.store(now, Ordering::Relaxed);
            } else {
                shared.playing.store(false, Ordering::Relaxed);
            }
            publish_media(shared, media, true);
        }
        EngineCmd::Stop => {
            shared.playing.store(false, Ordering::Relaxed);
            if let Some(l) = loaded.as_mut() {
                let _ = l.source.seek(0.0);
                l.reset_buffers();
            }
            reset_ring(shared, 0.0, dev_rate);
            publish_media(shared, media, true);
        }
        EngineCmd::Seek(seconds) => {
            if let Some(l) = loaded.as_mut() {
                match l.source.seek(seconds.max(0.0)) {
                    Ok(actual) => {
                        reset_ring(shared, actual, dev_rate);
                        l.reset_buffers();
                        publish_media(shared, media, true);
                    }
                    Err(err) => set_error(shared, &err),
                }
            }
        }
        EngineCmd::SeekBy(delta) => {
            let target = shared.current_time() + delta;
            handle_cmd(
                shared,
                media,
                loaded,
                base_queue,
                EngineCmd::Seek(target),
                dev_rate,
                dev_channels,
            );
        }
        EngineCmd::SetVolume(volume) => {
            let clamped = volume.clamp(0.0, 1.0) as f32;
            shared.volume.store(clamped.to_bits(), Ordering::Relaxed);
            publish_media(shared, media, false);
        }
        EngineCmd::Jump(target) => {
            let queue = shared.track.lock().unwrap().queue.clone();
            if let Some(path) = usize::try_from(target)
                .ok()
                .and_then(|i| queue.get(i))
                .cloned()
            {
                switch_track(
                    shared,
                    media,
                    loaded,
                    PathBuf::from(path),
                    queue,
                    target,
                    dev_rate,
                    dev_channels,
                );
            }
        }
        EngineCmd::Next | EngineCmd::Previous => {
            let (queue, index) = {
                let t = shared.track.lock().unwrap();
                (t.queue.clone(), t.queue_index)
            };
            let forward = matches!(cmd, EngineCmd::Next);
            if forward {
                skips::note_next(shared, loaded);
            }
            let target = step(index, queue.len(), forward);
            if let Some(target) = target
                && let Some(path) = queue.get(target as usize).cloned()
            {
                switch_track(
                    shared,
                    media,
                    loaded,
                    PathBuf::from(path),
                    queue,
                    target,
                    dev_rate,
                    dev_channels,
                );
            }
        }
        EngineCmd::SetLoopMode(mode) => {
            shared.loop_mode.store(mode as u8, Ordering::Relaxed);
            // Reorder queue for the new mode: Sequential/Single keep base order, Random shuffles;
            // move current track to its position in the new order.
            apply_queue_order(shared, base_queue, mode, loaded);
        }
        EngineCmd::ReshuffleQueue => reshuffle_queue(shared, media, base_queue, loaded, dev_rate),
        EngineCmd::QueueAdd(paths) => {
            // Append to base queue and recompute order for current loop mode; move current
            // track to its new position (Random mode reorders the whole queue).
            let mut base = (**base_queue).clone();
            base.extend(paths);
            *base_queue = Arc::new(base);
            apply_queue_order(shared, base_queue, shared.loop_mode(), loaded);
        }
        // Device events are intercepted in the main loop (see `run`) and never reach here.
        EngineCmd::Device(_) => {}
        EngineCmd::SetReplayGain(cfg) => {
            *shared.rg_config.lock().unwrap_or_else(|e| e.into_inner()) = cfg;
            // Takes effect immediately on current track (next track computes on load).
            if let Some(l) = loaded.as_ref() {
                shared
                    .rg_factor
                    .store(replaygain_factor(&cfg, &l.rg).to_bits(), Ordering::Relaxed);
            }
        }
        EngineCmd::RefreshCover => load_covers(shared, media),
        EngineCmd::Release { done } => {
            // Pause output and drop decoder (`Source` drop closes file)—atomic tag
            // replacement requires the file not be open (enforced on Windows).
            // `track` snapshot stays intact so the UI keeps showing the current track.
            shared.playing.store(false, Ordering::Relaxed);
            *loaded = None;
            shared.ready.store(false, Ordering::Relaxed);
            shared.ring.clear();
            publish_media(shared, media, true);
            let _ = done.send(());
        }
        EngineCmd::Reload { position, playing } => {
            let Some((path, queue, index)) = ({
                let t = shared.track.lock().unwrap();
                t.path
                    .clone()
                    .map(|p| (PathBuf::from(p), t.queue.clone(), t.queue_index))
            }) else {
                return;
            };
            load_track(
                shared,
                media,
                loaded,
                path,
                queue,
                index,
                dev_rate,
                dev_channels,
            );
            if let Some(l) = loaded.as_mut()
                && position > 0.0
                && let Ok(actual) = l.source.seek(position)
            {
                reset_ring(shared, actual, dev_rate);
                l.reset_buffers();
            }
            // On load failure (e.g., corrupted file), stay stopped and report error.
            shared
                .playing
                .store(playing && loaded.is_some(), Ordering::Relaxed);
            publish_media(shared, media, true);
        }
    }
}
