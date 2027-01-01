use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use super::*;

/// Debounce interval for high-frequency config writes ([`LibraryStore::save_soon`]).
pub const SAVE_DEBOUNCE: Duration = Duration::from_secs(1);

/// Dedicated save thread: `due` is the next scheduled flush time (`None` = idle).
struct Saver {
    due: Mutex<Option<Instant>>,
    wake: Condvar,
}

fn saver() -> &'static Saver {
    static SAVER: OnceLock<Saver> = OnceLock::new();
    static STARTED: std::sync::Once = std::sync::Once::new();
    let this = SAVER.get_or_init(|| Saver {
        due: Mutex::new(None),
        wake: Condvar::new(),
    });
    STARTED.call_once(|| {
        let _ = std::thread::Builder::new()
            .name("zeo-player-config-save".into())
            .spawn(|| {
                let saver = saver();
                let mut due = saver.due.lock().unwrap();
                loop {
                    match *due {
                        None => due = saver.wake.wait(due).unwrap(),
                        Some(at) => {
                            let now = Instant::now();
                            if now < at {
                                due = saver.wake.wait_timeout(due, at - now).unwrap().0;
                            } else {
                                *due = None;
                                drop(due);
                                library_store().save();
                                due = saver.due.lock().unwrap();
                            }
                        }
                    }
                }
            });
    });
    this
}

impl LibraryStore {
    /// Shared config snapshot (`Arc` clone only bumps refcount; writes swap in a new one).
    pub fn config(&self) -> Arc<LibraryConfig> {
        self.config.lock().unwrap().clone()
    }

    pub fn roots(&self) -> Vec<String> {
        self.config().roots.clone()
    }

    /// Clone current config, mutate with `f`, persist, and swap in the new `Arc`.
    pub(crate) fn update_config(&self, f: impl FnOnce(&mut LibraryConfig)) -> Arc<LibraryConfig> {
        let mut guard = self.config.lock().unwrap();
        let mut config = (**guard).clone();
        f(&mut config);
        self.save_config(&config);
        let config = Arc::new(config);
        *guard = config.clone();
        config
    }

