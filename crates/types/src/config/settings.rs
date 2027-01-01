use serde::{Deserialize, Serialize};

use super::model::{
    Appearance, CloseAction, DEFAULT_ARTIST_SEPARATORS, DEFAULT_MIN_DURATION_SECS,
    DEFAULT_MIN_SIZE_KB, DEFAULT_SEPARATORS, Language, LyricsAlign, SidebarSection, ThemeColor,
    WindowBackdrop,
};

/// Persisted configuration.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct LibraryConfig {
    pub roots: Vec<String>,
    /// Legacy single separator (read-only: migrated to `genre_separators`).
    #[serde(default, skip_serializing)]
    pub genre_separator: Option<String>,
    /// Genre separators (split on any match; empty list disables splitting).
    #[serde(default = "default_separators")]
    pub genre_separators: Vec<String>,
    /// Artist separators (split on any match; empty list disables splitting).
    #[serde(default = "default_artist_separators")]
    pub artist_separators: Vec<String>,
    /// Watch root folders and auto-rescan on file changes.
    #[serde(default)]
    pub watch: bool,
    /// UI font family (`None`: system font).
    #[serde(default)]
    pub font: Option<String>,
    /// Action when closing the window.
    #[serde(default)]
    pub close_action: CloseAction,
    /// Colored PNG tray icon (green tile); when off, a monochrome SVG template that follows the
    /// menu bar / taskbar text color. Defaults to off on macOS, on elsewhere.
    #[serde(default = "default_colored_tray_icon")]
    pub colored_tray_icon: bool,
    /// Show the current track title next to the tray icon (macOS menu bar only; the Windows tray
    /// has no title).
    #[serde(default = "default_true")]
    pub show_tray_title: bool,
    /// Double-click tray icon to show window (single-click toggles play/pause after double-click
    /// timeout); when off, single-click toggles immediately.
    #[serde(default)]
    pub tray_double_click: bool,
    /// System backdrop material behind the main window (none / mica / acrylic).
    #[serde(default)]
    pub window_backdrop: WindowBackdrop,
    /// Fade duration for play / pause / seek / track switch (ms; 0 disables).
    #[serde(default = "default_fade_ms")]
    pub fade_ms: u32,
    /// Queue loop mode (list / single / random).
    #[serde(default)]
    pub loop_mode: crate::audio::LoopMode,
    /// Fullscreen lyrics alignment.
    #[serde(default)]
    pub lyrics_align: LyricsAlign,
    /// UI appearance (system / light / dark).
    #[serde(default)]
    pub appearance: Appearance,
    /// UI language (system / English / Simplified Chinese).
    #[serde(default)]
    pub language: Language,
    /// Theme accent color.
    #[serde(default)]
    pub theme_color: ThemeColor,
    /// Active view in the lower half of the sidebar (playlists / tags / folders).
    #[serde(default)]
    pub sidebar_section: SidebarSection,
    /// Filter: audio shorter than this (seconds) is excluded from the library (0 = no filter).
    #[serde(default = "default_min_duration_secs")]
    pub min_duration_secs: u32,
    /// Filter: audio smaller than this (KB) is excluded from the library (0 = no filter).
    #[serde(default = "default_min_size_kb")]
    pub min_size_kb: u32,
    /// Prefer same-name local `.lrc` over embedded lyrics.
    #[serde(default = "default_true")]
    pub prefer_local_lyrics: bool,
    /// Global lyrics offset (ms; positive = lyrics shown earlier; added to per-track offset).
    #[serde(default)]
    pub global_lyrics_offset_ms: i64,
    /// Show timestamp on hover in fullscreen lyrics (reserved at line end so long lines don't overlap).
    #[serde(default = "default_true")]
    pub lyrics_timestamps: bool,
    /// Progressive blur on non-current lines in fullscreen lyrics (when off, only top/bottom edge fade remains).
    #[serde(default = "default_true")]
    pub lyrics_blur: bool,
    /// Show waveform progress on the fullscreen player; when off, uses a plain progress bar and skips full-track waveform decoding.
    #[serde(default = "default_true")]
    pub waveform_progress: bool,
    /// Prefer same-name local image (jpg / jpeg / png / webp) over embedded cover.
    #[serde(default = "default_true")]
    pub prefer_local_covers: bool,
    /// Show covers in lists; when off, rows / grids / queue render placeholders only (saves decode memory).
    #[serde(default = "default_true")]
    pub show_covers: bool,
    /// Delete files permanently instead of moving to Recycle Bin / Trash (irreversible).
    #[serde(default)]
    pub delete_permanently: bool,
    /// Pause playback when output device changes (e.g. unplugging headphones or switching default device).
    #[serde(default = "default_true")]
    pub pause_on_device_change: bool,
    /// Shuffle: tracks skipped manually in Random mode move toward the end of later
    /// shuffles (penalty decays over time and with full listens).
    #[serde(default = "default_true")]
    pub shuffle_skip_penalty: bool,
    /// Automatically check for updates on startup (can be disabled on the About page).
    #[serde(default = "default_true")]
    pub auto_check_updates: bool,
    /// Version suppressed on automatic checks only.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub skipped_update_version: Option<String>,
    /// Custom update mirror URL (full GitHub mirror prefix without trailing `/`, followed by `/<user>/<repo>/...`; `None` = official GitHub).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub update_mirror: Option<String>,
    /// Network proxy settings for app updates (system / custom / direct; used only for update checks and downloads).
    #[serde(default)]
    pub proxy: crate::net::ProxyConfig,
    /// Play stats: percentage of track listened to count as one play (0 = condition disabled).
    #[serde(default = "default_stats_min_percent")]
    pub stats_min_percent: u32,
    /// Play stats: actual playback seconds to count as one play (0 = condition disabled).
    #[serde(default = "default_stats_min_secs")]
    pub stats_min_secs: u32,
    /// ReplayGain volume normalization (mode / preamp / fallback gain / clip protection).
    #[serde(default)]
    pub replaygain: crate::audio::ReplayGainConfig,
    /// Equalizer (enabled / preamp / 10-band gains).
    #[serde(default)]
    pub eq: crate::audio::EqConfig,
    /// Restore previous window size and position on reopen.
    #[serde(default = "default_true")]
    pub remember_frame: bool,
    /// Previous normal window position and size (NSH `WindowPlacement`: mode + normal
    /// bounds in points; validated against current monitors on restore via `WindowRef::set_placement`).
    /// Legacy `window_frame` field is ignored when reading.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub window_placement: Option<serde_json::Value>,
    /// Shortcut overrides: action id -> key text (`nsh/keymap` format, e.g. `"mod+right"`);
    /// only entries differing from defaults are persisted; empty string means explicitly unbound (does not fall back to default).
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub keybinds: std::collections::BTreeMap<String, String>,
    /// Global shortcuts: action id -> key text; none bound by default (media keys are handled
    /// by the platform and excluded here); only explicitly bound entries are persisted.
    #[serde(default, skip_serializing_if = "std::collections::BTreeMap::is_empty")]
    pub global_keybinds: std::collections::BTreeMap<String, String>,
    /// First-launch welcome guide viewed or skipped (absent in legacy files, defaults to false;
    /// UI also checks "existing users with folders don't see it", see `Store::welcome`).
    #[serde(default)]
    pub welcome_done: bool,
    /// Selected column keys in the Metadata table "Visible Columns" menu; `None` = default columns (absent in legacy files).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub metadata_columns: Option<std::collections::BTreeSet<String>>,
    /// Online metadata auto-match preferences (default source, write policy, checked fields; absent in legacy files).
    #[serde(default)]
    pub match_prefs: super::matcher::MatchPrefs,
    /// Path to the ffmpeg executable (for format conversion); `None` / empty = auto-detect (PATH and common install locations).
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub ffmpeg_path: Option<String>,
}

