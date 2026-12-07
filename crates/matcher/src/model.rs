use serde::{Deserialize, Serialize};
use zeo_types::config::{MatchSource, MatchStrictness};

/// Context for a single search: search keyword + local file reference tags and duration.
#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct MatchQuery {
    /// Search keyword actually sent to the provider.
    pub keyword: String,
    /// Local title (for scoring).
    pub title: String,
    /// Local artist (for scoring).
    pub artist: String,
    /// Local album (for scoring).
    pub album: String,
    /// Local file duration in milliseconds (strongest version-discrimination signal).
    pub duration_ms: Option<u64>,
}

/// A single candidate metadata entry returned by a provider.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct MatchCandidate {
    pub source: MatchSource,
    /// Provider track ID (e.g. QM mid, NCM id, KGM hash, KWM rid, MB recording id).
    pub source_id: String,
    /// Auxiliary ID (e.g. QQ numeric songid, used as fallback for lyrics or details).
    pub ext_id: Option<String>,
    pub title: String,
    pub artists: Vec<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub year: Option<String>,
    pub track_number: Option<u32>,
    pub disc_number: Option<u32>,
    pub duration_ms: Option<u64>,
    /// Thumbnail URL for list preview (~300px).
    pub cover_thumb_url: Option<String>,
    /// High-res cover URL for writing to tags (800-1024px).
    pub cover_original_url: Option<String>,
}

impl MatchCandidate {
    /// Join artist list with the given separator (default `; `, matching ZeoPlayer convention).
    pub fn joined_artists(&self, sep: &str) -> String {
        self.artists
            .iter()
            .map(|a| a.trim())
            .filter(|a| !a.is_empty())
            .collect::<Vec<_>>()
            .join(sep)
    }

    /// Prefer high-res cover URL, falling back to thumbnail.
    pub fn best_cover_url(&self) -> Option<&str> {
        self.cover_original_url
            .as_deref()
            .filter(|u| !u.is_empty())
            .or_else(|| self.cover_thumb_url.as_deref().filter(|u| !u.is_empty()))
    }
}

/// Dimension flags hit by a candidate (for UI badge display).
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct MatchedTags {
    pub title_exact: bool,
    pub artist_match: bool,
    pub duration_close: bool,
    pub best: bool,
}

/// Scored and ranked candidate.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RankedCandidate {
    pub candidate: MatchCandidate,
    pub score: i32,
    /// Candidate duration minus local duration (ms); `None` if either is missing.
    pub duration_diff_ms: Option<i64>,
    /// Duration difference exceeds 20s, likely a different version.
    pub duration_far: bool,
    pub tags: MatchedTags,
}

/// Single input track for batch matching.
#[derive(Debug, Clone)]
pub struct BatchTrackInput {
    pub path: String,
    pub file_name: String,
    pub title: String,
    pub artist: String,
    pub album: String,
    pub duration_ms: Option<u64>,
}

/// Batch matching task configuration.
#[derive(Debug, Clone)]
pub struct BatchConfig {
    /// true: query `sources` concurrently and merge scores; false: waterfall fallback in `sources` order.
    pub smart_aggregate: bool,
    /// Providers to query (ordered by priority).
    pub sources: Vec<MatchSource>,
    pub strictness: MatchStrictness,
    /// Max concurrent worker threads (default 2, to avoid rate-limiting).
    pub concurrency: usize,
    /// Minimum polite delay after each request in milliseconds (default 180).
    pub min_delay_ms: u64,
}

impl Default for BatchConfig {
    fn default() -> Self {
        Self {
            smart_aggregate: false,
            sources: vec![
                MatchSource::QQMusic,
                MatchSource::NetEase,
                MatchSource::Kugou,
                MatchSource::Kuwo,
            ],
            strictness: MatchStrictness::Standard,
            concurrency: 2,
            min_delay_ms: 180,
        }
    }
}

/// Verdict status for a single track in batch matching.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BatchMatchStatus {
    /// Met the auto-accept threshold.
    Matched,
    /// Candidates found, but confidence is below threshold; needs manual review.
    NeedsReview,
    /// No candidates found.
    NotFound,
    /// All providers failed with network/parse errors.
    Failed,
}

/// Result for a single track in batch matching.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct BatchItemResult {
    pub path: String,
    pub status: BatchMatchStatus,
    /// Top 5 candidates in descending score order (for user switching in preview).
    pub candidates: Vec<RankedCandidate>,
    /// Default selected candidate index (`Some(0)` when `Matched`).
    pub selected: Option<usize>,
    /// Summary of the last error, if any.
    pub error: Option<String>,
}

/// Real-time progress report for batch matching.
#[derive(Debug, Clone)]
pub struct BatchProgress {
    pub done: usize,
    pub total: usize,
    pub matched: usize,
    pub needs_review: usize,
    pub not_found: usize,
    pub failed: usize,
    pub latest: BatchItemResult,
}
