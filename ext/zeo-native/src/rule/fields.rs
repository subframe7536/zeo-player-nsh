use serde::{Deserialize, Serialize};

use std::path::Path;

use zeo_types::config::TrackEntry;

/// Fields available for filter conditions.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Field {
    // Metadata
    Title,
    Artist,
    Album,
    AlbumArtist,
    /// Tag: genre split by configured separators. Serialized as `genre` for compatibility.
    #[serde(rename = "genre")]
    Tag,
    Year,
    // Audio
    Format,
    Duration,
    SampleRate,
    BitRate,
    Channels,
    // File
    Folder,
    FileName,
    Size,
    Modified,
}

/// Value type of a field (determines available operators and value parsing).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FieldType {
    Text,
    Number,
    /// Modified time: compared in "days ago".
    Date,
}

impl Field {
    pub fn kind(self) -> FieldType {
        match self {
            Field::Year
            | Field::Duration
            | Field::SampleRate
            | Field::BitRate
            | Field::Channels
            | Field::Size => FieldType::Number,
            Field::Modified => FieldType::Date,
            _ => FieldType::Text,
        }
    }

    /// Text values for a field (tags may have multiple).
    pub(crate) fn texts(self, t: &TrackEntry) -> Vec<String> {
        match self {
            Field::Title => vec![t.title.clone()],
            Field::Artist => vec![t.artist.clone()],
            Field::Album => vec![t.album.clone()],
            Field::AlbumArtist => vec![t.album_artist.clone()],
            Field::Tag => t.genres.clone(),
            Field::Format => vec![extension(&t.path)],
            Field::Folder => vec![
                Path::new(&t.path)
                    .parent()
                    .map(|p| p.to_string_lossy().into_owned())
                    .unwrap_or_default(),
            ],
            Field::FileName => vec![t.file_name.clone()],
            _ => Vec::new(),
        }
    }

    /// Numeric value for a field, in units of: duration s, sample rate kHz, bit
    /// rate kbps, size MB (`None` if missing).
    pub(crate) fn number(self, t: &TrackEntry) -> Option<f64> {
        match self {
            Field::Year => t.year.map(f64::from),
            Field::Duration => Some(t.duration),
            Field::SampleRate => t.sample_rate.map(|r| r as f64 / 1000.0),
            Field::BitRate => t.bit_rate.map(f64::from),
            Field::Channels => t.channels.map(f64::from),
            Field::Size => Some(t.size_bytes as f64 / 1_000_000.0),
            _ => None,
        }
    }
}

/// Comparison operator.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Op {
    Contains,
    NotContains,
    Is,
    IsNot,
    StartsWith,
    EndsWith,
    Greater,
    Less,
    /// Within the last N days.
    InLast,
    /// More than N days ago.
    NotInLast,
}

/// Sort order for smart playlists.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Sort {
    /// Library order (artist, album, disc number, track number).
    #[default]
    Library,
    Title,
    Artist,
    Album,
    /// Year, newest first.
    YearDesc,
    /// Most recently modified first.
    ModifiedDesc,
    /// Longest first.
    DurationDesc,
    /// Highest bit rate first.
    BitRateDesc,
}

/// Lowercase extension; CUE virtual tracks (`album.cue#3`) return `"cue"`.
fn extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .map(|e| {
            e.split_once('#')
                .map_or(e.clone(), |(ext, _)| ext.to_owned())
        })
        .unwrap_or_default()
}

/// Parses a numeric condition value: duration accepts `m:ss` / `h:mm:ss` or seconds; others are decimal numbers.
pub fn parse_number(field: Field, value: &str) -> Option<f64> {
    let value = value.trim();
    if field == Field::Duration && value.contains(':') {
        let mut total = 0.0;
        for part in value.split(':') {
            total = total * 60.0 + part.trim().parse::<f64>().ok()?;
        }
        return Some(total);
    }
    value.parse::<f64>().ok().filter(|v| v.is_finite())
}
