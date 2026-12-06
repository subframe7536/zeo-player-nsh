//! 启动参数：数据目录覆盖、测试用的曲库配置种子、静音。`App.tsx` 在挂载
//! 前用 `host.params` 调 [`Boot::init`]——正式运行 `host.params` 为空，什么
//! 都不做；`nsh test` 用 `open(entry, { host: { params } })` 给每个测试进程
//! 一个隔离的数据目录（曲库存储与播放器是进程级单例，第一次调用为准）。

use std::sync::Once;

use nsh_core::prelude::*;

/// [`Boot::init`] 的参数（都可省略）。
#[derive(Debug, Clone, Default, JsObject)]
pub struct BootOptions {
    /// 数据目录（`ZEO_PLAYER_DATA_DIR`）；相对路径按当前工作目录解析，
    /// `{pid}` 换成进程号。
    pub data_dir: Option<String>,
    /// 数据目录下 `library.json` 的初始内容（只在数据目录是新建的时候写）。
    pub library_json: Option<String>,
    /// 曲库根目录：相对路径按当前工作目录解析、转成绝对路径后写进
    /// `library_json` 的 `roots`（目录不存在时跳过）。
    pub roots: Option<Vec<String>>,
    /// 启动即静音（测试里按压与恢复的播放会真的走输出设备）。
    pub mute: Option<bool>,
    /// 清空已有的数据目录再写种子。
    pub fresh: Option<bool>,
}

/// 启动参数与环境。
#[module]
pub struct Boot;

#[module]
impl Boot {
    /// 应用启动参数（挂载前调用；只有第一次生效）。返回实际的数据目录，
    /// 没有覆盖时为 `null`。
    pub fn init(options: BootOptions) -> Option<String> {
        static ONCE: Once = Once::new();
        let mut dir_out = None;
        ONCE.call_once(|| {
            if let Some(dir) = options.data_dir.as_deref().filter(|d| !d.is_empty()) {
                // `{pid}`：每个测试进程一个目录，并行的进程互不清理对方的。
                let dir = absolute(&dir.replace("{pid}", &std::process::id().to_string()));
                if options.fresh.unwrap_or(false) {
                    let _ = std::fs::remove_dir_all(&dir);
                }
                let created = !dir.exists();
                let _ = std::fs::create_dir_all(&dir);
                if created && let Some(json) = seed(&options) {
                    let _ = std::fs::write(dir.join("library.json"), json);
                }
                // SAFETY: 挂载前、任何线程读这个变量之前（`Once` 内）设置。
                unsafe { std::env::set_var("ZEO_PLAYER_DATA_DIR", &dir) };
                dir_out = Some(dir.to_string_lossy().into_owned());
            }
            if options.mute.unwrap_or(false) {
                zeo_engine::Player::global().set_volume(0.0);
            }
        });
        dir_out.or_else(|| std::env::var("ZEO_PLAYER_DATA_DIR").ok())
    }

    /// 启动时的一次性工作（在挂载主窗口内容时调一次）：文件夹监视、播放器配置
    /// 下发、老数据回填、恢复上次的曲目（暂停态）、外壳启动、启动扫描。返回恢复的
    /// 曲目路径。
    pub fn startup(cx: &mut ModuleCx) -> Option<String> {
        static ONCE: Once = Once::new();
        let mut restored = None;
        ONCE.call_once(|| {
            crate::updater::install_transport();
            restored = startup_once();
        });
        cx.set_color_scheme(crate::library::appearance_of(
            zeo_library::config::library_store().appearance(),
        ));
        restored
    }

    /// 读一个环境变量（测量脚本开关 `ZEO_PLAYER_BENCH` 之类）；没有时为 `null`。
    pub fn env(name: String) -> Option<String> {
        std::env::var(name).ok()
    }

    /// 目录是否存在（测试判断有没有生成测试语料）。
    pub fn dir_exists(path: String) -> bool {
        absolute(&path).is_dir()
    }

    /// 相对路径按当前工作目录转成绝对路径（去掉 `..`；不存在时原样拼接）。
    pub fn absolute_path(path: String) -> String {
        absolute(&path).to_string_lossy().into_owned()
    }
}

fn absolute(path: &str) -> std::path::PathBuf {
    let p = std::path::Path::new(path);
    let joined = if p.is_absolute() {
        p.to_path_buf()
    } else {
        std::env::current_dir()
            .unwrap_or_else(|_| std::path::PathBuf::from("."))
            .join(p)
    };
    dunce::canonicalize(&joined).unwrap_or(joined)
}

/// `library.json` 的种子：给定的 JSON 合上 `roots`（绝对路径、存在的才要）。
fn seed(options: &BootOptions) -> Option<String> {
    let mut value: serde_json::Value = match options.library_json.as_deref() {
        Some(json) => serde_json::from_str(json).ok()?,
        None if options.roots.is_some() => serde_json::json!({}),
        None => return None,
    };
    if let Some(roots) = &options.roots {
        let roots: Vec<String> = roots
            .iter()
            .map(|r| absolute(r))
            .filter(|r| r.is_dir())
            .map(|r| r.to_string_lossy().into_owned())
            .collect();
        value["roots"] = serde_json::json!(roots);
    }
    if value.get("roots").is_none() {
        // `roots` 是必填字段：缺了整份配置反序列化失败。
        value["roots"] = serde_json::json!([]);
    }
    Some(value.to_string())
}

/// 进程里只跑一次的启动工作：见 [`Boot::startup`]。
fn startup_once() -> Option<String> {
    use zeo_library::config::library_store;
    let lib = library_store();
    let player = zeo_engine::Player::global();
    zeo_library::provider::local::watcher::sync();
    player.set_fade_ms(lib.fade_ms());
    player.set_pause_on_device_change(lib.pause_on_device_change());
    player.set_stats_thresholds(lib.stats_min_percent(), lib.stats_min_secs());
    player.set_replaygain(lib.replaygain());
    player.set_eq(lib.eq());
    player.set_loop_mode(lib.loop_mode());
    // 升级前的老收藏补进 likes 表（liked_at=0：有记录但不计「新增」）；老曲目补 added
    // 表（文件修改时间当入库时间的近似）。
    let favs = crate::playlists::Playlists::favorites();
    if !favs.is_empty() {
        zeo_db::later(move || zeo_db::backfill_likes(&favs));
    }
    let entries: Vec<(String, u64)> = lib
        .tracks()
        .iter()
        .map(|t| (t.path.clone(), t.modified))
        .collect();
    if !entries.is_empty() {
        zeo_db::later(move || zeo_db::backfill_added(&entries));
    }
    // 在设好循环模式之后：随机模式下恢复的队列按它重新洗牌。
    let restoring = player.restore_last();
    crate::shell::Shell::start();
    if !lib.roots().is_empty() && !lib.is_scanning() {
        std::thread::spawn(|| library_store().scan());
    }
    restoring
}