fn default_fade_ms() -> u32 {
    crate::audio::DEFAULT_FADE_MS
}

fn default_min_duration_secs() -> u32 {
    DEFAULT_MIN_DURATION_SECS
}

fn default_min_size_kb() -> u32 {
    DEFAULT_MIN_SIZE_KB
}

fn default_stats_min_percent() -> u32 {
    crate::audio::DEFAULT_STATS_MIN_PERCENT
}

fn default_stats_min_secs() -> u32 {
    crate::audio::DEFAULT_STATS_MIN_SECS
}

fn default_true() -> bool {
    true
}

fn default_colored_tray_icon() -> bool {
    !cfg!(target_os = "macos")
}

impl Default for LibraryConfig {
    fn default() -> Self {
        LibraryConfig {
            roots: Vec::new(),
            genre_separator: None,
            genre_separators: default_separators(),
            artist_separators: default_artist_separators(),
            watch: false,
            font: None,
            close_action: CloseAction::Ask,
            colored_tray_icon: default_colored_tray_icon(),
            show_tray_title: default_true(),
            tray_double_click: false,
            window_backdrop: WindowBackdrop::default(),
            fade_ms: default_fade_ms(),
            loop_mode: crate::audio::LoopMode::default(),
            lyrics_align: LyricsAlign::default(),
            appearance: Appearance::default(),
            language: Language::default(),
            theme_color: ThemeColor::default(),
            sidebar_section: SidebarSection::default(),
            min_duration_secs: default_min_duration_secs(),
            min_size_kb: default_min_size_kb(),
            prefer_local_lyrics: default_true(),
            global_lyrics_offset_ms: 0,
            lyrics_timestamps: true,
            lyrics_blur: true,
            waveform_progress: true,
            prefer_local_covers: default_true(),
            show_covers: default_true(),
            delete_permanently: false,
            pause_on_device_change: true,
            shuffle_skip_penalty: true,
            auto_check_updates: true,
            skipped_update_version: None,
            update_mirror: None,
            proxy: crate::net::ProxyConfig::default(),
            stats_min_percent: default_stats_min_percent(),
            stats_min_secs: default_stats_min_secs(),
            replaygain: crate::audio::ReplayGainConfig::default(),
            eq: crate::audio::EqConfig::default(),
            remember_frame: true,
            window_placement: None,
            keybinds: std::collections::BTreeMap::new(),
            global_keybinds: std::collections::BTreeMap::new(),
            welcome_done: false,
            metadata_columns: None,
            match_prefs: super::matcher::MatchPrefs::default(),
            ffmpeg_path: None,
        }
    }
}

fn default_separators() -> Vec<String> {
    DEFAULT_SEPARATORS.iter().map(|s| (*s).to_owned()).collect()
}

fn default_artist_separators() -> Vec<String> {
    DEFAULT_ARTIST_SEPARATORS
        .iter()
        .map(|s| (*s).to_owned())
        .collect()
}

impl LibraryConfig {
    /// Migrate legacy fields, remove empty entries, and deduplicate.
    pub fn normalized(mut self) -> Self {
        // Legacy files only had a single `genre_separator`.
        if let Some(old) = self.genre_separator.take()
            && !old.is_empty()
        {
            self.genre_separators = vec![old];
        }
        self.genre_separators = clean_separators(&self.genre_separators);
        self.artist_separators = clean_separators(&self.artist_separators);
        self.update_mirror = self
            .update_mirror
            .as_deref()
            .and_then(crate::net::normalize_update_mirror);
        self.proxy = self.proxy.normalized();
        self
    }
}

/// Remove empty strings and duplicates while preserving order. Empty list disables splitting.
pub fn clean_separators(list: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    for s in list {
        if !s.is_empty() && !out.contains(s) {
            out.push(s.clone());
        }
    }
    out
}
