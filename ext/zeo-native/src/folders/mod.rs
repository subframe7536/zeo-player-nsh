//! 「文件夹」页的领域部分（原 ui-view-folders 的 tree / ops / drag）：曲库根目录
//! 的目录树（只列文件夹）、所选文件夹的曲目与统计、条件筛选，以及文件操作——
//! 新建 / 重命名 / 删除文件夹、文件改名、拖动移动、外部拖入加进曲库。界面状态
//! （选中、展开、拖动、弹窗）在 TS（`src/store/folders.ts`）。

#[cfg(test)]
mod tests;
mod tree;

use std::collections::BTreeSet;
use std::path::Path;
use std::time::Duration;

use crate::rule::Condition;
use nsh_core::prelude::*;
use zeo_library::config::library_store;
use zeo_types::config::TrackEntry;

pub(crate) use tree::*;

use crate::ids;
use crate::library::index;

/// 路径分隔符：曲库路径来自文件系统，Windows 上是 `\\`。
pub(crate) const SEP: char = std::path::MAIN_SEPARATOR;

pub(crate) fn compare(a: &str, b: &str) -> std::cmp::Ordering {
    a.to_lowercase().cmp(&b.to_lowercase())
}

pub(crate) fn by_disc_track(a: &TrackEntry, b: &TrackEntry) -> std::cmp::Ordering {
    (a.disk.unwrap_or(0), a.track.unwrap_or(0))
        .cmp(&(b.disk.unwrap_or(0), b.track.unwrap_or(0)))
        .then_with(|| compare(&a.title, &b.title))
}

/// 路径最后一段（文件夹名）；`C:\\` 这样的盘符根本身即名字。
pub(crate) fn last_segment(path: &str) -> &str {
    path.rsplit(['/', '\\'])
        .find(|s| !s.is_empty())
        .unwrap_or(path)
}

// --- 名字与路径 -----------------------------------------------------------------

/// 新建 / 重命名的目标名：非空、不含路径分隔符、不是 `.` / `..`。
pub(crate) fn valid_name(name: &str) -> Result<&str, String> {
    let name = name.trim();
    if name.is_empty() {
        return Err(zeo_types::prefs::tr("名字不能为空", "Name cannot be empty").into());
    }
    if name == "." || name == ".." || name.contains('/') || name.contains('\\') {
        return Err(
            zeo_types::prefs::tr("名字里不能含 / 或 \\", "Name cannot contain / or \\").into(),
        );
    }
    Ok(name)
}

/// `path` 的父目录（去掉尾部分隔符再取前缀）；根路径没有父目录。
pub(crate) fn parent_dir(path: &str, sep: char) -> Option<String> {
    let trimmed = path.trim_end_matches(sep);
    trimmed.rfind(sep).map(|i| {
        let parent = &trimmed[..i];
        if parent.is_empty() {
            sep.to_string()
        } else if parent.len() == 2 && parent.ends_with(':') {
            format!("{parent}{sep}")
        } else {
            parent.to_owned()
        }
    })
}

/// 重命名输入框的初值：文件夹是整个名字，文件只给主名。
pub(crate) fn rename_default(path: &str, dir: bool) -> String {
    let file = last_segment(path);
    if dir {
        return file.to_owned();
    }
    Path::new(file)
        .file_stem()
        .map(|s| s.to_string_lossy().into_owned())
        .unwrap_or_else(|| file.to_owned())
}

/// 重命名的目标路径：文件夹整个名字换掉；文件只改主名、扩展名沿用（输入已带相同
/// 扩展名时不重复拼）。
pub(crate) fn rename_dest(path: &str, dir: bool, name: &str, sep: char) -> Result<String, String> {
    let name = valid_name(name)?;
    let Some(parent) = parent_dir(path, sep) else {
        return Err(
            zeo_types::prefs::tr("磁盘根目录不能重命名", "Cannot rename a drive root").into(),
        );
    };
    let file_name = if dir {
        name.to_owned()
    } else {
        let ext = Path::new(path.trim_end_matches(sep))
            .extension()
            .map(|e| e.to_string_lossy().into_owned())
            .unwrap_or_default();
        if ext.is_empty()
            || name
                .to_lowercase()
                .ends_with(&format!(".{}", ext.to_lowercase()))
        {
            name.to_owned()
        } else {
            format!("{name}.{ext}")
        }
    };
    Ok(format!("{}{sep}{file_name}", parent.trim_end_matches(sep)))
}

