use super::*;

/// Linear gain multiplier for a track.
///
/// Fallback: Album mode without album gain -> track gain; Track mode without track
/// gain -> album gain; neither -> `fallback_db` (peak treated as none). When
/// `clip_protect` is enabled and peak is known, clamps gain to `<= 1 / peak`.
/// Final result is clamped to `0.0..=4.0` (+12 dB).
pub(crate) fn replaygain_factor(cfg: &ReplayGainConfig, rg: &zeo_metadata::ReplayGain) -> f32 {
    if cfg.mode == ReplayGainMode::Off {
        return 1.0;
    }
    let (gain_db, peak) = match cfg.mode {
        ReplayGainMode::Album => match rg.album_gain.or(rg.track_gain) {
            Some(db) => (db, rg.album_peak.or(rg.track_peak)),
            None => (cfg.fallback_db, None),
        },
        _ => match rg.track_gain.or(rg.album_gain) {
            Some(db) => (db, rg.track_peak.or(rg.album_peak)),
            None => (cfg.fallback_db, None),
        },
    };
    let db = gain_db + cfg.preamp_db;
    let mut factor = 10f32.powf(db / 20.0);
    if cfg.clip_protect
        && let Some(peak) = peak
    {
        factor = factor.min(1.0 / peak);
    }
    factor.clamp(0.0, 4.0)
}

/// Output device change (forwarded from cpal error callback).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum DeviceEvent {
    /// Automatically rerouted to the new default device; stream continues (macOS).
    Rerouted,
    /// Stream invalidated; must rebuild on the new default device (Windows default device change).
    Invalidated,
    /// No output device available.
    Lost,
}

pub enum EngineCmd {
    Load {
        path: PathBuf,
        queue: Vec<String>,
    },
    /// Load without playing, paused at `time` seconds (restores last track on startup).
    Cue {
        path: PathBuf,
        queue: Vec<String>,
        time: f64,
    },
    /// Jump to the `n`-th track in the current queue.
    Jump(i64),
    Play,
    Pause,
    Toggle,
    Stop,
    Seek(f64),
    SeekBy(f64),
    SetVolume(f64),
    Next,
    Previous,
    /// Set loop mode (reorders queue for the new mode; keeps current track).
    SetLoopMode(LoopMode),
    /// Generate a new order for the current queue in Random mode.
    ReshuffleQueue,
    /// Append paths to the end of the current queue (keeps current track and play state).
    QueueAdd(Vec<String>),
    /// Output device event (see [`DeviceEvent`]).
    Device(DeviceEvent),
    /// ReplayGain settings changed: store in `rg_config` and recompute gain for current track.
    SetReplayGain(ReplayGainConfig),
    /// Release decoder before atomic tag write-back: drops `Loaded` to close the
    /// file handle (open files cannot be renamed on Windows). `done` notifies the
    /// sender once the handle is actually released. Caller tracks position/playing
    /// and passes them back via `Reload`.
    Release {
        done: std::sync::mpsc::Sender<()>,
    },
    /// After `Release` and file replacement: reload current track with fresh metadata
    /// from `MetaCache` (refreshes title/cover), seek to `position` seconds, and
    /// restore `playing`. No-op if no track is loaded.
    Reload {
        position: f64,
        playing: bool,
    },
}

/// Public track state (read across threads): cold fields—only change on track
/// change, cover ready, queue change, or error. `Shared::track` holds `Mutex<Arc<..>>`:
/// readers clone the `Arc` (refcount bump only), writers swap in a new `Arc`
/// (change detection by pointer identity; never mutate in place).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TrackPublic {
    pub path: Option<String>,
    pub title: String,
    pub artist: String,
    pub album: String,
    /// Large cover `data:` URI (`Arc`-shared: snapshot cloning only bumps refcount,
    /// avoiding MB/s of heap churn during 100ms polling). Also reused as the
    /// fullscreen blur background (`ui::now_playing`).
    pub artwork: Option<Arc<str>>,
    /// Cached list cover file path (reused by 1 Hz media session heartbeat to avoid sync stat).
    pub cover_path: Option<PathBuf>,
    /// Cover generation for this track has finished (`artwork: None` means genuinely no cover).
    pub covers_ready: bool,
    pub duration: f64,
    pub queue: Arc<Vec<String>>,
    pub queue_index: i64,
    pub error: Option<String>,
}

