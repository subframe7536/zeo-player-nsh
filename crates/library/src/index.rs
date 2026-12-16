use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

use zeo_types::config::TrackEntry;

use crate::config::library_store;

/// Current library snapshot and path -> index map (cached by snapshot `Arc`
/// pointer; rebuilt only when snapshot changes).
pub struct Index {
    pub tracks: Arc<Vec<TrackEntry>>,
    pub by_path: HashMap<String, usize>,
}

fn cache() -> &'static Mutex<Option<Arc<Index>>> {
    static CACHE: OnceLock<Mutex<Option<Arc<Index>>>> = OnceLock::new();
    CACHE.get_or_init(Mutex::default)
}

pub fn index() -> Arc<Index> {
    let tracks = library_store().tracks();
    let mut cache = cache().lock().unwrap();
    if let Some(ix) = cache.as_ref()
        && Arc::ptr_eq(&ix.tracks, &tracks)
    {
        return ix.clone();
    }
    let by_path = tracks
        .iter()
        .enumerate()
        .map(|(i, t)| (t.path.clone(), i))
        .collect();
    let ix = Arc::new(Index { tracks, by_path });
    *cache = Some(ix.clone());
    ix
}

/// Returns the cached path index only if it already matches the current snapshot
/// (never builds a new index on the caller's thread).
pub fn try_index() -> Option<Arc<Index>> {
    let tracks = library_store().tracks();
    let guard = cache().lock().unwrap();
    guard
        .as_ref()
        .filter(|ix| Arc::ptr_eq(&ix.tracks, &tracks))
        .cloned()
}

impl Index {
    pub fn get(&self, path: &str) -> Option<&TrackEntry> {
        self.by_path.get(path).map(|&i| &self.tracks[i])
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn try_index_returns_cached_snapshot_when_warm() {
        let built = index();
        let warm = try_index().expect("try_index should hit immediately after index()");
        assert!(Arc::ptr_eq(&built, &warm));
    }
}