/// `source` 能不能落到 `target` 文件夹：不能落到自身、原来的父目录（等于没动），
/// 文件夹也不能进自己或自己的子树。
pub(crate) fn drop_ok(source: &str, dir: bool, target: &str, sep: char) -> bool {
    let src = source.trim_end_matches(sep);
    let dst = target.trim_end_matches(sep);
    if dst.is_empty() || src == dst {
        return false;
    }
    let parent = src.rfind(sep).map(|i| &src[..i]).unwrap_or("");
    if parent == dst {
        return false;
    }
    if dir && dst.starts_with(&format!("{src}{sep}")) {
        return false;
    }
    true
}

/// 把 `source` 移进 `target` 目录，返回新路径；目标里已有同名项、或文件系统拒绝
/// （如跨磁盘 rename）时报错。
pub(crate) fn move_into(source: &str, target: &str, sep: char) -> Result<String, String> {
    let name = last_segment(source);
    let dest = format!("{}{sep}{name}", target.trim_end_matches(sep));
    if Path::new(&dest).exists() {
        return Err(if zeo_types::prefs::is_zh() {
            format!("{target} 里已有 {name}")
        } else {
            format!("{name} already exists in {target}")
        });
    }
    std::fs::rename(source, &dest).map_err(|e| {
        if zeo_types::prefs::is_zh() {
            format!("移动 {name} 失败：{e}")
        } else {
            format!("Failed to move {name}: {e}")
        }
    })?;
    Ok(dest)
}

/// `src` 移 / 改名到 `dest`：曲库根、曲目索引与标签缓存 / 数据库、手动歌单一起换
/// 前缀——内容没变，不重读标签也不重扫。
pub(crate) fn move_refs(src: &str, dest: &str) {
    let (src, dest) = (src.trim_end_matches(SEP), dest.trim_end_matches(SEP));
    library_store().move_path(src, dest);
    zeo_db::playlists_move_path(src, dest);
}

/// `path` 下（含自身）的曲库根摘掉、索引与元数据记录清掉、歌单条目移除。
pub(crate) fn remove_refs_under(path: &str) {
    let trimmed = path.trim_end_matches(SEP);
    let under = format!("{trimmed}{SEP}");
    let lib = library_store();
    for root in lib.roots() {
        let r = root.trim_end_matches(SEP);
        if r == trimmed || r.starts_with(&under) {
            lib.remove_root(&root);
        }
    }
    zeo_db::playlists_remove_under(trimmed);
    lib.remove_under(trimmed);
}

/// 正在播的曲目在 `path` 里（含自身）就先停掉：文件马上要被移走或删掉，Windows
/// 上解码器还握着文件会移不动。
pub(crate) fn stop_if_playing_under(path: &str) {
    let trimmed = path.trim_end_matches(SEP);
    let under = format!("{trimmed}{SEP}");
    let player = zeo_engine::Player::global();
    if player
        .state()
        .track
        .path
        .as_deref()
        .is_some_and(|p| p == trimmed || p.starts_with(&under))
    {
        player.stop();
    }
}

/// 从曲库移除这些记录：索引、元数据缓存与数据库、封面缓存文件、各手动歌单（含
/// 「我喜欢」）都清掉；文件不碰。正在播放其中一首就停掉。
pub(crate) fn remove_records(paths: &[String]) {
    if paths.is_empty() {
        return;
    }
    let player = zeo_engine::Player::global();
    if player
        .state()
        .track
        .path
        .as_deref()
        .is_some_and(|p| paths.iter().any(|x| x == p))
    {
        player.stop();
    }
    for p in paths {
        zeo_metadata::covers::evict(Path::new(p));
    }
    zeo_metadata::MetaCache::global().remove_batch(paths);
    let db_paths = paths.to_vec();
    zeo_db::later(move || zeo_db::remove_meta_batch(&db_paths));
    zeo_db::playlists_remove_paths(paths);
    library_store().remove_tracks(paths);
}

/// `dir` 是否已在某个曲库根目录下（含根本身）。
pub(crate) fn under_root(dir: &str, roots: &[String]) -> bool {
    roots.iter().any(|r| {
        let root = r.trim_end_matches(SEP);
        dir == root || dir.starts_with(&format!("{root}{SEP}"))
    })
}

