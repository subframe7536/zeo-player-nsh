use super::*;

// --- Engine thread -----------------------------------------------------------

pub(crate) struct Loaded {
    pub(crate) source: Source,
    pub(crate) resampler: Option<ResamplerState>,
    pub(crate) carry: Vec<f32>, // Channel-converted input scratch (interleaved, dev channels)
    pub(crate) out: Vec<f32>,   // Resampled output scratch
    /// Decoded samples that didn't fit in the ring buffer (pushed first next tick).
    pub(crate) backlog: Vec<f32>,
    pub(crate) backlog_pos: usize,
    pub(crate) duration: f64,
    pub(crate) src_channels: usize,
    /// Reached EOF and no next track prefetched: drain remaining ring buffer before switching.
    pub(crate) drain: Option<Drain>,
    /// Cover not yet generated (deferred until ring buffer fills to avoid startup stutter).
    pub(crate) cover_pending: bool,
    /// ReplayGain tags for this track (recalculates `Shared::rg_factor` on config change).
    pub(crate) rg: zeo_metadata::ReplayGain,
    /// Play count already recorded for this load (at most once per load).
    pub(crate) counted: bool,
    /// Current track decoded to EOF; now pushing `next` samples (switch boundary not yet reached).
    pub(crate) eof: bool,
    /// Track-switch boundary in `played` frames: output position of this track's
    /// last sample. Reaching it promotes `next` (gapless—next track's samples are
    /// already queued before the tail finishes).
    pub(crate) boundary: Option<u64>,
    /// Prefetched next track: opened as soon as the current track hits EOF so samples
    /// push into the same ring buffer without a drain-and-reload gap.
    pub(crate) next: Option<NextTrack>,
}

/// Prefetched next track: source, resampler, RG tags, and public snapshot ready
/// so promoting at the boundary only swaps pointers.
pub(crate) struct NextTrack {
    pub(crate) source: Source,
    pub(crate) resampler: Option<ResamplerState>,
    pub(crate) src_channels: usize,
    pub(crate) rg: zeo_metadata::ReplayGain,
    pub(crate) public: TrackPublic,
}

/// State while draining after EOF (`len` = recent buffer length, `since` = last
/// time it shrank, used to detect stalled output).
pub(crate) struct Drain {
    pub(crate) len: usize,
    pub(crate) since: Instant,
}

impl Loaded {
    /// Discard buffered audio (after seek/stop): also drops prefetched `next` since
    /// the position changed and the boundary no longer applies.
    pub(crate) fn reset_buffers(&mut self) {
        self.carry.clear();
        self.backlog.clear();
        self.backlog_pos = 0;
        self.drain = None;
        self.next = None;
        self.eof = false;
        self.boundary = None;
        if let Some(r) = self.resampler.as_mut() {
            // Clear delay line and pending samples so pre-seek audio isn't emitted.
            r.reset();
        }
    }
}

/// Streaming resampler: decode packets vary in size, so accumulate until a full
/// resampler input block is ready and keep the remainder for the next packet.
/// (Zero-padding each packet tail previously inserted dozens of silent gaps/sec.)
pub(crate) struct ResamplerState {
    pub(crate) fft: rubato::Fft<f32>,
    pub(crate) channels: usize,
    pub(crate) pending: Vec<f32>,
    pub(crate) output_scratch: Vec<f32>,
}

impl ResamplerState {
    pub(crate) fn new(from: u32, to: u32, channels: usize) -> Result<Self, String> {
        let fft = rubato::Fft::<f32>::new(
            from as usize,
            to as usize,
            1024,
            channels,
            rubato::FixedSync::Input,
        )
        .map_err(|e| e.to_string())?;
        Ok(ResamplerState {
            fft,
            channels,
            pending: Vec::new(),
            output_scratch: Vec::new(),
        })
    }

    /// Clear delay line and pending samples (after seek).
    pub(crate) fn reset(&mut self) {
        self.fft.reset();
        self.pending.clear();
    }

