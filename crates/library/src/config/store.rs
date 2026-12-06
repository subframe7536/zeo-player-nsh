use std::sync::{Arc, Condvar, Mutex, OnceLock};
use std::time::{Duration, Instant};

use super::*;

/// 高频配置改动的落盘防抖（[`LibraryStore::save_soon`]）。
pub const SAVE_DEBOUNCE: Duration = Duration::from_secs(1);

/// 常驻保存线程：`due` 是下一次该写盘的时刻（`None` = 没有排着的保存）。
struct Saver {
    due: Mutex<Option<Instant>>,
    wake: Condvar,
}

fn saver() -> &'static Saver {
    static SAVER: OnceLock<Saver> = OnceLock::new();
    static STARTED: std::sync::Once = std::sync::Once::new();
    let this = SAVER.get_or_init(|| Saver {
        due: Mutex::new(None),
        wake: Condvar::new(),
    });
    STARTED.call_once(|| {
        let _ = std::thread::Builder::new()
            .name("zeo-player-config-save".into())
            .spawn(|| {
                let saver = saver();
                let mut due = saver.due.lock().unwrap();
                loop {
                    match *due {
                        None => due = saver.wake.wait(due).unwrap(),
                        Some(at) => {
                            let now = Instant::now();
                            if now < at {
                                due = saver.wake.wait_timeout(due, at - now).unwrap().0;
                            } else {
                                *due = None;
                                drop(due);
                                library_store().save();
                                due = saver.due.lock().unwrap();
                            }
                        }
                    }
                }
            });
    });
    this
}

impl LibraryStore {
    /// 配置的共享快照（`Arc` 克隆只加引用计数；设置写入才换新）。
    pub fn config(&self) -> Arc<LibraryConfig> {
        self.config.lock().unwrap().clone()
    }

    pub fn roots(&self) -> Vec<String> {
        self.config().roots.clone()
    }

    /// 克隆当前配置、用 `f` 改、写盘并换新 `Arc`（返回新快照）。
    pub(crate) fn update_config(&self, f: impl FnOnce(&mut LibraryConfig)) -> Arc<LibraryConfig> {
        let mut guard = self.config.lock().unwrap();
        let mut config = (**guard).clone();
        f(&mut config);
        self.save_config(&config);
        let config = Arc::new(config);
        *guard = config.clone();
        config
    }

    pub(crate) fn save_config(&self, config: &LibraryConfig) {
        if let Ok(bytes) = serde_json::to_vec_pretty(config) {
            let path = config_path(&self.dir);
            let tmp = path.with_extension("json.tmp");
            if std::fs::write(&tmp, &bytes).is_ok() {
                let _ = std::fs::rename(&tmp, &path);
            }
        }
    }

    /// 新增音乐根目录（必须存在且为目录）；返回新的根列表。
    pub fn add_root(&self, path: &str) -> Result<Vec<String>, String> {
        // dunce：Windows 上不返回 `\\?\C:\…` 这种逐字路径，和扫描出的曲目路径一致。
        let canonical = dunce::canonicalize(path).map_err(|e| {
            if zeo_types::prefs::is_zh() {
                format!("无法访问 {path}: {e}")
            } else {
                format!("Cannot access {path}: {e}")
            }
        })?;
        if !canonical.is_dir() {
            return Err(if zeo_types::prefs::is_zh() {
                format!("{path} 不是目录")
            } else {
                format!("{path} is not a directory")
            });
        }
        let as_string = canonical.to_string_lossy().into_owned();
        let config = self.update_config(|c| {
            if !c.roots.iter().any(|r| r == &as_string) {
                c.roots.push(as_string.clone());
            }
        });
        crate::provider::local::watcher::sync();
        Ok(config.roots.clone())
    }

    /// 移除音乐根目录。
    pub fn remove_root(&self, path: &str) -> Vec<String> {
        let config = self.update_config(|c| c.roots.retain(|r| r != path));
        crate::provider::local::watcher::sync();
        config.roots.clone()
    }

