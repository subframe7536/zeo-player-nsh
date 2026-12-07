use serde::{Deserialize, Serialize};

/// Online metadata matching source.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchSource {
    /// Smart aggregation: concurrently query enabled platforms and merge scores.
    #[default]
    Smart,
    QQMusic,
    NetEase,
    Kugou,
    Kuwo,
    MusicBrainz,
}

impl MatchSource {
    /// All selectable platforms (including Smart aggregation, for single-track dropdown).
    pub const ALL: [MatchSource; 6] = [
        MatchSource::Smart,
        MatchSource::QQMusic,
        MatchSource::NetEase,
        MatchSource::Kugou,
        MatchSource::Kuwo,
        MatchSource::MusicBrainz,
    ];

    /// Individual concrete platforms (excluding Smart, for the source priority list).
    pub const PROVIDERS: [MatchSource; 5] = [
        MatchSource::QQMusic,
        MatchSource::NetEase,
        MatchSource::Kugou,
        MatchSource::Kuwo,
        MatchSource::MusicBrainz,
    ];

    /// Platform name shown in the UI (domestic platforms use abbreviations).
    pub fn label(self) -> &'static str {
        match self {
            MatchSource::Smart => "Smart",
            MatchSource::QQMusic => "QM",
            MatchSource::NetEase => "NCM",
            MatchSource::Kugou => "KGM",
            MatchSource::Kuwo => "KWM",
            MatchSource::MusicBrainz => "MusicBrainz",
        }
    }

    /// Compact short label shown in candidate rows.
    pub fn short_label(self) -> &'static str {
        match self {
            MatchSource::Smart => "Smart",
            MatchSource::QQMusic => "QM",
            MatchSource::NetEase => "NCM",
            MatchSource::Kugou => "KGM",
            MatchSource::Kuwo => "KWM",
            MatchSource::MusicBrainz => "MB",
        }
    }
}

/// Strictness for batch automatic matching.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum MatchStrictness {
    /// Standard mode: checks title, artist, and duration together to avoid false matches.
    #[default]
    Standard,
    /// Relaxed mode: accepts an exact title match when duration does not deviate severely.
    Relaxed,
}

/// Field overwrite policy for batch write-back.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum WritePolicy {
    /// Only fill fields that are currently empty (safe default).
    #[default]
    FillEmpty,
    /// Overwrite existing fields with matched results.
    Overwrite,
}

/// Set of fields to write during batch automatic matching.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct MatchFields {
    pub title: bool,
    pub artist: bool,
    pub album: bool,
    pub album_artist: bool,
    pub year: bool,
    pub track: bool,
    pub disc: bool,
    pub cover: bool,
    pub lyrics: bool,
    /// Write cover to same-name sidecar image (`true`) or embedded tag (`false`).
    pub cover_sidecar: bool,
    /// Write lyrics to same-name `.lrc` sidecar file (`true`) or embedded tag (`false`).
    pub lyrics_sidecar: bool,
}

impl Default for MatchFields {
    fn default() -> Self {
        Self {
            title: true,
            artist: true,
            album: true,
            album_artist: true,
            year: true,
            track: true,
            disc: true,
            cover: true,
            lyrics: true,
            cover_sidecar: false,
            lyrics_sidecar: false,
        }
    }
}

/// Persisted metadata auto-match preferences (backward-compatible in `library.json`).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct MatchPrefs {
    /// Default platform selected in the single-track dialog.
    pub single_source: MatchSource,
    /// Whether batch matching uses concurrent multi-source aggregation (`false` = waterfall fallback in `batch_sources` order).
    pub batch_smart: bool,
    /// Enabled data sources and priority order for batch matching.
    pub batch_sources: Vec<MatchSource>,
    /// Strictness for batch matching.
    pub strictness: MatchStrictness,
    /// Batch write-back policy (fill empty fields / overwrite existing).
    pub write_policy: WritePolicy,
    /// Fields checked for batch write-back.
    pub fields: MatchFields,
}

impl Default for MatchPrefs {
    fn default() -> Self {
        Self {
            single_source: MatchSource::Smart,
            batch_smart: false,
            batch_sources: vec![
                MatchSource::QQMusic,
                MatchSource::NetEase,
                MatchSource::Kugou,
                MatchSource::Kuwo,
            ],
            strictness: MatchStrictness::Standard,
            write_policy: WritePolicy::FillEmpty,
            fields: MatchFields::default(),
        }
    }
}
