//! 应用自更新：`nsh-updater` 的配置 / 清单校验 / 校验下载 / 替换安装，
//! 网络层用 `ureq`（GitHub Releases 的产物要跟随重定向）。只在打包运行
//! 时可用（`nsh package` 把 `nsh-updater.json` 写进资源目录）；开发 /
//! `cargo run` 时 [`supported`] 为假，界面不显示更新检查按钮。

use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::time::Duration;

use nsh_updater::{Config, Download, install::Installation};
use zeo_types::net::{ProxyConfig, normalize_update_mirror, resolve_proxy_url};

/// `nsh.json`（编译期内嵌）：「关于」页的项目信息与无包时的版本兜底。
const NSH_JSON: &str = include_str!("../../../nsh.json");

fn nsh_json() -> &'static serde_json::Value {
    static V: OnceLock<serde_json::Value> = OnceLock::new();
    V.get_or_init(|| serde_json::from_str(NSH_JSON).expect("nsh.json"))
}

/// 应用 id（`nsh.json` 的 `id`）。
pub fn app_id() -> &'static str {
    nsh_json()["id"].as_str().expect("nsh.json id")
}

/// 应用名（`nsh.json` 的 `name`）。
pub fn app_name() -> &'static str {
    nsh_json()["name"].as_str().expect("nsh.json name")
}

/// 当前版本（`nsh.json` 的 `version`，semver）。
pub fn app_version() -> &'static str {
    nsh_json()["version"].as_str().expect("nsh.json version")
}

/// 构建号（`nsh.json` 的 `build`；没有就 0）。
pub fn app_build() -> u64 {
    nsh_json()["build"].as_u64().unwrap_or(0)
}

/// 打包写入的更新配置（`nsh-updater.json` 在资源目录 `nsh/assets/` 下）。
fn config_bytes() -> Option<Vec<u8>> {
    let exe = std::env::current_exe().ok()?;
    let dir = if cfg!(target_os = "macos") {
        exe.parent()?.parent()?.join("Resources/nsh/assets")
    } else {
        exe.parent()?.join("nsh/assets")
    };
    std::fs::read(dir.join(nsh_updater::CONFIG_ASSET)).ok()
}

/// 打包运行才支持自更新（开发运行解析不到配置）。
pub fn supported() -> bool {
    config_bytes()
        .and_then(|b| Config::parse(&b).ok())
        .is_some()
}

/// 按自定义 GitHub 镜像前缀改写 `https://github.com/<user>/<repo>...` 地址。
///
/// `mirror` 为空时原样返回；非空时去掉末尾多余 `/`，剥离原地址的
/// `https://github.com/`（或 `http://github.com/`）后拼到镜像前缀后面。
/// 非 GitHub 地址保持不变。
pub fn rewrite_github_url(url: &str, mirror: Option<&str>) -> String {
    let Some(base) = mirror.and_then(normalize_update_mirror) else {
        return url.to_owned();
    };
    let rest = url
        .strip_prefix("https://github.com/")
        .or_else(|| url.strip_prefix("http://github.com/"));
    match rest {
        Some(path) => format!("{base}/{path}"),
        None => url.to_owned(),
    }
}

/// 按代理配置构造更新用的 `ureq::Agent`（跟随重定向，连接超时 15s，不设短全局超时以免大包中断）。
pub fn build_agent(proxy: &ProxyConfig) -> Result<ureq::Agent, String> {
    let resolved = resolve_proxy_url(proxy)?;
    let proxy_opt = match resolved {
        Some(url) => {
            Some(ureq::Proxy::new(&url).map_err(|e| format!("代理配置无效（{url}）：{e}"))?)
        }
        None => None,
    };
    let cfg = ureq::config::Config::builder()
        .timeout_connect(Some(Duration::from_secs(15)))
        .proxy(proxy_opt)
        .build();
    Ok(ureq::Agent::new_with_config(cfg))
}

/// 一条可用更新（清单校验过、版本更新、本平台有产物）。
#[derive(Debug, Clone)]
pub struct Update {
    /// 新版本号。
    pub version: String,
    /// 更新说明（清单的 notes）。
    pub notes: Option<String>,
    /// 产物 / 页面地址（已应用自定义镜像改写）。
    pub url: String,
    /// 产物可下载安装（`sha256` 存在 = 是归档，不是跳转页）。
    pub can_download: bool,
    /// 可原地替换安装（应用目录用户可写）。
    pub can_install: bool,
    /// 产物大小（字节；清单给了才有，界面用来显示更新包多大）。
    pub size: Option<u64>,
    sha256: Option<String>,
}

/// 检查更新（有网络 IO，调用方放后台线程）。打包外运行返回
/// `Err("开发运行…")`；没有更新返回 `Ok(None)`。
pub fn check(mirror: Option<&str>, proxy: &ProxyConfig) -> Result<Option<Update>, String> {
    let bytes = config_bytes().ok_or_else(|| "开发运行没有更新渠道".to_string())?;
    let config = Config::parse(&bytes).map_err(|e| e.to_string())?;
    let agent = build_agent(proxy)?;
    let manifest_url = rewrite_github_url(&config.manifest_url(), mirror);
    let manifest = get(&agent, &manifest_url)?;
    let signature = config
        .signature_url()
        .map(|u| get(&agent, &rewrite_github_url(&u, mirror)))
        .transpose()?;
    let found = config
        .check(&manifest, signature.as_deref(), &nsh_updater::platform())
        .map_err(|e| e.to_string())?;
    Ok(found.map(|a| {
        let can_install = Installation::current(app_id(), &bytes).is_some_and(|i| i.can_install());
        Update {
            version: a.version,
            notes: a.notes,
            url: rewrite_github_url(&a.url, mirror),
            can_download: a.sha256.is_some(),
            can_install,
            sha256: a.sha256,
            size: a.size,
        }
    }))
}

