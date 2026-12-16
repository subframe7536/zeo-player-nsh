use std::collections::{HashMap, HashSet};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};

use crate::{CacheEntry, MetaInfo, file_stamp, read_meta};

/// Flush newly read entries to DB once pending count exceeds this threshold (during scan).
const FLUSH_AT: usize = 256;

pub struct MetaCache {
    entries: Mutex<HashMap<String, CacheEntry>>,
    /// Newly read entries not yet written to DB.
    pending: Mutex<Vec<(String, CacheEntry)>>,
    /// Currently scanning: batch writes together (see [`Self::begin_batch`]).
    batching: AtomicBool,
    /// In-memory entries were dropped when hiding to tray ([`Self::drop_in_memory`]): while set,
    /// full `entries` requests backfill from DB, and `entry` / `art_hue` / `set_art_hue` read/write
    /// single rows in DB on demand.
    dropped: AtomicBool,
}

impl MetaCache {
    /// Process-wide singleton cache; loads all previously saved metadata from DB on first use.
    pub fn global() -> &'static MetaCache {
        static CACHE: OnceLock<MetaCache> = OnceLock::new();
        CACHE.get_or_init(|| MetaCache {
            entries: Mutex::new(zeo_db::load_meta().into_iter().collect()),
            pending: Mutex::new(Vec::new()),
            batching: AtomicBool::new(false),
            dropped: AtomicBool::new(false),
        })
    }

    /// All entries (used at startup to display the previous library immediately).
    pub fn entries(&self) -> Vec<(String, CacheEntry)> {
        let mut entries = self.entries.lock().unwrap();
        if self.dropped.swap(false, Ordering::Relaxed) {
            // In-memory entries were dropped while hidden: full callers like library index rebuild
            // need all entries, so backfill from DB (single-row on-demand backfill is in `entry`).
            *entries = zeo_db::load_meta().into_iter().collect();
        }
        entries
            .iter()
            .map(|(k, v)| (k.clone(), v.clone()))
            .collect()
    }

    /// Drop all cached entries and clear DB as well (library rebuild).
    pub fn clear(&self) {
        self.entries.lock().unwrap().clear();
        self.pending.lock().unwrap().clear();
        crate::cue::clear_backing_cache();
        zeo_db::clear_meta();
    }

    /// Drop only in-memory entries (called when hiding to tray): DB rows remain, and `entry` /
    /// `art_hue` / `set_art_hue` backfill/write single rows on demand — background track switching
    /// and cover workers keep working, while only touched entries occupy memory again.
    pub fn drop_in_memory(&self) {
        self.flush();
        crate::cue::clear_backing_cache();
        let mut entries = self.entries.lock().unwrap();
        // Set flag while holding lock before clearing: otherwise readers of `entries` between
        // clear and store would get an empty map and miss the backfill.
        self.dropped.store(true, Ordering::Relaxed);
        entries.clear();
    }

    /// Remove a single cached entry (UI "Delete Record"): also drop matching path from pending
    /// so the next flush's `INSERT OR REPLACE` doesn't write it back.
    pub fn remove(&self, path: &Path) {
        let key = path.to_string_lossy().into_owned();
        self.entries.lock().unwrap().remove(&key);
        self.pending.lock().unwrap().retain(|(p, _)| *p != key);
    }

    /// Batch-remove multiple cached entries (batch delete records).
    pub fn remove_batch(&self, paths: &[String]) {
        if paths.is_empty() {
            return;
        }
        let drop_set: HashSet<&str> = paths.iter().map(String::as_str).collect();
        self.entries
            .lock()
            .unwrap()
            .retain(|p, _| !drop_set.contains(p.as_str()));
        self.pending
            .lock()
            .unwrap()
            .retain(|(p, _)| !drop_set.contains(p.as_str()));
    }

    /// Remove all entries under `path` (inclusive; folder delete / root removal): clears pending
    /// and DB rows together; if files still exist, next scan will re-index them.
    pub fn remove_under(&self, path: &str) {
        // Flush pending old keys first so they don't get written back as stale rows after deletion.
        self.flush();
        let sep = std::path::MAIN_SEPARATOR;
        let trimmed = path.trim_end_matches(sep);
        let under = format!("{trimmed}{sep}");
        let (removed, removed_cue): (Vec<(String, u64)>, Vec<String>) = {
            let mut entries = self.entries.lock().unwrap();
            let mut removed = Vec::new();
            let mut removed_cue = Vec::new();
            for (p, e) in entries.iter() {
                if (*p == trimmed || p.starts_with(&under)) && e.value.has_art {
                    if crate::cue::split(Path::new(p)).is_some() {
                        removed_cue.push(p.clone());
                    } else {
                        removed.push((p.clone(), e.stamp));
                    }
                }
            }
            entries.retain(|p, _| p != trimmed && !p.starts_with(&under));
            (removed, removed_cue)
        };
        self.pending
            .lock()
            .unwrap()
            .retain(|(p, _)| p != trimmed && !p.starts_with(&under));
        for (p, stamp) in removed {
            crate::covers::evict_with_stamp(Path::new(&p), stamp);
        }
        for p in removed_cue {
            crate::covers::evict(Path::new(&p));
        }
        zeo_db::remove_meta_under(trimmed);
    }

    /// `rows = (old_path, new_path, new_stamp, new_modified)`: update cache keys and stamps
    /// after file/folder move or rename (renaming changes ctime; without updating stamp, next scan
    /// would think content changed and re-read tags). DB update is scheduled by the caller.
    pub fn move_path(&self, rows: &[(String, String, u64, u64)]) {
        if rows.is_empty() {
            return;
        }
        // Flush pending old keys first: DB will UPDATE to new keys afterwards; otherwise pending
        // old keys would be flushed later as dead rows.
        self.flush();
        let mut evicted = Vec::new();
        {
            let mut entries = self.entries.lock().unwrap();
            for (old, new, stamp, modified) in rows {
                if let Some(mut e) = entries.remove(old) {
                    if e.value.has_art && crate::cue::split(Path::new(old)).is_none() {
                        evicted.push((old.clone(), e.stamp));
                    }
                    e.stamp = *stamp;
                    e.modified = *modified;
                    entries.insert(new.clone(), e);
                }
            }
        }
        // A renamed file will be extracted lazily under its new path and stamp.
        for (old, old_stamp) in evicted {
            crate::covers::evict_with_stamp(Path::new(&old), old_stamp);
        }
        // Also update matching paths in pending so the next flush doesn't write dead rows at old paths.
        let mut pending = self.pending.lock().unwrap();
        for (old, new, stamp, modified) in rows {
            for (p, e) in pending.iter_mut() {
                if p == old {
                    p.clone_from(new);
                    e.stamp = *stamp;
                    e.modified = *modified;
                }
            }
        }
    }

    /// Keep only paths in `keep` (prune deleted files after scan).
    pub fn retain(&self, keep: &HashSet<String>) {
        self.flush();
        let valid: HashSet<u64> = {
            let mut entries = self.entries.lock().unwrap();
            entries.retain(|path, _| keep.contains(path));
            let mut valid = HashSet::with_capacity(entries.len());
            let mut cue_stamps: HashMap<std::path::PathBuf, Option<u64>> = HashMap::new();
            for (path, entry) in entries.iter() {
                if !entry.value.has_art {
                    continue;
                }
                let p = Path::new(path);
                if crate::cue::split(p).is_some() {
                    if let Some(r) = crate::cue::resolve(p) {
                        let stamp = *cue_stamps
                            .entry(r.audio.clone())
                            .or_insert_with(|| crate::cue::stamp(&r.audio).map(|(s, _)| s));
                        if let Some(stamp) = stamp {
                            let id = crate::covers::fnv(r.audio.to_string_lossy().as_bytes());
                            valid.insert(crate::covers::cover_hash(id, stamp));
                        }
                    }
                } else {
                    let id = crate::covers::fnv(path.as_bytes());
                    valid.insert(crate::covers::cover_hash(id, entry.stamp));
                }
            }
            valid
        };
        crate::covers::prune(&valid);
        zeo_db::retain_meta(keep);
    }

    /// Begin batch reading: flush to DB only after [`FLUSH_AT`] new entries accumulate.
    pub fn begin_batch(&self) {
        self.batching.store(true, Ordering::Relaxed);
    }

    /// End batch reading and flush remaining entries.
    pub fn end_batch(&self) {
        self.batching.store(false, Ordering::Relaxed);
        crate::cue::clear_backing_cache();
        self.flush();
    }

    fn flush(&self) {
        let rows = std::mem::take(&mut *self.pending.lock().unwrap());
        zeo_db::save_meta(&rows);
    }

    /// Read (cached): returns cached entry directly if the file is unchanged.
    pub fn get(&self, path: &Path) -> Result<Arc<MetaInfo>, String> {
        self.entry(path).map(|e| e.value)
    }

    /// Stored dominant cover color for `path` (synchronous read for UI). Falls back to single-row
    /// DB query if the in-memory entry was dropped on hide — hue is already in DB and shouldn't be
    /// recomputed just because cache was dropped.
    pub fn art_hue(&self, path: &Path) -> Option<(f32, f32)> {
        let key = path.to_string_lossy().into_owned();
        if let Some(hue) = self
            .entries
            .lock()
            .unwrap()
            .get(key.as_str())
            .and_then(|e| e.value.art_hue)
        {
            return Some(hue);
        }
        if self.dropped.load(Ordering::Relaxed) {
            return zeo_db::meta_hue(&key);
        }
        None
    }

    /// Write dominant cover color (covers worker thread): writes only if entry exists and file
    /// fingerprint is unchanged (if fingerprint changed, hue was for the old cover and will be
    /// rebuilt on next read). Writes through `pending` in the same batch as metadata; if entry
    /// was dropped on hide, writes directly to DB with the same stamp check.
    pub fn set_art_hue(&self, path: &Path, hue: Option<(f32, f32)>) {
        let stamp = crate::cue::stamp(path).map_or(0, |(s, _)| s);
        let key = path.to_string_lossy().into_owned();
        let row = {
            let mut entries = self.entries.lock().unwrap();
            let Some(entry) = entries.get_mut(&key) else {
                drop(entries);
                // In-memory entry was dropped on hide: don't rebuild entry, write directly to DB
                // with `WHERE stamp` (same fingerprint semantics as above). When not dropped, missing
                // entry means not in DB either (loaded at startup, append-only), so return silently.
                if self.dropped.load(Ordering::Relaxed) {
                    zeo_db::set_meta_hue(&key, stamp, hue);
                }
                return;
            };
            if entry.stamp != stamp || entry.value.art_hue == hue {
                return;
            }
            let mut info = (*entry.value).clone();
            info.art_hue = hue;
            entry.value = Arc::new(info);
            (key.clone(), entry.clone())
        };
        if self.batching.load(Ordering::Relaxed) {
            let flush = {
                let mut pending = self.pending.lock().unwrap();
                pending.push(row);
                pending.len() >= FLUSH_AT
            };
            if flush {
                self.flush();
            }
        } else if let Some((h, sat)) = hue {
            // Outside scan batching, asynchronously update only two columns instead of 37-column INSERT OR REPLACE.
            zeo_db::later(move || zeo_db::update_art_hue_batch(&[(key, stamp, h, sat)]));
        } else {
            zeo_db::later(move || zeo_db::set_meta_hue(&key, stamp, None));
        }
    }

    /// Same as [`Self::get`], returning file fingerprint, size, and modified time as well.
    pub fn entry(&self, path: &Path) -> Result<CacheEntry, String> {
        let file = std::fs::metadata(path).ok();
        self.entry_with_meta(path, file)
    }

    /// Reuse `Metadata` already obtained by caller (e.g. `WalkDir`), avoiding a duplicate `stat`.
    pub fn entry_with_meta(
        &self,
        path: &Path,
        file: Option<std::fs::Metadata>,
    ) -> Result<CacheEntry, String> {
        if crate::cue::is_virtual(path) {
            return self.virtual_entry(path);
        }
        let key = path.to_string_lossy().into_owned();
        let stamp = file.as_ref().map_or(0, file_stamp);
        if let Some(entry) = self.cached(&key, stamp) {
            return Ok(entry);
        }
        let entry = CacheEntry {
            stamp,
            size: file.as_ref().map_or(0, |m| m.len()),
            modified: file
                .as_ref()
                .and_then(|m| m.modified().ok())
                .and_then(|t| t.duration_since(std::time::UNIX_EPOCH).ok())
                .map_or(0, |d| d.as_secs()),
            value: Arc::new(read_meta(path)?),
        };
        Ok(self.insert(key, entry))
    }

    /// Look up cache hit (memory -> DB after hide-drop). Only falls back to SQLite when in-memory
    /// entries were dropped on hide, avoiding useless single-row DB queries for every new file during cold scan.
    fn cached(&self, key: &str, stamp: u64) -> Option<CacheEntry> {
        if let Some(entry) = self.entries.lock().unwrap().get(key)
            && entry.stamp == stamp
        {
            return Some(entry.clone());
        }
        if self.dropped.load(Ordering::Relaxed)
            && let Some(entry) = zeo_db::load_meta_row(key)
            && entry.stamp == stamp
        {
            self.entries
                .lock()
                .unwrap()
                .insert(key.to_owned(), entry.clone());
            return Some(entry);
        }
        None
    }

    /// CUE virtual track: fingerprint mixes CUE and audio file; size is estimated by track duration ratio.
    fn virtual_entry(&self, path: &Path) -> Result<CacheEntry, String> {
        let key = path.to_string_lossy().into_owned();
        let (stamp, modified) = crate::cue::stamp(path)
            .ok_or_else(|| "CUE: track or audio file not found".to_owned())?;
        if let Some(entry) = self.cached(&key, stamp) {
            return Ok(entry);
        }
        let (info, fraction) = crate::cue::read_meta(path)?;
        let audio_size = crate::cue::resolve(path)
            .and_then(|r| std::fs::metadata(r.audio).ok())
            .map_or(0, |m| m.len());
        let entry = CacheEntry {
            stamp,
            size: (audio_size as f64 * fraction).round() as u64,
            modified,
            value: Arc::new(info),
        };
        Ok(self.insert(key, entry))
    }

    /// Insert newly read entry into memory and queue for DB flush.
    fn insert(&self, key: String, entry: CacheEntry) -> CacheEntry {
        self.entries
            .lock()
            .unwrap()
            .insert(key.clone(), entry.clone());
        let flush = {
            let mut pending = self.pending.lock().unwrap();
            pending.push((key, entry.clone()));
            !self.batching.load(Ordering::Relaxed) || pending.len() >= FLUSH_AT
        };
        if flush {
            self.flush();
        }
        entry
    }
}
