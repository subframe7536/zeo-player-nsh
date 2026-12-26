//! TSX bindings for metadata, lyrics, and waveforms (reads run on background threads).

use std::path::Path;
use std::sync::{Condvar, Mutex, OnceLock};

use nsh_core::prelude::*;
use zeo_metadata::MetaCache;

/// Detailed metadata for a track (full-screen player info bar, edit dialog).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct MetaInfoJs {
    /// Title.
    pub title: String,
    /// Artist.
    pub artist: String,
    /// Album.
    pub album: String,
    /// Album artist.
    pub album_artist: String,
    /// Duration in seconds.
    pub duration: f64,
    /// Whether embedded artwork is present.
    pub has_art: bool,
    /// Bit rate (kbps).
    pub bit_rate: Option<u32>,
    /// Bit depth.
    pub bit_depth: Option<u32>,
    /// Sample rate (Hz).
    pub sample_rate: Option<u32>,
    /// Number of channels.
    pub channels: Option<u32>,
    /// Codec.
    pub codec: Option<String>,
    /// Lossless / lossy quality description.
    pub quality: Option<String>,
    /// Quality badge (`"Hi-Res"` / `"SQ"` / `"HQ"`).
    pub quality_tag: Option<String>,
    /// Genres.
    pub genres: Vec<String>,
    /// Year.
    pub year: Option<u32>,
    /// Track number.
    pub track: Option<u32>,
    /// Total tracks.
    pub track_total: Option<u32>,
    /// Disc number.
    pub disk: Option<u32>,
    /// Total discs.
    pub disk_total: Option<u32>,
    /// Composers.
    pub composers: Vec<String>,
    /// Conductor.
    pub conductor: Option<String>,
    /// Lyricist.
    pub lyricist: Option<String>,
    /// Publisher.
    pub publisher: Option<String>,
    /// Copyright.
    pub copyright: Option<String>,
    /// Comment.
    pub comment: Option<String>,
    /// Rating.
    pub rating: Option<u32>,
    /// ReplayGain track gain (dB).
    pub track_gain: Option<f64>,
    /// ReplayGain album gain (dB).
    pub album_gain: Option<f64>,
}

/// File and audio properties of a track for the metadata panel: the UI formats
/// them (labels and units live in TSX).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TechJs {
    /// Quality description (`"Lossless"` / `"Lossy"`; `None` when unknown).
    pub quality: Option<String>,
    /// Codec name.
    pub codec: Option<String>,
    /// Bit rate (kbps).
    pub bit_rate: Option<u32>,
    /// Bit depth.
    pub bit_depth: Option<u32>,
    /// Sample rate (Hz).
    pub sample_rate: Option<u32>,
    /// Channels.
    pub channels: Option<u32>,
    /// Duration (seconds).
    pub duration: f64,
    /// File size (bytes; 0 when unknown).
    pub size: f64,
    /// Last modified (Unix seconds; 0 when unknown).
    pub modified: f64,
}

/// Collects [`TechJs`] for `m` plus the file's size and modification time.
pub(crate) fn tech_js(m: &zeo_metadata::MetaInfo, size: u64, modified: u64) -> TechJs {
    TechJs {
        quality: m.quality.clone(),
        codec: m.codec.clone(),
        bit_rate: m.bit_rate,
        bit_depth: m.bit_depth,
        sample_rate: m.sample_rate,
        channels: m.channels,
        duration: m.duration,
        size: size as f64,
        modified: modified as f64,
    }
}

fn meta_js(m: &zeo_metadata::MetaInfo) -> MetaInfoJs {
    MetaInfoJs {
        title: m.title.clone(),
        artist: m.artist.clone(),
        album: m.album.clone(),
        album_artist: m.album_artist.clone(),
        duration: m.duration,
        has_art: m.has_art,
        bit_rate: m.bit_rate,
        bit_depth: m.bit_depth,
        sample_rate: m.sample_rate,
        channels: m.channels,
        codec: m.codec.clone(),
        quality: m.quality.clone(),
        quality_tag: m.quality_tag().map(str::to_owned),
        genres: m.genres.clone(),
        year: m.year,
        track: m.track,
        track_total: m.track_total,
        disk: m.disk,
        disk_total: m.disk_total,
        composers: m.composers.clone(),
        conductor: m.conductor.clone(),
        lyricist: m.lyricist.clone(),
        publisher: m.publisher.clone(),
        copyright: m.copyright.clone(),
        comment: m.comment.clone(),
        rating: m.rating,
        track_gain: m.replaygain.track_gain.map(f64::from),
        album_gain: m.replaygain.album_gain.map(f64::from),
    }
}

/// A single lyric line.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct LyricLineJs {
    /// Line index; -1 for untimed fallback lines.
    pub index: f64,
    /// Timestamp in seconds; -1 when untimed.
    pub time: f64,
    /// Original lyric text.
    pub text: String,
    /// Additional lines at the same timestamp, separated by newlines.
    pub translation: Option<String>,
    /// Leading merged metadata header line (excluded from active-line highlighting).
    pub metadata: bool,
}

