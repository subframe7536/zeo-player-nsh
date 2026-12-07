//! TSX bindings for online metadata matching: single-track search / lyrics /
//! cover download (Edit Info dialog), and batch auto-match & write-back
//! (Metadata page toolbar). Candidates are passed to TS as JSON (`raw`) and
//! passed back verbatim on write-back.

use std::cell::Cell;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::rc::Rc;
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex, mpsc};
use std::time::Duration;

use nsh_core::element::{Callback, Stop};
use nsh_core::prelude::*;
use zeo_library::config::library_store;
use zeo_matcher::{
    BatchConfig, BatchItemResult, BatchMatchStatus, BatchTrackInput, MatchCandidate,
    MatcherService, RankedCandidate, build_query,
};
use zeo_metadata::MetaCache;
use zeo_metadata::write::{CoverEdit, Edit, TagEdits, TagField};
use zeo_types::config::{MatchFields, MatchSource, WritePolicy};

use crate::library::index;
use crate::meta_table::entry_field_of;

fn service() -> Arc<MatcherService> {
    zeo_matcher::default_service()
}

/// Session temp directory (candidate thumbnails and pending covers); removed on `cleanup`.
static TEMP: Mutex<Option<PathBuf>> = Mutex::new(None);

fn temp_dir() -> PathBuf {
    TEMP.lock()
        .unwrap()
        .get_or_insert_with(zeo_matcher::new_session_temp_dir)
        .clone()
}

/// Artist joiner for write-back: first configured separator (with trailing space for `;`).
fn artist_joiner() -> String {
    library_store()
        .config()
        .artist_separators
        .first()
        .map(|s| if s == ";" { "; ".to_owned() } else { s.clone() })
        .unwrap_or_else(|| "; ".to_owned())
}

fn source_id(s: MatchSource) -> String {
    serde_json::to_value(s)
        .ok()
        .and_then(|v| v.as_str().map(str::to_owned))
        .unwrap_or_default()
}

fn source_of(id: &str) -> MatchSource {
    serde_json::from_value(serde_json::Value::String(id.to_owned())).unwrap_or_default()
}

/// Duration in ms -> `m:ss`.
fn format_duration_ms(ms: u64) -> String {
    let total = (ms + 500) / 1000;
    format!("{}:{:02}", total / 60, total % 60)
}

/// Duration difference in ms; omitted if under 1s.
fn format_diff_ms(diff: i64) -> Option<String> {
    if diff.abs() < 1000 {
        return None;
    }
    let secs = (diff as f64 / 1000.0).round() as i64;
    Some(if secs > 0 {
        format!("+{secs}s")
    } else {
        format!("{secs}s")
    })
}

/// A metadata source.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct SourceJs {
    /// Stable id (as stored in `library.json`).
    pub id: String,
    /// Display label.
    pub label: String,
    /// Whether this is a concrete provider (not Smart aggregate).
    pub provider: bool,
}

/// A search candidate.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct CandidateJs {
    /// Thumbnail cache key (source + provider id).
    pub key: String,
    /// Raw candidate JSON (passed back when filling or writing).
    pub raw: String,
    /// Title.
    pub title: String,
    /// Short source tag (QM / NCM ...).
    pub source: String,
    /// Full source name.
    pub source_label: String,
    /// Subtitle: artist · album · year.
    pub sub: String,
    /// Single-line summary for dropdowns / accessibility.
    pub summary: String,
    /// Duration (including difference from local track).
    pub duration: Option<String>,
    /// Best match flag.
    pub best: bool,
    /// Duration matches closely.
    pub duration_close: bool,
    /// Duration differs significantly (rendered dimmed).
    pub duration_far: bool,
    /// Thumbnail URL.
    pub thumb_url: Option<String>,
}

