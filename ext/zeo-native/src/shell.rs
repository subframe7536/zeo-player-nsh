//! 平台外壳（`zeo_shell`）面向 TSX 的接口：窗口关闭 / 隐藏到托盘 / 退出的
//! 状态机（按「关闭窗口」设置询问 / 最小化到托盘 / 退出）、托盘、Windows 的
//! 平台钩子、内存回收、文件管理器定位与字体列表。窗口本身在 `App.tsx` 里用
//! `<Window>` 声明；[`ShellHook`] 挂在窗口内容里，把这个用户窗口交给外壳。

use std::cell::Cell;
use std::rc::Rc;
use std::time::Duration;

use nsh_core::element::desktop::current_window;
use nsh_core::element::{Callback, Stop};
use nsh_core::prelude::*;
use zeo_library::config::library_store;

/// 挂在主窗口内容里（渲染空视图）：把这个用户窗口交给外壳（隐藏 / 显示 /
/// 关闭都发给它），并把本界面实例绑到当前引擎线程（关闭请求、隐藏状态按实例
/// 归属，并行的无头测试互不串）。
#[component]
pub fn ShellHook() -> impl IntoElement {
    zeo_shell::bind_instance();
    zeo_shell::set_main_window(current_window());
    view()
}

/// 退出前收尾（`zeo_shell::set_before_exit` 注入，在退出路径上同步跑）：写掉
/// 排着的防抖配置，补写当前播放位置，再等数据库写线程清空（最多 2 秒）。
pub(crate) fn flush_before_exit() {
    library_store().flush_pending();
    zeo_engine::Player::global().remember_now();
    let _ = zeo_db::flush(Duration::from_secs(2));
}

/// 托盘上显示的状态。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct TrayStateJs {
    /// 当前曲名。
    pub title: String,
    /// 当前艺术家。
    pub artist: String,
    /// 正在播放（图标是暂停键）。
    pub playing: bool,
    /// 有当前曲目。
    pub has_track: bool,
}

/// 窗口事件：一次唤醒里的关闭请求、隐藏状态与托盘操作。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct ShellEvent {
    /// 用户点了关闭、要按「关闭窗口」设置询问（弹出选择）。
    pub close_prompt: bool,
    /// 窗口当前藏在托盘。
    pub hidden: bool,
    /// 托盘上的操作：`"show"` / `"toggle"` / `"previous"` / `"next"` / `"quit"`。
    pub tray: Vec<String>,
}

/// 进程内存（字节）：macOS 是（物理足迹, 驻留），Windows 是（私有字节, 工作集）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct MemoryUsage {
    /// 物理足迹 / 私有字节。
    pub footprint: f64,
    /// 驻留 / 工作集。
    pub resident: f64,
}

/// 窗口与应用生命周期、托盘、平台钩子。
#[module]
pub struct Shell;

#[module]
impl Shell {
    /// 启动平台部分（Windows 的窗口子类化、媒体键钩子、SMTC；托盘线程）与
    /// 退出收尾；同步「关闭窗口」「记住窗口大小和位置」设置。可多次调用。
    pub fn start() {
        zeo_shell::set_before_exit(flush_before_exit);
        zeo_library::config::set_window_apply_hook(Box::new(|apply| match apply {
            zeo_library::config::WindowApply::CloseAction(a) => zeo_shell::set_close_action(a),
            zeo_library::config::WindowApply::RememberFrame(on) => {
                zeo_shell::set_remember_frame(on)
            }
        }));
        zeo_shell::set_close_action(library_store().close_action());
        zeo_shell::set_remember_frame(library_store().remember_frame());
        zeo_shell::start();
    }

