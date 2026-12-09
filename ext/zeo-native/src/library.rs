//! TSX bindings for the music library: config (read / per-key write), scan
//! progress and watcher status, root directories, and track queries.
//! Whole-library work runs here; TSX only receives ids and visible rows.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use nsh_core::element::create_root;
use nsh_core::platform::Appearance as NshAppearance;
use nsh_core::prelude::*;
use serde::de::DeserializeOwned;
use zeo_library::config::library_store;
use zeo_types::config::{LibraryConfig, TrackEntry};

use crate::ids;

fn player() -> &'static zeo_engine::Player {
    zeo_engine::Player::global()
}

// --- Mirrored signals ---------------------------------------------------------

/// Scan progress.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ScanProgressJs {
    /// Whether a scan is in progress.
    pub scanning: bool,
    /// Processed track count.
    pub done: f64,
    /// Total track count (0 during directory traversal).
    pub total: f64,
    /// File name currently being read.
    pub current: String,
}

/// Folder watcher status.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct WatchStatusJs {
    /// Number of watched root directories.
    pub roots: f64,
    /// Timestamp of last automatic scan (Unix seconds).
    pub last_rescan: Option<f64>,
    /// Number of changes detected before the last automatic scan.
    pub last_changes: f64,
    /// Watcher failure reason.
    pub error: Option<String>,
}

/// Result of `Library.pickFolders`.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PickFoldersResult {
    /// Whether the platform does not support the folder picker.
    pub unsupported: bool,
    /// Newly added folder paths.
    pub added: Vec<String>,
    /// Error messages for folders that failed to add.
    pub errors: Vec<String>,
}

fn progress_js() -> ScanProgressJs {
    let p = library_store().progress();
    ScanProgressJs {
        scanning: p.scanning,
        done: p.done as f64,
        total: p.total as f64,
        current: p.current,
    }
}

fn watch_js() -> WatchStatusJs {
    let w = zeo_library::provider::local::watcher::status();
    WatchStatusJs {
        roots: w.roots as f64,
        last_rescan: w.last_rescan.map(|t| t as f64),
        last_changes: w.last_changes as f64,
        error: w.error,
    }
}

fn config_json(config: &LibraryConfig) -> String {
    serde_json::to_string(config).unwrap_or_default()
}

#[derive(Clone, Copy)]
struct Signals {
    config: Signal<String>,
    progress: Signal<ScanProgressJs>,
    watcher: Signal<WatchStatusJs>,
    version: Signal<f64>,
}

#[derive(Clone, Copy, Default)]
struct Slot(Option<Signals>);

fn signals() -> Signals {
    let slot = global::<Slot>();
    if let Some(s) = slot.with_untracked(|s| s.0) {
        return s;
    }
    let lib = library_store();
    let (_owner, s) = create_root(|| {
        let s = Signals {
            config: signal(config_json(&lib.config())),
            progress: signal(progress_js()),
            watcher: signal(watch_js()),
            version: signal(0.0),
        };
        let mut last_config = lib.config();
        let mut last_tracks = lib.tracks();
        let mut last_dirs = lib.dirs();
        spawn(async move {
            loop {
                timer(Duration::from_millis(120)).await;
                let lib = library_store();
                let config = lib.config();
                if !Arc::ptr_eq(&config, &last_config) {
                    s.config.set(config_json(&config));
                    last_config = config;
                }
                s.progress.set(progress_js());
                s.watcher.set(watch_js());
                let (tracks, dirs) = (lib.tracks(), lib.dirs());
                if !Arc::ptr_eq(&tracks, &last_tracks) || !Arc::ptr_eq(&dirs, &last_dirs) {
                    last_tracks = tracks;
                    last_dirs = dirs;
                    s.version.update(|v| *v += 1.0);
                }
            }
        });
        s
    });
    slot.set(Slot(Some(s)));
    s
}

