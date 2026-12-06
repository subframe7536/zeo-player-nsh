//! 标签读写面向 TSX 的接口（原 ui-store 的 tags.rs）：读一首的全部字段、校验、
//! 单首 / 批量写回（当前曲目先释放解码器、写完重载；同一 `.cue` 合并一次原子写；
//! 写前拍快照进标签历史）、历史查询与还原、右键「标签」打标签。

use std::collections::{BTreeMap, HashSet};
use std::path::{Path, PathBuf};

use nsh_core::prelude::*;
use serde::Deserialize;
use zeo_library::config::library_store;
use zeo_metadata::MetaCache;
use zeo_metadata::write::{self, CoverEdit, Edit, TagEdits, TagField};

fn player() -> &'static zeo_engine::Player {
    zeo_engine::Player::global()
}

// --- 改动的 JS 形态 ---------------------------------------------------------------

/// 一个字段的改动：`{ "set": "值" }`、`"clear"`、`"keep"`、`"redecode"`（乱码修复）。
#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "lowercase")]
enum EditJs {
    Keep,
    Clear,
    Redecode,
    Set(String),
}

/// 封面改动：`{ "kind": "remove" }` 或 `{ "kind": "replace", "src": "本地图片路径" }`。
#[derive(Debug, Clone, Deserialize)]
struct CoverJs {
    kind: String,
    #[serde(default)]
    src: Option<String>,
}

/// 一首的改动（JSON）：`fields` 是 `[字段 id, 改动]` 列表（字段 id 同 `TagField::id`，
/// 如 `"Title"`），`cover` / `coverFile` / `lrc` 可省略。
#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
struct EditsJs {
    #[serde(default)]
    fields: Vec<(String, EditJs)>,
    #[serde(default)]
    cover: Option<CoverJs>,
    #[serde(default)]
    cover_file: Option<CoverJs>,
    #[serde(default)]
    lrc: Option<EditJs>,
}

fn edit_of(e: EditJs) -> Edit {
    match e {
        EditJs::Keep => Edit::Keep,
        EditJs::Clear => Edit::Clear,
        EditJs::Redecode => Edit::Redecode,
        EditJs::Set(v) => Edit::Set(v),
    }
}

fn cover_of(c: CoverJs) -> Result<CoverEdit, String> {
    match c.kind.as_str() {
        "remove" => Ok(CoverEdit::Remove),
        _ => {
            let src = c.src.ok_or_else(|| {
                zeo_types::prefs::tr("缺少封面图片", "Missing cover image").to_owned()
            })?;
            let mime = write::cover_mime(Path::new(&src)).ok_or_else(|| {
                zeo_types::prefs::tr("不支持的图片格式", "Unsupported image format").to_owned()
            })?;
            let data = std::fs::read(&src).map_err(|e| {
                if zeo_types::prefs::is_zh() {
                    format!("读取图片失败: {e}")
                } else {
                    format!("Failed to read image: {e}")
                }
            })?;
            Ok(CoverEdit::Replace { data, mime })
        }
    }
}

fn edits_of(json: &str) -> Result<TagEdits, String> {
    let js: EditsJs = serde_json::from_str(json).map_err(|e| e.to_string())?;
    Ok(TagEdits {
        fields: js
            .fields
            .into_iter()
            .filter_map(|(id, e)| TagField::from_id(&id).map(|f| (f, edit_of(e))))
            .collect(),
        cover: js.cover.map(cover_of).transpose()?,
        cover_file: js.cover_file.map(cover_of).transpose()?,
        lrc: js.lrc.map(edit_of),
    })
}

// --- 写回 -----------------------------------------------------------------------

/// 刷新路径：CUE 虚拟曲目带上同一 `.cue` 下的全部兄弟音轨。
fn expand_refresh_paths(paths: &[String]) -> Vec<String> {
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    for p in paths {
        if seen.insert(p.clone()) {
            out.push(p.clone());
        }
        if let Some((cue_path, _)) = zeo_metadata::cue::split(Path::new(p)) {
            for sibling in zeo_metadata::cue::expand(&cue_path).0 {
                if seen.insert(sibling.clone()) {
                    out.push(sibling);
                }
            }
        }
    }
    out
}

