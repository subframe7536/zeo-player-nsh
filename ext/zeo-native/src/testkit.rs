//! 界面测试（`tests/*.test.tsx`）用的进程内钩子：播放器与曲库存储是进程级
//! 单例，各测试文件跑在同一进程的不同引擎上——播放敏感的用例经
//! [`TestKit::lock`] 排队，用例之间要复位的全局状态在这里直接改。只在
//! debug 构建注册（`nsh run` / `nsh test`），正式包里没有。

use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;

use nsh_core::prelude::*;
use zeo_library::config::library_store;
use zeo_types::config::{CloseAction, SidebarSection, ThemeColor};

/// 播放锁：同一时刻只有一个用例在动共享播放器。
static LOCKED: AtomicBool = AtomicBool::new(false);

/// 测试钩子（debug 构建）。
#[module]
pub struct TestKit;

#[module]
impl TestKit {
    /// 拿播放锁（播放器是进程内单例）；用例结束前要 `unlock()`。
    pub async fn lock() {
        while LOCKED
            .compare_exchange(false, true, Ordering::AcqRel, Ordering::Acquire)
            .is_err()
        {
            timer(Duration::from_millis(20)).await;
        }
    }

    /// 放播放锁。
    pub fn unlock() {
        LOCKED.store(false, Ordering::Release);
    }

    /// 共享播放器是否在播。
    pub fn is_playing() -> bool {
        zeo_engine::Player::global().state().is_playing
    }

    /// 暂停共享播放器。
    pub fn pause() {
        zeo_engine::Player::global().pause();
    }

    /// 共享播放器跳到 `seconds` 秒。
    pub fn seek(seconds: f64) {
        zeo_engine::Player::global().seek(seconds);
    }

    /// 播放记录的代次（每记一次播放 +1）。
    pub fn plays_generation() -> f64 {
        zeo_engine::Player::global().plays_generation() as f64
    }

    /// 均衡器恢复默认（播放器与配置都改）。
    pub fn reset_eq() {
        let default = zeo_engine::eq::EqConfig::default();
        zeo_engine::Player::global().set_eq(default);
        library_store().set_eq(default);
    }

    /// 侧栏下半部的视图：`"playlists"` / `"tags"` / `"folders"`。
    pub fn set_sidebar_section(section: String) {
        library_store().set_sidebar_section(match section.as_str() {
            "tags" => SidebarSection::Tags,
            "folders" => SidebarSection::Folders,
            _ => SidebarSection::Playlists,
        });
    }

    /// 欢迎指南是否已完成。
    pub fn set_welcome_done(done: bool) {
        library_store().set_welcome_done(done);
    }

    /// 主题色：`"neutral"` / `"cover"` / `"#rrggbb"`。
    pub fn theme_color() -> String {
        match library_store().config().theme_color {
            ThemeColor::Neutral => "neutral".to_owned(),
            ThemeColor::Cover => "cover".to_owned(),
            ThemeColor::Custom(rgb) => format!("#{rgb:06x}"),
        }
    }

    /// 设主题色（取值同 [`TestKit::theme_color`]）。
    pub fn set_theme_color(color: String) {
        let color = match color.as_str() {
            "neutral" => ThemeColor::Neutral,
            "cover" => ThemeColor::Cover,
            hex => u32::from_str_radix(hex.trim_start_matches('#'), 16)
                .map(ThemeColor::Custom)
                .unwrap_or(ThemeColor::Neutral),
        };
        library_store().set_theme_color(color);
    }

    /// 清掉一个动作的自定义键位（回默认）。
    pub fn clear_keybind(action: String) {
        library_store().set_keybind(&action, None);
    }

    /// 「关闭窗口」设置：`"ask"` / `"tray"` / `"quit"`。
    pub fn close_action() -> String {
        match library_store().close_action() {
            CloseAction::Ask => "ask",
            CloseAction::Tray => "tray",
            CloseAction::Quit => "quit",
        }
        .to_owned()
    }

    /// 设「关闭窗口」（取值同 [`TestKit::close_action`]）。
    pub fn set_close_action(action: String) {
        library_store().set_close_action(match action.as_str() {
            "tray" => CloseAction::Tray,
            "quit" => CloseAction::Quit,
            _ => CloseAction::Ask,
        });
    }

    /// 文件封面有可用的主色调（跟随封面的强调色要用）。
    pub fn art_hue(path: String) -> bool {
        zeo_engine::Meta::art_hue(&path).is_some()
    }

    /// 内存里的曲库配置（`library.json` 的形态，JSON 字符串）。
    pub fn config() -> String {
        serde_json::to_string(&*library_store().config()).unwrap_or_default()
    }

    /// 读数据目录下的文件（`library.json` 等）；不存在时为 `null`。
    pub fn read_data_file(name: String) -> Option<String> {
        std::fs::read_to_string(zeo_types::config::data_dir().join(name)).ok()
    }

    /// 删除一个目录（含内容；不存在时什么都不做）。只认语料与测试数据目录
    /// 下的路径，防误删。
    pub fn remove_dir(path: String) -> Result<(), String> {
        let path = std::path::Path::new(&path);
        let allowed = path
            .components()
            .any(|c| c.as_os_str() == ".nsh" || c.as_os_str() == "zeo-player-test-music");
        if !allowed {
            return Err(format!("refuse to remove {}", path.display()));
        }
        match std::fs::remove_dir_all(path) {
            Err(e) if e.kind() != std::io::ErrorKind::NotFound => Err(e.to_string()),
            _ => Ok(()),
        }
    }

    /// 当前曲目的标题（没有曲目时为空串）。
    pub fn current_title() -> String {
        zeo_engine::Player::global().state().track.title.clone()
    }

    /// 「我喜欢」歌单的曲目路径（按歌单顺序）。
    pub fn favorites() -> Vec<String> {
        zeo_db::playlists()
            .into_iter()
            .find(|p| p.favorite)
            .map(|p| p.tracks)
            .unwrap_or_default()
    }
}
