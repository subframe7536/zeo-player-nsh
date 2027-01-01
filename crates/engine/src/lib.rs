//! Playback, audio output, the system media session, and playback state.

pub mod audio;
pub mod eq;
mod media;

/// Main window native handle (Windows SMTC must attach to a window): written by
/// shell when found, polled by the engine thread. Lives on the engine side so the
/// engine stays below shell without a reverse dependency.
#[cfg(target_os = "windows")]
static HWND: std::sync::atomic::AtomicU64 = std::sync::atomic::AtomicU64::new(0);

/// Called by `zeo_shell` when the main window is found (HWND value, 0 = not found).
#[cfg(target_os = "windows")]
pub fn set_hwnd(value: u64) {
    HWND.store(value, std::sync::atomic::Ordering::Relaxed);
}

#[cfg(target_os = "windows")]
pub(crate) fn hwnd() -> Option<u64> {
    let v = HWND.load(std::sync::atomic::Ordering::Relaxed);
    (v != 0).then_some(v)
}

use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::{Duration, Instant};

use zeo_db::LastPlayed;
use zeo_library::config::library_store;
use zeo_types::config::TrackEntry;

use crate::audio::{EngineCmd, EngineHandle, Snapshot};
use zeo_metadata::lyrics::{LyricOptions, LyricsOutput, parse_lyric};

/// Player engine handle.
pub struct Player {
    engine: EngineHandle,
    /// Last playback state written to DB ([`Player::remember`]).
    memory: Mutex<Memory>,
}

/// Saved playback state.
#[derive(Default)]
struct Memory {
    progress: SavedProgress,
    queue: Option<Arc<Vec<String>>>,
}

#[derive(Default)]
enum SavedProgress {
    #[default]
    Unsaved,
    Saved(SavedMemory),
}

struct SavedMemory {
    last: LastPlayed,
    playing: bool,
    /// Timestamp when `last` was last saved: used to estimate expected position
    /// while playing and distinguish seeks from natural progression.
    saved_at: Instant,
}

/// Periodic save interval during playback (track/play-state/seek/queue changes save immediately).
const REMEMBER_EVERY: Duration = Duration::from_secs(10);
/// Deviation from expected position beyond this is treated as a seek and saved immediately.
const SEEK_JUMP_SECS: f64 = 2.0;

/// Whether progress should be persisted: immediately on track change, play/pause
/// toggle, or seek; every [`REMEMBER_EVERY`] during normal playback; never while paused
/// at a fixed position.
fn progress_moved(
    prev: Option<&SavedMemory>,
    path: &str,
    time: f64,
    playing: bool,
    now: Instant,
) -> bool {
    let Some(prev) = prev else {
        return true;
    };
    if prev.last.path != path || prev.playing != playing {
        return true;
    }
    let elapsed = now.saturating_duration_since(prev.saved_at);
    let expected = if playing { elapsed.as_secs_f64() } else { 0.0 };
    if (time - prev.last.time - expected).abs() >= SEEK_JUMP_SECS {
        return true;
    }
    playing && elapsed >= REMEMBER_EVERY && time != prev.last.time
}

impl Player {
    /// Create a new player (spawns decode/output threads and system media session).
    // Do not implement Default: creating spawns threads and media sessions, which shouldn't happen implicitly.
    #[allow(clippy::new_without_default)]
    pub fn new() -> Self {
        Self::with_engine(EngineHandle::start())
    }

    fn with_engine(engine: EngineHandle) -> Self {
        Player {
            engine,
            memory: Mutex::new(Memory::default()),
        }
    }