/// Optimistic UI update: clones in-memory config, applies the change, and
/// updates the mirrored signal immediately (persistence and `LibraryStore`
/// update run in the background; the next poll sees the same value).
fn optimistic(f: impl FnOnce(&mut LibraryConfig)) {
    let mut config = (*library_store().config()).clone();
    f(&mut config);
    if let Some(s) = global::<Slot>().with_untracked(|s| s.0) {
        s.config.set(config_json(&config));
    }
}

/// Runs persistence on a background thread (`LibraryStore` setters write to disk).
fn later(f: impl FnOnce() + Send + 'static) {
    std::thread::spawn(f);
}

/// Rescans after filter thresholds change; waits for any in-flight scan to
/// finish first so it doesn't use stale thresholds.
fn rescan_when_idle() {
    while library_store().is_scanning() {
        std::thread::sleep(Duration::from_millis(200));
    }
    library_store().scan();
}

fn parse<T: DeserializeOwned>(key: &str, value: &str) -> Result<T, String> {
    serde_json::from_str(value).map_err(|e| format!("{key}: {e}"))
}

/// Value for `keybind` / `global_keybind`: action id and key (`null` reverts to default / unbinds).
#[derive(serde::Deserialize)]
struct KeybindValue {
    action: String,
    key: Option<String>,
}

pub(crate) fn appearance_of(mode: zeo_types::config::Appearance) -> NshAppearance {
    match mode {
        zeo_types::config::Appearance::System => NshAppearance::System,
        zeo_types::config::Appearance::Light => NshAppearance::Light,
        zeo_types::config::Appearance::Dark => NshAppearance::Dark,
    }
}

// --- Track rows ---------------------------------------------------------------

/// A track row in a list (fetched only for the visible window).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TrackRow {
    /// Track id (path interning table).
    pub id: u32,
    /// File path (CUE tracks use `<cue>#<trackNo>`).
    pub path: String,
    /// File name.
    pub file_name: String,
    /// Display title (falls back to file stem).
    pub title: String,
    /// Display artist (falls back to "Unknown Artist").
    pub artist: String,
    /// Display album (falls back to "Unknown Album").
    pub album: String,
    /// Album artist (falls back to track artist when missing).
    pub album_artist: String,
    /// Artists split by configured artist separators.
    pub artists: Vec<String>,
    /// Genres (tags) split by configured genre separators.
    pub genres: Vec<String>,
    /// Duration (seconds).
    pub duration: f64,
    /// Track number.
    pub track: Option<u32>,
    /// Total tracks.
    pub track_total: Option<u32>,
    /// Disc number.
    pub disk: Option<u32>,
    /// Year.
    pub year: Option<u32>,
    /// File size (bytes).
    pub size_bytes: f64,
    /// Modified time (Unix seconds).
    pub modified: f64,
    /// File fingerprint (changes whenever content changes).
    pub stamp: f64,
    /// Whether embedded artwork is present.
    pub has_art: bool,
    /// Quality badge (`"Hi-Res"` / `"SQ"` / `"HQ"`).
    pub quality: Option<String>,
    /// Codec.
    pub codec: Option<String>,
    /// Sample rate (Hz).
    pub sample_rate: Option<u32>,
    /// Bit depth.
    pub bit_depth: Option<u32>,
    /// Bit rate (kbps).
    pub bit_rate: Option<u32>,
    /// Number of channels.
    pub channels: Option<u32>,
    /// CUE virtual track (read-only).
    pub is_cue: bool,
}

