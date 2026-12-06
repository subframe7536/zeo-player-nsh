//! 在线元数据匹配面向 TSX 的接口（原 ui-store 的 matcher.rs）：单曲搜索 / 拉歌词 /
//! 下载封面（「编辑元数据」弹窗），批量自动匹配与写回（「元数据」页工具栏）。
//! 候选以 JSON（`raw`）带给 TS，写回时原样带回。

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

/// 会话临时目录（候选缩略图与待写盘封面）；`cleanup` 时删掉。
static TEMP: Mutex<Option<PathBuf>> = Mutex::new(None);

fn temp_dir() -> PathBuf {
    TEMP.lock()
        .unwrap()
        .get_or_insert_with(zeo_matcher::new_session_temp_dir)
        .clone()
}

/// 写回时的艺术家连接符：设置里第一个分隔符（`;` 补空格）。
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

/// 毫秒时长 → `m:ss`。
fn format_duration_ms(ms: u64) -> String {
    let total = (ms + 500) / 1000;
    format!("{}:{:02}", total / 60, total % 60)
}

/// 时长差（毫秒），不足 1 秒不显示。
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

/// 一个数据源。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct SourceJs {
    /// 稳定 id（`library.json` 里的写法）。
    pub id: String,
    /// 显示名。
    pub label: String,
    /// 是具体平台（不是「智能聚合」）。
    pub provider: bool,
}

/// 一条候选。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct CandidateJs {
    /// 缩略图缓存键（来源 + 平台 id）。
    pub key: String,
    /// 原始候选的 JSON（回填 / 写回时带回）。
    pub raw: String,
    /// 标题。
    pub title: String,
    /// 来源短标签（QM / NCM …）。
    pub source: String,
    /// 来源全名。
    pub source_label: String,
    /// 副标题：艺术家 · 专辑 · 年份。
    pub sub: String,
    /// 下拉 / 无障碍用的单行摘要。
    pub summary: String,
    /// 时长（含与本地的差）。
    pub duration: Option<String>,
    /// 最佳。
    pub best: bool,
    /// 时长一致。
    pub duration_close: bool,
    /// 时长偏离太多（半透明）。
    pub duration_far: bool,
    /// 缩略图地址。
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

/// 回填到表单的字段（候选里有值的才给）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct FillJs {
    /// 字段 id（`"Title"` …）。
    pub ids: Vec<String>,
    /// 与 `ids` 对齐的值。
    pub values: Vec<String>,
    /// 高清封面地址。
    pub cover_url: Option<String>,
    /// 来源全名。
    pub source_label: String,
}

/// 下载好的封面。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct DownloadJs {
    /// 本地路径。
    pub path: String,
}

/// 批量匹配一首的结果。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct BatchItemJs {
    /// 文件路径。
    pub path: String,
    /// 显示名（标题，缺失时文件名）。
    pub name: String,
    /// `"matched"` / `"review"` / `"missed"`。
    pub status: String,
    /// 状态文字。
    pub status_label: String,
    /// 候选（分数降序）。
    pub candidates: Vec<CandidateJs>,
    /// 默认选中的候选。
    pub selected: Option<u32>,
    /// 报错摘要。
    pub error: Option<String>,
}

fn item_js(r: BatchItemResult) -> BatchItemJs {
    let tr = zeo_types::prefs::tr;
    let (status, label) = match r.status {
        BatchMatchStatus::Matched => ("matched", tr("已命中", "Matched")),
        BatchMatchStatus::NeedsReview => ("review", tr("待确认", "Review")),
        BatchMatchStatus::NotFound => ("missed", tr("未命中", "Not Found")),
        BatchMatchStatus::Failed => ("missed", tr("失败", "Failed")),
    };
    let name = index()
        .get(&r.path)
        .map(|t| t.display_title().to_owned())
        .unwrap_or_else(|| crate::folders::last_segment(&r.path).to_owned());
    BatchItemJs {
        name,
        status: status.into(),
        status_label: label.into(),
        candidates: r.candidates.iter().map(candidate_js).collect(),
        selected: r.selected.map(|s| s as u32),
        error: r.error,
        path: r.path,
    }
}

