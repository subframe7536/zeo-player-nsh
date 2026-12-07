//! Track path interning table: assigns a stable `u32` id per path in-process.
//! TSX only holds track ids (lists, queue, selection); row data is fetched on
//! demand via `Library.rows` so large list strings and objects stay out of QuickJS.

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};

#[derive(Default)]
struct Table {
    ids: HashMap<Arc<str>, u32>,
    paths: Vec<Arc<str>>,
}

fn table() -> &'static Mutex<Table> {
    static TABLE: OnceLock<Mutex<Table>> = OnceLock::new();
    TABLE.get_or_init(Mutex::default)
}

/// Returns the id for a path (allocating one on first sight).
pub(crate) fn id_of(path: &str) -> u32 {
    let mut t = table().lock().unwrap();
    if let Some(&id) = t.ids.get(path) {
        return id;
    }
    let id = t.paths.len() as u32;
    let key: Arc<str> = Arc::from(path);
    t.paths.push(key.clone());
    t.ids.insert(key, id);
    id
}

/// Returns ids for a batch of paths.
pub(crate) fn ids_of<'a>(paths: impl IntoIterator<Item = &'a str>) -> Vec<u32> {
    let mut t = table().lock().unwrap();
    paths
        .into_iter()
        .map(|path| {
            if let Some(&id) = t.ids.get(path) {
                return id;
            }
            let id = t.paths.len() as u32;
            let key: Arc<str> = Arc::from(path);
            t.paths.push(key.clone());
            t.ids.insert(key, id);
            id
        })
        .collect()
}

/// Returns the path for an id (`None` if not yet allocated).
pub(crate) fn path_of(id: u32) -> Option<Arc<str>> {
    table().lock().unwrap().paths.get(id as usize).cloned()
}

/// Returns paths for a batch of ids (skipping unknown ids).
pub(crate) fn paths_of(ids: &[u32]) -> Vec<String> {
    let t = table().lock().unwrap();
    ids.iter()
        .filter_map(|&id| t.paths.get(id as usize).map(|p| p.to_string()))
        .collect()
}
