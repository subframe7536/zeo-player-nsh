use std::path::Path;
use std::sync::Arc;

use serde::{Deserialize, Deserializer, Serialize, Serializer};

/// Which provider a track comes from. Add a variant when implementing a new source
/// and emit `TrackEntry` with its id.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ProviderId {
    /// Local folder.
    #[default]
    Local,
}

/// Shared track data: a single `Arc` whose clones only increment the refcount —
/// groups, search, playlists, and queue all hold the same instance. `meta` shares
/// the same `Arc<MetaInfo>` with the metadata cache so tag strings are not
/// duplicated; tag fields (`title`, `artist`, `duration`, `has_art`, ...) are
/// accessed directly via `Deref`.
#[derive(Debug, Clone, PartialEq)]
pub struct TrackShared {
    /// Source provider.
    pub provider: ProviderId,
    pub path: String,
    pub file_name: String,
    /// Album artist (falls back to track artist when absent; used for grouping and sorting).
    pub album_artist: String,
    /// Genre list split by genre separators (`split_genres`; recomputed when settings change).
    pub genres: Vec<String>,
    /// Artist list split by artist separators (`split_artists`; recomputed when settings change).
    pub artists: Vec<String>,
    pub size_bytes: u64,
    pub modified: u64,
    /// File fingerprint ([`crate::meta::file_stamp`]); changes whenever content changes.
    pub stamp: u64,
    /// Full tags, shared with the metadata cache.
    pub meta: Arc<crate::meta::MetaInfo>,
}

impl TrackShared {
    /// Display title: falls back to the filename stem if the title tag is empty.
    pub fn display_title(&self) -> &str {
        if !self.meta.title.is_empty() {
            &self.meta.title
        } else {
            Path::new(&self.file_name)
                .file_stem()
                .and_then(|s| s.to_str())
                .unwrap_or(&self.file_name)
        }
    }

    /// Display artist: falls back to `"Unknown Artist"` if the artist tag is empty.
    pub fn display_artist(&self) -> &str {
        if !self.meta.artist.is_empty() {
            &self.meta.artist
        } else {
            "Unknown Artist"
        }
    }

    /// Display album: falls back to `"Unknown Album"` if the album tag is empty.
    pub fn display_album(&self) -> &str {
        if !self.meta.album.is_empty() {
            &self.meta.album
        } else {
            "Unknown Album"
        }
    }
}

impl std::ops::Deref for TrackShared {
    type Target = crate::meta::MetaInfo;

    fn deref(&self) -> &Self::Target {
        &self.meta
    }
}

/// A track in the library index (Rust-side representation of TSX `TrackInfo`).
#[derive(Debug, Clone, PartialEq)]
pub struct TrackEntry(pub Arc<TrackShared>);

impl std::ops::Deref for TrackEntry {
    type Target = TrackShared;

    fn deref(&self) -> &Self::Target {
        &self.0
    }
}

/// Action to take when clicking the window close button.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum CloseAction {
    /// Ask on first close (remember the choice afterwards).
    #[default]
    Ask,
    /// Hide to system tray and keep playing.
    Tray,
    /// Quit the application.
    Quit,
}

/// System backdrop material behind the main window.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum WindowBackdrop {
    /// Solid opaque window background.
    #[default]
    None,
    /// Mica on Windows 11 (`Backdrop::Window`); Native Sidebar on macOS (per-view `NSVisualEffectMaterial::Sidebar` on sidebar only, opaque content).
    Mica,
    /// Mica Alt on Windows 11 (`Backdrop::Sidebar`); Soft Translucent on macOS (per-view `Sidebar` + `UnderWindowBackground`).
    #[serde(rename = "mica_alt")]
    MicaAlt,
    /// Acrylic on Windows 11 (`Backdrop::Popover`); Frosted on macOS (per-view `NSVisualEffectMaterial::HudWindow`, active when unfocused).
    Acrylic,
}

/// Alignment for fullscreen lyrics.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum LyricsAlign {
    #[default]
    Left,
    Center,
    Right,
}

/// UI appearance (light / dark).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Appearance {
    /// Follow system.
    #[default]
    System,
    /// Always light.
    Light,
    /// Always dark.
    Dark,
}

/// UI language.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum Language {
    /// Follow system.
    #[default]
    System,
    /// English.
    En,
    /// Simplified Chinese.
    ZhCn,
}