/// 这批改动动到了哪些东西（历史列表的摘要）。
fn edits_summary<'a>(edits: impl IntoIterator<Item = &'a TagEdits>) -> String {
    let mut fields: Vec<TagField> = Vec::new();
    let mut cover = false;
    for e in edits {
        cover |= e.cover.is_some() || e.cover_file.is_some();
        for (field, edit) in &e.fields {
            if *edit != Edit::Keep && !fields.contains(field) {
                fields.push(*field);
            }
        }
    }
    fields.sort();
    let mut names: Vec<String> = fields.iter().map(|f| f.label().to_owned()).collect();
    if names.len() > 4 {
        let rest = names.len() - 3;
        names.truncate(3);
        names.push(if zeo_types::prefs::is_zh() {
            format!("等 {} 项", rest + 3)
        } else {
            format!("and {} more", rest + 3)
        });
    }
    if cover {
        names.push(zeo_types::prefs::tr("封面", "Cover").to_owned());
    }
    names.join(zeo_types::prefs::tr("、", ", "))
}

/// 写回之前给文件拍快照：只含这次要动的字段的旧值，动封面才带旧封面。
fn snapshot_before(path: &str, edits: &TagEdits) -> Option<zeo_db::TagSnapshot> {
    let touched: Vec<_> = edits
        .fields
        .iter()
        .filter(|(_, e)| *e != Edit::Keep)
        .map(|(f, _)| *f)
        .collect();
    if touched.is_empty() && edits.cover.is_none() {
        return None;
    }
    let current = write::read_fields(Path::new(path)).ok()?;
    Some(zeo_db::TagSnapshot {
        path: path.to_owned(),
        fields: touched
            .iter()
            .map(|f| (f.id(), current.get(f).cloned().unwrap_or_default()))
            .collect(),
        cover: edits.cover.as_ref().map(|_| {
            zeo_metadata::read_artwork(Path::new(path))
                .map(|(data, mime)| (data, mime.unwrap_or_else(|| "image/jpeg".to_owned())))
        }),
    })
}

fn record_history(label: &str, summary: &str, snapshots: Vec<zeo_db::TagSnapshot>) {
    let text = if summary.is_empty() {
        label.to_owned()
    } else {
        format!("{label}：{summary}")
    };
    zeo_db::add_tag_batch(&text, zeo_types::config::unix_now(), &snapshots);
}

/// 批量写回的结果。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct BatchSaved {
    /// 真正写了的路径（含同 `.cue` 的兄弟音轨）。
    pub written: Vec<String>,
    /// 失败的路径。
    pub failed: Vec<String>,
    /// 对应的报错。
    pub errors: Vec<String>,
}

/// 写完之后：已请求过的封面按原尺寸重发（缓存键折了文件指纹）。
fn after_write(refreshed: &[String]) {
    if !refreshed.is_empty() {
        library_store().refresh_paths(refreshed);
        crate::covers::rerequest(refreshed);
    }
}

/// 单首写回（后台线程上调）：正在播放的普通音频先释放解码器再替换、写完重载。
pub(crate) fn save_one(path: &str, edits: &TagEdits) -> Result<(), String> {
    let current = player().state().track.path.clone();
    let is_cue = zeo_metadata::cue::is_virtual(Path::new(path));
    let is_current = current.as_deref() == Some(path);
    let (position, playing) = if is_current && !is_cue {
        player().release_current()
    } else {
        (0.0, false)
    };
    let snapshot = snapshot_before(path, edits);
    let result = write::write_tags(Path::new(path), edits);
    if result.is_ok() {
        record_history(
            "编辑元数据",
            &edits_summary([edits]),
            snapshot.into_iter().collect(),
        );
        after_write(&expand_refresh_paths(&[path.to_owned()]));
    }
    if is_current && !is_cue {
        player().reload_current(position, playing);
    }
    result
}