/// Lyrics for a track.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct LyricsJs {
    /// Lyric lines (sorted by timestamp ascending).
    pub lines: Vec<LyricLineJs>,
    /// Whether lines have timestamps (synced mode).
    pub timed: bool,
    /// Source: `"external"` (sidecar .lrc) / `"embedded"` / `"none"`.
    pub source: String,
}

/// Metadata, lyrics, and waveforms.
#[module]
pub struct Meta;

#[module]
impl Meta {
    /// Detailed metadata for a track (from metadata cache, or read from disk on miss); `null` if unreadable.
    pub async fn info(path: String) -> Option<MetaInfoJs> {
        blocking(move || MetaCache::global().get(Path::new(&path)).ok())
            .await
            .ok()
            .flatten()
            .map(|m| meta_js(&m))
    }

    /// Lyrics for a track (external .lrc or embedded, according to settings).
    pub async fn lyrics(path: String) -> LyricsJs {
        let (output, source) = blocking(move || zeo_engine::Meta::lyrics(&path))
            .await
            .unwrap_or_else(|_| {
                (
                    zeo_metadata::lyrics::LyricsOutput {
                        lines: Vec::new(),
                        timed: false,
                    },
                    zeo_engine::LyricsSource::None,
                )
            });
        LyricsJs {
            lines: output
                .lines
                .iter()
                .map(|l| LyricLineJs {
                    index: l.index as f64,
                    time: l.time,
                    text: l.raw_content.clone(),
                    translation: l.trans_content.clone(),
                    metadata: l.metadata,
                })
                .collect(),
            timed: output.timed,
            source: match source {
                zeo_engine::LyricsSource::External => "external",
                zeo_engine::LyricsSource::Embedded => "embedded",
                zeo_engine::LyricsSource::None => "none",
            }
            .to_owned(),
        }
    }

    /// Manual lyrics offset for a track (ms, positive = earlier).
    pub async fn lyrics_offset(path: String) -> f64 {
        blocking(move || zeo_db::lyrics_offset(&path))
            .await
            .unwrap_or(0) as f64
    }

    /// Sets manual lyrics offset for a track (clamped to +/-30000 ms, persisted in background); returns the clamped value.
    pub fn set_lyrics_offset(path: String, ms: f64) -> f64 {
        let v = (ms as i64).clamp(-30000, 30000);
        zeo_db::later(move || zeo_db::set_lyrics_offset(&path, v));
        v as f64
    }

    /// Waveform for a track (`waveformBars()` bars, 0..1); `null` if unavailable.
    pub async fn waveform(path: String) -> Option<Vec<f64>> {
        blocking(move || zeo_waveform::waveform(Path::new(&path)))
            .await
            .ok()
            .and_then(Result::ok)
            .map(|bars| bars.as_ref().clone())
    }

    /// Minimum waveform bar height (placeholder height before computation finishes).
    pub fn waveform_floor() -> f64 {
        zeo_waveform::WaveformOptions::default().min
    }

    /// Number of waveform bars.
    pub fn waveform_bars() -> u32 {
        zeo_waveform::BARS as u32
    }

    /// Preloads upcoming tracks: extracts original covers, parses lyrics, and (when
    /// `wave` is true) computes waveforms. Reuses a single background slot so
    /// rapid track changes overwrite the pending batch without spawning extra
    /// decode threads.
    pub fn preload(paths: Vec<String>, wave: bool) {
        if !paths.is_empty() {
            preload(paths, wave);
        }
    }
}

type PreloadSlot = (Mutex<Option<(Vec<String>, bool)>>, Condvar);

fn preload(paths: Vec<String>, wave: bool) {
    static PRELOAD: OnceLock<PreloadSlot> = OnceLock::new();
    let slot = PRELOAD.get_or_init(|| {
        std::thread::Builder::new()
            .name("zeo-player-preload".into())
            .spawn(|| {
                // Slot is only visible after `get_or_init` returns: wait for it to be initialized.
                let (m, cv) = loop {
                    if let Some(slot) = PRELOAD.get() {
                        break slot;
                    }
                    std::thread::yield_now();
                };
                loop {
                    let (batch, wave) = {
                        let mut guard = m.lock().unwrap();
                        loop {
                            if let Some(list) = guard.take() {
                                break list;
                            }
                            guard = cv.wait(guard).unwrap();
                        }
                    };
                    for p in batch {
                        if m.lock().unwrap().is_some() {
                            break;
                        }
                        zeo_metadata::covers::request_warm(&p);
                        zeo_engine::Meta::lyrics(&p);
                        if wave {
                            let _ = zeo_waveform::waveform(Path::new(&p));
                        }
                    }
                }
            })
            .expect("spawn preload worker");
        (Mutex::new(None), Condvar::new())
    });
    *slot.0.lock().unwrap() = Some((paths, wave));
    slot.1.notify_one();
}