    /// Feed interleaved samples and append output to `out`.
    pub(crate) fn push(&mut self, input: &[f32], out: &mut Vec<f32>) -> Result<(), String> {
        let ch = self.channels;
        self.pending.extend_from_slice(input);
        let mut start = 0;
        loop {
            let needed = self.fft.input_frames_next().max(1);
            if self.pending.len() - start < needed * ch {
                break;
            }
            let out_max = self.fft.output_frames_max();
            self.output_scratch.resize(out_max * ch, 0.0);
            let chunk = &self.pending[start..start + needed * ch];
            let input =
                rubato::audioadapter_buffers::direct::InterleavedSlice::new(chunk, ch, needed)
                    .map_err(|e| format!("Resampler input error: {e}"))?;
            let mut output = rubato::audioadapter_buffers::direct::InterleavedSlice::new_mut(
                &mut self.output_scratch,
                ch,
                out_max,
            )
            .map_err(|e| format!("Resampler output error: {e}"))?;
            let (_, written) = self
                .fft
                .process_into_buffer(&input, &mut output, None)
                .map_err(|e| format!("Resampler error: {e}"))?;
            out.extend_from_slice(&self.output_scratch[..written * ch]);
            start += needed * ch;
        }
        self.pending.drain(..start);
        Ok(())
    }
}

/// Load a track (on engine thread): read metadata, covers, and open decoder.
// Arguments are local state in the engine loop; a struct would only add indirection.
#[allow(clippy::too_many_arguments)]
pub(crate) fn load_track(
    shared: &Arc<Shared>,
    _media: &MediaSession,
    loaded: &mut Option<Loaded>,
    path: PathBuf,
    queue: Arc<Vec<String>>,
    queue_index_hint: i64,
    dev_rate: u32,
    dev_channels: usize,
) {
    shared.loading.store(true, Ordering::Relaxed);
    reset_ring(shared, 0.0, dev_rate);
    // Reset play count per load (Single-loop reload counts as a new listen).
    shared.listened.store(0, Ordering::Relaxed);

    let meta = match MetaCache::global().get(&path) {
        Ok(meta) => meta,
        Err(err) => {
            set_error(shared, &err);
            shared.loading.store(false, Ordering::Relaxed);
            return;
        }
    };

    match Source::open(&path) {
        Ok(source) => {
            let src_rate = source.sample_rate;
            let src_channels = source.channels;
            let resampler = if src_rate != dev_rate {
                match ResamplerState::new(src_rate, dev_rate, dev_channels) {
                    Ok(r) => Some(r),
                    Err(err) => {
                        set_error(shared, &format!("Failed to create resampler: {err}"));
                        shared.loading.store(false, Ordering::Relaxed);
                        return;
                    }
                }
            } else {
                None
            };
            // RG tags are cached during scan; fall back to live read for pre-migration rows.
            let rg = if meta.replaygain.is_empty() {
                zeo_metadata::read_replaygain(&path)
            } else {
                meta.replaygain
            };
            let cfg = *shared.rg_config.lock().unwrap_or_else(|e| e.into_inner());
            shared
                .rg_factor
                .store(replaygain_factor(&cfg, &rg).to_bits(), Ordering::Relaxed);
            *loaded = Some(Loaded {
                source,
                resampler,
                carry: Vec::new(),
                out: Vec::new(),
                backlog: Vec::new(),
                backlog_pos: 0,
                duration: meta.duration,
                src_channels,
                drain: None,
                cover_pending: true,
                rg,
                counted: false,
                eof: false,
                boundary: None,
                next: None,
            });

            let actual_index = if queue_index_hint >= 0 {
                queue_index_hint
            } else {
                queue
                    .iter()
                    .position(|p| p == &path.to_string_lossy())
                    .map(|i| i as i64)
                    .unwrap_or(0)
            };
            // If cover URI is already in memory (prefetched / previously played), include
            // it immediately so track info and cover swap in the same frame without a
            // placeholder flash; background `load_covers` still runs for hue/session/cache.
            *shared.track.lock().unwrap() =
                Arc::new(track_public(&path, &meta, queue, actual_index));
            shared.ready.store(true, Ordering::Relaxed);
        }
        Err(err) => set_error(shared, &err),
    }
    shared.loading.store(false, Ordering::Relaxed);
}