/// 批量写回（后台线程上调）：同一 `.cue` 合并一次原子写，混选时过滤 CUE 不支持的字段。
pub(crate) fn save_batch(items: Vec<(String, TagEdits)>, label: &str) -> BatchSaved {
    let current = player().state().track.path.clone();
    let released = current
        .as_ref()
        .filter(|cur| !zeo_metadata::cue::is_virtual(Path::new(cur)))
        .is_some_and(|cur| items.iter().any(|(p, _)| p == cur))
        .then(|| player().release_current());
    let mut ok_paths = Vec::new();
    let mut errors: Vec<(String, String)> = Vec::new();
    let mut snapshots = Vec::new();
    let mut summarized = Vec::new();
    type CueEntry = (String, u32, TagEdits);
    let mut cue_groups: BTreeMap<PathBuf, Vec<CueEntry>> = BTreeMap::new();
    for (path, mut edits) in items {
        if let Err(error) = write::resolve_redecode(Path::new(&path), &mut edits) {
            errors.push((path, error));
            continue;
        }
        if let Some((cue_path, track_no)) = zeo_metadata::cue::split(Path::new(&path)) {
            let filtered = edits.filter_for_cue();
            if filtered.is_empty() {
                continue;
            }
            let key = std::fs::canonicalize(&cue_path).unwrap_or(cue_path);
            cue_groups
                .entry(key)
                .or_default()
                .push((path, track_no, filtered));
            continue;
        }
        if edits.is_empty() {
            continue;
        }
        let snapshot = snapshot_before(&path, &edits);
        summarized.push(TagEdits {
            fields: edits.fields.clone(),
            cover: edits.cover.as_ref().map(|_| CoverEdit::Remove),
            ..Default::default()
        });
        match write::write_tags(Path::new(&path), &edits) {
            Ok(()) => {
                snapshots.extend(snapshot);
                ok_paths.push(path);
            }
            Err(error) => errors.push((path, error)),
        }
    }
    for (cue_path, entries) in cue_groups {
        let group_snaps: Vec<_> = entries
            .iter()
            .filter_map(|(path, _, edits)| snapshot_before(path, edits))
            .collect();
        let args: Vec<(u32, &TagEdits)> = entries.iter().map(|(_, n, e)| (*n, e)).collect();
        match write::write_cue_batch(&cue_path, &args) {
            Ok(()) => {
                for (path, _, edits) in entries {
                    summarized.push(TagEdits {
                        fields: edits.fields,
                        cover_file: edits.cover_file.as_ref().map(|_| CoverEdit::Remove),
                        ..Default::default()
                    });
                    ok_paths.push(path);
                }
                snapshots.extend(group_snaps);
            }
            Err(error) => {
                for (path, _, _) in entries {
                    errors.push((path, error.clone()));
                }
            }
        }
    }
    record_history(label, &edits_summary(&summarized), snapshots);
    if let Some((position, playing)) = released {
        player().reload_current(position, playing);
    }
    let refreshed = expand_refresh_paths(&ok_paths);
    after_write(&refreshed);
    BatchSaved {
        written: refreshed,
        failed: errors.iter().map(|(p, _)| p.clone()).collect(),
        errors: errors.into_iter().map(|(_, e)| e).collect(),
    }
}

/// 写回流派时用的连接符：设置里第一个分隔符（`;` / `,` 后补空格）。
fn tag_joiner(separators: &[String]) -> String {
    match separators.first().map(String::as_str) {
        None | Some(";") => "; ".to_owned(),
        Some(",") => ", ".to_owned(),
        Some(sep) => sep.to_owned(),
    }
}

/// 给一首的标签列表加上 / 去掉 `tag`（不分大小写）；没变时 `None`。
fn toggle_tag(current: &[String], tag: &str, on: bool) -> Option<Vec<String>> {
    let key = tag.to_lowercase();
    let has = current.iter().any(|g| g.to_lowercase() == key);
    match (on, has) {
        (true, false) => {
            let mut next = current.to_vec();
            next.push(tag.to_owned());
            Some(next)
        }
        (false, true) => Some(
            current
                .iter()
                .filter(|g| g.to_lowercase() != key)
                .cloned()
                .collect(),
        ),
        _ => None,
    }
}

// --- 读 -------------------------------------------------------------------------

/// 一首的完整字段（单选面板）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct FullRow {
    /// 字段 id（`"Title"` …）与值，空值也列出。
    pub ids: Vec<String>,
    /// 与 `ids` 对齐的值。
    pub values: Vec<String>,
    /// 读取来源的标签类型（无标签为 `null`）。
    pub tag_type: Option<String>,
    /// 入库时间（Unix 秒）。
    pub added_at: Option<f64>,
}

/// 历史批次。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HistoryBatch {
    /// 批次 id。
    pub id: f64,
    /// 时间（Unix 秒）。
    pub created_at: f64,
    /// 摘要（「编辑元数据：标题、艺术家」）。
    pub summary: String,
    /// 每首的旧值。
    pub snapshots: Vec<HistorySnapshot>,
}