    /// 设置界面字体（`None`：系统字体），保存。
    pub fn set_font(&self, font: Option<String>) {
        self.update_config(|c| c.font = font.filter(|f| !f.trim().is_empty()));
    }

    pub fn fade_ms(&self) -> u32 {
        self.config().fade_ms
    }

    pub fn set_fade_ms(&self, ms: u32) {
        self.update_config(|c| c.fade_ms = ms);
    }

    pub fn set_lyrics_align(&self, align: LyricsAlign) {
        self.update_config(|c| c.lyrics_align = align);
    }

    pub fn appearance(&self) -> Appearance {
        self.config().appearance
    }

    /// 设置界面外观（保存）。
    pub fn set_appearance(&self, appearance: Appearance) {
        self.update_config(|c| c.appearance = appearance);
    }

    /// 设置界面语言（保存）。
    pub fn set_language(&self, language: Language) {
        self.update_config(|c| c.language = language);
    }

    /// 设置侧栏下半部显示的视图（保存）。
    pub fn set_sidebar_section(&self, section: SidebarSection) {
        self.update_config(|c| c.sidebar_section = section);
    }

    pub fn loop_mode(&self) -> zeo_types::audio::LoopMode {
        self.config().loop_mode
    }

    pub fn set_loop_mode(&self, mode: zeo_types::audio::LoopMode) {
        self.update_config(|c| c.loop_mode = mode);
    }

    /// ffmpeg 路径覆盖（空串 / `None` = 自动检测）。
    pub fn set_ffmpeg_path(&self, path: Option<String>) {
        let path = path.map(|p| p.trim().to_owned()).filter(|p| !p.is_empty());
        self.update_config(|c| c.ffmpeg_path = path);
    }

    /// 本地同名歌词文件是否优先于内嵌歌词。
    pub fn prefer_local_lyrics(&self) -> bool {
        self.config().prefer_local_lyrics
    }

    pub fn set_prefer_local_lyrics(&self, on: bool) {
        self.update_config(|c| c.prefer_local_lyrics = on);
    }

    /// 设置全局歌词偏移（保存）。
    pub fn set_global_lyrics_offset_ms(&self, ms: i64) {
        self.update_config(|c| c.global_lyrics_offset_ms = ms);
    }

    /// 全屏歌词行时间戳（悬停显示）开关。
    pub fn set_lyrics_timestamps(&self, on: bool) {
        self.update_config(|c| c.lyrics_timestamps = on);
    }

    /// 全屏歌词渐进模糊开关。
    pub fn set_lyrics_blur(&self, on: bool) {
        self.update_config(|c| c.lyrics_blur = on);
    }

    /// 全屏播放页波形进度条开关（关 = 普通进度条）。
    pub fn set_waveform_progress(&self, on: bool) {
        self.update_config(|c| c.waveform_progress = on);
    }

    /// 本地同名图片文件是否优先于内嵌封面。
    pub fn prefer_local_covers(&self) -> bool {
        self.config().prefer_local_covers
    }

    pub fn set_prefer_local_covers(&self, on: bool) {
        self.update_config(|c| c.prefer_local_covers = on);
        zeo_types::prefs::sync_prefer_local_covers(on);
    }

    /// 设置列表是否显示封面（关闭后行 / 网格 / 队列只画占位图）。
    pub fn set_show_covers(&self, on: bool) {
        self.update_config(|c| c.show_covers = on);
    }

    /// macOS 菜单栏是否在托盘图标旁显示当前曲名。

    /// 「删除文件」是否不经过回收站、直接删除。
    pub fn delete_permanently(&self) -> bool {
        self.config().delete_permanently
    }

    /// 启动时自动检查更新（持久化）。
    pub fn set_auto_check_updates(&self, on: bool) {
        self.update_config(|c| c.auto_check_updates = on);
    }

    /// 自定义更新镜像地址（空串 / `None` = 官方 GitHub）。
    pub fn set_update_mirror(&self, mirror: Option<String>) {
        let mirror = mirror
            .as_deref()
            .and_then(zeo_types::net::normalize_update_mirror);
        self.update_config(|c| c.update_mirror = mirror);
    }