    /// Process-wide singleton player (for UI).
    pub fn global() -> &'static Player {
        Self::global_player().get_or_init(Player::new)
    }

    /// Initializes the global player for headless tests, before its first use.
    #[cfg(debug_assertions)]
    pub fn init_headless() {
        Self::global_player().get_or_init(|| Self::with_engine(EngineHandle::start_headless()));
    }

    fn global_player() -> &'static OnceLock<Player> {
        static PLAYER: OnceLock<Player> = OnceLock::new();
        &PLAYER
    }

    /// Open and play `path`; `queue` is the containing list (for prev/next).
    pub fn open(&self, path: String, queue: Vec<String>) {
        self.engine.send(EngineCmd::Load {
            path: PathBuf::from(path),
            queue,
        });
    }

    /// Append `paths` to the end of the current queue (keeps current track and loop mode).
    pub fn queue_add(&self, paths: Vec<String>) {
        self.engine.send(EngineCmd::QueueAdd(paths));
    }

    /// Load `path` without playing, paused at `time` seconds.
    pub fn cue(&self, path: String, queue: Vec<String>, time: f64) {
        self.engine.send(EngineCmd::Cue {
            path: PathBuf::from(path),
            queue,
            time,
        });
    }

    /// Release the decoder before writing back to the current track's file: blocks
    /// until the engine thread actually drops the file handle (open files cannot be
    /// atomically replaced on Windows). Returns `(position, was_playing)` to restore
    /// via [`Self::reload_current`]; returns `(0.0, false)` if no track is loaded.
    pub fn release_current(&self) -> (f64, bool) {
        let snap = self.state();
        let (tx, rx) = std::sync::mpsc::channel();
        self.engine.send(EngineCmd::Release { done: tx });
        let _ = rx.recv();
        (snap.current_time, snap.is_playing)
    }

    /// After `release_current` and atomic file replacement: reload the current track
    /// (refreshing snapshot metadata from `MetaCache` so title/cover update), seek
    /// back to `position`, and restore `playing`. Must also be called if the write
    /// failed so the original file is restored.
    pub fn reload_current(&self, position: f64, playing: bool) {
        self.engine.send(EngineCmd::Reload { position, playing });
    }

    /// Refresh artwork and the media session without reopening the decoder.
    pub fn refresh_cover(&self) {
        self.engine.send(EngineCmd::RefreshCover);
    }

    /// Restore the last played track (paused at its last position) if no track is
    /// loaded and the file still exists. Returns the restored path (loaded asynchronously).
    pub fn restore_last(&self) -> Option<String> {
        if self.state().track.path.is_some() {
            return None;
        }
        let (last, mut queue) = zeo_db::last_played()?;
        if !zeo_metadata::cue::exists(Path::new(&last.path)) {
            return None;
        }
        if !queue.contains(&last.path) {
            queue = vec![last.path.clone()];
        }
        let path = last.path.clone();
        self.cue(last.path, queue, last.time.max(0.0));
        Some(path)
    }

    /// Record playback state (track, position, queue) for [`Self::restore_last`] on
    /// next launch. Called from UI polling (100ms) with a snapshot: writes immediately
    /// on track/play-state/seek/queue changes, and every 10s during playback (on the
    /// DB writer thread). [`Self::remember_now`] flushes the latest position on exit.
    pub fn remember(&self, snap: &Snapshot) {
        self.remember_inner(snap, false);
    }

    /// Flush before exit: queue current position (and changed queue) onto the DB
    /// writer thread regardless of interval; caller should follow with `zeo_db::flush`.
    pub fn remember_now(&self) {
        self.remember_inner(&self.state(), true);
    }

    fn remember_inner(&self, snap: &Snapshot, force: bool) {
        let Some(path) = snap.track.path.as_deref() else {
            return;
        };
        if snap.is_loading {
            return;
        }
        let now = Instant::now();
        let mut memory = self.memory.lock().unwrap();
        let prev = match &memory.progress {
            SavedProgress::Saved(s) => Some(s),
            SavedProgress::Unsaved => None,
        };
        let moved = progress_moved(prev, path, snap.current_time, snap.is_playing, now)
            || (force
                && prev
                    .is_none_or(|old| old.last.path != path || old.last.time != snap.current_time));
        let queue = (!memory
            .queue
            .as_ref()
            .is_some_and(|q| Arc::ptr_eq(q, &snap.track.queue)))
        .then(|| snap.track.queue.clone());
        if !moved && queue.is_none() {
            return;
        }
        let last = LastPlayed {
            path: path.to_owned(),
            time: snap.current_time,
        };
        if moved {
            memory.progress = SavedProgress::Saved(SavedMemory {
                last: last.clone(),
                playing: snap.is_playing,
                saved_at: now,
            });
        }
        if let Some(queue) = &queue {
            memory.queue = Some(queue.clone());
        }
        drop(memory);
        zeo_db::later(move || {
            if let Some(queue) = queue {
                zeo_db::save_queue(&queue);
            }
            if moved {
                zeo_db::save_last_played(&last);
            }
        });
    }

    pub fn play(&self) {
        self.engine.send(EngineCmd::Play);
    }

    pub fn pause(&self) {
        self.engine.send(EngineCmd::Pause);
    }

    pub fn toggle(&self) {
        self.engine.send(EngineCmd::Toggle);
    }

    pub fn stop(&self) {
        self.engine.send(EngineCmd::Stop);
    }

    pub fn seek(&self, seconds: f64) {
        self.engine.send(EngineCmd::Seek(seconds));
    }

    pub fn seek_by(&self, delta: f64) {
        self.engine.send(EngineCmd::SeekBy(delta));
    }

    /// Set volume: updates shared state immediately (takes effect on the next output
    /// callback block), then notifies the engine thread.
    pub fn set_volume(&self, volume: f64) {
        let volume = volume.clamp(0.0, 1.0);
        self.engine.shared.volume.store(
            (volume as f32).to_bits(),
            std::sync::atomic::Ordering::Relaxed,
        );
        self.engine.send(EngineCmd::SetVolume(volume));
    }

    /// Live volume while dragging the slider: writes shared state only without sending
    /// a command—`EngineCmd::SetVolume` republishes the media session (snapshot +
    /// native `set_state`) on every call, which would saturate native calls during
    /// drags; `set_volume` finalizes on release.
    pub fn set_volume_live(&self, volume: f64) {
        self.engine.shared.volume.store(
            (volume.clamp(0.0, 1.0) as f32).to_bits(),
            std::sync::atomic::Ordering::Relaxed,
        );
    }

    /// Play track at `index` in the current queue.
    pub fn jump(&self, index: usize) {
        self.engine.send(EngineCmd::Jump(index as i64));
    }

    pub fn next(&self) {
        self.engine.send(EngineCmd::Next);
    }

    pub fn previous(&self) {
        self.engine.send(EngineCmd::Previous);
    }

    /// Fade duration in milliseconds (0 = disabled), used for play/pause/seek/track change.
    pub fn set_fade_ms(&self, ms: u32) {
        self.engine
            .shared
            .fade_ms
            .store(ms.min(5000), std::sync::atomic::Ordering::Relaxed);
    }

    /// Set loop mode (reorders queue for the new mode; keeps current track).
    pub fn set_loop_mode(&self, mode: crate::audio::LoopMode) {
        self.engine.send(EngineCmd::SetLoopMode(mode));
    }

    /// Reshuffle the current queue in Random mode without changing playback state.
    pub fn reshuffle_queue(&self) {
        self.engine.send(EngineCmd::ReshuffleQueue);
    }

    /// Lower the shuffle weight of tracks skipped in Random mode (process-wide; takes
    /// effect on the next shuffle). The first call loads stored penalties from the DB.
    pub fn set_skip_penalty(&self, on: bool) {
        crate::audio::skips::set_enabled(on);
    }

    /// Forget all shuffle skip penalties (memory and DB).
    pub fn reset_skip_penalties(&self) {
        crate::audio::skips::reset();
    }

    /// Number of tracks whose shuffle weight is currently lowered by skips.
    pub fn skip_penalty_count(&self) -> usize {
        crate::audio::skips::count()
    }

    /// Cycle to the next loop mode (All -> Single -> Random).
    pub fn cycle_loop_mode(&self) {
        self.set_loop_mode(self.engine.shared.loop_mode().cycle());
    }

    /// Current loop mode.
    pub fn loop_mode(&self) -> crate::audio::LoopMode {
        self.engine.shared.loop_mode()
    }

    /// Whether to pause playback when the output device changes (e.g., unplugging
    /// headphones or switching the default device).
    pub fn set_pause_on_device_change(&self, on: bool) {
        self.engine
            .shared
            .pause_on_device_change
            .store(on, std::sync::atomic::Ordering::Relaxed);
    }

    /// ReplayGain settings (takes effect immediately; recomputes gain for playing track).
    pub fn set_replaygain(&self, cfg: crate::audio::ReplayGainConfig) {
        self.engine.send(EngineCmd::SetReplayGain(cfg));
    }

    /// Play count thresholds (how much playback counts as a play). Written to shared
    /// atomics so the engine loop picks them up next iteration; `min_percent` is
    /// clamped to 0..=100, `min_secs` to 0..=3600 (0 disables that condition).
    pub fn set_stats_thresholds(&self, min_percent: u32, min_secs: u32) {
        self.engine
            .shared
            .stats_min_percent
            .store(min_percent.min(100), std::sync::atomic::Ordering::Relaxed);
        self.engine
            .shared
            .stats_min_secs
            .store(min_secs.min(3600), std::sync::atomic::Ordering::Relaxed);
    }

    /// Play count generation: incremented by 1 on each recorded play (UI refreshes stats).
    pub fn plays_generation(&self) -> u64 {
        self.engine
            .shared
            .plays_gen
            .load(std::sync::atomic::Ordering::Relaxed)
    }

    /// Equalizer settings (takes effect immediately: updates config + bumps generation
    /// for the next output callback block).
    pub fn set_eq(&self, cfg: crate::eq::EqConfig) {
        *self
            .engine
            .shared
            .eq_config
            .lock()
            .unwrap_or_else(|e| e.into_inner()) = cfg;
        self.engine
            .shared
            .eq_gen
            .fetch_add(1, std::sync::atomic::Ordering::Release);
    }

    /// For tests: inject a simulated output device event (`#[cfg(test)]` is not
    /// visible across crates, so this must be `pub`).
    pub fn simulate_device_event(&self, ev: crate::audio::DeviceEvent) {
        self.engine.send(EngineCmd::Device(ev));
    }

    /// Current state snapshot.
    pub fn state(&self) -> Snapshot {
        self.engine.snapshot()
    }
}