/// 批量匹配的进度事件。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct BatchEventJs {
    /// 已处理。
    pub done: u32,
    /// 总数。
    pub total: u32,
    /// 命中。
    pub matched: u32,
    /// 待确认。
    pub review: u32,
    /// 未命中 + 失败。
    pub missed: u32,
    /// 刚完成的一首（`finished` 事件里为空）。
    pub item: Option<BatchItemJs>,
    /// 全部完成。
    pub finished: bool,
}

/// 批量写回的进度事件。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ApplyEventJs {
    /// 准备好的首数。
    pub done: u32,
    /// 总数。
    pub total: u32,
    /// 全部完成。
    pub finished: bool,
    /// 写成功的首数（完成时）。
    pub written: u32,
    /// 失败说明（完成时；全部成功为 `null`）。
    pub note: Option<String>,
}

/// 把通道里的事件在界面线程上按 100 ms 排空给 `listener`，直到 `stop` 或 `last` 为真。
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

/// 在线元数据匹配。
#[module]
pub struct Matcher;

#[module]
impl Matcher {
    /// 全部数据源（含智能聚合）。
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

    /// 单曲搜索的默认关键词（文件名 / 标题 / 艺术家 / 专辑推出来）。
    pub fn keyword(path: String, title: String, artist: String, album: String) -> String {
        let name = Path::new(&path)
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        build_query(&name, &title, &artist, &album, None).keyword
    }

    /// 单曲搜索（后台）：最多 10 条，分数降序。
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

    /// 候选回填到表单的字段值。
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

    /// 拉取候选的 LRC 歌词（后台；没有或失败为 `null`）。
    pub async fn lyric(raw: String) -> Option<String> {
        let c: MatchCandidate = serde_json::from_str(&raw).ok()?;
        blocking(move || service().fetch_lyric(&c).ok().flatten())
            .await
            .ok()
            .flatten()
            .filter(|l| !l.trim().is_empty())
    }

    /// 下载一张图到会话临时目录（后台）：缩略图与待写盘的高清封面。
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

    /// 删掉会话临时目录（弹窗关掉时）。
    pub fn cleanup() {
        if let Some(dir) = TEMP.lock().unwrap().take() {
            zeo_matcher::cleanup_temp_dir(&dir);
        }
    }

    /// 批量自动匹配（后台）：按偏好的数据源与策略逐首搜索，每完成一首发一个事件，
    /// 最后发 `finished`。返回停止（取消）的函数。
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

    /// 写回勾选的匹配（`plans` 是 `[路径, 候选 raw]`；后台）：拉封面与歌词、按偏好的
    /// 字段与覆盖策略组装改动，统一写回并记进标签历史。返回停止监听的函数。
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
                crate::tags::save_batch(
                    items,
                    zeo_types::prefs::tr("自动匹配元数据", "Auto-match metadata"),
                )
            };
            let note = (!saved.errors.is_empty()).then(|| {
                let lines: Vec<String> = saved
                    .failed
                    .iter()
                    .zip(&saved.errors)
                    .map(|(p, e)| {
                        let seg = crate::folders::last_segment(p);
                        if zeo_types::prefs::is_zh() {
                            format!("{seg}：{e}")
                        } else {
                            format!("{seg}: {e}")
                        }
                    })
                    .collect();
                if zeo_types::prefs::is_zh() {
                    format!(
                        "已写入 {} 首，{} 首失败：{}",
                        saved.written.len(),
                        saved.errors.len(),
                        lines.iter().take(3).cloned().collect::<Vec<_>>().join("；")
                    )
                } else {
                    format!(
                        "Wrote {} tracks, {} failed: {}",
                        saved.written.len(),
                        saved.errors.len(),
                        lines.iter().take(3).cloned().collect::<Vec<_>>().join("; ")
                    )
                }
            });
            let _ = tx.send(ApplyEventJs {
                done: total as u32,
                total: total as u32,
                finished: true,
                written: saved.written.len() as u32,
                note,
            });
        });
        let stopped = Rc::new(Cell::new(false));
        pump(rx, listener, |e| e.finished, stopped.clone());
        Stop::new(move || stopped.set(true))
    }
}

/// 一首匹配结果 → 写回改动：按字段开关与覆盖策略，拉封面（批内按 URL 缓存）与歌词。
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