fn candidate_js(rc: &RankedCandidate) -> CandidateJs {
    let c = &rc.candidate;
    let mut parts = Vec::new();
    let a = c.joined_artists(" / ");
    if !a.is_empty() {
        parts.push(a.clone());
    }
    if let Some(alb) = &c.album {
        parts.push(alb.clone());
    }
    if let Some(y) = &c.year {
        parts.push(y.clone());
    }
    let alb = c.album.as_deref().unwrap_or("");
    CandidateJs {
        key: format!("{:?}-{}", c.source, c.source_id),
        raw: serde_json::to_string(c).unwrap_or_default(),
        title: c.title.clone(),
        source: c.source.short_label().to_owned(),
        source_label: c.source.label().to_owned(),
        sub: parts.join(" · "),
        summary: format!(
            "[{}] {} - {}{}",
            c.source.short_label(),
            c.title,
            a,
            if alb.is_empty() {
                String::new()
            } else {
                format!(" · {alb}")
            }
        ),
        duration: c.duration_ms.map(|ms| {
            let base = format_duration_ms(ms);
            match rc.duration_diff_ms.and_then(format_diff_ms) {
                Some(d) => format!("{base} ({d})"),
                None => base,
            }
        }),
        best: rc.tags.best,
        duration_close: rc.tags.duration_close,
        duration_far: rc.duration_far,
        thumb_url: c.cover_thumb_url.clone(),
    }
}

/// Form field values filled from a candidate (only non-empty fields included).
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct FillJs {
    /// Field ids (`"Title"`, ...).
    pub ids: Vec<String>,
    /// Values aligned with `ids`.
    pub values: Vec<String>,
    /// High-res cover URL.
    pub cover_url: Option<String>,
    /// Full source name.
    pub source_label: String,
}

/// Downloaded cover file.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct DownloadJs {
    /// Local file path.
    pub path: String,
}

/// Batch match result for a single track.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct BatchItemJs {
    /// File path.
    pub path: String,
    /// Display name (title, or file name if missing).
    pub name: String,
    /// `"matched"` / `"review"` / `"missed"`.
    pub status: String,
    /// Status key for UI localization (`"matched"` / `"review"` / `"notFound"` / `"failed"`).
    pub status_key: String,
    /// Candidates (sorted by score descending).
    pub candidates: Vec<CandidateJs>,
    /// Default selected candidate index.
    pub selected: Option<u32>,
    /// Error summary.
    pub error: Option<String>,
}

fn item_js(r: BatchItemResult) -> BatchItemJs {
    let (status, status_key) = match r.status {
        BatchMatchStatus::Matched => ("matched", "matched"),
        BatchMatchStatus::NeedsReview => ("review", "review"),
        BatchMatchStatus::NotFound => ("missed", "notFound"),
        BatchMatchStatus::Failed => ("missed", "failed"),
    };
    let name = index()
        .get(&r.path)
        .map(|t| t.display_title().to_owned())
        .unwrap_or_else(|| crate::folders::last_segment(&r.path).to_owned());
    BatchItemJs {
        name,
        status: status.into(),
        status_key: status_key.into(),
        candidates: r.candidates.iter().map(candidate_js).collect(),
        selected: r.selected.map(|s| s as u32),
        error: r.error,
        path: r.path,
    }
}

/// Progress event for batch matching.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct BatchEventJs {
    /// Processed count.
    pub done: u32,
    /// Total count.
    pub total: u32,
    /// Matched count.
    pub matched: u32,
    /// Needs-review count.
    pub review: u32,
    /// Not-found + failed count.
    pub missed: u32,
    /// Most recently completed item (empty on the `finished` event).
    pub item: Option<BatchItemJs>,
    /// Whether finished.
    pub finished: bool,
}

/// One failed track in batch write-back.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ApplyFailureJs {
    /// File name.
    pub name: String,
    /// Error message.
    pub error: String,
}

/// Progress event for batch write-back.
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ApplyEventJs {
    /// Prepared track count.
    pub done: u32,
    /// Total count.
    pub total: u32,
    /// Whether finished.
    pub finished: bool,
    /// Number of tracks written (on completion).
    pub written: u32,
    /// Failed tracks (on completion; empty if all succeeded).
    pub failures: Vec<ApplyFailureJs>,
}

/// Drains channel events to `listener` on the UI thread every 100 ms until `stopped` or `last` is true.
fn pump<T: JsValue + 'static>(
    rx: mpsc::Receiver<T>,
    listener: Callback<T>,
    last: impl Fn(&T) -> bool + 'static,
    stopped: Rc<Cell<bool>>,
) {
    spawn(async move {
        while !stopped.get() {
            timer(Duration::from_millis(100)).await;
            for ev in rx.try_iter() {
                let end = last(&ev);
                listener.post(ev);
                if end {
                    return;
                }
            }
        }
    });
}

/// Online metadata matching.
#[module]
pub struct Matcher;