pub(crate) fn row_of(t: &TrackEntry) -> TrackRow {
    TrackRow {
        id: ids::id_of(&t.path),
        path: t.path.clone(),
        file_name: t.file_name.clone(),
        title: t.display_title().to_owned(),
        artist: t.display_artist().to_owned(),
        album: t.display_album().to_owned(),
        album_artist: t.album_artist.clone(),
        artists: t.artists.clone(),
        genres: t.genres.clone(),
        duration: t.duration,
        track: t.track,
        track_total: t.track_total,
        disk: t.disk,
        year: t.year,
        size_bytes: t.size_bytes as f64,
        modified: t.modified as f64,
        stamp: t.stamp as f64,
        has_art: t.has_art,
        quality: t.quality_tag().map(str::to_owned),
        codec: t.codec.clone(),
        sample_rate: t.sample_rate,
        bit_depth: t.bit_depth,
        bit_rate: t.bit_rate,
        channels: t.channels,
        is_cue: zeo_metadata::cue::is_virtual(std::path::Path::new(&t.path)),
    }
}

/// Current library snapshot and path -> index map (cached by snapshot `Arc`
/// pointer; rebuilt only when snapshot changes).
pub(crate) struct Index {
    pub tracks: Arc<Vec<TrackEntry>>,
    pub by_path: HashMap<String, usize>,
}

pub(crate) fn index() -> Arc<Index> {
    static CACHE: OnceLock<Mutex<Option<Arc<Index>>>> = OnceLock::new();
    let tracks = library_store().tracks();
    let mut cache = CACHE.get_or_init(Mutex::default).lock().unwrap();
    if let Some(ix) = cache.as_ref()
        && Arc::ptr_eq(&ix.tracks, &tracks)
    {
        return ix.clone();
    }
    let by_path = tracks
        .iter()
        .enumerate()
        .map(|(i, t)| (t.path.clone(), i))
        .collect();
    let ix = Arc::new(Index { tracks, by_path });
    *cache = Some(ix.clone());
    ix
}

impl Index {
    pub fn get(&self, path: &str) -> Option<&TrackEntry> {
        self.by_path.get(path).map(|&i| &self.tracks[i])
    }
}

// --- Module -------------------------------------------------------------------

/// Music library: config, scanning, root directories, and track queries.
#[module]
pub struct Library;

#[module]
impl Library {
    /// Library config (`library.json` shape as JSON string; polled every 120 ms, updated immediately on write).
    pub fn config(_cx: &mut ModuleCx) -> Signal<String> {
        signals().config
    }

    /// Current library config (synchronous read; watch `config()` for updates).
    pub fn config_now() -> String {
        config_json(&library_store().config())
    }

    /// Current scan progress (synchronous read).
    pub fn progress_now() -> ScanProgressJs {
        progress_js()
    }

    /// Current watcher status (synchronous read).
    pub fn watcher_now() -> WatchStatusJs {
        watch_js()
    }

    /// Scan progress.
    pub fn progress(_cx: &mut ModuleCx) -> Signal<ScanProgressJs> {
        signals().progress
    }

    /// Folder watcher status.
    pub fn watcher(_cx: &mut ModuleCx) -> Signal<WatchStatusJs> {
        signals().watcher
    }

    /// Library version: increments whenever tracks or dirs snapshot changes (triggering re-queries).
    pub fn version(_cx: &mut ModuleCx) -> Signal<f64> {
        signals().version
    }

