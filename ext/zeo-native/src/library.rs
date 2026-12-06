//! 曲库面向 TSX 的接口：配置（读 / 逐键写）、扫描进度与监视状态、根目录、
//! 曲目查询。全库计算都在这里做，TSX 只拿 id 与可见行。

use std::collections::HashMap;
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Duration;

use nsh_core::element::create_root;
use nsh_core::platform::Appearance as NshAppearance;
use nsh_core::prelude::*;
use serde::de::DeserializeOwned;
use zeo_library::config::library_store;
use zeo_types::config::{LibraryConfig, TrackEntry};

use crate::ids;

fn player() -> &'static zeo_engine::Player {
    zeo_engine::Player::global()
}

// --- 镜像信号 -----------------------------------------------------------------

/// 扫描进度。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ScanProgressJs {
    /// 正在扫描。
    pub scanning: bool,
    /// 已处理数。
    pub done: f64,
    /// 总数（遍历目录阶段为 0）。
    pub total: f64,
    /// 正在读取的文件名。
    pub current: String,
}

/// 文件夹监视器状态。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct WatchStatusJs {
    /// 正在监视的根目录数。
    pub roots: f64,
    /// 上一次自动扫描的时间（Unix 秒）。
    pub last_rescan: Option<f64>,
    /// 上一次自动扫描前检测到的变化数。
    pub last_changes: f64,
    /// 监视失败的原因。
    pub error: Option<String>,
}

fn progress_js() -> ScanProgressJs {
    let p = library_store().progress();
    ScanProgressJs {
        scanning: p.scanning,
        done: p.done as f64,
        total: p.total as f64,
        current: p.current,
    }
}

fn watch_js() -> WatchStatusJs {
    let w = zeo_library::provider::local::watcher::status();
    WatchStatusJs {
        roots: w.roots as f64,
        last_rescan: w.last_rescan.map(|t| t as f64),
        last_changes: w.last_changes as f64,
        error: w.error,
    }
}

fn config_json(config: &LibraryConfig) -> String {
    serde_json::to_string(config).unwrap_or_default()
}

#[derive(Clone, Copy)]
struct Signals {
    config: Signal<String>,
    progress: Signal<ScanProgressJs>,
    watcher: Signal<WatchStatusJs>,
    version: Signal<f64>,
}

#[derive(Clone, Copy, Default)]
struct Slot(Option<Signals>);

fn signals() -> Signals {
    let slot = global::<Slot>();
    if let Some(s) = slot.with_untracked(|s| s.0) {
        return s;
    }
    let lib = library_store();
    let (_owner, s) = create_root(|| {
        let s = Signals {
            config: signal(config_json(&lib.config())),
            progress: signal(progress_js()),
            watcher: signal(watch_js()),
            version: signal(0.0),
        };
        let mut last_config = lib.config();
        let mut last_tracks = lib.tracks();
        let mut last_dirs = lib.dirs();
        spawn(async move {
            loop {
                timer(Duration::from_millis(120)).await;
                let lib = library_store();
                let config = lib.config();
                if !Arc::ptr_eq(&config, &last_config) {
                    s.config.set(config_json(&config));
                    last_config = config;
                }
                s.progress.set(progress_js());
                s.watcher.set(watch_js());
                let (tracks, dirs) = (lib.tracks(), lib.dirs());
                if !Arc::ptr_eq(&tracks, &last_tracks) || !Arc::ptr_eq(&dirs, &last_dirs) {
                    last_tracks = tracks;
                    last_dirs = dirs;
                    s.version.update(|v| *v += 1.0);
                }
            }
        });
        s
    });
    slot.set(Slot(Some(s)));
    s
}

/// 界面先看到新值：克隆内存配置、应用修改、立即写进镜像信号（落盘与
/// `LibraryStore` 的正式换新由调用方在后台做，下轮轮询收进来的是同样的值）。
fn optimistic(f: impl FnOnce(&mut LibraryConfig)) {
    let mut config = (*library_store().config()).clone();
    f(&mut config);
    if let Some(s) = global::<Slot>().with_untracked(|s| s.0) {
        s.config.set(config_json(&config));
    }
}

/// 后台线程跑持久化（`LibraryStore` 的 setter 会写盘）。
fn later(f: impl FnOnce() + Send + 'static) {
    std::thread::spawn(f);
}