/// Local music library (multi-root, index, genre splitting).
#[derive(Default)]
pub struct Library;

impl Library {
    pub fn new() -> Self {
        Library
    }

    pub fn roots(&self) -> Vec<String> {
        library_store().roots()
    }

    /// Add a music root folder (canonicalized, deduplicated, persisted); returns updated list.
    pub fn add_root(&self, path: String) -> Result<Vec<String>, String> {
        library_store().add_root(&path)
    }

    /// Remove a music root folder; returns updated list.
    pub fn remove_root(&self, path: String) -> Vec<String> {
        library_store().remove_root(&path)
    }

    pub fn tracks(&self) -> Arc<Vec<TrackEntry>> {
        library_store().tracks()
    }
}

/// Lyrics source.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum LyricsSource {
    External,
    Embedded,
    None,
}

/// Lyrics and track artwork.
pub struct Meta;

/// Small LRU cache for parsed lyrics: retains only a few tracks near playback
/// (current track + queued prefetch). Lyrics text is large and excluded from
/// the global metadata cache / DB; entries key by audio + `.lrc` stamps so
/// changes invalidate automatically. Hits move to the tail (LRU).
const LYRICS_CAP: usize = 8;
type LyricsCache = Mutex<Vec<(String, u64, Arc<(LyricsOutput, LyricsSource)>)>>;