#[module]
impl Matcher {
    /// All sources (including Smart aggregate).
    pub fn sources() -> Vec<SourceJs> {
        MatchSource::ALL
            .into_iter()
            .map(|s| SourceJs {
                id: source_id(s),
                label: s.label().to_owned(),
                provider: s != MatchSource::Smart,
            })
            .collect()
    }

    /// Default search keyword for a single track (derived from file name / title / artist / album).
    pub fn keyword(path: String, title: String, artist: String, album: String) -> String {
        let name = Path::new(&path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        build_query(&name, &title, &artist, &album, None).keyword
    }

    /// Single-track search (background): up to 10 results, sorted by score descending.
    pub async fn search(
        source: String,
        path: String,
        keyword: String,
        title: String,
        artist: String,
        album: String,
    ) -> Result<Vec<CandidateJs>, String> {
        let src = source_of(&source);
        blocking(move || {
            let p = Path::new(&path);
            let name = p
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let dur = zeo_metadata::read_meta(p)
                .ok()
                .map(|m| (m.duration * 1000.0).round() as u64)
                .filter(|&ms| ms > 0);
            let mut query = build_query(&name, &title, &artist, &album, dur);
            query.keyword = keyword;
            service()
                .search(src, &query, 10)
                .map(|list| list.iter().map(candidate_js).collect())
        })
        .await
        .map_err(|e| e.to_string())?
    }

    /// Extracts form field values from a raw candidate JSON.
    pub fn fill(raw: String) -> FillJs {
        let Ok(c) = serde_json::from_str::<MatchCandidate>(&raw) else {
            return FillJs::default();
        };
        let mut out = FillJs {
            cover_url: c.best_cover_url().map(str::to_owned),
            source_label: c.source.label().to_owned(),
            ..Default::default()
        };
        let mut put = |f: TagField, v: Option<String>| {
            if let Some(v) = v.map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) {
                out.ids.push(f.id());
                out.values.push(v);
            }
        };
        put(TagField::Title, Some(c.title.clone()));
        put(TagField::Artist, Some(c.joined_artists(&artist_joiner())));
        put(TagField::Album, c.album.clone());
        put(TagField::AlbumArtist, c.album_artist.clone());
        put(TagField::Year, c.year.clone());
        put(TagField::Track, c.track_number.map(|n| n.to_string()));
        put(TagField::Disc, c.disc_number.map(|n| n.to_string()));
        out
    }

    /// Fetches LRC lyrics for a candidate (background; `null` if unavailable or failed).
    pub async fn lyric(raw: String) -> Option<String> {
        let c: MatchCandidate = serde_json::from_str(&raw).ok()?;
        blocking(move || service().fetch_lyric(&c).ok().flatten())
            .await
            .ok()
            .flatten()
            .filter(|l| !l.trim().is_empty())
    }

    /// Downloads an image into the session temp directory (background): thumbnails and high-res covers.
    pub async fn download(url: String, stem: String) -> Option<DownloadJs> {
        blocking(move || {
            service()
                .download_cover_to_file(&url, &temp_dir(), &stem)
                .ok()
                .map(|(path, _, _)| DownloadJs {
                    path: path.to_string_lossy().into_owned(),
                })
        })
        .await
        .ok()
        .flatten()
    }

    /// Removes the session temp directory (called when closing the dialog).
    pub fn cleanup() {
        if let Some(dir) = TEMP.lock().unwrap().take() {
            zeo_matcher::cleanup_temp_dir(&dir);
        }
    }