    /// 监听窗口事件（关闭请求、隐藏 / 显示、托盘操作）；先报一次当前状态。返回停止
    /// 监听的函数。
    pub fn on(#[args(event)] listener: Callback<ShellEvent>, _cx: &mut ModuleCx) -> Stop {
        let notify = zeo_shell::listener();
        let stopped = Rc::new(Cell::new(false));
        let flag = stopped.clone();
        spawn(async move {
            loop {
                let event = ShellEvent {
                    close_prompt: zeo_shell::take_close_request(),
                    hidden: zeo_shell::is_hidden(),
                    tray: zeo_shell::take_tray_actions()
                        .into_iter()
                        .map(|a| {
                            match a {
                                zeo_shell::TrayAction::Show => "show",
                                zeo_shell::TrayAction::Toggle => "toggle",
                                zeo_shell::TrayAction::Previous => "previous",
                                zeo_shell::TrayAction::Next => "next",
                                zeo_shell::TrayAction::Quit => "quit",
                            }
                            .to_owned()
                        })
                        .collect(),
                };
                if flag.get() {
                    return;
                }
                listener.post(event);
                notify.notified().await;
                if flag.get() {
                    return;
                }
            }
        });
        Stop::new(move || stopped.set(true))
    }

    /// 用户点了窗口的关闭按钮：按「关闭窗口」设置询问 / 最小化到托盘 / 退出。
    pub fn close_press(_cx: &mut ModuleCx) {
        if zeo_shell::close_requested() {
            zeo_shell::quit();
        }
    }

    /// 用户要求退出（⌘Q / Ctrl+Q、退出菜单）：窗口在时与点关闭相同，窗口已藏到
    /// 托盘时直接退出。
    pub fn quit_request(_cx: &mut ModuleCx) {
        if zeo_shell::quit_requested() {
            zeo_shell::quit();
        }
    }

    /// 显示并激活主窗口（Dock / 再次启动、托盘「显示」）。
    pub fn show(_cx: &mut ModuleCx) {
        zeo_shell::show();
    }

    /// 隐藏主窗口到托盘（播放继续）。
    pub fn hide(_cx: &mut ModuleCx) {
        zeo_shell::hide();
    }

    /// 退出应用（与 ⌘Q 同一条收尾路径）。
    pub fn quit(_cx: &mut ModuleCx) {
        zeo_shell::quit();
    }

    /// 重启应用（更新装好后、设置要求重启时）。
    pub fn restart(_cx: &mut ModuleCx) {
        zeo_shell::restart();
    }

    /// 窗口藏在托盘。
    pub fn is_hidden() -> bool {
        zeo_shell::is_hidden()
    }

    /// 窗口被系统重新显示（macOS 点 Dock，Windows 任务栏 / Alt+Tab）：界面按
    /// 显示处理（`visible` 由假变真时调）。
    pub fn shown_by_system(_cx: &mut ModuleCx) {
        zeo_shell::shown_by_system();
    }

    /// 托盘图标与菜单跟着当前曲目与播放状态（整体替换）。
    pub fn set_tray(state: TrayStateJs, _cx: &mut ModuleCx) {
        nsh_core::element::desktop::set_tray(zeo_shell::tray_for(&zeo_shell::TrayState {
            title: state.title,
            artist: state.artist,
            playing: state.playing,
            has_track: state.has_track,
        }));
    }

    /// 刚进托盘：放掉进程级缓存（封面请求表、大图 LRU、歌词、波形、全库元数据
    /// 内存表、SQLite 页缓存）；1 秒后（界面拆完、视图放掉图片）清掉解码图片
    /// 预算。之后由界面每 30 秒 `trimMemory` 一次。
    pub fn release_memory(_cx: &mut ModuleCx) {
        crate::covers::forget();
        zeo_metadata::covers::clear_artwork();
        zeo_engine::Meta::clear_lyrics();
        zeo_engine::waveform::clear();
        zeo_metadata::MetaCache::global().drop_in_memory();
        zeo_db::shrink_memory();
        spawn(async {
            timer(Duration::from_secs(1)).await;
            if zeo_shell::is_hidden() {
                nsh_core::image::budget().clear();
            }
        });
    }