    /// 应用更新用的网络代理设置（持久化）。
    pub fn set_proxy(&self, proxy: ProxyConfig) {
        let proxy = proxy.normalized();
        self.update_config(|c| c.proxy = proxy);
    }

    /// 欢迎指南已看过 / 已跳过（持久化）。
    pub fn set_welcome_done(&self, done: bool) {
        self.update_config(|c| c.welcome_done = done);
    }

    /// 「元数据」表格显示的列（持久化）。
    pub fn set_metadata_columns(&self, cols: std::collections::BTreeSet<String>) {
        self.update_config(|c| c.metadata_columns = Some(cols));
    }

    /// 元数据自动匹配偏好（持久化）。
    pub fn set_match_prefs(&self, prefs: MatchPrefs) {
        self.update_config(|c| c.match_prefs = prefs);
    }

    pub fn set_delete_permanently(&self, on: bool) {
        self.update_config(|c| c.delete_permanently = on);
    }

    /// 输出设备变化时是否暂停播放。
    pub fn pause_on_device_change(&self) -> bool {
        self.config().pause_on_device_change
    }

    pub fn set_pause_on_device_change(&self, on: bool) {
        self.update_config(|c| c.pause_on_device_change = on);
    }

    /// 播放统计阈值（听过多少算一次播放；0 = 不用该条件）。
    pub fn stats_min_percent(&self) -> u32 {
        self.config().stats_min_percent
    }

    pub fn stats_min_secs(&self) -> u32 {
        self.config().stats_min_secs
    }

    /// 两个阈值一起写（保存）。
    pub fn set_stats_thresholds(&self, percent: u32, secs: u32) {
        self.update_config(|c| {
            c.stats_min_percent = percent.min(100);
            c.stats_min_secs = secs.min(3600);
        });
    }

    /// ReplayGain 设置。
    pub fn replaygain(&self) -> zeo_types::audio::ReplayGainConfig {
        self.config().replaygain
    }

    pub fn set_replaygain(&self, cfg: zeo_types::audio::ReplayGainConfig) {
        self.update_config(|c| c.replaygain = cfg);
    }

    /// 均衡器设置。
    pub fn eq(&self) -> zeo_types::audio::EqConfig {
        self.config().eq
    }

    /// 只更新内存里的配置快照、不落盘：`library.json` 的写盘由调用方
    /// （`ui::store::set_eq`，400ms 防抖）调 [`LibraryStore::save`] 收尾。
    /// 内存立即更新是为了不让 120ms 轮询在防抖窗口内把界面值弹回旧档。
    pub fn set_eq(&self, cfg: zeo_types::audio::EqConfig) {
        let mut guard = self.config.lock().unwrap();
        let mut config = (**guard).clone();
        config.eq = cfg;
        *guard = Arc::new(config);
    }

    /// 把当前内存配置写回 `library.json`（防抖写盘的收尾用）。
    pub fn save(&self) {
        self.save_config(&self.config());
    }

    /// 防抖落盘：内存配置已改（窗口位置、均衡器拖动这类高频改动），
    /// [`SAVE_DEBOUNCE`] 内没有新的改动才在常驻保存线程上写一次
    /// `library.json`；连续改动不断顺延，不为每次改动起线程。退出前由
    /// [`Self::flush_pending`] 补写。
    pub fn save_soon(&self) {
        let saver = saver();
        *saver.due.lock().unwrap() = Some(Instant::now() + SAVE_DEBOUNCE);
        saver.wake.notify_one();
    }

    /// 有排着的防抖保存就立即同步写掉（退出前调）。
    pub fn flush_pending(&self) {
        if saver().due.lock().unwrap().take().is_some() {
            self.save();
        }
    }

    pub fn close_action(&self) -> CloseAction {
        self.config().close_action
    }