    /// Batch auto-match (background): searches track by track using preferred
    /// sources and strictness, emitting one event per track and `finished` at
    /// the end. Returns a stop/cancel function.
    pub fn batch(
        paths: Vec<String>,
        #[args(event)] listener: Callback<BatchEventJs>,
        _cx: &mut ModuleCx,
    ) -> Stop {
        let prefs = library_store().config().match_prefs.clone();
        let ix = index();
        let inputs: Vec<BatchTrackInput> = paths
            .iter()
            .filter_map(|p| {
                let t = ix.get(p)?;
                Some(BatchTrackInput {
                    path: t.path.clone(),
                    file_name: t.file_name.clone(),
                    title: entry_field_of(t, TagField::Title),
                    artist: entry_field_of(t, TagField::Artist),
                    album: entry_field_of(t, TagField::Album),
                    duration_ms: (t.duration > 0.0).then(|| (t.duration * 1000.0).round() as u64),
                })
            })
            .collect();
        let cfg = BatchConfig {
            smart_aggregate: prefs.batch_smart,
            sources: prefs
                .batch_sources
                .iter()
                .copied()
                .filter(|s| *s != MatchSource::Smart)
                .collect(),
            strictness: prefs.strictness,
            concurrency: 2,
            min_delay_ms: 180,
        };
        let cancel = Arc::new(AtomicBool::new(false));
        let (tx, rx) = mpsc::channel::<BatchEventJs>();
        let total = inputs.len() as u32;
        {
            let cancel = cancel.clone();
            std::thread::spawn(move || {
                let progress_tx = tx.clone();
                zeo_matcher::run_batch_match(service(), inputs, cfg, cancel, move |p| {
                    let _ = progress_tx.send(BatchEventJs {
                        done: p.done as u32,
                        total: p.total as u32,
                        matched: p.matched as u32,
                        review: p.needs_review as u32,
                        missed: (p.not_found + p.failed) as u32,
                        item: Some(item_js(p.latest)),
                        finished: false,
                    });
                });
                let _ = tx.send(BatchEventJs {
                    total,
                    finished: true,
                    ..Default::default()
                });
            });
        }
        let stopped = Rc::new(Cell::new(false));
        pump(rx, listener, |e| e.finished, stopped.clone());
        Stop::new(move || {
            cancel.store(true, Ordering::Relaxed);
            stopped.set(true);
        })
    }

    /// Applies checked matches (`plans` is `[path, rawCandidate]`; background):
    /// fetches covers/lyrics, builds edits per field preferences and write
    /// policy, writes back, and records in tag history. Returns a stop function.
    pub fn apply(
        plans: Vec<Vec<String>>,
        #[args(event)] listener: Callback<ApplyEventJs>,
        _cx: &mut ModuleCx,
    ) -> Stop {
        let prefs = library_store().config().match_prefs.clone();
        let plans: Vec<(String, MatchCandidate)> = plans
            .into_iter()
            .filter_map(|p| {
                let [path, raw] = <[String; 2]>::try_from(p).ok()?;
                Some((path, serde_json::from_str(&raw).ok()?))
            })
            .collect();
        let sep = artist_joiner();
        let (tx, rx) = mpsc::channel::<ApplyEventJs>();
        std::thread::spawn(move || {
            let total = plans.len();
            let svc = service();
            let next = AtomicUsize::new(0);
            let done = AtomicUsize::new(0);
            let results: Mutex<Vec<Option<(String, TagEdits)>>> = Mutex::new(vec![None; total]);
            let cache: Mutex<HashMap<String, Option<(Vec<u8>, String)>>> =
                Mutex::new(HashMap::new());
            std::thread::scope(|scope| {
                for _ in 0..total.clamp(1, 4) {
                    let (svc, plans, prefs, sep) = (&svc, &plans, &prefs, &sep);
                    let (next, done, results, cache, tx) = (&next, &done, &results, &cache, &tx);
                    scope.spawn(move || {
                        loop {
                            let i = next.fetch_add(1, Ordering::Relaxed);
                            if i >= total {
                                break;
                            }
                            let (path, cand) = &plans[i];
                            let edits = build_edits(
                                svc,
                                Path::new(path),
                                cand,
                                &prefs.fields,
                                prefs.write_policy,
                                sep,
                                cache,
                            );
                            if !edits.is_empty() {
                                results.lock().unwrap()[i] = Some((path.clone(), edits));
                            }
                            let d = done.fetch_add(1, Ordering::Relaxed) + 1;
                            let _ = tx.send(ApplyEventJs {
                                done: d as u32,
                                total: total as u32,
                                ..Default::default()
                            });
                        }
                    });
                }
            });
            let items: Vec<(String, TagEdits)> = results
                .into_inner()
                .unwrap()
                .into_iter()
                .flatten()
                .collect();
            let saved = if items.is_empty() {
                crate::tags::BatchSaved::default()
            } else {
                crate::tags::save_batch(items, "auto_match")
            };
            let failures: Vec<ApplyFailureJs> = saved
                .failed
                .iter()
                .zip(&saved.errors)
                .map(|(p, e)| ApplyFailureJs {
                    name: crate::folders::last_segment(p).to_owned(),
                    error: e.clone(),
                })
                .collect();
            let _ = tx.send(ApplyEventJs {
                done: total as u32,
                total: total as u32,
                finished: true,
                written: saved.written.len() as u32,
                failures,
            });
        });
        let stopped = Rc::new(Cell::new(false));
        pump(rx, listener, |e| e.finished, stopped.clone());
        Stop::new(move || stopped.set(true))
    }
}