fn lyrics_cache() -> &'static LyricsCache {
    static CACHE: OnceLock<LyricsCache> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(Vec::new()))
}

impl Meta {
    /// Lyrics: external `.lrc` or embedded (read on demand via lofty, not cached
    /// globally), parsed per ap-spec. Results enter [`lyrics_cache`]—calling this
    /// on a background thread prefetches upcoming tracks.
    pub fn lyrics(path: &str) -> (LyricsOutput, LyricsSource) {
        let path = Path::new(path);
        let lrc = find_external_lrc(path);
        let prefer = library_store().prefer_local_lyrics();
        let stamp = |p: &Path| zeo_metadata::cue::stamp(p).map_or(0, |(s, _)| s);
        // Cache key includes `.lrc` stamp and `prefer_local` flag so any change invalidates.
        let key = lrc
            .as_deref()
            .map_or_else(|| stamp(path), |l| stamp(path) ^ stamp(l).wrapping_mul(31))
            ^ prefer as u64;
        let name = path.to_string_lossy().into_owned();
        {
            let mut cache = lyrics_cache().lock().unwrap();
            if let Some(pos) = cache.iter().position(|(p, k, _)| *k == key && p == &name) {
                let entry = cache.remove(pos);
                let out = (*entry.2).clone();
                cache.push(entry);
                return out;
            }
        }
        let loaded = load_lyrics(path, lrc.as_deref(), prefer);
        let out = loaded.0.clone();
        let out_source = loaded.1;
        {
            let mut cache = lyrics_cache().lock().unwrap();
            cache.retain(|(p, _, _)| p != &name);
            cache.push((name, key, Arc::new(loaded)));
            while cache.len() > LYRICS_CAP {
                cache.remove(0);
            }
        }
        (out, out_source)
    }

