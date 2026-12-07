//! TSX bindings for the playback engine: polls engine state every 100 ms into
//! signals (notifying only on change) and forwards commands directly to
//! `zeo_engine::Player`.

use std::sync::Arc;
use std::time::Duration;

use nsh_core::element::create_root;
use nsh_core::prelude::*;
use zeo_engine::audio::LoopMode;
use zeo_library::config::library_store;

use crate::ids;

fn player() -> &'static zeo_engine::Player {
    zeo_engine::Player::global()
}

/// Cold player state (updates only on track change, play/pause, volume, or loop mode change).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PlayerState {
    /// Currently playing.
    pub playing: bool,
    /// Currently loading a track.
    pub loading: bool,
    /// Current track duration (seconds).
    pub duration: f64,
    /// Volume 0..1.
    pub volume: f64,
    /// Loop mode: `"list"` / `"single"` / `"random"`.
    pub loop_mode: String,
    /// Current track path (`null` when no track is loaded).
    pub path: Option<String>,
    /// Current track title (falls back to file name in the engine).
    pub title: String,
    /// Current track artist (falls back to "Unknown Artist" in the engine).
    pub artist: String,
    /// Current track album.
    pub album: String,
    /// Whether covers for this track are ready (`artwork` being `null` means no cover exists).
    pub covers_ready: bool,
    /// Load/playback error message.
    pub error: Option<String>,
    /// Position in the playback queue (-1 if none).
    pub index: f64,
}

pub(crate) fn loop_mode_name(mode: LoopMode) -> &'static str {
    match mode {
        LoopMode::List => "list",
        LoopMode::Single => "single",
        LoopMode::Random => "random",
    }
}

pub(crate) fn loop_mode_of(name: &str) -> LoopMode {
    match name {
        "single" => LoopMode::Single,
        "random" => LoopMode::Random,
        _ => LoopMode::List,
    }
}

fn state_of(snap: &zeo_engine::audio::Snapshot) -> PlayerState {
    let t = &snap.track;
    PlayerState {
        playing: snap.is_playing,
        loading: snap.is_loading,
        duration: t.duration,
        volume: snap.volume,
        loop_mode: loop_mode_name(snap.loop_mode).to_owned(),
        path: t.path.clone(),
        title: t.title.clone(),
        artist: t.artist.clone(),
        album: t.album.clone(),
        covers_ready: t.covers_ready,
        error: t.error.clone(),
        index: t.queue_index as f64,
    }
}

/// Per-UI-instance mirrored signals (stored via `global`).
#[derive(Clone, Copy)]
struct Signals {
    state: Signal<PlayerState>,
    time: Signal<f64>,
    queue: Signal<Vec<u32>>,
    artwork: Signal<Option<String>>,
}

#[derive(Clone, Copy, Default)]
struct Slot(Option<Signals>);

fn signals() -> Signals {
    let slot = global::<Slot>();
    if let Some(s) = slot.with_untracked(|s| s.0) {
        return s;
    }
    let snap = player().state();
    let (_owner, s) = create_root(|| {
        let s = Signals {
            state: signal(state_of(&snap)),
            time: signal(snap.current_time),
            queue: signal(ids::ids_of(snap.track.queue.iter().map(String::as_str))),
            artwork: signal(snap.track.artwork.as_deref().map(str::to_owned)),
        };
        let mut last_track = snap.track.clone();
        spawn(async move {
            loop {
                timer(Duration::from_millis(100)).await;
                let snap = player().state();
                s.time.set(snap.current_time);
                s.state.set(state_of(&snap));
                if !Arc::ptr_eq(&snap.track, &last_track) {
                    if !Arc::ptr_eq(&snap.track.queue, &last_track.queue) {
                        s.queue
                            .set(ids::ids_of(snap.track.queue.iter().map(String::as_str)));
                    }
                    s.artwork
                        .set(snap.track.artwork.as_deref().map(str::to_owned));
                    last_track = snap.track.clone();
                }
                player().remember(&snap);
            }
        });
        s
    });
    slot.set(Slot(Some(s)));
    s
}

/// Playback time signal for this UI instance (100 ms poll; used by the lyrics scroller).
pub(crate) fn time_signal() -> Signal<f64> {
    signals().time
}

/// An equalizer preset.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct EqPreset {
    /// Preset name.
    pub name: String,
    /// 10-band gains (dB).
    pub bands: Vec<f64>,
}

/// Playback engine: mirrored state and playback commands.
#[module]
pub struct Player;

#[module]
impl Player {
    /// Cold player state (100 ms poll, notifies on change).
    pub fn state(_cx: &mut ModuleCx) -> Signal<PlayerState> {
        signals().state
    }

    /// Current cold player state (synchronous read; watch `state()` for updates).
    pub fn snapshot() -> PlayerState {
        state_of(&player().state())
    }

