//! 曲目路径驻留表：进程内每个路径一个稳定的 `u32` id。TSX 里的曲目只是
//! id（列表、队列、选择），行数据按需经 `Library.rows` 取——大列表的字符
//! 串与对象不进 QuickJS。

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

/// 路径的 id（第一次见到时分配）。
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

/// 一批路径的 id。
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

/// id 对应的路径（没分配过的 id 为 `None`）。
pub(crate) fn path_of(id: u32) -> Option<Arc<str>> {
    table().lock().unwrap().paths.get(id as usize).cloned()
}

/// 一批 id 的路径（未知 id 跳过）。
pub(crate) fn paths_of(ids: &[u32]) -> Vec<String> {
    let t = table().lock().unwrap();
    ids.iter()
        .filter_map(|&id| t.paths.get(id as usize).map(|p| p.to_string()))
        .collect()
}
