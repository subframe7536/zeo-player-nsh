//! Shared types for track tags and derived data: full [`MetaInfo`] read by lofty,
//! [`ReplayGain`], SQLite cache row [`CacheEntry`], and file fingerprint [`file_stamp`].
//! Reading and caching logic lives in the `zeo-metadata` crate.

use std::sync::Arc;

/// ReplayGain tags (dB and linear peak); `None` when absent.
#[derive(Debug, Clone, Copy, Default, PartialEq)]
pub struct ReplayGain {
    pub track_gain: Option<f32>,
    pub track_peak: Option<f32>,
    pub album_gain: Option<f32>,
    pub album_peak: Option<f32>,
}

impl ReplayGain {
    /// All four fields are absent (no RG tags read, or legacy row before migration).
    pub fn is_empty(&self) -> bool {
        self.track_gain.is_none()
            && self.track_peak.is_none()
            && self.album_gain.is_none()
            && self.album_peak.is_none()
    }
}

/// Full metadata (ap-spec AudioMetadata + fields required by the library index).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct MetaInfo {
    pub title: String,
    pub artist: String,
    pub album: String,
    pub album_artist: String,
    pub duration: f64,
    /// Whether embedded artwork exists (bytes are not kept in memory; read on demand via [`read_artwork`]).
    pub has_art: bool,
    pub bit_rate: Option<u32>,
    pub bit_depth: Option<u32>,
    pub sample_rate: Option<u32>,
    pub channels: Option<u32>,
    pub codec: Option<String>,
    pub quality: Option<String>,
    pub genres: Vec<String>,
    pub year: Option<u32>,
    pub track: Option<u32>,
    pub track_total: Option<u32>,
    pub disk: Option<u32>,
    pub disk_total: Option<u32>,
    pub album_artists: Vec<String>,
    pub composers: Vec<String>,
    pub conductor: Option<String>,
    pub lyricist: Option<String>,
    pub publisher: Option<String>,
    pub copyright: Option<String>,
    pub comment: Option<String>,
    pub rating: Option<u32>,
    pub lyrics: Option<String>,
    /// Dominant cover color (hue 0..1, saturation 0..1): not a tag; computed by the covers
    /// worker thread when decoding artwork and written to the same row (`MetaCache::set_art_hue`).
    pub art_hue: Option<(f32, f32)>,
    /// ReplayGain tags (volume normalization; `None` when absent).
    pub replaygain: ReplayGain,
}

impl MetaInfo {
    /// Quality badge: lossless above CD spec (>16-bit or >48 kHz) is `"Hi-Res"`,
    /// other lossless is `"SQ"`, lossy >= 256 kbps is `"HQ"`; `None` if undetermined.
    pub fn quality_tag(&self) -> Option<&'static str> {
        match self.quality.as_deref() {
            Some("Lossless")
                if self.bit_depth.unwrap_or(16) > 16
                    || self.sample_rate.unwrap_or(44_100) > 48_000 =>
            {
                Some("Hi-Res")
            }
            Some("Lossless") => Some("SQ"),
            Some(_) if self.bit_rate.unwrap_or(0) >= 256 => Some("HQ"),
            _ => None,
        }
    }
}

/// File fingerprint combining mtime, size, and platform-specific inode/ctime/creation_time
/// so content replacements are detected even when mtime is preserved.
pub fn file_stamp(meta: &std::fs::Metadata) -> u64 {
    let nanos = |t: std::io::Result<std::time::SystemTime>| {
        t.ok()
            .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
            .map_or(0, |d| d.as_nanos() as u64)
    };
    let mut parts = vec![nanos(meta.modified()), meta.len()];
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        parts.push(meta.creation_time());
        parts.push(meta.last_write_time());
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::MetadataExt;
        parts.push(meta.ino());
        parts.push(
            (meta.ctime() as u64)
                .wrapping_mul(1_000_000_000)
                .wrapping_add(meta.ctime_nsec() as u64),
        );
    }
    parts
        .iter()
        .flat_map(|p| p.to_le_bytes())
        .fold(0xcbf2_9ce4_8422_2325_u64, |h, b| {
            (h ^ b as u64).wrapping_mul(0x0000_0100_0000_01b3)
        })
}

// --- Metadata cache (keyed by path + file fingerprint, persisted to SQLite) ---

#[derive(Clone)]
pub struct CacheEntry {
    /// File fingerprint ([`file_stamp`]).
    pub stamp: u64,
    pub size: u64,
    /// Modification time (Unix seconds).
    pub modified: u64,
    pub value: Arc<MetaInfo>,
}

#[cfg(test)]
mod tests {
    use super::*;

    fn meta() -> MetaInfo {
        MetaInfo {
            bit_rate: Some(160),
            sample_rate: Some(44_100),
            quality: Some("Lossy".into()),
            ..MetaInfo::default()
        }
    }

    #[test]
    fn quality_tags() {
        assert_eq!(
            meta().quality_tag(),
            None,
            "160 kbps lossy should have no badge"
        );
        assert_eq!(
            MetaInfo {
                bit_rate: Some(320),
                ..meta()
            }
            .quality_tag(),
            Some("HQ")
        );
        let flac = MetaInfo {
            quality: Some("Lossless".into()),
            bit_depth: Some(16),
            ..meta()
        };
        assert_eq!(flac.quality_tag(), Some("SQ"));
        let hires = MetaInfo {
            bit_depth: Some(24),
            ..flac
        };
        assert_eq!(hires.quality_tag(), Some("Hi-Res"));
    }
}