/// `file://` URL → 路径（百分号解码）。Windows 的 `file:///C:/Music` 去掉盘符前的
/// `/`，并换成 `\\`。
pub(crate) fn url_to_path(uri: &str) -> String {
    let rest = uri.strip_prefix("file://").unwrap_or(uri);
    let rest = rest.strip_prefix("localhost").unwrap_or(rest);
    let bytes = rest.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = |b: u8| (b as char).to_digit(16);
        if bytes[i] == b'%'
            && i + 2 < bytes.len()
            && let (Some(hi), Some(lo)) = (hex(bytes[i + 1]), hex(bytes[i + 2]))
        {
            out.push((hi * 16 + lo) as u8);
            i += 3;
            continue;
        }
        out.push(bytes[i]);
        i += 1;
    }
    let path = String::from_utf8_lossy(&out).into_owned();
    let b = path.as_bytes();
    if b.len() >= 3 && b[0] == b'/' && b[1].is_ascii_alphabetic() && b[2] == b':' {
        return path[1..].replace('/', "\\");
    }
    path
}

// --- TSX 接口 -------------------------------------------------------------------

/// 目录树里可见的一行。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TreeRowJs {
    /// 文件夹路径。
    pub path: String,
    /// 名字。
    pub name: String,
    /// 层级（根为 0）。
    pub depth: u32,
    /// 有子文件夹。
    pub has_children: bool,
    /// 展开着。
    pub open: bool,
    /// 子树曲目数。
    pub count: u32,
}

/// 右侧显示的位置（选中项失效或还没选时回退到第一个根文件夹）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct PlaceJs {
    /// 实际显示的文件夹（没有根目录为 `null`）。
    pub path: Option<String>,
    /// 标题（文件夹名）。
    pub title: String,
    /// 从根起的路径（`根 / 子 / 孙`）。
    pub trail: String,
    /// 直属子文件夹数。
    pub folders: u32,
    /// 子树曲目数。
    pub tracks: u32,
    /// 子树字节数。
    pub bytes: f64,
    /// 子树全部曲目（子文件夹在前）。
    pub ids: Vec<u32>,
}

/// 拖动移动的结果。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct MoveResult {
    /// 移动成功的个数。
    pub moved: u32,
    /// 最后一个成功项的新路径。
    pub last_dest: Option<String>,
    /// 最后一个失败的原因。
    pub error: Option<String>,
}

/// 外部拖入的结果。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct DropResult {
    /// 每项一行说明（「已添加 …」「已在曲库中 …」）。
    pub notes: Vec<String>,
    /// 第一个可定位的目录。
    pub dir: Option<String>,
    /// 有新加的根目录（要重扫）。
    pub added: bool,
}

fn tree_now(extra: &[String]) -> Vec<Folder> {
    let lib = library_store();
    let roots = lib.config().roots.clone();
    let ix = index();
    let mut dirs: BTreeSet<String> = lib.dirs().iter().cloned().collect();
    for d in extra {
        if Path::new(d).is_dir() {
            dirs.insert(d.clone());
        }
    }
    let dirs: Vec<String> = dirs.into_iter().collect();
    build_tree(&roots, &ix.tracks, &dirs)
}

fn ids_of_indices(indices: &[usize]) -> Vec<u32> {
    let ix = index();
    ids::ids_of(
        indices
            .iter()
            .filter_map(|&i| ix.tracks.get(i))
            .map(|t| t.path.as_str()),
    )
}

/// 文件夹页的目录树、筛选与文件操作。
#[module]
pub struct Folders;

#[module]
impl Folders {
    /// 可见的树行：`expanded` 里的文件夹展开；`extra` 是本次会话新建、还没曲目的
    /// 空文件夹（磁盘上已没了的跳过）。
    pub fn rows(expanded: Vec<String>, extra: Vec<String>) -> Vec<TreeRowJs> {
        let tree = tree_now(&extra);
        let expanded: BTreeSet<String> = expanded.into_iter().collect();
        flatten_with(&tree, &expanded)
            .into_iter()
            .map(|r| TreeRowJs {
                path: r.path,
                name: r.name,
                depth: r.depth as u32,
                has_children: r.has_children,
                open: r.open,
                count: r.count as u32,
            })
            .collect()
    }

    /// 右侧显示的位置（`at` 为选中的文件夹）。
    pub fn place(at: Option<String>, extra: Vec<String>) -> PlaceJs {
        let tree = tree_now(&extra);
        let p = place(&tree, at.as_deref());
        PlaceJs {
            path: p.path,
            title: p.title,
            trail: p.trail,
            folders: p.folders as u32,
            tracks: p.tracks as u32,
            bytes: p.bytes as f64,
            ids: ids_of_indices(&p.all),
        }
    }