    /// Updates one config entry and persists it, applying immediate side effects
    /// (player, window, rescan). `key` is a `library.json` field name and
    /// `value` is its JSON value: `font`, `fade_ms` (<= 5000), `lyrics_align`, `colored_tray_icon`,
    /// `show_tray_title`, `appearance`, `theme_color`, `sidebar_section`, `min_duration_secs` /
    /// `min_size_kb` (rescans after saving), `genre_separators`,
    /// `artist_separators`, `watch`, `prefer_local_lyrics`,
    /// `global_lyrics_offset_ms` (+/-30000), `lyrics_timestamps`, `lyrics_blur`,
    /// `waveform_progress`, `prefer_local_covers` (re-requests known covers),
    /// `show_covers`, `delete_permanently`, `pause_on_device_change`,
    /// `auto_check_updates`, `update_mirror`, `proxy`, `stats`
    /// (`[percent, secs]`), `replaygain`, `eq` (debounced save), `close_action`,
    /// `remember_frame`, `window_placement` (memory-only, debounced save),
    /// `welcome_done`, `metadata_columns`, `match_prefs`, `ffmpeg_path`,
    /// `loop_mode`, `keybind` / `global_keybind` (`{ action, key }`, `key: null`
    /// reverts to default / unbinds), `reset_keybinds` (value ignored).
    pub fn set(key: String, value: String, cx: &mut ModuleCx) -> Result<(), String> {
        let lib = library_store;
        match key.as_str() {
            "font" => {
                let font: Option<String> = parse(&key, &value)?;
                optimistic(|c| c.font.clone_from(&font));
                later(move || lib().set_font(font));
            }
            "fade_ms" => {
                let ms: u32 = parse::<u32>(&key, &value)?.min(5000);
                optimistic(|c| c.fade_ms = ms);
                player().set_fade_ms(ms);
                later(move || lib().set_fade_ms(ms));
            }
            "colored_tray_icon" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.colored_tray_icon = v);
                later(move || lib().set_colored_tray_icon(v));
            }
            "show_tray_title" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.show_tray_title = v);
                later(move || lib().set_show_tray_title(v));
            }
            "lyrics_align" => {
                let v = parse(&key, &value)?;
                optimistic(|c| c.lyrics_align = v);
                later(move || lib().set_lyrics_align(v));
            }
            "appearance" => {
                let v: zeo_types::config::Appearance = parse(&key, &value)?;
                optimistic(|c| c.appearance = v);
                cx.set_color_scheme(appearance_of(v));
                later(move || lib().set_appearance(v));
            }
            "language" => {
                let v: zeo_types::config::Language = parse(&key, &value)?;
                optimistic(|c| c.language = v);
                later(move || lib().set_language(v));
            }
            "theme_color" => {
                let v = parse(&key, &value)?;
                optimistic(|c| c.theme_color = v);
                later(move || lib().set_theme_color(v));
            }
            "sidebar_section" => {
                let v = parse(&key, &value)?;
                if lib().config().sidebar_section != v {
                    optimistic(|c| c.sidebar_section = v);
                    later(move || lib().set_sidebar_section(v));
                }
            }
            "min_duration_secs" => {
                let v: u32 = parse(&key, &value)?;
                optimistic(|c| c.min_duration_secs = v);
                later(move || {
                    lib().set_min_duration_secs(v);
                    rescan_when_idle();
                });
            }
            "min_size_kb" => {
                let v: u32 = parse(&key, &value)?;
                optimistic(|c| c.min_size_kb = v);
                later(move || {
                    lib().set_min_size_kb(v);
                    rescan_when_idle();
                });
            }
            "genre_separators" => {
                let v: Vec<String> = parse(&key, &value)?;
                optimistic(|c| c.genre_separators.clone_from(&v));
                later(move || {
                    lib().set_separators(&v);
                });
            }
            "artist_separators" => {
                let v: Vec<String> = parse(&key, &value)?;
                optimistic(|c| c.artist_separators.clone_from(&v));
                later(move || {
                    lib().set_artist_separators(&v);
                });
            }
            "watch" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.watch = v);
                later(move || lib().set_watch(v));
            }
            "prefer_local_lyrics" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.prefer_local_lyrics = v);
                later(move || lib().set_prefer_local_lyrics(v));
            }
            "global_lyrics_offset_ms" => {
                let v: i64 = parse::<i64>(&key, &value)?.clamp(-30000, 30000);
                optimistic(|c| c.global_lyrics_offset_ms = v);
                later(move || lib().set_global_lyrics_offset_ms(v));
            }
            "lyrics_timestamps" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.lyrics_timestamps = v);
                later(move || lib().set_lyrics_timestamps(v));
            }
            "lyrics_blur" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.lyrics_blur = v);
                later(move || lib().set_lyrics_blur(v));
            }
            "waveform_progress" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.waveform_progress = v);
                later(move || lib().set_waveform_progress(v));
            }
            "prefer_local_covers" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.prefer_local_covers = v);
                later(move || {
                    // Save config first so the cache key uses the new flag and visible covers load from the new source.
                    lib().set_prefer_local_covers(v);
                    crate::covers::rerequest_known();
                });
            }
            "show_covers" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.show_covers = v);
                later(move || lib().set_show_covers(v));
            }
            "delete_permanently" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.delete_permanently = v);
                later(move || lib().set_delete_permanently(v));
            }
            "pause_on_device_change" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.pause_on_device_change = v);
                player().set_pause_on_device_change(v);
                later(move || lib().set_pause_on_device_change(v));
            }
            "auto_check_updates" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.auto_check_updates = v);
                later(move || lib().set_auto_check_updates(v));
            }
            "update_mirror" => {
                let v: Option<String> = parse(&key, &value)?;
                let v = v
                    .as_deref()
                    .and_then(zeo_types::net::normalize_update_mirror);
                optimistic(|c| c.update_mirror.clone_from(&v));
                later(move || lib().set_update_mirror(v));
            }
            "proxy" => {
                let v: zeo_types::config::ProxyConfig = parse(&key, &value)?;
                let v = v.normalized();
                optimistic(|c| c.proxy = v.clone());
                later(move || lib().set_proxy(v));
            }
            "stats" => {
                let [percent, secs]: [u32; 2] = parse(&key, &value)?;
                let (percent, secs) = (percent.min(100), secs.min(3600));
                optimistic(|c| {
                    c.stats_min_percent = percent;
                    c.stats_min_secs = secs;
                });
                player().set_stats_thresholds(percent, secs);
                later(move || lib().set_stats_thresholds(percent, secs));
            }
            "replaygain" => {
                let v: zeo_types::audio::ReplayGainConfig = parse(&key, &value)?;
                optimistic(|c| c.replaygain = v);
                player().set_replaygain(v);
                later(move || lib().set_replaygain(v));
            }
            "eq" => {
                let v: zeo_types::audio::EqConfig = parse(&key, &value)?;
                optimistic(|c| c.eq = v);
                player().set_eq(v);
                // Update in-memory snapshot immediately; defer disk write to the saver thread (sliders fire 100+ times/s).
                lib().set_eq(v);
                lib().save_soon();
            }
            "close_action" => {
                let v = parse(&key, &value)?;
                optimistic(|c| c.close_action = v);
                later(move || lib().set_close_action(v));
            }
            "remember_frame" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.remember_frame = v);
                later(move || lib().set_remember_frame(v));
            }
            "window_placement" => {
                let v: nsh_core::desktop::WindowPlacement = parse(&key, &value)?;
                // Fired every frame while dragging/resizing: update memory only and defer disk write to the saver thread.
                if lib().remember_frame() && lib().set_window_placement_mem(v) {
                    lib().save_soon();
                }
            }
            "welcome_done" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.welcome_done = v);
                later(move || lib().set_welcome_done(v));
            }
            "metadata_columns" => {
                let v: std::collections::BTreeSet<String> = parse(&key, &value)?;
                optimistic(|c| c.metadata_columns = Some(v.clone()));
                later(move || lib().set_metadata_columns(v));
            }
            "match_prefs" => {
                let v: zeo_types::config::MatchPrefs = parse(&key, &value)?;
                optimistic(|c| c.match_prefs = v.clone());
                later(move || lib().set_match_prefs(v));
            }
            "ffmpeg_path" => {
                let v: Option<String> = parse(&key, &value)?;
                let v = v.map(|p| p.trim().to_owned()).filter(|p| !p.is_empty());
                optimistic(|c| c.ffmpeg_path.clone_from(&v));
                later(move || lib().set_ffmpeg_path(v));
            }
            "loop_mode" => {
                let v: String = parse(&key, &value)?;
                let mode = crate::player::loop_mode_of(&v);
                player().set_loop_mode(mode);
                later(move || lib().set_loop_mode(mode));
            }
            "keybind" => {
                let v: KeybindValue = parse(&key, &value)?;
                lib().set_keybind(&v.action, v.key.as_deref());
                refresh_now();
            }
            "global_keybind" => {
                let v: KeybindValue = parse(&key, &value)?;
                lib().set_global_keybind(&v.action, v.key.as_deref().filter(|k| !k.is_empty()));
                refresh_now();
            }
            "reset_keybinds" => {
                lib().reset_keybinds();
                lib().reset_global_keybinds();
                refresh_now();
            }
            _ => return Err(format!("unknown config key: {key}")),
        }
        Ok(())
    }

    /// Scans all root directories (background thread; no-op if already scanning).
    pub fn scan() {
        if library_store().is_scanning() {
            return;
        }
        std::thread::spawn(|| {
            library_store().scan();
        });
    }

    /// Rebuilds the library: clears tag and cover caches then rescans (background
    /// thread); re-requests previously requested covers afterwards.
    pub fn rebuild() {
        if library_store().is_scanning() {
            return;
        }
        std::thread::spawn(|| {
            library_store().rebuild();
            crate::covers::rerequest_known();
        });
    }

    /// Default artist separators.
    pub fn default_artist_separators() -> Vec<String> {
        zeo_types::config::DEFAULT_ARTIST_SEPARATORS
            .iter()
            .map(|s| (*s).to_owned())
            .collect()
    }

    /// Default genre (tag) separators.
    pub fn default_genre_separators() -> Vec<String> {
        zeo_types::config::DEFAULT_SEPARATORS
            .iter()
            .map(|s| (*s).to_owned())
            .collect()
    }

    /// Root directory list.
    pub fn roots() -> Vec<String> {
        library_store().roots()
    }

    /// Adds a root directory (returns the updated list); does not scan.
    pub fn add_root(path: String) -> Result<Vec<String>, String> {
        let roots = library_store().add_root(&path)?;
        refresh_now();
        Ok(roots)
    }

    /// Removes a root directory (returns the updated list).
    pub fn remove_root(path: String) -> Vec<String> {
        let roots = library_store().remove_root(&path);
        refresh_now();
        roots
    }

    /// Opens the system folder picker with `title`; adds selected folders and scans.
    /// Returns `{ unsupported, added, errors }` (`null` if cancelled).
    pub async fn pick_folders(title: Option<String>) -> Option<PickFoldersResult> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let dialog_title = title.unwrap_or_else(|| "Add Music Folders".to_owned());
            let picked = blocking(move || {
                let start = dirs::audio_dir()
                    .or_else(dirs::home_dir)
                    .unwrap_or_default();
                rfd::FileDialog::new()
                    .set_title(dialog_title)
                    .set_directory(start)
                    .pick_folders()
            })
            .await
            .ok()
            .flatten()?;
            let lib = library_store();
            let mut added = Vec::new();
            let mut errors = Vec::new();
            for path in picked {
                match lib.add_root(&path.to_string_lossy()) {
                    Ok(_) => added.push(path.to_string_lossy().into_owned()),
                    Err(error) => errors.push(error),
                }
            }
            if !added.is_empty() {
                Self::scan();
            }
            Some(PickFoldersResult {
                unsupported: false,
                added,
                errors,
            })
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            let _ = title;
            Some(PickFoldersResult {
                unsupported: true,
                added: Vec::new(),
                errors: Vec::new(),
            })
        }
    }

    /// Single track row (`null` if not in library).
    pub fn row(id: u32) -> Option<TrackRow> {
        let path = ids::path_of(id)?;
        index().get(&path).map(row_of)
    }

    /// Batch of track rows (unknown ids skipped).
    pub fn rows(ids: Vec<u32>) -> Vec<TrackRow> {
        let ix = index();
        ids.iter()
            .filter_map(|&id| ids::path_of(id))
            .filter_map(|p| ix.get(&p).map(row_of))
            .collect()
    }

    /// Interned ids for paths.
    pub fn ids_of(paths: Vec<String>) -> Vec<u32> {
        ids::ids_of(paths.iter().map(String::as_str))
    }

    /// Paths for interned ids (unknown ids skipped).
    pub fn paths_of(ids: Vec<u32>) -> Vec<String> {
        ids::paths_of(&ids)
    }

    /// All track ids (in library order).
    pub fn all_ids() -> Vec<u32> {
        let ix = index();
        ids::ids_of(ix.tracks.iter().map(|t| t.path.as_str()))
    }

    /// Track count.
    pub fn count() -> u32 {
        library_store().tracks().len() as u32
    }

    /// All directories in the library.
    pub fn dirs() -> Vec<String> {
        library_store().dirs().to_vec()
    }

    /// All known tags in the library (genres split by separators, deduplicated, sorted case-insensitively).
    pub fn known_tags() -> Vec<String> {
        let mut seen = std::collections::HashSet::new();
        let mut out: Vec<String> = index()
            .tracks
            .iter()
            .flat_map(|t| &t.genres)
            .filter(|g| seen.insert(g.to_lowercase()))
            .cloned()
            .collect();
        out.sort_by_key(|g| g.to_lowercase());
        out
    }

    /// Whether every track in `paths` has `tag` (case-insensitive; false for empty list).
    pub fn all_have_tag(paths: Vec<String>, tag: String) -> bool {
        if paths.is_empty() {
            return false;
        }
        let tag = tag.to_lowercase();
        let ix = index();
        paths.iter().all(|p| {
            ix.get(p)
                .is_some_and(|t| t.genres.iter().any(|g| g.to_lowercase() == tag))
        })
    }

    /// Splits an artist string by configured artist separators; returns the whole
    /// string as a single entry if unsplit, or empty list for empty string.
    pub fn split_artists(artist: String) -> Vec<String> {
        if artist.trim().is_empty() {
            return Vec::new();
        }
        let seps = library_store().config().artist_separators.clone();
        let parts = zeo_library::config::split_artists(&artist, &seps);
        if parts.is_empty() {
            vec![artist]
        } else {
            parts
        }
    }

    /// Album group key: non-empty `album_artist` or display artist, joined with `\0` and album title.
    pub fn album_key(id: u32) -> Option<String> {
        let path = ids::path_of(id)?;
        index().get(&path).map(album_key)
    }
}

