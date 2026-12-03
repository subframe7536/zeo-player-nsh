//! 跨层只读的运行期偏好镜像：低层 crate（如 `zeo-metadata` 的封面缓存键、
//! `zeo-matcher` 的代理配置）需要读设置，但不能反向依赖持有设置的
//! `zeo_library::LibraryStore`——store 在加载 / 写入时同步这里的镜像。

use std::sync::RwLock;
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};

use crate::net::ProxyConfig;

static PREFER_LOCAL_COVERS: AtomicBool = AtomicBool::new(false);
static PROXY_CONFIG: RwLock<ProxyConfig> = RwLock::new(ProxyConfig {
    mode: crate::net::ProxyMode::System,
    url: String::new(),
});
static PROXY_GENERATION: AtomicU64 = AtomicU64::new(1);

/// 封面来源：同名本地图片优先于内嵌封面（store 加载配置时同步）。
pub fn prefer_local_covers() -> bool {
    PREFER_LOCAL_COVERS.load(Ordering::Relaxed)
}

/// `zeo_library::LibraryStore` 在配置加载与 `set_prefer_local_covers` 时调用。
pub fn sync_prefer_local_covers(on: bool) {
    PREFER_LOCAL_COVERS.store(on, Ordering::Relaxed);
}

/// 当前生效的网络代理配置镜像（store 加载与更新代理设置时同步）。
pub fn proxy_config() -> ProxyConfig {
    PROXY_CONFIG.read().map(|g| g.clone()).unwrap_or_default()
}

/// 代理配置版本号：配置变更时递增，供 `zeo-matcher` 等按需重建 HTTP 客户端。
pub fn proxy_generation() -> u64 {
    PROXY_GENERATION.load(Ordering::Acquire)
}

/// 同步网络代理配置镜像；内容有变化时递增 [`proxy_generation`]。
pub fn sync_proxy_config(cfg: ProxyConfig) {
    let cfg = cfg.normalized();
    if let Ok(mut guard) = PROXY_CONFIG.write()
        && *guard != cfg
    {
        *guard = cfg;
        PROXY_GENERATION.fetch_add(1, Ordering::Release);
    }
}
