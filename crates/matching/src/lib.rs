//! `zeo-matcher`: online metadata auto-matching engine.
//!
//! Isolates all external HTTP requests, multi-platform protocol adapters,
//! candidate scoring/ranking, temporary cover downloads, and batch scheduling.
//! Depends on no UI or audio engine crates, following the bottom-up workspace layering.

pub mod batch;
pub mod model;
pub mod provider;
pub mod rank;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::{Arc, OnceLock};

use zeo_types::config::MatchSource;

pub use batch::run_batch_match;
pub use model::*;
pub use provider::{MetadataProvider, detect_image_mime, mime_extension};
pub use rank::{
    build_query, normalize_text, parse_filename_fallback, passes_batch_threshold, rank_candidates,
};

static SESSION_SEQ: AtomicU64 = AtomicU64::new(1);

/// Unified metadata matching service (includes all built-in P0/P1 providers,
/// and supports injecting mock providers for testing).
pub struct MatcherService {
    agent: ureq::Agent,
    providers: HashMap<MatchSource, Arc<dyn MetadataProvider>>,
}

impl MatcherService {
    /// Construct the default service with all built-in music providers registered.
    pub fn new() -> Self {
        let agent = provider::build_agent();
        let list: Vec<Arc<dyn MetadataProvider>> = vec![
            Arc::new(provider::qqmusic::QQMusicProvider::new(agent.clone())),
            Arc::new(provider::netease::NetEaseProvider::new(agent.clone())),
            Arc::new(provider::kugou::KugouProvider::new(agent.clone())),
            Arc::new(provider::kuwo::KuwoProvider::new(agent.clone())),
            Arc::new(provider::musicbrainz::MusicBrainzProvider::new(
                agent.clone(),
            )),
        ];
        Self {
            agent,
            providers: list.into_iter().map(|p| (p.source(), p)).collect(),
        }
    }

    /// For testing or custom setups: inject a custom list of providers.
    pub fn with_providers(list: Vec<Arc<dyn MetadataProvider>>) -> Self {
        Self {
            agent: provider::build_agent(),
            providers: list.into_iter().map(|p| (p.source(), p)).collect(),
        }
    }

    /// Search a specific provider and rank results; `MatchSource::Smart` queries
    /// the four default Chinese providers concurrently.
    pub fn search(
        &self,
        source: MatchSource,
        query: &MatchQuery,
        limit: usize,
    ) -> Result<Vec<RankedCandidate>, String> {
        if query.keyword.trim().is_empty() {
            return Ok(Vec::new());
        }
        if source == MatchSource::Smart {
            return self.search_multi(
                &[
                    MatchSource::QQMusic,
                    MatchSource::NetEase,
                    MatchSource::Kugou,
                    MatchSource::Kuwo,
                ],
                query,
                limit,
            );
        }
        let Some(p) = self.providers.get(&source) else {
            return Err(format!("Unsupported data source: {}", source.label()));
        };
        let raw = p.search(query.keyword.trim(), limit)?;
        Ok(rank_candidates(raw, query))
    }

    /// Query multiple providers concurrently, merge candidates, and rank (top 15).
    pub fn search_multi(
        &self,
        sources: &[MatchSource],
        query: &MatchQuery,
        per_source_limit: usize,
    ) -> Result<Vec<RankedCandidate>, String> {
        let active: Vec<Arc<dyn MetadataProvider>> = sources
            .iter()
            .filter_map(|s| self.providers.get(s).cloned())
            .collect();
        if active.is_empty() {
            return Ok(Vec::new());
        }
        let keyword = query.keyword.trim().to_owned();
        let results: Vec<Result<Vec<MatchCandidate>, String>> = std::thread::scope(|scope| {
            let handles: Vec<_> = active
                .into_iter()
                .map(|p| {
                    let kw = keyword.clone();
                    scope.spawn(move || p.search(&kw, per_source_limit))
                })
                .collect();
            handles
                .into_iter()
                .map(|h| {
                    h.join()
                        .unwrap_or_else(|_| Err("Search worker thread panicked".to_owned()))
                })
                .collect()
        });
        let mut merged = Vec::new();
        let mut any_ok = false;
        let mut last_err = None;
        for res in results {
            match res {
                Ok(items) => {
                    any_ok = true;
                    merged.extend(items);
                }
                Err(e) => last_err = Some(e),
            }
        }
        if !any_ok {
            return Err(last_err.unwrap_or_else(|| "All data sources failed to search".to_owned()));
        }
        let mut ranked = rank_candidates(merged, query);
        ranked.truncate(15);
        Ok(ranked)
    }

    /// Fetch LRC lyrics for the given candidate.
    pub fn fetch_lyric(&self, candidate: &MatchCandidate) -> Result<Option<String>, String> {
        let Some(p) = self.providers.get(&candidate.source) else {
            return Ok(None);
        };
        p.fetch_lyric(candidate)
    }

    /// Download online cover raw bytes and MIME type.
    pub fn download_cover(&self, url: &str) -> Result<(Vec<u8>, String), String> {
        provider::download_cover_bytes(&self.agent, url)
    }

    /// Download online cover to a temp directory, returning `(local_path, raw_bytes, MIME)`.
    pub fn download_cover_to_file(
        &self,
        url: &str,
        dir: &Path,
        stem: &str,
    ) -> Result<(PathBuf, Vec<u8>, String), String> {
        let (bytes, mime) = self.download_cover(url)?;
        let _ = std::fs::create_dir_all(dir);
        let ext = mime_extension(&mime);
        let safe_stem: String = stem
            .chars()
            .map(|c| if c.is_ascii_alphanumeric() { c } else { '_' })
            .take(40)
            .collect();
        let seq = SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
        let path = dir.join(format!("{safe_stem}-{seq}.{ext}"));
        std::fs::write(&path, &bytes).map_err(|e| format!("Failed to save temp cover: {e}"))?;
        Ok((path, bytes, mime))
    }
}

impl Default for MatcherService {
    fn default() -> Self {
        Self::new()
    }
}

/// Global shared default matcher service instance.
pub fn default_service() -> Arc<MatcherService> {
    static SVC: OnceLock<Arc<MatcherService>> = OnceLock::new();
    SVC.get_or_init(|| Arc::new(MatcherService::new())).clone()
}

/// Allocate a dedicated temp cover directory for a single dialog or batch
/// session (call [`cleanup_temp_dir`] when closing).
pub fn new_session_temp_dir() -> PathBuf {
    let seq = SESSION_SEQ.fetch_add(1, Ordering::Relaxed);
    let pid = std::process::id();
    std::env::temp_dir().join(format!("zeo-match-{pid}-{seq}"))
}

/// Clean up a session temp directory (ignores missing/error).
pub fn cleanup_temp_dir(dir: &Path) {
    let _ = std::fs::remove_dir_all(dir);
}
