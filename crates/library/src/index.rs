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

pub fn index() -> Arc<Index> {
    static CACHE: OnceLock<Mutex<Option<Arc<Index>>>> = OnceLock::new();
    let tracks = library_store().tracks();
    let mut cache = CACHE.get_or_init(Mutex::default).lock().unwrap();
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

impl Index {
    pub fn get(&self, path: &str) -> Option<&TrackEntry> {
        self.by_path.get(path).map(|&i| &self.tracks[i])
    }
}