/// 改完过滤阈值重新扫描；进行中的扫描先等它结束，不然用的是旧阈值。
fn rescan_when_idle() {
    while library_store().is_scanning() {
        std::thread::sleep(Duration::from_millis(200));
    }
    library_store().scan();
}

fn parse<T: DeserializeOwned>(key: &str, value: &str) -> Result<T, String> {
    serde_json::from_str(value).map_err(|e| format!("{key}: {e}"))
}

/// `keybind` / `global_keybind` 的值：动作 id 与键位（`null` 回默认 / 解绑）。
#[derive(serde::Deserialize)]
struct KeybindValue {
    action: String,
    key: Option<String>,
}

pub(crate) fn appearance_of(mode: zeo_types::config::Appearance) -> NshAppearance {
    match mode {
        zeo_types::config::Appearance::System => NshAppearance::System,
        zeo_types::config::Appearance::Light => NshAppearance::Light,
        zeo_types::config::Appearance::Dark => NshAppearance::Dark,
    }
}

// --- 曲目行 -------------------------------------------------------------------

/// 列表里一行曲目（只在可见窗口里取）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TrackRow {
    /// 曲目 id（路径驻留表）。
    pub id: u32,
    /// 文件路径（CUE 分轨是 `<cue>#<轨号>`）。
    pub path: String,
    /// 文件名。
    pub file_name: String,
    /// 显示标题（无标题回落文件名主干）。
    pub title: String,
    /// 显示艺术家（无艺术家回落 "Unknown Artist"）。
    pub artist: String,
    /// 显示专辑（无专辑回落 "Unknown Album"）。
    pub album: String,
    /// 专辑艺术家（标签缺省回退曲目艺术家）。
    pub album_artist: String,
    /// 按艺术家分隔符拆好的艺术家。
    pub artists: Vec<String>,
    /// 按流派分隔符拆好的流派（标签）。
    pub genres: Vec<String>,
    /// 时长（秒）。
    pub duration: f64,
    /// 曲目号。
    pub track: Option<u32>,
    /// 总曲目数。
    pub track_total: Option<u32>,
    /// 碟号。
    pub disk: Option<u32>,
    /// 年份。
    pub year: Option<u32>,
    /// 文件大小（字节）。
    pub size_bytes: f64,
    /// 修改时间（Unix 秒）。
    pub modified: f64,
    /// 文件指纹（内容一变就变）。
    pub stamp: f64,
    /// 有内嵌封面。
    pub has_art: bool,
    /// 音质小标签（`"Hi-Res"` / `"SQ"` / `"HQ"`）。
    pub quality: Option<String>,
    /// 编码。
    pub codec: Option<String>,
    /// 采样率（Hz）。
    pub sample_rate: Option<u32>,
    /// 位深。
    pub bit_depth: Option<u32>,
    /// 码率（kbps）。
    pub bit_rate: Option<u32>,
    /// 声道数。
    pub channels: Option<u32>,
    /// CUE 分轨（只读）。
    pub is_cue: bool,
}

pub(crate) fn row_of(t: &TrackEntry) -> TrackRow {
    TrackRow {
        id: ids::id_of(&t.path),
        path: t.path.clone(),
        file_name: t.file_name.clone(),
        title: t.display_title().to_owned(),
        artist: t.display_artist().to_owned(),
        album: t.display_album().to_owned(),
        album_artist: t.album_artist.clone(),
        artists: t.artists.clone(),
        genres: t.genres.clone(),
        duration: t.duration,
        track: t.track,
        track_total: t.track_total,
        disk: t.disk,
        year: t.year,
        size_bytes: t.size_bytes as f64,
        modified: t.modified as f64,
        stamp: t.stamp as f64,
        has_art: t.has_art,
        quality: t.quality_tag().map(str::to_owned),
        codec: t.codec.clone(),
        sample_rate: t.sample_rate,
        bit_depth: t.bit_depth,
        bit_rate: t.bit_rate,
        channels: t.channels,
        is_cue: zeo_metadata::cue::is_virtual(std::path::Path::new(&t.path)),
    }
}

/// 当前曲库快照与路径 → 下标表（按快照 `Arc` 指针缓存，换快照才重建）。
pub(crate) struct Index {
    pub tracks: Arc<Vec<TrackEntry>>,
    pub by_path: HashMap<String, usize>,
}