    /// 把空闲堆页还给系统（隐藏到托盘期间周期调用）。
    pub fn trim_memory() {
        zeo_shell::trim_memory();
    }

    /// 在系统文件管理器里选中文件。
    pub fn reveal(path: String) {
        zeo_shell::reveal(&path);
    }

    /// 「在文件管理器中显示」的文字（访达 / 资源管理器）。
    pub fn reveal_label() -> String {
        zeo_shell::reveal_label().to_owned()
    }

    /// 同步当前生效的界面语言到 Rust 层（`"en"` / `"zh-CN"`）。
    pub fn sync_locale(locale: String) {
        let lang = if locale.to_ascii_lowercase().starts_with("zh") {
            zeo_types::prefs::Lang::ZhCn
        } else {
            zeo_types::prefs::Lang::En
        };
        zeo_types::prefs::sync_lang(lang);
    }

    /// 系统已安装的字体家族（去重、不分大小写排序，不含 `.` 开头的私有字体）。
    pub async fn fonts() -> Vec<String> {
        blocking(installed_families).await.unwrap_or_default()
    }

    /// 进程内存（测量脚本用；正式包与不支持的平台为 0）。
    pub fn memory_usage() -> MemoryUsage {
        #[cfg(debug_assertions)]
        {
            let (footprint, resident) = zeo_shell::memory_usage();
            MemoryUsage {
                footprint: footprint as f64,
                resident: resident as f64,
            }
        }
        #[cfg(not(debug_assertions))]
        MemoryUsage::default()
    }

    /// 应用图标（标题栏 logo）的 SVG 地址：`size` 点见方（声明尺寸即光栅化尺寸）。
    pub fn logo_uri(size: f64) -> String {
        zeo_icons::logo_uri(size as f32).to_string()
    }

    /// 测量脚本用（debug）：像点了窗口的关闭按钮。
    pub fn simulate_close() {
        #[cfg(debug_assertions)]
        zeo_shell::simulate_close();
    }

    /// 测量脚本用（debug）：像托盘菜单那样发出一个操作（`"show"` / `"quit"` …）。
    pub fn simulate_tray(action: String) {
        #[cfg(debug_assertions)]
        zeo_shell::simulate_tray(match action.as_str() {
            "toggle" => zeo_shell::TrayAction::Toggle,
            "previous" => zeo_shell::TrayAction::Previous,
            "next" => zeo_shell::TrayAction::Next,
            "quit" => zeo_shell::TrayAction::Quit,
            _ => zeo_shell::TrayAction::Show,
        });
        #[cfg(not(debug_assertions))]
        let _ = action;
    }

    /// 窗口的最小宽度（点）。
    pub fn min_width() -> f64 {
        zeo_shell::MIN_WIDTH as f64
    }

    /// 窗口的最小高度（点）。
    pub fn min_height() -> f64 {
        zeo_shell::MIN_HEIGHT as f64
    }
}

/// 系统字体家族（font-enumeration：macOS CoreText、Windows DirectWrite、Linux
/// fontconfig）：排序、去重，不含以 `.` 开头的系统私有字体。在后台线程调用。
fn installed_families() -> Vec<String> {
    let Ok(collection) = font_enumeration::Collection::new() else {
        return Vec::new();
    };
    let mut list: Vec<String> = collection
        .take()
        .into_iter()
        .map(|f| f.family_name)
        .filter(|n| !n.trim().is_empty() && !n.starts_with('.'))
        .collect();
    list.sort_by_key(|n| n.to_lowercase());
    list.dedup();
    list
}

#[cfg(test)]
mod font_tests {
    #[test]
    fn lists_installed_families() {
        let list = super::installed_families();
        // macOS 与 Windows 都自带 Arial。
        if cfg!(any(target_os = "macos", target_os = "windows")) {
            assert!(list.iter().any(|n| n == "Arial"), "{} 个家族", list.len());
        }
        assert!(list.windows(2).all(|w| w[0] != w[1]), "已去重");
    }
}