/// Converts a match result into tag edits per field toggles and write policy,
/// fetching covers (cached per URL within the batch) and lyrics.
fn build_edits(
    svc: &MatcherService,
    path: &Path,
    cand: &MatchCandidate,
    fields: &MatchFields,
    policy: WritePolicy,
    artist_sep: &str,
    cover_cache: &Mutex<HashMap<String, Option<(Vec<u8>, String)>>>,
) -> TagEdits {
    let existing = if policy == WritePolicy::FillEmpty {
        zeo_metadata::write::read_fields(path).unwrap_or_default()
    } else {
        HashMap::new()
    };
    let should_set = |f: TagField, val: &str| -> bool {
        if val.trim().is_empty() {
            return false;
        }
        match policy {
            WritePolicy::Overwrite => true,
            WritePolicy::FillEmpty => existing.get(&f).is_none_or(|v| v.trim().is_empty()),
        }
    };
    let mut edits = TagEdits::default();
    let mut push_if = |enabled: bool, f: TagField, val: Option<String>| {
        if enabled
            && let Some(v) = val
            && should_set(f, &v)
        {
            edits.fields.push((f, Edit::Set(v.trim().to_owned())));
        }
    };
    push_if(fields.title, TagField::Title, Some(cand.title.clone()));
    let artist = cand.joined_artists(artist_sep);
    push_if(
        fields.artist,
        TagField::Artist,
        (!artist.is_empty()).then_some(artist),
    );
    push_if(fields.album, TagField::Album, cand.album.clone());
    push_if(
        fields.album_artist,
        TagField::AlbumArtist,
        cand.album_artist.clone(),
    );
    push_if(fields.year, TagField::Year, cand.year.clone());
    push_if(
        fields.track,
        TagField::Track,
        cand.track_number.map(|n| n.to_string()),
    );
    push_if(
        fields.disc,
        TagField::Disc,
        cand.disc_number.map(|n| n.to_string()),
    );
    if fields.cover
        && let Some(url) = cand.best_cover_url()
    {
        let need = match policy {
            WritePolicy::Overwrite => true,
            WritePolicy::FillEmpty => {
                if fields.cover_sidecar {
                    zeo_metadata::covers::find_sidecar(path).is_none()
                } else {
                    !MetaCache::global()
                        .get(path)
                        .map(|m| m.has_art)
                        .unwrap_or(false)
                }
            }
        };
        if need {
            let cached = cover_cache.lock().unwrap().get(url).cloned();
            let fetched = match cached {
                Some(v) => v,
                None => {
                    let v = svc.download_cover(url).ok();
                    cover_cache
                        .lock()
                        .unwrap()
                        .insert(url.to_owned(), v.clone());
                    v
                }
            };
            if let Some((data, mime)) = fetched {
                let edit = CoverEdit::Replace { data, mime };
                if fields.cover_sidecar {
                    edits.cover_file = Some(edit);
                } else {
                    edits.cover = Some(edit);
                }
            }
        }
    }
    if fields.lyrics {
        let need = match policy {
            WritePolicy::Overwrite => true,
            WritePolicy::FillEmpty => {
                if fields.lyrics_sidecar {
                    !path.with_extension("lrc").exists()
                } else {
                    existing
                        .get(&TagField::Lyrics)
                        .is_none_or(|v| v.trim().is_empty())
                }
            }
        };
        if need
            && let Ok(Some(lrc)) = svc.fetch_lyric(cand)
            && !lrc.trim().is_empty()
        {
            if fields.lyrics_sidecar {
                edits.lrc = Some(Edit::Set(lrc));
            } else {
                edits.fields.push((TagField::Lyrics, Edit::Set(lrc)));
            }
        }
    }
    edits
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn durations_format() {
        assert_eq!(format_duration_ms(61_400), "1:01");
        assert_eq!(format_diff_ms(500), None);
        assert_eq!(format_diff_ms(2600).as_deref(), Some("+3s"));
        assert_eq!(format_diff_ms(-2000).as_deref(), Some("-2s"));
    }

    #[test]
    fn source_ids_round_trip() {
        for s in MatchSource::ALL {
            assert_eq!(source_of(&source_id(s)), s);
        }
    }
}