/// Active view in the lower half of the sidebar (Playlists / Tags / Folders).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum SidebarSection {
    /// Playlist list.
    #[default]
    Playlists,
    /// Tag (genre) list.
    Tags,
    /// Folder tree.
    Folders,
}

/// Default genre separators.
pub const DEFAULT_SEPARATORS: &[&str] = &[";"];

/// Default artist separators.
pub const DEFAULT_ARTIST_SEPARATORS: &[&str] = &[";"];

/// Default filter: audio shorter than 10 seconds is excluded from the library.
pub const DEFAULT_MIN_DURATION_SECS: u32 = 10;
/// Default filter: audio smaller than 100 KB is excluded from the library.
pub const DEFAULT_MIN_SIZE_KB: u32 = 100;

/// Theme accent color: defaults to the current track cover's dominant color
/// (falling back to monochrome when absent or desaturated), or pinned to
/// monochrome or a custom color (`0xRRGGBB`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ThemeColor {
    /// Monochrome (theme default).
    Neutral,
    /// Dominant color of the current track's cover.
    Cover,
    /// Custom color (24-bit RGB, e.g. `0x16a34a`).
    Custom(u32),
}

impl Default for ThemeColor {
    fn default() -> Self {
        Self::Cover
    }
}

impl Serialize for ThemeColor {
    fn serialize<S>(&self, serializer: S) -> Result<S::Ok, S::Error>
    where
        S: Serializer,
    {
        match self {
            Self::Neutral => serializer.serialize_str("neutral"),
            Self::Cover => serializer.serialize_str("cover"),
            Self::Custom(rgb) => match *rgb {
                0xe5263f => serializer.serialize_str("red"),
                0xea580c => serializer.serialize_str("orange"),
                0x16a34a => serializer.serialize_str("green"),
                0x2563eb => serializer.serialize_str("blue"),
                0x9333ea => serializer.serialize_str("purple"),
                other => serializer.serialize_str(&format!("#{:06x}", other)),
            },
        }
    }
}

impl<'de> Deserialize<'de> for ThemeColor {
    fn deserialize<D>(deserializer: D) -> Result<Self, D::Error>
    where
        D: Deserializer<'de>,
    {
        struct ThemeColorVisitor;

        impl<'de> serde::de::Visitor<'de> for ThemeColorVisitor {
            type Value = ThemeColor;

            fn expecting(&self, formatter: &mut std::fmt::Formatter) -> std::fmt::Result {
                formatter.write_str("a theme color string or custom hex")
            }

            fn visit_str<E>(self, v: &str) -> Result<ThemeColor, E>
            where
                E: serde::de::Error,
            {
                let s = v.trim();
                let lower = s.to_lowercase();
                match lower.as_str() {
                    "neutral" => Ok(ThemeColor::Neutral),
                    "cover" => Ok(ThemeColor::Cover),
                    "red" => Ok(ThemeColor::Custom(0xe5263f)),
                    "orange" => Ok(ThemeColor::Custom(0xea580c)),
                    "green" => Ok(ThemeColor::Custom(0x16a34a)),
                    "blue" => Ok(ThemeColor::Custom(0x2563eb)),
                    "purple" => Ok(ThemeColor::Custom(0x9333ea)),
                    hex => {
                        let hex = hex.trim_start_matches('#');
                        if hex.len() == 6 {
                            if let Ok(rgb) = u32::from_str_radix(hex, 16) {
                                return Ok(ThemeColor::Custom(rgb));
                            }
                        } else if hex.len() == 3 {
                            let mut expanded = String::new();
                            for c in hex.chars() {
                                expanded.push(c);
                                expanded.push(c);
                            }
                            if let Ok(rgb) = u32::from_str_radix(&expanded, 16) {
                                return Ok(ThemeColor::Custom(rgb));
                            }
                        }
                        Ok(ThemeColor::Cover)
                    }
                }
            }

            fn visit_u64<E>(self, v: u64) -> Result<ThemeColor, E>
            where
                E: serde::de::Error,
            {
                Ok(ThemeColor::Custom(v as u32))
            }

            fn visit_i64<E>(self, v: i64) -> Result<ThemeColor, E>
            where
                E: serde::de::Error,
            {
                self.visit_u64(v as u64)
            }
        }

        deserializer.deserialize_any(ThemeColorVisitor)
    }
}