/// Album group key (shared by album grouping and track-row album links).
pub(crate) fn album_key(t: &TrackEntry) -> String {
    let artist = if t.album_artist.is_empty() {
        t.display_artist()
    } else {
        t.album_artist.as_str()
    };
    format!("{artist}\u{0}{}", t.display_album())
}

/// Case-insensitive string ordering.
pub(crate) fn compare(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase().cmp(&b.to_lowercase())
}

/// Disc/track-number ordering with case-insensitive title tie-breaker.
pub(crate) fn by_disc_track(a: &TrackEntry, b: &TrackEntry) -> std::cmp::Ordering {
    (a.disk.unwrap_or(0), a.track.unwrap_or(0))
        .cmp(&(b.disk.unwrap_or(0), b.track.unwrap_or(0)))
        .then_with(|| compare(&a.title, &b.title))
}

/// Formats seconds as `m:ss`.
pub(crate) fn format_time(seconds: f64) -> String {
    let total = if seconds.is_finite() && seconds > 0.0 {
        seconds.floor() as u64
    } else {
        0
    };
    format!("{}:{:02}", total / 60, total % 60)
}

/// Refreshes the mirrored config signal immediately after synchronous `LibraryStore` updates (keybinds, roots).
fn refresh_now() {
    if let Some(s) = global::<Slot>().with_untracked(|s| s.0) {
        s.config.set(config_json(&library_store().config()));
    }
}