pub(crate) fn index() -> Arc<Index> {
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

// --- 模块 ---------------------------------------------------------------------

/// 曲库：配置、扫描、根目录与曲目查询。
#[module]
pub struct Library;

#[module]
impl Library {
    /// 曲库配置（`library.json` 的形态，JSON 字符串；120 ms 轮询，写入后立即刷新）。
    pub fn config(_cx: &mut ModuleCx) -> Signal<String> {
        signals().config
    }

    /// 曲库配置的当前值（同步读；之后的变化看 `config()`）。
    pub fn config_now() -> String {
        config_json(&library_store().config())
    }

    /// 扫描进度的当前值（同步读）。
    pub fn progress_now() -> ScanProgressJs {
        progress_js()
    }

    /// 监视器状态的当前值（同步读）。
    pub fn watcher_now() -> WatchStatusJs {
        watch_js()
    }

    /// 扫描进度。
    pub fn progress(_cx: &mut ModuleCx) -> Signal<ScanProgressJs> {
        signals().progress
    }

    /// 文件夹监视器的运行状态。
    pub fn watcher(_cx: &mut ModuleCx) -> Signal<WatchStatusJs> {
        signals().watcher
    }

    /// 曲库版本：曲目或目录快照换新时 +1（据此重新查询）。
    pub fn version(_cx: &mut ModuleCx) -> Signal<f64> {
        signals().version
    }

    /// 改一项配置并保存，带上它的即时副作用（播放器、窗口、重扫）。`key` 是
    /// `library.json` 的字段名，`value` 是它的 JSON 值：`font`、`fade_ms`
    /// （≤ 5000）、`lyrics_align`、`appearance`、`theme_color`、`sidebar_section`、
    /// `min_duration_secs` / `min_size_kb`（保存后重扫）、`genre_separators`、
    /// `artist_separators`、`watch`、`prefer_local_lyrics`、
    /// `global_lyrics_offset_ms`（±30000）、`lyrics_timestamps`、`lyrics_blur`、
    /// `waveform_progress`、`prefer_local_covers`（已显示的封面重新生成）、
    /// `show_covers`、`delete_permanently`、`pause_on_device_change`、
    /// `auto_check_updates`、`update_mirror`、`proxy`、`stats` （`[percent, secs]`）、
    /// `replaygain`、`eq`（防抖落盘）、`close_action`、`remember_frame`、
    /// `window_placement`（只改内存，防抖落盘）、`welcome_done`、
    /// `metadata_columns`、`match_prefs`、`ffmpeg_path`、`loop_mode`、
    /// `keybind` / `global_keybind`（`{ action, key }`，`key` 为 `null` 回默认 /
    /// 解绑）、`reset_keybinds`（值忽略）。
    pub fn set(key: String, value: String, cx: &mut ModuleCx) -> Result<(), String> {
        let lib = library_store;
        match key.as_str() {
            "font" => {
                let font: Option<String> = parse(&key, &value)?;
                optimistic(|c| c.font.clone_from(&font));
                later(move || lib().set_font(font));
            }
            "fade_ms" => {
                let ms: u32 = parse::<u32>(&key, &value)?.min(5000);
                optimistic(|c| c.fade_ms = ms);
                player().set_fade_ms(ms);
                later(move || lib().set_fade_ms(ms));
            }
            "lyrics_align" => {
                let v = parse(&key, &value)?;
                optimistic(|c| c.lyrics_align = v);
                later(move || lib().set_lyrics_align(v));
            }
            "appearance" => {
                let v: zeo_types::config::Appearance = parse(&key, &value)?;
                optimistic(|c| c.appearance = v);
                cx.set_color_scheme(appearance_of(v));
                later(move || lib().set_appearance(v));
            }
            "language" => {
                let v: zeo_types::config::Language = parse(&key, &value)?;
                optimistic(|c| c.language = v);
                later(move || lib().set_language(v));
            }
            "theme_color" => {
                let v = parse(&key, &value)?;
                optimistic(|c| c.theme_color = v);
                later(move || lib().set_theme_color(v));
            }
            "sidebar_section" => {
                let v = parse(&key, &value)?;
                if lib().config().sidebar_section != v {
                    optimistic(|c| c.sidebar_section = v);
                    later(move || lib().set_sidebar_section(v));
                }
            }
            "min_duration_secs" => {
                let v: u32 = parse(&key, &value)?;
                optimistic(|c| c.min_duration_secs = v);
                later(move || {
                    lib().set_min_duration_secs(v);
                    rescan_when_idle();
                });
            }
            "min_size_kb" => {
                let v: u32 = parse(&key, &value)?;
                optimistic(|c| c.min_size_kb = v);
                later(move || {
                    lib().set_min_size_kb(v);
                    rescan_when_idle();
                });
            }
            "genre_separators" => {
                let v: Vec<String> = parse(&key, &value)?;
                optimistic(|c| c.genre_separators.clone_from(&v));
                later(move || {
                    lib().set_separators(&v);
                });
            }
            "artist_separators" => {
                let v: Vec<String> = parse(&key, &value)?;
                optimistic(|c| c.artist_separators.clone_from(&v));
                later(move || {
                    lib().set_artist_separators(&v);
                });
            }
            "watch" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.watch = v);
                later(move || lib().set_watch(v));
            }
            "prefer_local_lyrics" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.prefer_local_lyrics = v);
                later(move || lib().set_prefer_local_lyrics(v));
            }
            "global_lyrics_offset_ms" => {
                let v: i64 = parse::<i64>(&key, &value)?.clamp(-30000, 30000);
                optimistic(|c| c.global_lyrics_offset_ms = v);
                later(move || lib().set_global_lyrics_offset_ms(v));
            }
            "lyrics_timestamps" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.lyrics_timestamps = v);
                later(move || lib().set_lyrics_timestamps(v));
            }
            "lyrics_blur" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.lyrics_blur = v);
                later(move || lib().set_lyrics_blur(v));
            }
            "waveform_progress" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.waveform_progress = v);
                later(move || lib().set_waveform_progress(v));
            }
            "prefer_local_covers" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.prefer_local_covers = v);
                later(move || {
                    // 先写配置再请求：缓存键按新开关算，已显示的封面拿到新来源的图。
                    lib().set_prefer_local_covers(v);
                    crate::covers::rerequest_known();
                });
            }
            "show_covers" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.show_covers = v);
                later(move || lib().set_show_covers(v));
            }
            "delete_permanently" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.delete_permanently = v);
                later(move || lib().set_delete_permanently(v));
            }
            "pause_on_device_change" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.pause_on_device_change = v);
                player().set_pause_on_device_change(v);
                later(move || lib().set_pause_on_device_change(v));
            }
            "auto_check_updates" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.auto_check_updates = v);
                later(move || lib().set_auto_check_updates(v));
            }
            "update_mirror" => {
                let v: Option<String> = parse(&key, &value)?;
                let v = v
                    .as_deref()
                    .and_then(zeo_types::net::normalize_update_mirror);
                optimistic(|c| c.update_mirror.clone_from(&v));
                later(move || lib().set_update_mirror(v));
            }
            "proxy" => {
                let v: zeo_types::config::ProxyConfig = parse(&key, &value)?;
                let v = v.normalized();
                optimistic(|c| c.proxy = v.clone());
                later(move || lib().set_proxy(v));
            }
            "stats" => {
                let [percent, secs]: [u32; 2] = parse(&key, &value)?;
                let (percent, secs) = (percent.min(100), secs.min(3600));
                optimistic(|c| {
                    c.stats_min_percent = percent;
                    c.stats_min_secs = secs;
                });
                player().set_stats_thresholds(percent, secs);
                later(move || lib().set_stats_thresholds(percent, secs));
            }
            "replaygain" => {
                let v: zeo_types::audio::ReplayGainConfig = parse(&key, &value)?;
                optimistic(|c| c.replaygain = v);
                player().set_replaygain(v);
                later(move || lib().set_replaygain(v));
            }
            "eq" => {
                let v: zeo_types::audio::EqConfig = parse(&key, &value)?;
                optimistic(|c| c.eq = v);
                player().set_eq(v);
                // 内存快照立即更新；落盘交给常驻保存线程防抖（拖推子一秒上百次）。
                lib().set_eq(v);
                lib().save_soon();
            }
            "close_action" => {
                let v = parse(&key, &value)?;
                optimistic(|c| c.close_action = v);
                later(move || lib().set_close_action(v));
            }
            "remember_frame" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.remember_frame = v);
                later(move || lib().set_remember_frame(v));
            }
            "window_placement" => {
                let v: nsh_core::desktop::WindowPlacement = parse(&key, &value)?;
                // 拖动 / 缩放窗口时每帧都报：只改内存，落盘交给常驻保存线程防抖。
                if lib().remember_frame() && lib().set_window_placement_mem(v) {
                    lib().save_soon();
                }
            }
            "welcome_done" => {
                let v: bool = parse(&key, &value)?;
                optimistic(|c| c.welcome_done = v);
                later(move || lib().set_welcome_done(v));
            }
            "metadata_columns" => {
                let v: std::collections::BTreeSet<String> = parse(&key, &value)?;
                optimistic(|c| c.metadata_columns = Some(v.clone()));
                later(move || lib().set_metadata_columns(v));
            }
            "match_prefs" => {
                let v: zeo_types::config::MatchPrefs = parse(&key, &value)?;
                optimistic(|c| c.match_prefs = v.clone());
                later(move || lib().set_match_prefs(v));
            }
            "ffmpeg_path" => {
                let v: Option<String> = parse(&key, &value)?;
                let v = v.map(|p| p.trim().to_owned()).filter(|p| !p.is_empty());
                optimistic(|c| c.ffmpeg_path.clone_from(&v));
                later(move || lib().set_ffmpeg_path(v));
            }
            "loop_mode" => {
                let v: String = parse(&key, &value)?;
                let mode = crate::player::loop_mode_of(&v);
                player().set_loop_mode(mode);
                later(move || lib().set_loop_mode(mode));
            }
            "keybind" => {
                let v: KeybindValue = parse(&key, &value)?;
                lib().set_keybind(&v.action, v.key.as_deref());
                refresh_now();
            }
            "global_keybind" => {
                let v: KeybindValue = parse(&key, &value)?;
                lib().set_global_keybind(&v.action, v.key.as_deref().filter(|k| !k.is_empty()));
                refresh_now();
            }
            "reset_keybinds" => {
                lib().reset_keybinds();
                lib().reset_global_keybinds();
                refresh_now();
            }
            _ => return Err(format!("unknown config key: {key}")),
        }
        Ok(())
    }

    /// 扫描所有根目录（后台线程；扫描中再调不做事）。
    pub fn scan() {
        if library_store().is_scanning() {
            return;
        }
        std::thread::spawn(|| {
            library_store().scan();
        });
    }

    /// 重建曲库：清掉标签与封面缓存后重新读取（后台线程）；已显示的封面重建后
    /// 重新生成。
    pub fn rebuild() {
        if library_store().is_scanning() {
            return;
        }
        std::thread::spawn(|| {
            library_store().rebuild();
            crate::covers::rerequest_known();
        });
    }

    /// 艺术家分隔符的默认值。
    pub fn default_artist_separators() -> Vec<String> {
        zeo_types::config::DEFAULT_ARTIST_SEPARATORS
            .iter()
            .map(|s| (*s).to_owned())
            .collect()
    }

    /// 标签（流派）分隔符的默认值。
    pub fn default_genre_separators() -> Vec<String> {
        zeo_types::config::DEFAULT_SEPARATORS
            .iter()
            .map(|s| (*s).to_owned())
            .collect()
    }

    /// 根目录列表。
    pub fn roots() -> Vec<String> {
        library_store().roots()
    }

    /// 添加根目录（返回新的根目录列表）；不扫描。
    pub fn add_root(path: String) -> Result<Vec<String>, String> {
        let roots = library_store().add_root(&path)?;
        refresh_now();
        Ok(roots)
    }

    /// 移除根目录（返回新的根目录列表）。
    pub fn remove_root(path: String) -> Vec<String> {
        let roots = library_store().remove_root(&path);
        refresh_now();
        roots
    }

    /// 弹出系统文件夹选择器；选中的文件夹加入曲库并扫描。返回结果说明（取消时为 `null`）。
    pub async fn pick_folders() -> Option<String> {
        #[cfg(any(target_os = "macos", target_os = "windows"))]
        {
            let picked = blocking(|| {
                let start = dirs::audio_dir()
                    .or_else(dirs::home_dir)
                    .unwrap_or_default();
                rfd::FileDialog::new()
                    .set_title(zeo_types::prefs::tr("添加音乐文件夹", "Add Music Folders"))
                    .set_directory(start)
                    .pick_folders()
            })
            .await
            .ok()
            .flatten()?;
            let lib = library_store();
            let mut added = Vec::new();
            let mut errors = Vec::new();
            for path in picked {
                match lib.add_root(&path.to_string_lossy()) {
                    Ok(_) => added.push(path.to_string_lossy().into_owned()),
                    Err(error) => errors.push(error),
                }
            }
            if !added.is_empty() {
                Self::scan();
            }
            let mut lines: Vec<String> = added
                .iter()
                .map(|p| {
                    if zeo_types::prefs::is_zh() {
                        format!("已添加 {p}")
                    } else {
                        format!("Added {p}")
                    }
                })
                .collect();
            lines.extend(errors);
            Some(lines.join("\n"))
        }
        #[cfg(not(any(target_os = "macos", target_os = "windows")))]
        {
            Some(
                zeo_types::prefs::tr(
                    "此平台暂不支持文件夹选择器，请把文件夹拖进来",
                    "Folder picker is not supported on this platform; please drag folders here",
                )
                .to_owned(),
            )
        }
    }

    /// 一行曲目（不在曲库里时为 `null`）。
    pub fn row(id: u32) -> Option<TrackRow> {
        let path = ids::path_of(id)?;
        index().get(&path).map(row_of)
    }

    /// 一批曲目行（不在曲库里的 id 跳过）。
    pub fn rows(ids: Vec<u32>) -> Vec<TrackRow> {
        let ix = index();
        ids.iter()
            .filter_map(|&id| ids::path_of(id))
            .filter_map(|p| ix.get(&p).map(row_of))
            .collect()
    }

    /// 路径的 id。
    pub fn ids_of(paths: Vec<String>) -> Vec<u32> {
        ids::ids_of(paths.iter().map(String::as_str))
    }

    /// id 的路径（未知 id 跳过）。
    pub fn paths_of(ids: Vec<u32>) -> Vec<String> {
        ids::paths_of(&ids)
    }

    /// 全部曲目的 id（曲库顺序）。
    pub fn all_ids() -> Vec<u32> {
        let ix = index();
        ids::ids_of(ix.tracks.iter().map(|t| t.path.as_str()))
    }

    /// 曲目数。
    pub fn count() -> u32 {
        library_store().tracks().len() as u32
    }

    /// 曲库里的全部目录。
    pub fn dirs() -> Vec<String> {
        library_store().dirs().to_vec()
    }

    /// 曲库里已有的全部标签（流派按分隔符拆开后去重，不分大小写排序）。
    pub fn known_tags() -> Vec<String> {
        let mut seen = std::collections::HashSet::new();
        let mut out: Vec<String> = index()
            .tracks
            .iter()
            .flat_map(|t| &t.genres)
            .filter(|g| seen.insert(g.to_lowercase()))
            .cloned()
            .collect();
        out.sort_by_key(|g| g.to_lowercase());
        out
    }

    /// `paths` 里每一首都已有标签 `tag`（不分大小写；空列表为假）。
    pub fn all_have_tag(paths: Vec<String>, tag: String) -> bool {
        if paths.is_empty() {
            return false;
        }
        let tag = tag.to_lowercase();
        let ix = index();
        paths.iter().all(|p| {
            ix.get(p)
                .is_some_and(|t| t.genres.iter().any(|g| g.to_lowercase() == tag))
        })
    }

    /// 按设置的艺术家分隔符拆艺术家名；拆不出时整串当一个名，空串为空列表。
    pub fn split_artists(artist: String) -> Vec<String> {
        if artist.trim().is_empty() {
            return Vec::new();
        }
        let seps = library_store().config().artist_separators.clone();
        let parts = zeo_library::config::split_artists(&artist, &seps);
        if parts.is_empty() {
            vec![artist]
        } else {
            parts
        }
    }

    /// 专辑的分组 key：`album_artist` 非空用它、否则显示艺术家，`\0` 拼上专辑名。
    pub fn album_key(id: u32) -> Option<String> {
        let path = ids::path_of(id)?;
        index().get(&path).map(album_key)
    }
}

/// 专辑的分组 key（专辑页分组与曲目行的专辑名链接共用）。
pub(crate) fn album_key(t: &TrackEntry) -> String {
    let artist = if t.album_artist.is_empty() {
        t.display_artist()
    } else {
        t.album_artist.as_str()
    };
    format!("{artist}\u{0}{}", t.display_album())
}

/// 配置在 `LibraryStore` 里已同步换新（键位、根目录这类同步 setter）：镜像立刻跟上。
fn refresh_now() {
    if let Some(s) = global::<Slot>().with_untracked(|s| s.0) {
        s.config.set(config_json(&library_store().config()));
    }
}