/// 一首在某批次写回前的旧值。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct HistorySnapshot {
    /// 文件路径。
    pub path: String,
    /// 动过的字段 id。
    pub fields: Vec<String>,
    /// 与 `fields` 对齐的旧值。
    pub values: Vec<String>,
    /// 动过封面。
    pub cover_touched: bool,
    /// 写回前有封面。
    pub had_cover: bool,
}

/// 标签读写、历史与还原。
#[module]
pub struct Tags;

#[module]
impl Tags {
    /// 一首的完整字段（文件里读，后台）。
    pub async fn read_row(path: String) -> FullRow {
        blocking(move || {
            let (fields, tag_type) = write::read_row(Path::new(&path)).unwrap_or_default();
            let added = zeo_db::added_at(&path);
            let mut out = FullRow {
                tag_type: tag_type.map(str::to_owned),
                added_at: added.map(|a| a as f64),
                ..Default::default()
            };
            for f in TagField::ALL {
                out.ids.push(f.id());
                out.values.push(fields.get(&f).cloned().unwrap_or_default());
            }
            out
        })
        .await
        .unwrap_or_default()
    }

    /// 字段值是否合法（年份、号码 > 0、评分 1–5、增益 / 峰值格式；空 = 清除，合法）。
    pub fn valid(id: String, value: String) -> bool {
        let Some(f) = TagField::from_id(&id) else {
            return true;
        };
        let v = value.trim();
        if v.is_empty() {
            return true;
        }
        match f {
            TagField::Year => v.parse::<u16>().is_ok(),
            TagField::Track | TagField::TrackTotal | TagField::Disc | TagField::DiscTotal => {
                v.parse::<u32>().is_ok_and(|n| n > 0)
            }
            TagField::Rating => matches!(v.parse::<u8>(), Ok(1..=5)),
            TagField::TrackGain | TagField::AlbumGain => zeo_metadata::parse_gain(v).is_some(),
            TagField::TrackPeak | TagField::AlbumPeak => zeo_metadata::parse_peak(v).is_some(),
            _ => true,
        }
    }

    /// CUE 分轨能改这个字段（`.cue` 写回限于 `field_scope`）。
    pub fn cue_editable(id: String) -> bool {
        TagField::from_id(&id).is_some_and(zeo_metadata::cue::is_field_editable)
    }

    /// 是 CUE 虚拟曲目（`<cue>#<轨号>`）。
    pub fn is_cue(path: String) -> bool {
        zeo_metadata::cue::is_virtual(Path::new(&path))
    }

    /// 写回一首（`edits` 见模块说明；后台）。失败时返回报错。
    pub async fn save(path: String, edits: String) -> Result<(), String> {
        let edits = edits_of(&edits)?;
        blocking(move || save_one(&path, &edits))
            .await
            .map_err(|e| e.to_string())?
    }

    /// 批量写回（`items` 是 `[路径, 改动]` 的 JSON 数组；`label` 进历史摘要；后台）。
    pub async fn save_batch(items: String, label: String) -> Result<BatchSaved, String> {
        let raw: Vec<(String, serde_json::Value)> =
            serde_json::from_str(&items).map_err(|e| e.to_string())?;
        let mut parsed = Vec::with_capacity(raw.len());
        for (path, v) in raw {
            parsed.push((path, edits_of(&v.to_string())?));
        }
        blocking(move || save_batch(parsed, &label))
            .await
            .map_err(|e| e.to_string())
    }

    /// 给这些曲目打上（`on`）或去掉标签：按拆好的流派列表增删后整体写回（进历史）。
    pub async fn set_tag(paths: Vec<String>, tag: String, on: bool) -> BatchSaved {
        let tag = tag.trim().to_owned();
        if tag.is_empty() || paths.is_empty() {
            return BatchSaved::default();
        }
        let joiner = tag_joiner(&library_store().config().genre_separators);
        let ix = crate::library::index();
        let items: Vec<(String, TagEdits)> = paths
            .iter()
            .filter_map(|p| {
                let t = ix.get(p)?;
                let next = toggle_tag(&t.genres, &tag, on)?;
                let edit = if next.is_empty() {
                    Edit::Clear
                } else {
                    Edit::Set(next.join(&joiner))
                };
                Some((
                    p.clone(),
                    TagEdits {
                        fields: vec![(TagField::Genre, edit)],
                        ..Default::default()
                    },
                ))
            })
            .collect();
        if items.is_empty() {
            return BatchSaved::default();
        }
        let label = if on {
            zeo_types::prefs::tr("添加标签", "Add genre")
        } else {
            zeo_types::prefs::tr("移除标签", "Remove genre")
        };
        blocking(move || save_batch(items, label))
            .await
            .unwrap_or_default()
    }