/// Public track snapshot (shared by load and gapless switch): checks the in-memory
/// artwork cache first (prefetched/warmed/played) and lets the cover thread fill
/// it later if missing. Artwork is a generated data URI, never written to disk.
pub(crate) fn track_public(
    path: &std::path::Path,
    meta: &zeo_metadata::MetaInfo,
    queue: Arc<Vec<String>>,
    queue_index: i64,
) -> TrackPublic {
    let artwork = zeo_metadata::covers::cached_artwork(path);
    let cover_path = zeo_metadata::covers::cached_list(path).map(|(_, f)| f);
    let title = if !meta.title.is_empty() {
        meta.title.clone()
    } else {
        path.file_stem()
            .map(|s| s.to_string_lossy().into_owned())
            .unwrap_or_else(|| "Unknown".to_owned())
    };
    let artist = if !meta.artist.is_empty() {
        meta.artist.clone()
    } else {
        "Unknown Artist".to_owned()
    };
    let album = if !meta.album.is_empty() {
        meta.album.clone()
    } else {
        "Unknown Album".to_owned()
    };
    TrackPublic {
        path: Some(path.to_string_lossy().into_owned()),
        title,
        artist,
        album,
        covers_ready: artwork.is_some(),
        artwork,
        cover_path,
        duration: meta.duration,
        queue,
        queue_index,
        error: None,
    }
}

/// Prefetch next track (engine thread, while current track's tail plays): resolve
/// next index per loop mode, read metadata, open decoder, prepare resampler and
/// snapshot; warm covers on a background thread so `cached_artwork` usually hits
/// at promotion. `None` if unresolvable or unopenable (falls back to `drain`).
pub(crate) fn prefetch_next(
    shared: &Arc<Shared>,
    dev_rate: u32,
    dev_channels: usize,
) -> Option<NextTrack> {
    let (queue, index) = {
        let t = shared.track.lock().unwrap();
        (t.queue.clone(), t.queue_index)
    };
    let next_index = advance(index, queue.len(), shared.loop_mode(), true)?;
    let path = PathBuf::from(queue.get(next_index as usize)?.clone());
    let meta = MetaCache::global().get(&path).ok()?;
    let source = Source::open(&path).ok()?;
    let resampler = if source.sample_rate != dev_rate {
        match ResamplerState::new(source.sample_rate, dev_rate, dev_channels) {
            Ok(r) => Some(r),
            Err(_) => return None,
        }
    } else {
        None
    };
    let rg = if meta.replaygain.is_empty() {
        zeo_metadata::read_replaygain(&path)
    } else {
        meta.replaygain
    };
    warm_covers(&path);
    let src_channels = source.channels;
    Some(NextTrack {
        source,
        resampler,
        src_channels,
        rg,
        public: track_public(&path, &meta, queue, next_index),
    })
}

/// Warm covers for the next track (generates both artwork URI and list cover file
/// without touching shared state) so the snapshot has art immediately on promotion.
pub(crate) fn warm_covers(path: &std::path::Path) {
    let path = path.to_path_buf();
    std::thread::spawn(move || {
        let _ = zeo_metadata::covers::artwork_uri(&path);
        let _ = zeo_metadata::covers::list_cover_pub(&path);
    });
}