    /// 展开 `path` 的所有祖先目录：返回新的展开集合（含 `path` 自己）。
    pub fn expand_to(expanded: Vec<String>, path: String) -> Vec<String> {
        let mut set: BTreeSet<String> = expanded.into_iter().collect();
        set.insert(path.clone());
        expand_ancestors(&mut set, &path, SEP);
        set.into_iter().collect()
    }

    /// 按条件筛选曲目（`conditions` 是 `Condition` 的 JSON 数组；不完整的条件忽略，
    /// 全不完整时原样返回）。
    pub fn filter(ids: Vec<u32>, conditions: String, match_all: bool) -> Vec<u32> {
        let Ok(conditions) = serde_json::from_str::<Vec<Condition>>(&conditions) else {
            return ids;
        };
        let active: Vec<Condition> = conditions.into_iter().filter(|c| c.is_complete()).collect();
        if active.is_empty() {
            return ids;
        }
        let now = zeo_types::config::unix_now();
        let ix = index();
        ids.into_iter()
            .filter(|&id| {
                crate::ids::path_of(id)
                    .and_then(|p| ix.get(&p).cloned())
                    .is_some_and(|t| {
                        if match_all {
                            active.iter().all(|c| c.matches(&t, now))
                        } else {
                            active.iter().any(|c| c.matches(&t, now))
                        }
                    })
            })
            .collect()
    }

    /// 重命名输入框的初值（文件夹是整个名字，文件只给主名）。
    pub fn rename_default(path: String, dir: bool) -> String {
        rename_default(&path, dir)
    }

    /// `source` 能不能拖到 `target` 文件夹。
    pub fn drop_ok(source: String, dir: bool, target: String) -> bool {
        drop_ok(&source, dir, &target, SEP)
    }

    /// 新建子文件夹：校验名字、建目录；返回新路径或错误文案。
    pub fn create_dir(parent: String, name: String) -> Result<String, String> {
        let name = valid_name(&name)?.to_owned();
        let path = format!("{}{SEP}{name}", parent.trim_end_matches(SEP));
        if Path::new(&path).exists() {
            return Err(zeo_types::prefs::tr(
                "已存在同名的文件或文件夹",
                "A file or folder with that name already exists",
            )
            .into());
        }
        std::fs::create_dir(&path).map_err(|e| {
            if zeo_types::prefs::is_zh() {
                format!("创建失败：{e}")
            } else {
                format!("Failed to create: {e}")
            }
        })?;
        Ok(path)
    }

    /// 重命名的目标路径（校验名字；名字没变时为原路径）；目标已存在时报错。
    pub fn rename_target(path: String, dir: bool, name: String) -> Result<String, String> {
        let dest = rename_dest(&path, dir, &name, SEP)?;
        if dest != path.trim_end_matches(SEP) && Path::new(&dest).exists() {
            return Err(zeo_types::prefs::tr(
                "已存在同名的文件或文件夹",
                "A file or folder with that name already exists",
            )
            .into());
        }
        Ok(dest)
    }

    /// 改名（后台）：正在播的先停掉，文件可能被解码器握着（Windows）就多试几次；
    /// 成功后修曲库与歌单引用。返回是否成功。
    pub async fn rename(src: String, dest: String) -> bool {
        blocking(move || {
            stop_if_playing_under(&src);
            if !Path::new(&src).exists() {
                return false;
            }
            for _ in 0..10 {
                if std::fs::rename(&src, &dest).is_ok() {
                    move_refs(&src, &dest);
                    return true;
                }
                std::thread::sleep(Duration::from_millis(150));
            }
            false
        })
        .await
        .unwrap_or(false)
    }

    /// 删除文件夹（后台；回收站 / 直接删按「删除文件」设置）：成功后摘掉其中的曲库
    /// 根、曲目记录与歌单条目。返回是否成功。
    pub async fn delete_dir(path: String) -> bool {
        blocking(move || {
            stop_if_playing_under(&path);
            let permanent = library_store().delete_permanently();
            let dir = Path::new(&path);
            let mut gone = !dir.exists();
            for _ in 0..10 {
                if gone {
                    break;
                }
                if zeo_library::provider::local::delete_dir(dir, permanent).is_ok() {
                    gone = true;
                } else {
                    std::thread::sleep(Duration::from_millis(150));
                }
            }
            if gone {
                remove_refs_under(&path);
            }
            gone
        })
        .await
        .unwrap_or(false)
    }

    /// 把这些文件 / 文件夹移进 `target`（拖动落下）：正在播的先停掉，成功的修引用。
    pub fn move_into(sources: Vec<String>, target: String) -> MoveResult {
        let mut out = MoveResult::default();
        for src in &sources {
            stop_if_playing_under(src);
            match move_into(src, &target, SEP) {
                Ok(dest) => {
                    move_refs(src, &dest);
                    out.last_dest = Some(dest);
                    out.moved += 1;
                }
                Err(e) => out.error = Some(e),
            }
        }
        out
    }

