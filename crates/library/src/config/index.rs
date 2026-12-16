use std::sync::Arc;

use super::*;

impl LibraryStore {
    pub fn tracks(&self) -> Arc<Vec<TrackEntry>> {
        self.tracks.read().unwrap().clone()
    }

    pub fn dirs(&self) -> Arc<Vec<String>> {
        self.dirs.read().unwrap().clone()
    }

    pub fn set_dirs(&self, dirs: Vec<String>) {
        *self.dirs.write().unwrap() = Arc::new(dirs);
    }

    /// Remove `path` from the index (UI "Remove from Library"); metadata rows and
    /// UI signals are cleared by the caller, and the file is untouched. It will
    /// be re-indexed on the next scan if still present.
    pub fn remove_track(&self, path: &str) {
        let current = self.tracks();
        if !current.iter().any(|t| t.path == path) {
            return;
        }
        let kept: Vec<TrackEntry> = current.iter().filter(|t| t.path != path).cloned().collect();
        *self.tracks.write().unwrap() = Arc::new(kept);
    }

    /// Batch-remove multiple paths from the index (single clone and write-lock update).
    pub fn remove_tracks(&self, paths: &[String]) {
        if paths.is_empty() {
            return;
        }
        let drop_set: std::collections::HashSet<&str> = paths.iter().map(String::as_str).collect();
        let current = self.tracks();
        if !current.iter().any(|t| drop_set.contains(t.path.as_str())) {
            return;
        }
        let kept: Vec<TrackEntry> = current
            .iter()
            .filter(|t| !drop_set.contains(t.path.as_str()))
            .cloned()
            .collect();
        *self.tracks.write().unwrap() = Arc::new(kept);
    }

    /// Remove all index and metadata records at or under `path` (folder deleted
    /// or root removed): clears index, tag cache, DB, and pending write queue;
    /// playlist entries and root config are handled by the caller.
    pub fn remove_under(&self, path: &str) {
        let sep = std::path::MAIN_SEPARATOR;
        let trimmed = path.trim_end_matches(sep);
        let under = format!("{trimmed}{sep}");
        let current = self.tracks();
        if current
            .iter()
            .any(|t| t.path == trimmed || t.path.starts_with(&under))
        {
            let mut kept = Vec::with_capacity(current.len());
            for t in current.iter() {
                if t.path == trimmed || t.path.starts_with(&under) {
                    if t.has_art {
                        zeo_metadata::covers::evict(Path::new(&t.path));
                    }
                } else {
                    kept.push(t.clone());
                }
            }
            *self.tracks.write().unwrap() = Arc::new(kept);
        }
        let current_dirs = self.dirs();
        if current_dirs
            .iter()
            .any(|d| d == trimmed || d.starts_with(&under))
        {
            let kept_dirs: Vec<String> = current_dirs
                .iter()
                .filter(|d| *d != trimmed && !d.starts_with(&under))
                .cloned()
                .collect();
            *self.dirs.write().unwrap() = Arc::new(kept_dirs);
        }
        MetaCache::global().remove_under(trimmed);
    }

    /// Move/rename `src` (file or folder) to `dest`: re-prefix matching index
    /// tracks, root config, tag cache, and DB keys (content is unchanged, so
    /// only recompute stamps at the new path without re-reading tags).
    /// Runs synchronously on the caller's thread (one stat per track).
    pub fn move_path(&self, src: &str, dest: &str) {
        let sep = std::path::MAIN_SEPARATOR;
        let (src, dest) = (
            src.trim_end_matches(sep).to_owned(),
            dest.trim_end_matches(sep).to_owned(),
        );
        if src == dest {
            return;
        }
        let under = format!("{src}{sep}");
        // Library root itself (or an ancestor folder) was moved: update root
        // config prefix, save, and re-sync the watcher.
        let moved_root = {
            let mut guard = self.config.lock().unwrap();
            let mut config = (**guard).clone();
            let mut touched = false;
            for root in config.roots.iter_mut() {
                let trimmed = root.trim_end_matches(sep).to_owned();
                if trimmed == src {
                    root.clone_from(&dest);
                    touched = true;
                } else if let Some(rest) = trimmed.strip_prefix(&under) {
                    *root = format!("{dest}{sep}{rest}");
                    touched = true;
                }
            }
            if touched {
                self.save_config(&config);
                *guard = Arc::new(config);
            }
            touched
        };
        if moved_root {
            crate::provider::local::watcher::sync();
        }
        // Index: re-prefix matched paths and recompute stamp/modified at the new
        // path (rename changes ctime, which would otherwise look modified on next scan).
        let current = self.tracks();
        let mut rows: Vec<(String, String, u64, u64)> = Vec::new();
        let updated: Vec<TrackEntry> = current
            .iter()
            .map(|t| {
                let rest = if t.path == src {
                    Some("")
                } else {
                    t.path.strip_prefix(&under)
                };
                let Some(rest) = rest else {
                    return t.clone();
                };
                let path = if rest.is_empty() {
                    dest.clone()
                } else {
                    format!("{dest}{sep}{rest}")
                };
                // Regular files use their own stamp; CUE virtual tracks combine CUE + audio file.
                let (stamp, modified) = zeo_metadata::cue::stamp(std::path::Path::new(&path))
                    .unwrap_or((t.stamp, t.modified));
                rows.push((t.path.clone(), path.clone(), stamp, modified));
                // Update file_name after rename (used by sorting and search).
                let file_name = std::path::Path::new(&path)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| t.file_name.clone());
                TrackEntry(Arc::new(TrackShared {
                    path,
                    file_name,
                    stamp,
                    modified,
                    ..(*t.0).clone()
                }))
            })
            .collect();

