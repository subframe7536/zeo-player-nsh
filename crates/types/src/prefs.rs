//! 跨层只读的运行期偏好镜像：低层 crate（如 `zeo-metadata` 的封面缓存键）
//! 需要读「本地文件优先」这类设置，但不能反向依赖持有设置的
//! `zeo_library::LibraryStore`——store 在加载 / 写入时同步这里的镜像。

use std::sync::atomic::{AtomicBool, AtomicU8, Ordering};

static PREFER_LOCAL_COVERS: AtomicBool = AtomicBool::new(false);
static LANG: AtomicU8 = AtomicU8::new(Lang::ZhCn as u8);

/// 运行期界面语言（由 JS 侧解析 `"system"` 后同步）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[repr(u8)]
pub enum Lang {
    En = 0,
    ZhCn = 1,
}

/// 当前生效的界面语言。
pub fn lang() -> Lang {
    if LANG.load(Ordering::Relaxed) == Lang::En as u8 {
        Lang::En
    } else {
        Lang::ZhCn
    }
}

/// 当前界面是否为简体中文。
pub fn is_zh() -> bool {
    lang() == Lang::ZhCn
}

/// 同步当前生效的界面语言（由 `Shell.syncLocale` 调用）。
pub fn sync_lang(l: Lang) {
    LANG.store(l as u8, Ordering::Relaxed);
}

/// 按当前语言二选一返回静态文案。
pub fn tr<'a>(zh: &'a str, en: &'a str) -> &'a str {
    if is_zh() { zh } else { en }
}

/// 封面来源：同名本地图片优先于内嵌封面（store 加载配置时同步）。
pub fn prefer_local_covers() -> bool {
    PREFER_LOCAL_COVERS.load(Ordering::Relaxed)
}

/// `zeo_library::LibraryStore` 在配置加载与 `set_prefer_local_covers` 时调用。
pub fn sync_prefer_local_covers(on: bool) {
    PREFER_LOCAL_COVERS.store(on, Ordering::Relaxed);
}