    pub(crate) fn save_config(&self, config: &LibraryConfig) {
        if let Ok(bytes) = serde_json::to_vec_pretty(config) {
            let path = config_path(&self.dir);
            let tmp = path.with_extension("json.tmp");
            if std::fs::write(&tmp, &bytes).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }

    /// Add a music root folder (must exist and be a directory); returns the updated roots.
    pub fn add_root(&self, path: &str) -> Result<Vec<String>, String> {
        // dunce: avoids `\\?\C:\…` verbatim paths on Windows, matching scanned track paths.
        let canonical =
            dunce::canonicalize(path).map_err(|e| format!("Cannot access {path}: {e}"))?;
        if !canonical.is_dir() {
            return Err(format!("{path} is not a directory"));
        }
        let as_string = canonical.to_string_lossy().into_owned();
        let config = self.update_config(|c| {
            if !c.roots.iter().any(|r| r == &as_string) {
                c.roots.push(as_string.clone());
            }
        });
        crate::provider::local::watcher::sync();
        Ok(config.roots.clone())
    }

    /// Remove a music root folder.
    pub fn remove_root(&self, path: &str) -> Vec<String> {
        let config = self.update_config(|c| c.roots.retain(|r| r != path));
        crate::provider::local::watcher::sync();
        config.roots.clone()
    }

    /// Set UI font (`None` = system font) and save.
    pub fn set_font(&self, font: Option<String>) {
        self.update_config(|c| c.font = font.filter(|f| !f.trim().is_empty()));
    }

    pub fn fade_ms(&self) -> u32 {
        self.config().fade_ms
    }

    pub fn set_fade_ms(&self, ms: u32) {
        self.update_config(|c| c.fade_ms = ms);
    }

    pub fn set_colored_tray_icon(&self, on: bool) {
        self.update_config(|c| c.colored_tray_icon = on);
    }

    pub fn set_show_tray_title(&self, on: bool) {
        self.update_config(|c| c.show_tray_title = on);
    }

    pub fn set_tray_double_click(&self, on: bool) {
        self.update_config(|c| c.tray_double_click = on);
    }

    pub fn set_window_backdrop(&self, backdrop: WindowBackdrop) {
        self.update_config(|c| c.window_backdrop = backdrop);
    }

    pub fn set_lyrics_align(&self, align: LyricsAlign) {
        self.update_config(|c| c.lyrics_align = align);
    }

    pub fn appearance(&self) -> Appearance {
        self.config().appearance
    }

    /// Set UI appearance and save.
    pub fn set_appearance(&self, appearance: Appearance) {
        self.update_config(|c| c.appearance = appearance);
    }

    /// Set UI language and save.
    pub fn set_language(&self, language: Language) {
        self.update_config(|c| c.language = language);
    }

    /// Set sidebar lower section view and save.
    pub fn set_sidebar_section(&self, section: SidebarSection) {
        self.update_config(|c| c.sidebar_section = section);
    }

    pub fn loop_mode(&self) -> zeo_types::audio::LoopMode {
        self.config().loop_mode
    }

    pub fn set_loop_mode(&self, mode: zeo_types::audio::LoopMode) {
        self.update_config(|c| c.loop_mode = mode);
    }

    /// Override ffmpeg path (empty / `None` = auto-detect).
    pub fn set_ffmpeg_path(&self, path: Option<String>) {
        let path = path.map(|p| p.trim().to_owned()).filter(|p| !p.is_empty());
        self.update_config(|c| c.ffmpeg_path = path);
    }

    /// Whether local sidecar lyrics take precedence over embedded lyrics.
    pub fn prefer_local_lyrics(&self) -> bool {
        self.config().prefer_local_lyrics
    }

    pub fn set_prefer_local_lyrics(&self, on: bool) {
        self.update_config(|c| c.prefer_local_lyrics = on);
    }

    /// Set global lyrics offset (saved).
    pub fn set_global_lyrics_offset_ms(&self, ms: i64) {
        self.update_config(|c| c.global_lyrics_offset_ms = ms);
    }

    /// Toggle hover timestamps on fullscreen lyrics lines.
    pub fn set_lyrics_timestamps(&self, on: bool) {
        self.update_config(|c| c.lyrics_timestamps = on);
    }

    /// Toggle progressive blur on fullscreen lyrics.
    pub fn set_lyrics_blur(&self, on: bool) {
        self.update_config(|c| c.lyrics_blur = on);
    }

    /// Toggle waveform progress bar on the fullscreen player (off = standard bar).
    pub fn set_waveform_progress(&self, on: bool) {
        self.update_config(|c| c.waveform_progress = on);
    }

    /// Whether local sidecar images take precedence over embedded covers.
    pub fn prefer_local_covers(&self) -> bool {
        self.config().prefer_local_covers
    }

    pub fn set_prefer_local_covers(&self, on: bool) {
        self.update_config(|c| c.prefer_local_covers = on);
        zeo_types::prefs::sync_prefer_local_covers(on);
    }

    /// Toggle showing covers in lists (when off, rows/grids/queue show placeholders).
    pub fn set_show_covers(&self, on: bool) {
        self.update_config(|c| c.show_covers = on);
    }

    /// Whether "Delete File" bypasses the OS trash and deletes permanently.
    pub fn delete_permanently(&self) -> bool {
        self.config().delete_permanently
    }

    /// Auto-check for updates on startup (persisted).
    pub fn set_auto_check_updates(&self, on: bool) {
        self.update_config(|c| c.auto_check_updates = on);
    }

    pub fn set_skipped_update_version(&self, version: Option<String>) {
        self.update_config(|c| c.skipped_update_version = version);
    }

    /// Custom update mirror URL (empty / `None` = official GitHub).
    pub fn set_update_mirror(&self, mirror: Option<String>) {
        let mirror = mirror
            .as_deref()
            .and_then(zeo_types::net::normalize_update_mirror);
        self.update_config(|c| c.update_mirror = mirror);
    }

    /// Network proxy settings for app updates (persisted).
    pub fn set_proxy(&self, proxy: ProxyConfig) {
        let proxy = proxy.normalized();
        self.update_config(|c| c.proxy = proxy);
    }

    /// Whether the welcome guide has been completed or skipped (persisted).
    pub fn set_welcome_done(&self, done: bool) {
        self.update_config(|c| c.welcome_done = done);
    }

    /// Visible columns in the Metadata table (persisted).
    pub fn set_metadata_columns(&self, cols: std::collections::BTreeSet<String>) {
        self.update_config(|c| c.metadata_columns = Some(cols));
    }

    /// Metadata auto-match preferences (persisted).
    pub fn set_match_prefs(&self, prefs: MatchPrefs) {
        self.update_config(|c| c.match_prefs = prefs);
    }

    pub fn set_delete_permanently(&self, on: bool) {
        self.update_config(|c| c.delete_permanently = on);
    }

    /// Whether to pause playback when the output device changes.
    pub fn pause_on_device_change(&self) -> bool {
        self.config().pause_on_device_change
    }

    pub fn set_pause_on_device_change(&self, on: bool) {
        self.update_config(|c| c.pause_on_device_change = on);
    }

    /// Whether skipped tracks get a lower shuffle weight.
    pub fn shuffle_skip_penalty(&self) -> bool {
        self.config().shuffle_skip_penalty
    }

    pub fn set_shuffle_skip_penalty(&self, on: bool) {
        self.update_config(|c| c.shuffle_skip_penalty = on);
    }

    /// Play count thresholds (how much playback counts as one play; 0 = disabled).
    pub fn stats_min_percent(&self) -> u32 {
        self.config().stats_min_percent
    }

    pub fn stats_min_secs(&self) -> u32 {
        self.config().stats_min_secs
    }

    /// Save both play count thresholds together.
    pub fn set_stats_thresholds(&self, percent: u32, secs: u32) {
        self.update_config(|c| {
            c.stats_min_percent = percent.min(100);
            c.stats_min_secs = secs.min(3600);
        });
    }

    /// ReplayGain settings.
    pub fn replaygain(&self) -> zeo_types::audio::ReplayGainConfig {
        self.config().replaygain
    }

    pub fn set_replaygain(&self, cfg: zeo_types::audio::ReplayGainConfig) {
        self.update_config(|c| c.replaygain = cfg);
    }

    /// Equalizer settings.
    pub fn eq(&self) -> zeo_types::audio::EqConfig {
        self.config().eq
    }

    /// Update only the in-memory config snapshot without writing disk: `library.json`
    /// is flushed by the caller (`ui::store::set_eq`, 400ms debounce) via
    /// [`LibraryStore::save`]. Updating memory immediately prevents the 120ms
    /// poll from snapping the UI back to the old value during the debounce window.
    pub fn set_eq(&self, cfg: zeo_types::audio::EqConfig) {
        let mut guard = self.config.lock().unwrap();
        let mut config = (**guard).clone();
        config.eq = cfg;
        *guard = Arc::new(config);
    }

    /// Write the current in-memory config to `library.json` (used to finish debounced writes).
    pub fn save(&self) {
        self.save_config(&self.config());
    }

    /// Debounced flush: when in-memory config changes frequently (window placement,
    /// EQ dragging), write `library.json` on the dedicated saver thread only after
    /// [`SAVE_DEBOUNCE`] of quiet; successive edits extend the deadline without
    /// spawning threads. [`Self::flush_pending`] flushes before exit.
    pub fn save_soon(&self) {
        let saver = saver();
        *saver.due.lock().unwrap() = Some(Instant::now() + SAVE_DEBOUNCE);
        saver.wake.notify_one();
    }

    /// Synchronously flush any pending debounced save (called before exit).
    pub fn flush_pending(&self) {
        if saver().due.lock().unwrap().take().is_some() {
            self.save();
        }
    }

    pub fn close_action(&self) -> CloseAction {
        self.config().close_action
    }

    pub fn set_close_action(&self, action: CloseAction) {
        self.update_config(|c| c.close_action = action);
    }

    /// Whether to restore the previous window size and position on reopen.
    pub fn remember_frame(&self) -> bool {
        self.config().remember_frame
    }

    pub fn set_remember_frame(&self, on: bool) {
        self.update_config(|c| {
            c.remember_frame = on;
            if !on {
                c.window_placement = None;
            }
        });
    }

    /// Last saved window placement (meaningful only when `remember_frame` is on).
    pub fn window_placement(&self) -> Option<serde_json::Value> {
        self.config().window_placement.clone()
    }

    /// Record current window placement (called by the UI's window-state effect).
    pub fn set_window_placement(&self, placement: serde_json::Value) {
        if self.set_window_placement_mem(placement) {
            self.save();
        }
    }

    /// Update only the in-memory window placement without synchronous disk write
    /// (paired with debounced `save()`).
    pub fn set_window_placement_mem(&self, placement: serde_json::Value) -> bool {
        let mut guard = self.config.lock().unwrap();
        if !guard.remember_frame || guard.window_placement.as_ref() == Some(&placement) {
            return false;
        }
        let mut config = (**guard).clone();
        config.window_placement = Some(placement);
        *guard = Arc::new(config);
        true
    }

    pub fn watching(&self) -> bool {
        self.config().watch
    }

    /// Set theme accent color (saved).
    pub fn set_theme_color(&self, color: ThemeColor) {
        self.update_config(|c| c.theme_color = color);
    }

    /// Set minimum duration filter in seconds (saved; 0 = disabled).
    pub fn set_min_duration_secs(&self, secs: u32) {
        self.update_config(|c| c.min_duration_secs = secs);
    }

    /// Set minimum file size filter in KB (saved; 0 = disabled).
    pub fn set_min_size_kb(&self, kb: u32) {
        self.update_config(|c| c.min_size_kb = kb);
    }

    /// Enable/disable folder watching (saved).
    pub fn set_watch(&self, on: bool) {
        self.update_config(|c| c.watch = on);
        crate::provider::local::watcher::sync();
    }

    /// Keybind overrides (action id -> key string; contains only non-default entries).
    pub fn keybinds(&self) -> std::collections::BTreeMap<String, String> {
        self.config().keybinds.clone()
    }

    fn update_keybind(
        &self,
        action: &str,
        key: Option<&str>,
        mut map_of: impl FnMut(&mut LibraryConfig) -> &mut std::collections::BTreeMap<String, String>,
    ) {
        self.update_config(|c| {
            let map = map_of(c);
            match key {
                Some(key) => {
                    map.insert(action.to_owned(), key.to_owned());
                }
                None => {
                    map.remove(action);
                }
            }
        });
    }

    /// Set keybind for an action: `Some(key)` overrides default (empty = explicitly
    /// unbound), `None` removes the override and restores default.
    pub fn set_keybind(&self, action: &str, key: Option<&str>) {
        self.update_keybind(action, key, |c| &mut c.keybinds);
    }

    /// Clear all keybind overrides (restore defaults).
    pub fn reset_keybinds(&self) {
        self.update_config(|c| c.keybinds.clear());
    }

    /// Global keybind map (action id -> key string; contains only bound entries).
    pub fn global_keybinds(&self) -> std::collections::BTreeMap<String, String> {
        self.config().global_keybinds.clone()
    }

    /// Set global keybind for an action: `Some(key)` binds, `None` unbinds
    /// (global defaults are unbound, so there is no "restore default" state).
    pub fn set_global_keybind(&self, action: &str, key: Option<&str>) {
        self.update_keybind(action, key, |c| &mut c.global_keybinds);
    }

    /// Clear all global keybind bindings.
    pub fn reset_global_keybinds(&self) {
        self.update_config(|c| c.global_keybinds.clear());
    }
}