    pub fn set_close_action(&self, action: CloseAction) {
        self.update_config(|c| c.close_action = action);
        window_apply(WindowApply::CloseAction(action));
    }

    /// 重新打开时是否恢复上次的窗口大小与位置。
    pub fn remember_frame(&self) -> bool {
        self.config().remember_frame
    }

    pub fn set_remember_frame(&self, on: bool) {
        self.update_config(|c| {
            c.remember_frame = on;
            if !on {
                c.window_placement = None;
            }
        });
        window_apply(WindowApply::RememberFrame(on));
    }

    /// 上次的窗口位置（`remember_frame` 开着时才有意义）。
    pub fn window_placement(&self) -> Option<nsh_core::desktop::WindowPlacement> {
        self.config().window_placement
    }

    /// 记录当前窗口位置（界面侧的窗口状态效果在上报变化时调用）。
    pub fn set_window_placement(&self, placement: nsh_core::desktop::WindowPlacement) {
        if self.set_window_placement_mem(placement) {
            self.save();
        }
    }

    /// 仅更新内存中的窗口位置，不触发同步写盘（配合防抖后调用 `save()` 落盘）。
    pub fn set_window_placement_mem(&self, placement: nsh_core::desktop::WindowPlacement) -> bool {
        let mut guard = self.config.lock().unwrap();
        if !guard.remember_frame || guard.window_placement == Some(placement) {
            return false;
        }
        let mut config = (**guard).clone();
        config.window_placement = Some(placement);
        *guard = Arc::new(config);
        true
    }

    pub fn watching(&self) -> bool {
        self.config().watch
    }

    /// 设置主题色（保存）。
    pub fn set_theme_color(&self, color: ThemeColor) {
        self.update_config(|c| c.theme_color = color);
    }

    /// 设置时长过滤阈值（保存；0 为不过滤）。
    pub fn set_min_duration_secs(&self, secs: u32) {
        self.update_config(|c| c.min_duration_secs = secs);
    }

    /// 设置大小过滤阈值（保存；0 为不过滤）。
    pub fn set_min_size_kb(&self, kb: u32) {
        self.update_config(|c| c.min_size_kb = kb);
    }

    /// 打开/关闭文件夹监视（保存设置）。
    pub fn set_watch(&self, on: bool) {
        self.update_config(|c| c.watch = on);
        crate::provider::local::watcher::sync();
    }

    /// 快捷键覆盖表（动作 id → 按键文本；只含与默认不同的条目）。
    pub fn keybinds(&self) -> std::collections::BTreeMap<String, String> {
        self.config().keybinds.clone()
    }

    /// 改一个动作的键位：`Some(key)` 覆盖默认（空串 = 明确解绑），
    /// `None` 撤掉覆盖回默认。
    pub fn set_keybind(&self, action: &str, key: Option<&str>) {
        self.update_config(|c| match key {
            Some(key) => {
                c.keybinds.insert(action.to_owned(), key.to_owned());
            }
            None => {
                c.keybinds.remove(action);
            }
        });
    }

    /// 清空全部快捷键覆盖（回默认键位）。
    pub fn reset_keybinds(&self) {
        self.update_config(|c| c.keybinds.clear());
    }

    /// 全局快捷键绑定表（动作 id → 按键文本；只含绑定中的条目）。
    pub fn global_keybinds(&self) -> std::collections::BTreeMap<String, String> {
        self.config().global_keybinds.clone()
    }

    /// 改一个动作的全局键位：`Some(key)` 绑定，`None` 解绑（全局默认
    /// 就是不绑，所以没有「回默认」的覆盖态）。
    pub fn set_global_keybind(&self, action: &str, key: Option<&str>) {
        self.update_config(|c| match key {
            Some(key) => {
                c.global_keybinds.insert(action.to_owned(), key.to_owned());
            }
            None => {
                c.global_keybinds.remove(action);
            }
        });
    }

    /// 清空全部全局快捷键绑定。
    pub fn reset_global_keybinds(&self) {
        self.update_config(|c| c.global_keybinds.clear());
    }
}