    /// Current playback position (seconds, synchronous read).
    pub fn current_time() -> f64 {
        player().state().current_time
    }

    /// Current playback queue (track ids, synchronous read).
    pub fn queue_now() -> Vec<u32> {
        ids::ids_of(player().state().track.queue.iter().map(String::as_str))
    }

    /// Current track artwork (synchronous read).
    pub fn artwork_now() -> Option<String> {
        player().state().track.artwork.as_deref().map(str::to_owned)
    }

    /// Current playback position (seconds, updates at ~10 Hz).
    pub fn time(_cx: &mut ModuleCx) -> Signal<f64> {
        signals().time
    }

    /// Playback queue (track ids, updates when queue changes).
    pub fn queue(_cx: &mut ModuleCx) -> Signal<Vec<u32>> {
        signals().queue
    }

    /// Current track large cover (`data:` URI, updates on track change; `null` if none).
    pub fn artwork(_cx: &mut ModuleCx) -> Signal<Option<String>> {
        signals().artwork
    }

    /// Plays `ids[index]` with `ids` as the queue.
    pub fn play(ids: Vec<u32>, index: u32) {
        let paths = ids::paths_of(&ids);
        if let Some(path) = paths.get(index as usize).cloned() {
            player().open(path, paths);
        }
    }

    /// Plays `paths[index]` with `paths` as the queue.
    pub fn play_paths(paths: Vec<String>, index: u32) {
        if let Some(path) = paths.get(index as usize).cloned() {
            player().open(path, paths);
        }
    }

    /// Appends tracks to the end of the queue (keeps current track and loop mode).
    pub fn queue_add(ids: Vec<u32>) {
        player().queue_add(ids::paths_of(&ids));
    }

    /// Toggles play / pause.
    pub fn toggle() {
        player().toggle();
    }

    /// Resumes playback.
    pub fn resume() {
        player().play();
    }

    /// Pauses playback.
    pub fn pause() {
        player().pause();
    }

    /// Stops playback (unloads current track).
    pub fn stop() {
        player().stop();
    }

    /// Previous track.
    pub fn prev() {
        player().previous();
    }

    /// Next track.
    pub fn next() {
        player().next();
    }

    /// Jumps to track at `index` in the queue.
    pub fn jump(index: u32) {
        player().jump(index as usize);
    }

    /// Seeks to `seconds`.
    pub fn seek(seconds: f64) {
        player().seek(seconds);
    }

    /// Seeks by `delta` seconds.
    pub fn seek_by(delta: f64) {
        player().seek_by(delta);
    }

    /// Sets volume (0..1, broadcast to state).
    pub fn set_volume(volume: f64) {
        player().set_volume(volume.clamp(0.0, 1.0));
    }

    /// Live volume write while dragging the slider: updates engine shared state
    /// only (effective immediately in output callback); call `setVolume` on release.
    pub fn set_volume_live(volume: f64) {
        player().set_volume_live(volume.clamp(0.0, 1.0));
    }

    /// Sets loop mode (`"list"` / `"single"` / `"random"`) and persists it.
    pub fn set_loop_mode(mode: String) {
        let mode = loop_mode_of(&mode);
        player().set_loop_mode(mode);
        std::thread::spawn(move || library_store().set_loop_mode(mode));
    }

    /// Cycles to the next loop mode (list -> single -> random) and persists it.
    pub fn cycle_loop_mode() {
        let mode = player().loop_mode().cycle();
        player().set_loop_mode(mode);
        std::thread::spawn(move || library_store().set_loop_mode(mode));
    }

    /// Restores the last track and position from the previous session (paused); returns restored path.
    pub fn restore_last() -> Option<String> {
        player().restore_last()
    }

    /// Saves the current playback position immediately (before exit).
    pub fn remember_now() {
        player().remember_now();
    }

    /// Equalizer presets (name and 10-band gains).
    pub fn eq_presets() -> Vec<EqPreset> {
        zeo_types::audio::PRESETS
            .iter()
            .map(|(name, bands)| EqPreset {
                name: (*name).to_owned(),
                bands: bands.iter().map(|b| *b as f64).collect(),
            })
            .collect()
    }

    /// Live EQ write while dragging sliders (same JSON as `Library.set("eq")`):
    /// updates engine and in-memory store only without broadcasting or saving;
    /// call `Library.set("eq")` on release.
    pub fn set_eq_live(eq: String) -> Result<(), String> {
        let v: zeo_types::audio::EqConfig = serde_json::from_str(&eq).map_err(|e| e.to_string())?;
        player().set_eq(v);
        zeo_library::config::library_store().set_eq(v);
        Ok(())
    }

    /// Play history generation counter (increments by 1 per recorded play).
    pub fn plays_generation() -> f64 {
        player().plays_generation() as f64
    }
}