    /// Path to external lyrics file (same-stem `.lrc`).
    pub fn external_lrc(path: String) -> Option<String> {
        find_external_lrc(Path::new(&path)).map(|p| p.to_string_lossy().into_owned())
    }

    /// Clear lyrics cache (called when hiding to tray): lyrics text is large and
    /// will be re-read on demand when shown again.
    pub fn clear_lyrics() {
        lyrics_cache().lock().unwrap().clear();
    }

    /// Dominant color of the track's cover `(hue 0..360, saturation 0..1)`, or
    /// `None` if not yet computed. Read synchronously without triggering work.
    pub fn art_hue(path: &str) -> Option<(f32, f32)> {
        zeo_metadata::covers::art_hue(Path::new(path))
    }
}

/// Same-directory, same-stem `.lrc` (tries lowercase and uppercase). Excluded for
/// CUE virtual tracks, where a same-stem `.lrc` belongs to the whole album image.
fn find_external_lrc(path: &Path) -> Option<PathBuf> {
    if zeo_metadata::cue::is_virtual(path) {
        return None;
    }
    let stem = path.file_stem()?.to_string_lossy().into_owned();
    let dir = path.parent()?;
    [format!("{stem}.lrc"), format!("{stem}.LRC")]
        .into_iter()
        .map(|name| dir.join(name))
        .find(|candidate| candidate.is_file())
}

/// Actually load lyrics: orders external `.lrc` and embedded per `prefer_local`,
/// falling back to the other; [`Meta::lyrics`] caches the parsed result.
fn load_lyrics(
    path: &Path,
    lrc: Option<&Path>,
    prefer_local: bool,
) -> (LyricsOutput, LyricsSource) {
    let mut external = || {
        let text = zeo_metadata::lyrics::read_lrc(lrc?).ok()?;
        Some((
            parse_lyric(&text, LyricOptions::default()),
            LyricsSource::External,
        ))
    };
    let mut embedded = || {
        let text = zeo_metadata::read_lyrics(path)?;
        Some((
            parse_lyric(&text, LyricOptions::default()),
            LyricsSource::Embedded,
        ))
    };
    let loaded = if prefer_local {
        external().or_else(&mut embedded)
    } else {
        embedded().or_else(&mut external)
    };
    loaded.unwrap_or((
        LyricsOutput {
            lines: Vec::new(),
            timed: false,
        },
        LyricsSource::None,
    ))
}

#[cfg(test)]
mod remember_tests {
    use super::*;

    fn last(path: &str, time: f64) -> LastPlayed {
        LastPlayed {
            path: path.to_owned(),
            time,
        }
    }

    #[test]
    fn progress_is_throttled_but_actions_save_immediately() {
        let t0 = Instant::now();
        let at = |secs: u64| t0 + Duration::from_secs(secs);
        let old = SavedMemory {
            last: last("a.flac", 30.0),
            playing: true,
            saved_at: t0,
        };
        let paused = SavedMemory {
            last: last("a.flac", 30.0),
            playing: false,
            saved_at: t0,
        };
        // First / track change / play-pause toggle: save immediately.
        assert!(progress_moved(None, "a.flac", 30.0, true, t0));
        assert!(progress_moved(Some(&old), "b.flac", 0.0, true, at(1)));
        assert!(progress_moved(Some(&old), "a.flac", 31.0, false, at(1)));
        // Natural progression during playback: skip within 10s, save at 10s.
        assert!(!progress_moved(Some(&old), "a.flac", 35.0, true, at(5)));
        assert!(!progress_moved(Some(&old), "a.flac", 39.5, true, at(9)));
        assert!(progress_moved(Some(&old), "a.flac", 40.0, true, at(10)));
        // Seek (deviation >= 2s from expected): save immediately, forward or backward.
        assert!(progress_moved(Some(&old), "a.flac", 90.0, true, at(3)));
        assert!(progress_moved(Some(&old), "a.flac", 5.0, true, at(3)));
        // Paused: fixed position never saves; scrubbing while paused saves.
        assert!(!progress_moved(
            Some(&paused),
            "a.flac",
            30.0,
            false,
            at(60)
        ));
        assert!(progress_moved(Some(&paused), "a.flac", 12.0, false, at(1)));
    }
}