/// Gapless switch boundary reached: promote prefetched `next`. `played` is the
/// cumulative output frame count for the current track—subtracting `boundary`
/// turns any post-boundary frames pushed by the callback into the new track's
/// position; `listened` resets similarly (carrying over any post-boundary frames).
pub(crate) fn complete_switch(l: &mut Loaded, shared: &Arc<Shared>, media: &MediaSession) {
    let Some(next) = l.next.take() else {
        l.eof = false;
        l.boundary = None;
        return;
    };
    // When promoted early due to stalled output, clamp boundary to current position.
    let boundary = l
        .boundary
        .take()
        .unwrap_or(0)
        .min(shared.played.load(Ordering::Relaxed));
    let prev = shared.played.fetch_sub(boundary, Ordering::Relaxed);
    shared
        .listened
        .store(prev.saturating_sub(boundary), Ordering::Relaxed);
    l.source = next.source;
    l.resampler = next.resampler;
    l.src_channels = next.src_channels;
    l.duration = next.public.duration;
    l.rg = next.rg;
    let cfg = *shared.rg_config.lock().unwrap_or_else(|e| e.into_inner());
    shared
        .rg_factor
        .store(replaygain_factor(&cfg, &l.rg).to_bits(), Ordering::Relaxed);
    l.eof = false;
    l.drain = None;
    l.counted = false;
    l.cover_pending = true;
    let mut public = next.public;
    // Pre-warming likely populated the artwork cache; check once more to avoid a placeholder frame.
    if public.artwork.is_none()
        && let Some(path) = public.path.as_deref().map(PathBuf::from)
    {
        public.artwork = zeo_metadata::covers::cached_artwork(&path);
        public.covers_ready = public.artwork.is_some();
    }
    *shared.track.lock().unwrap() = Arc::new(public);
    publish_media(shared, media, true);
}

/// Generate cover for the current track: 720px JPEG `data:` URI (for UI display,
/// generated on demand without disk writes; also used by fullscreen blur) plus
/// list cover file (reused by system media session `publish`). Tag reading +
/// resize can take hundreds of ms on a cold cache, so run off the engine thread
/// to avoid starving audio; `cover_gen` discards stale results on track change.
pub(crate) fn load_covers(shared: &Arc<Shared>, media: &MediaSession) {
    let Some(path) = shared.track.lock().unwrap().path.clone() else {
        return;
    };
    let gen_id = shared.cover_gen.fetch_add(1, Ordering::Relaxed) + 1;
    let shared = shared.clone();
    let media = media.clone();
    std::thread::spawn(move || {
        if shared.cover_gen.load(Ordering::Relaxed) != gen_id {
            return;
        }
        let file = std::path::Path::new(&path);
        let cover = zeo_metadata::covers::artwork_uri(file);
        // Cache list cover path on TrackPublic to avoid repeated stat on 1 Hz heartbeat.
        let cover_path = zeo_metadata::covers::list_cover_pub(file).map(PathBuf::from);
        {
            let mut slot = shared.track.lock().unwrap();
            if shared.cover_gen.load(Ordering::Relaxed) != gen_id
                || slot.path.as_deref() != Some(path.as_str())
            {
                return;
            }
            let mut t = (**slot).clone();
            t.artwork = cover;
            t.cover_path = cover_path;
            t.covers_ready = true;
            *slot = Arc::new(t);
        }
        publish_media(&shared, &media, true);
    });
}

/// Invalidate unplayed samples in the ring buffer and set position baseline to `seconds`.
pub(crate) fn reset_ring(shared: &Arc<Shared>, seconds: f64, dev_rate: u32) {
    shared.ring.clear();
    shared.played.store(
        (seconds * dev_rate as f64).round() as u64,
        Ordering::Relaxed,
    );
}

pub(crate) fn set_error(shared: &Arc<Shared>, message: &str) {
    eprintln!("zeo-player: {message}");
    let mut slot = shared.track.lock().unwrap();
    // Do not swap snapshot for identical errors (prevents decode-failure loops from spamming UI).
    if slot.error.as_deref() == Some(message) {
        return;
    }
    let mut t = (**slot).clone();
    t.error = Some(message.to_owned());
    *slot = Arc::new(t);
}