    /// 文件夹从曲库移除（只摘配置与记录，文件不动；歌单条目保留）。
    pub fn remove_root(path: String) {
        library_store().remove_root(&path);
        library_store().remove_under(&path);
    }

    /// 外部拖进来的文件 / 文件夹进曲库：已在某个根目录下的只定位过去，否则它（或它
    /// 所在的目录）加为新根；磁盘根目录不加。不重扫（`added` 时调用方重扫）。
    pub fn add_dropped(uris: Vec<String>) -> DropResult {
        let mut out = DropResult::default();
        let lib = library_store();
        for uri in uris {
            let raw = url_to_path(&uri);
            let trimmed = raw.trim().trim_end_matches(['/', '\\']).to_owned();
            let canonical = match dunce::canonicalize(&trimmed) {
                Ok(c) => c,
                Err(error) => {
                    out.notes.push(if zeo_types::prefs::is_zh() {
                        format!("无法访问 {trimmed}: {error}")
                    } else {
                        format!("Cannot access {trimmed}: {error}")
                    });
                    continue;
                }
            };
            let dir = if canonical.is_dir() {
                canonical
            } else {
                match canonical.parent() {
                    Some(p) => p.to_path_buf(),
                    None => {
                        out.notes.push(if zeo_types::prefs::is_zh() {
                            format!("{trimmed} 不是目录")
                        } else {
                            format!("{trimmed} is not a directory")
                        });
                        continue;
                    }
                }
            };
            let dir = dir.to_string_lossy().into_owned();
            if under_root(&dir, &lib.roots()) {
                out.notes.push(if zeo_types::prefs::is_zh() {
                    format!("已在曲库中 {dir}")
                } else {
                    format!("Already in library: {dir}")
                });
                out.dir.get_or_insert(dir);
                continue;
            }
            if Path::new(&dir).parent().is_none() {
                out.notes.push(if zeo_types::prefs::is_zh() {
                    format!("{dir} 是磁盘根目录，不加入曲库")
                } else {
                    format!("{dir} is a drive root and cannot be added")
                });
                continue;
            }
            match lib.add_root(&dir) {
                Ok(_) => {
                    out.notes.push(if zeo_types::prefs::is_zh() {
                        format!("已添加 {dir}")
                    } else {
                        format!("Added {dir}")
                    });
                    out.added = true;
                    out.dir.get_or_insert(dir);
                }
                Err(error) => out.notes.push(error),
            }
        }
        out
    }

    /// 从曲库删除这些曲目的记录（文件不动）。
    pub fn remove_records(paths: Vec<String>) {
        remove_records(&paths);
    }

    /// 删除文件（后台；回收站 / 直接删按「删除文件」设置）：正在播的先停，解码器
    /// 可能还握着文件（Windows）就多试几次；删掉的再移除曲库记录。返回删掉的个数。
    pub async fn delete_files(paths: Vec<String>) -> u32 {
        blocking(move || {
            let permanent = library_store().delete_permanently();
            let player = zeo_engine::Player::global();
            if player
                .state()
                .track
                .path
                .as_deref()
                .is_some_and(|p| paths.iter().any(|x| x == p))
            {
                player.stop();
            }
            let mut gone_paths = Vec::new();
            for p in &paths {
                let path = Path::new(p);
                // 删文件前先清封面缓存（删完 cache_key 无法命中）。
                zeo_metadata::covers::evict(path);
                let mut gone = !path.exists();
                for _ in 0..10 {
                    if gone {
                        break;
                    }
                    if zeo_library::provider::local::delete_file(path, permanent).is_ok() {
                        gone = true;
                    } else {
                        std::thread::sleep(Duration::from_millis(150));
                    }
                }
                if gone {
                    gone_paths.push(p.clone());
                }
            }
            remove_records(&gone_paths);
            gone_paths.len() as u32
        })
        .await
        .unwrap_or(0)
    }

    /// 父目录（根路径为 `null`）。
    pub fn parent(path: String) -> Option<String> {
        parent_dir(&path, SEP)
    }

    /// 路径最后一段。
    pub fn name_of(path: String) -> String {
        last_segment(&path).to_owned()
    }

    /// 「删除文件」设置：直接删（不经过回收站）。
    pub fn delete_permanently() -> bool {
        library_store().delete_permanently()
    }
}