    /// 最近的标签写回批次及逐曲旧值明细（新的在前；后台读库）。
    pub async fn history() -> Vec<HistoryBatch> {
        blocking(zeo_db::tag_batch_details)
            .await
            .unwrap_or_default()
            .into_iter()
            .map(|b| HistoryBatch {
                id: b.id as f64,
                created_at: b.created_at as f64,
                summary: b.summary,
                snapshots: b
                    .snapshots
                    .into_iter()
                    .map(|s| HistorySnapshot {
                        path: s.path,
                        fields: s.fields.iter().map(|(f, _)| f.clone()).collect(),
                        values: s.fields.into_iter().map(|(_, v)| v).collect(),
                        cover_touched: s.cover_touched,
                        had_cover: s.had_cover,
                    })
                    .collect(),
            })
            .collect()
    }

    /// 字段 id 的中文名。
    pub fn field_label(id: String) -> String {
        TagField::from_id(&id)
            .map(|f| f.label().to_owned())
            .unwrap_or(id)
    }

    /// 把历史批次里属于 `only` 的文件还原成写回前的样子（还原本身也记成新批次）。
    pub async fn restore(batch: f64, only: Vec<String>) -> BatchSaved {
        let only: HashSet<String> = only.into_iter().collect();
        if only.is_empty() {
            return BatchSaved::default();
        }
        blocking(move || {
            let items: Vec<(String, TagEdits)> = zeo_db::tag_snapshots(batch as i64, &only)
                .into_iter()
                .map(|snap| {
                    let fields = snap
                        .fields
                        .into_iter()
                        .filter_map(|(id, old)| {
                            let field = TagField::from_id(&id)?;
                            let edit = if old.trim().is_empty() {
                                Edit::Clear
                            } else {
                                Edit::Set(old)
                            };
                            Some((field, edit))
                        })
                        .collect();
                    let cover = snap.cover.map(|old| match old {
                        Some((data, mime)) => CoverEdit::Replace { data, mime },
                        None => CoverEdit::Remove,
                    });
                    (
                        snap.path,
                        TagEdits {
                            fields,
                            cover,
                            ..TagEdits::default()
                        },
                    )
                })
                .collect();
            if items.is_empty() {
                BatchSaved::default()
            } else {
                save_batch(items, zeo_types::prefs::tr("还原", "Restore"))
            }
        })
        .await
        .unwrap_or_default()
    }

    /// 当前曲目的元数据缓存条目（写回后重读用）。
    pub fn refresh_meta(path: String) {
        let _ = MetaCache::global().get(Path::new(&path));
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn v(list: &[&str]) -> Vec<String> {
        list.iter().map(|s| (*s).to_owned()).collect()
    }

    #[test]
    fn toggle_adds_and_removes_case_insensitively() {
        let cur = v(&["Rock", "Indie"]);
        assert_eq!(
            toggle_tag(&cur, "Pop", true),
            Some(v(&["Rock", "Indie", "Pop"]))
        );
        assert_eq!(toggle_tag(&cur, "rock", true), None);
        assert_eq!(toggle_tag(&cur, "ROCK", false), Some(v(&["Indie"])));
        assert_eq!(toggle_tag(&cur, "Pop", false), None);
        assert_eq!(toggle_tag(&[], "Pop", true), Some(v(&["Pop"])));
    }

    #[test]
    fn joiner_follows_first_separator() {
        assert_eq!(tag_joiner(&[]), "; ");
        assert_eq!(tag_joiner(&v(&[";", "/"])), "; ");
        assert_eq!(tag_joiner(&v(&[",", ";"])), ", ");
        assert_eq!(tag_joiner(&v(&["/"])), "/");
    }

    #[test]
    fn edits_parse_from_json() {
        let e = edits_of(r#"{"fields":[["Title",{"set":"A"}],["Artist","clear"],["Nope","keep"]],"cover":{"kind":"remove"}}"#).unwrap();
        assert_eq!(
            e.fields,
            vec![
                (TagField::Title, Edit::Set("A".into())),
                (TagField::Artist, Edit::Clear)
            ]
        );
        assert_eq!(e.cover, Some(CoverEdit::Remove));
    }
}