/// 下载更新到临时目录并校验（网络 IO，后台线程）。`progress` 收到
/// （已下载字节, 总字节）。
pub fn download(
    update: &Update,
    proxy: &ProxyConfig,
    mut progress: impl FnMut(u64, Option<u64>),
) -> Result<PathBuf, String> {
    let ext = Path::new(update.url.split('?').next().unwrap_or(&update.url))
        .extension()
        .and_then(|e| e.to_str())
        .unwrap_or("pkg");
    let path = std::env::temp_dir().join(format!("{}-update-{}.{}", app_id(), update.version, ext));
    let agent = build_agent(proxy)?;
    let response = get_response(&agent, &update.url)?;
    let mut sum = Download::new(update.sha256.as_deref().unwrap_or(""), update.size);
    let mut reader = response.into_body().into_reader();
    let mut file =
        std::fs::File::create(&path).map_err(|e| format!("create {}: {e}", path.display()))?;
    let mut buffer = vec![0u8; 256 * 1024];
    let mut received = 0u64;
    loop {
        let n = reader.read(&mut buffer).map_err(|e| e.to_string())?;
        if n == 0 {
            break;
        }
        sum.update(&buffer[..n]).map_err(|e| e.to_string())?;
        file.write_all(&buffer[..n])
            .map_err(|e| format!("write {}: {e}", path.display()))?;
        received += n as u64;
        progress(received, update.size);
    }
    sum.finish().map_err(|e| e.to_string())?;
    Ok(path)
}

/// 用下载的归档替换当前应用（macOS `.app` 目录、Windows 程序目录）。
/// 成功后由调用方重启（`nsh_core::element::desktop::restart`）。
pub fn install(archive: &Path) -> Result<(), String> {
    let bytes = config_bytes().ok_or_else(|| "开发运行没有安装源".to_string())?;
    let installation =
        Installation::current(app_id(), &bytes).ok_or_else(|| "不是打包安装".to_string())?;
    // 替换之前先记下程序路径：换完后本进程的 exe 是被挪走的旧文件，
    // `current_exe` 可能指向 `.nsh-updater-old-*`，重启会拉起旧版。
    nsh_core::restart::remember_program();
    // 返回的新可执行文件路径用不上：改名 / 换 .app 时上游拿它 set_program
    // （pub(crate)），本应用更新不改名。
    installation
        .install(archive)
        .map(|_| ())
        .map_err(|e| e.to_string())
}

/// 清掉上次更新留下的东西（Windows 上运行中无法删的旧 exe、崩溃时没
/// 收尾的暂存目录）。启动时调用；文件 IO，调用方放后台线程。
pub fn remove_leftovers() {
    if let Some(installation) = config_bytes().and_then(|b| Installation::current(app_id(), &b)) {
        installation.remove_leftovers();
    }
}

/// ureq 3 的 GET（跟随重定向：GitHub 的 release asset 在另一台主机）。
fn get_response(
    agent: &ureq::Agent,
    url: &str,
) -> Result<ureq::http::Response<ureq::Body>, String> {
    let response = agent
        .get(url)
        .call()
        .map_err(|e| format!("GET {url}: {e}"))?;
    if !response.status().is_success() {
        return Err(format!("GET {url}: {}", response.status()));
    }
    Ok(response)
}

fn get(agent: &ureq::Agent, url: &str) -> Result<Vec<u8>, String> {
    Ok(get_response(agent, url)?
        .into_body()
        .read_to_vec()
        .map_err(|e| format!("GET {url}: {e}"))?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use zeo_types::net::ProxyMode;

    #[test]
    fn rewrite_github_url_handles_mirrors() {
        let src =
            "https://github.com/subframe7536/zeo-player-nsh/releases/latest/download/latest.json";
        assert_eq!(rewrite_github_url(src, None), src);
        assert_eq!(rewrite_github_url(src, Some("   ")), src);
        assert_eq!(
            rewrite_github_url(src, Some("https://gh-proxy.com/https://github.com/")),
            "https://gh-proxy.com/https://github.com/subframe7536/zeo-player-nsh/releases/latest/download/latest.json"
        );
        assert_eq!(
            rewrite_github_url(src, Some("https://mirror.example.com///")),
            "https://mirror.example.com/subframe7536/zeo-player-nsh/releases/latest/download/latest.json"
        );
        let non_gh = "https://releases.example.com/latest.json";
        assert_eq!(
            rewrite_github_url(non_gh, Some("https://mirror.example.com/")),
            non_gh
        );
    }

    #[test]
    fn build_agent_supports_direct_and_custom_proxies() {
        assert!(
            build_agent(&ProxyConfig {
                mode: ProxyMode::Direct,
                url: String::new(),
            })
            .is_ok()
        );
        assert!(
            build_agent(&ProxyConfig {
                mode: ProxyMode::Custom,
                url: "http://127.0.0.1:7890".into(),
            })
            .is_ok()
        );
        assert!(
            build_agent(&ProxyConfig {
                mode: ProxyMode::Custom,
                url: "socks5://127.0.0.1:7891".into(),
            })
            .is_ok()
        );
        assert!(
            build_agent(&ProxyConfig {
                mode: ProxyMode::Custom,
                url: "ftp://127.0.0.1:21".into(),
            })
            .is_err()
        );
    }
}