        let current_dirs = self.dirs();
        let mut dirs_touched = false;
        let updated_dirs: Vec<String> = current_dirs
            .iter()
            .map(|d| {
                if d == &src {
                    dirs_touched = true;
                    dest.clone()
                } else if let Some(rest) = d.strip_prefix(&under) {
                    dirs_touched = true;
                    format!("{dest}{sep}{rest}")
                } else {
                    d.clone()
                }
            })
            .collect();
        if dirs_touched {
            *self.dirs.write().unwrap() = Arc::new(updated_dirs);
        }

        if rows.is_empty() {
            return;
        }
        *self.tracks.write().unwrap() = Arc::new(updated);
        let cache = MetaCache::global();
        cache.move_path(&rows);
        zeo_db::later(move || zeo_db::move_meta(&rows));
    }

    /// Batch-move/rename `(src, dest)` pairs: merges into one index/dir rebuild,
    /// one cache re-key, and a single SQLite transaction.
    pub fn move_paths(&self, pairs: &[(String, String)]) {
        if pairs.is_empty() {
            return;
        }
        if pairs.len() == 1 {
            self.move_path(&pairs[0].0, &pairs[0].1);
            return;
        }
        let sep = std::path::MAIN_SEPARATOR;
        let normalized: Vec<(String, String, String)> = pairs
            .iter()
            .filter_map(|(s, d)| {
                let src = s.trim_end_matches(sep).to_owned();
                let dest = d.trim_end_matches(sep).to_owned();
                if src == dest {
                    return None;
                }
                let under = format!("{src}{sep}");
                Some((src, dest, under))
            })
            .collect();
        if normalized.is_empty() {
            return;
        }
        let exact_map: std::collections::HashMap<&str, &str> = normalized
            .iter()
            .map(|(s, d, _)| (s.as_str(), d.as_str()))
            .collect();
        let moved_root = {
            let mut guard = self.config.lock().unwrap();
            let mut config = (**guard).clone();
            let mut touched = false;
            for root in config.roots.iter_mut() {
                let trimmed = root.trim_end_matches(sep).to_owned();
                if let Some(&dest) = exact_map.get(trimmed.as_str()) {
                    *root = dest.to_owned();
                    touched = true;
                } else {
                    for (_, dest, under) in &normalized {
                        if let Some(rest) = trimmed.strip_prefix(under) {
                            *root = format!("{dest}{sep}{rest}");
                            touched = true;
                            break;
                        }
                    }
                }
            }
            if touched {
                self.save_config(&config);
                *guard = Arc::new(config);
            }
            touched
        };
        if moved_root {
            crate::provider::local::watcher::sync();
        }
        let current = self.tracks();
        let mut rows: Vec<(String, String, u64, u64)> = Vec::new();
        let updated: Vec<TrackEntry> = current
            .iter()
            .map(|t| {
                let mapped = if let Some(&dest) = exact_map.get(t.path.as_str()) {
                    Some(dest.to_owned())
                } else {
                    normalized.iter().find_map(|(_, dest, under)| {
                        t.path
                            .strip_prefix(under)
                            .map(|rest| format!("{dest}{sep}{rest}"))
                    })
                };
                let Some(path) = mapped else {
                    return t.clone();
                };
                // Regular files use their own stamp; CUE virtual tracks combine CUE + audio file.
                let (stamp, modified) = zeo_metadata::cue::stamp(std::path::Path::new(&path))
                    .unwrap_or((t.stamp, t.modified));
                rows.push((t.path.clone(), path.clone(), stamp, modified));
                let file_name = std::path::Path::new(&path)
                    .file_name()
                    .map(|n| n.to_string_lossy().into_owned())
                    .unwrap_or_else(|| t.file_name.clone());
                TrackEntry(Arc::new(TrackShared {
                    path,
                    file_name,
                    stamp,
                    modified,
                    ..(*t.0).clone()
                }))
            })
            .collect();

        let current_dirs = self.dirs();
        let mut dirs_touched = false;
        let updated_dirs: Vec<String> = current_dirs
            .iter()
            .map(|d| {
                if let Some(&dest) = exact_map.get(d.as_str()) {
                    dirs_touched = true;
                    dest.to_owned()
                } else if let Some(new_d) = normalized.iter().find_map(|(_, dest, under)| {
                    d.strip_prefix(under)
                        .map(|rest| format!("{dest}{sep}{rest}"))
                }) {
                    dirs_touched = true;
                    new_d
                } else {
                    d.clone()
                }
            })
            .collect();
        if dirs_touched {
            *self.dirs.write().unwrap() = Arc::new(updated_dirs);
        }
        if rows.is_empty() {
            return;
        }
        *self.tracks.write().unwrap() = Arc::new(updated);
        let cache = MetaCache::global();
        cache.move_path(&rows);
        zeo_db::later(move || zeo_db::move_meta(&rows));
    }

    /// Re-read metadata for paths whose tags were just written (`MetaCache::entry`
    /// detects the new stamp, re-reads, and queues a DB write), update index entries
    /// in place, and re-sort. Unreadable or missing paths are dropped (same as scan);
    /// paths not already in the index are ignored (may be outside roots or filtered).
    /// Does not trigger a full-library rescan.
    pub fn refresh_paths(&self, paths: &[String]) {
        if paths.is_empty() {
            return;
        }
        let mut tracks = (*self.tracks()).as_slice().to_vec();
        let index: std::collections::HashMap<String, usize> = tracks
            .iter()
            .enumerate()
            .map(|(i, t)| (t.path.clone(), i))
            .collect();
        let config = self.config();
        let cache = MetaCache::global();
        cache.begin_batch();
        let mut removed = std::collections::HashSet::new();
        let mut touched = false;
        for path in paths {
            let Some(&idx) = index.get(path) else {
                continue;
            };
            match crate::provider::local::read_entry(std::path::Path::new(path), &config) {
                Some(entry) => tracks[idx] = entry,
                None => {
                    removed.insert(idx);
                }
            }
            touched = true;
        }
        cache.end_batch();
        if !touched {
            return;
        }
        if !removed.is_empty() {
            let mut i = 0;
            tracks.retain(|_| {
                let keep = !removed.contains(&i);
                i += 1;
                keep
            });
        }
        crate::provider::local::sort_tracks(&mut tracks);
        *self.tracks.write().unwrap() = Arc::new(tracks);
    }

    pub fn is_scanning(&self) -> bool {
        self.scanning.load(Ordering::Relaxed)
    }

    pub fn progress(&self) -> ScanProgress {
        let scanning = self.is_scanning();
        ScanProgress {
            scanning,
            done: self.done.load(Ordering::Relaxed),
            total: self.total.load(Ordering::Relaxed),
            current: if scanning {
                self.current.lock().unwrap().clone()
            } else {
                String::new()
            },
        }
    }

    fn update_separators(
        &self,
        separators: &[String],
        mut apply_cfg: impl FnMut(&mut LibraryConfig, &[String]),
        mut re_split: impl FnMut(&mut TrackShared, &[String]),
    ) -> Vec<String> {
        let clean = clean_separators(separators);
        self.update_config(|c| apply_cfg(c, &clean));
        let current = self.tracks();
        let updated: Vec<TrackEntry> = current
            .iter()
            .map(|t| {
                let mut shared = (*t.0).clone();
                re_split(&mut shared, &clean);
                TrackEntry(Arc::new(shared))
            })
            .collect();
        *self.tracks.write().unwrap() = Arc::new(updated);
        clean
    }

    /// Update genre separators: persist and re-split from cached tags (no file I/O or stat).
    pub fn set_separators(&self, separators: &[String]) -> Vec<String> {
        self.update_separators(
            separators,
            |c, clean| c.genre_separators = clean.to_vec(),
            |shared, clean| shared.genres = split_genres(&shared.meta.genres, clean),
        )
    }

    /// Update artist separators: persist and re-split from cached tags (no file I/O or stat).
    pub fn set_artist_separators(&self, separators: &[String]) -> Vec<String> {
        self.update_separators(
            separators,
            |c, clean| c.artist_separators = clean.to_vec(),
            |shared, clean| shared.artists = split_artists(&shared.meta.artist, clean),
        )
    }

    /// Sync all track sources and rebuild the index (runs on the caller's worker
    /// thread). Currently only `local`; multiple sources will sync sequentially
    /// and merge back, advancing `progress`.
    pub fn scan(&self) -> usize {
        crate::provider::sync(self)
    }

    /// Rebuild: discard tag cache and cover thumbnails, and re-read all tracks from disk.
    pub fn rebuild(&self) -> usize {
        crate::provider::rebuild(self)
    }

    /// Incrementally reconcile specific changed audio file paths without a full library scan.
    pub(crate) fn reconcile_files(&self, paths: &[std::path::PathBuf]) {
        crate::provider::local::reconcile_files(self, paths);
    }
}