/// Engine shared state (written by engine thread, read by cpal callback and readers).
pub struct Shared {
    pub playing: AtomicBool,
    pub loading: AtomicBool,
    pub ready: AtomicBool,
    pub volume: AtomicU32, // f32 bits
    pub played: AtomicU64, // Output frame count (includes seek baseline)
    /// Actual output frames played during this load (cleared by `load_track`; untouched by seek).
    pub listened: AtomicU64,
    pub dev_rate: AtomicU32,
    pub ring: Ring,
    /// Shared snapshot of cold fields (all write paths swap in a new `Arc`, see [`TrackPublic`]).
    pub track: Mutex<Arc<TrackPublic>>,
    /// Fade duration in milliseconds (0 = disabled).
    pub fade_ms: AtomicU32,
    /// Fade target (f32 bits, 0 or 1; callback ramps `gain` toward it).
    pub fade_target: AtomicU32,
    /// Current fade gain (f32 bits, 0..1; written by callback while playing, engine while stopped).
    pub gain: AtomicU32,
    /// Loop mode (discriminant of [`LoopMode`]).
    pub loop_mode: AtomicU8,
    /// Cover thread generation: incremented on track change so late results self-invalidate.
    pub cover_gen: AtomicU64,
    /// Whether to pause on output device change (setting; always pauses on device loss).
    pub pause_on_device_change: AtomicBool,
    /// Play count threshold: percentage of track listened (0 = disabled).
    pub stats_min_percent: AtomicU32,
    /// Play count threshold: seconds actually played (0 = disabled).
    pub stats_min_secs: AtomicU32,
    /// Play count generation: incremented by 1 on each recorded play (UI refreshes stats).
    pub plays_gen: AtomicU64,
    /// Linear ReplayGain multiplier for current track (f32 bits; written by engine
    /// on load/settings change, read by output callback).
    pub rg_factor: AtomicU32,
    /// ReplayGain settings (used by engine thread and `SetReplayGain` sender;
    /// output callback never touches this—it only reads `rg_factor` to avoid locking).
    pub rg_config: Mutex<ReplayGainConfig>,
    /// EQ config generation: callback compares per block and `try_lock`s only when
    /// changed (if contended, retries next block—callback never blocks).
    pub eq_gen: AtomicU64,
    /// Equalizer settings (written by `set_eq` callers; callback reads only on `try_lock` success).
    pub eq_config: Mutex<crate::eq::EqConfig>,
}

impl Shared {
    pub fn current_time(&self) -> f64 {
        let rate = self.dev_rate.load(Ordering::Relaxed).max(1) as f64;
        self.played.load(Ordering::Relaxed) as f64 / rate
    }
    pub fn volume(&self) -> f64 {
        f32::from_bits(self.volume.load(Ordering::Relaxed)) as f64
    }

    pub fn loop_mode(&self) -> LoopMode {
        LoopMode::from_bits(self.loop_mode.load(Ordering::Relaxed))
    }
}

/// Complete state snapshot for TSX: hot fields (progress, toggles, ~10 Hz) are
/// flattened, while cold fields (track info) carry one shared `Arc`—UI polling
/// checks `Arc::ptr_eq` instead of cloning/comparing a dozen fields each tick.
#[derive(Debug, Clone, PartialEq)]
pub struct Snapshot {
    pub is_playing: bool,
    pub is_loading: bool,
    pub is_ready: bool,
    pub current_time: f64,
    pub volume: f64,
    pub loop_mode: LoopMode,
    /// Current track state (shared snapshot of cold fields).
    pub track: Arc<TrackPublic>,
}

impl Shared {
    pub fn snapshot(&self) -> Snapshot {
        Snapshot {
            is_playing: self.playing.load(Ordering::Relaxed),
            is_loading: self.loading.load(Ordering::Relaxed),
            is_ready: self.ready.load(Ordering::Relaxed),
            current_time: (self.current_time() * 100.0).round() / 100.0, // timeupdate precision 0.01s
            volume: self.volume(),
            loop_mode: self.loop_mode(),
            track: self.track.lock().unwrap().clone(),
        }
    }
}

/// Engine handle: sends commands and reads shared state.
#[derive(Clone)]
pub struct EngineHandle {
    pub(crate) tx: std::sync::mpsc::Sender<EngineCmd>,
    pub shared: Arc<Shared>,
}

impl EngineHandle {
    pub fn start() -> EngineHandle {
        Self::start_engine(
            #[cfg(debug_assertions)]
            false,
        )
    }

    #[cfg(debug_assertions)]
    pub(crate) fn start_headless() -> EngineHandle {
        Self::start_engine(true)
    }

    fn start_engine(#[cfg(debug_assertions)] headless: bool) -> EngineHandle {
        let (tx, rx) = std::sync::mpsc::channel::<EngineCmd>();
        let shared = Arc::new(Shared {
            playing: AtomicBool::new(false),
            loading: AtomicBool::new(false),
            ready: AtomicBool::new(false),
            volume: AtomicU32::new(0.8f32.to_bits()), // Default volume 0.8 (ap-spec)
            fade_ms: AtomicU32::new(DEFAULT_FADE_MS),
            fade_target: AtomicU32::new(1f32.to_bits()),
            gain: AtomicU32::new(0f32.to_bits()),
            played: AtomicU64::new(0),
            listened: AtomicU64::new(0),
            dev_rate: AtomicU32::new(48_000),
            ring: Ring::new(),
            track: Mutex::new(Arc::new(TrackPublic::default())),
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
        });
        #[cfg(debug_assertions)]
        let media = if headless {
            MediaSession::default()
        } else {
            MediaSession::start(tx.clone())
        };
        #[cfg(not(debug_assertions))]
        let media = MediaSession::start(tx.clone());
        std::thread::Builder::new()
            .name("zeo-player-audio".into())
            .spawn({
                let shared = shared.clone();
                let tx = tx.clone();
                move || {
                    run(
                        rx,
                        tx,
                        shared,
                        media,
                        #[cfg(debug_assertions)]
                        headless,
                    )
                }
            })
            .expect("spawn audio thread");
        EngineHandle { tx, shared }
    }

    pub fn send(&self, cmd: EngineCmd) {
        let _ = self.tx.send(cmd);
    }

    pub fn snapshot(&self) -> Snapshot {
        self.shared.snapshot()
    }
}
