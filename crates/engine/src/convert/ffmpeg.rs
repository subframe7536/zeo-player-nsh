//! ffmpeg 命令行封装：定位可执行文件（设置里的覆盖路径 → PATH → 常见安装
//! 位置）、读版本、跑转码进程（可取消）。

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

/// 找到的 ffmpeg。
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FfmpegInfo {
    pub path: PathBuf,
    /// `ffmpeg -version` 第一行里的版本号（如 `7.1.1`）。
    pub version: String,
    /// 来自设置里的覆盖路径（否则是自动检测）。
    pub overridden: bool,
}

#[cfg(target_os = "windows")]
const EXE: &str = "ffmpeg.exe";
#[cfg(not(target_os = "windows"))]
const EXE: &str = "ffmpeg";

/// PATH 之外再找的常见位置：从 Finder / 开始菜单启动的应用拿不到 shell
/// 里配的 PATH（Homebrew、winget、scoop、choco 都不在系统默认 PATH 里）。
fn extra_dirs() -> Vec<PathBuf> {
    #[cfg(target_os = "macos")]
    {
        ["/opt/homebrew/bin", "/usr/local/bin", "/opt/local/bin"]
            .iter()
            .map(PathBuf::from)
            .collect()
    }
    #[cfg(target_os = "windows")]
    {
        let env = |k: &str| std::env::var_os(k).map(PathBuf::from);
        let mut dirs = Vec::new();
        if let Some(local) = env("LOCALAPPDATA") {
            dirs.push(local.join("Microsoft").join("WinGet").join("Links"));
        }
        if let Some(home) = env("USERPROFILE") {
            dirs.push(home.join("scoop").join("shims"));
        }
        if let Some(data) = env("ProgramData") {
            dirs.push(data.join("chocolatey").join("bin"));
        }
        dirs.push(PathBuf::from(r"C:\ffmpeg\bin"));
        dirs
    }
    #[cfg(not(any(target_os = "macos", target_os = "windows")))]
    {
        ["/usr/bin", "/usr/local/bin"]
            .iter()
            .map(PathBuf::from)
            .collect()
    }
}

/// 在 PATH 与常见安装位置里找 ffmpeg。
pub fn find_in_path() -> Option<PathBuf> {
    let path_dirs = std::env::var_os("PATH")
        .map(|p| std::env::split_paths(&p).collect::<Vec<_>>())
        .unwrap_or_default();
    path_dirs
        .into_iter()
        .chain(extra_dirs())
        .map(|d| d.join(EXE))
        .find(|p| p.is_file())
}

/// 不弹控制台窗口（Windows GUI 进程起子进程默认会闪一个黑框）。
pub(crate) fn command(program: &Path) -> Command {
    #[allow(unused_mut)]
    let mut cmd = Command::new(program);
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        cmd.creation_flags(CREATE_NO_WINDOW);
    }
    cmd
}

/// 跑 `-version` 取版本号；不是能跑的 ffmpeg 时报错。
pub fn probe(path: &Path) -> Result<String, String> {
    let out = command(path)
        .arg("-version")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|e| format!("无法运行 {}：{e}", path.display()))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let first = text.lines().next().unwrap_or_default();
    // `ffmpeg version 7.1.1 Copyright (c) …`
    let mut words = first.split_whitespace();
    match (words.next(), words.next(), words.next()) {
        (Some("ffmpeg"), Some("version"), Some(v)) if out.status.success() => Ok(v.to_owned()),
        _ => Err(format!("{} 不是可用的 ffmpeg", path.display())),
    }
}

/// 按设置（`override_path` 非空时只认它）定位 ffmpeg；结果按覆盖路径缓存，
/// `refresh` 时重新检测（设置页「重新检测」、换了路径）。
pub fn locate(override_path: Option<&str>, refresh: bool) -> Result<FfmpegInfo, String> {
    type Cache = Mutex<Option<(Option<String>, Result<FfmpegInfo, String>)>>;
    static CACHE: OnceLock<Cache> = OnceLock::new();
    let key = override_path
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .map(str::to_owned);
    let cache = CACHE.get_or_init(|| Mutex::new(None));
    if !refresh
        && let Some((k, result)) = cache.lock().unwrap().as_ref()
        && *k == key
    {
        return result.clone();
    }
    let result = match &key {
        Some(p) => {
            let path = PathBuf::from(p);
            if path.is_file() {
                probe(&path).map(|version| FfmpegInfo {
                    path,
                    version,
                    overridden: true,
                })
            } else {
                Err(format!("设置的 ffmpeg 路径不存在：{p}"))
            }
        }
        None => match find_in_path() {
            Some(path) => probe(&path).map(|version| FfmpegInfo {
                path,
                version,
                overridden: false,
            }),
            None => Err("没有找到 ffmpeg".to_owned()),
        },
    };
    *cache.lock().unwrap() = Some((key, result.clone()));
    result
}

/// 在跑的 ffmpeg 进程：stderr 另起线程收（不收满了会卡住它）。
pub(crate) struct Running {
    child: Child,
    stderr: Option<std::thread::JoinHandle<String>>,
}

impl Running {
    pub(crate) fn spawn(mut cmd: Command) -> Result<Self, String> {
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let mut child = cmd.spawn().map_err(|e| format!("无法启动 ffmpeg：{e}"))?;
        let stderr = child.stderr.take().map(|mut err| {
            std::thread::spawn(move || {
                let mut text = String::new();
                let _ = err.read_to_string(&mut text);
                text
            })
        });
        Ok(Self { child, stderr })
    }

    /// 等它结束；`cancel` 置位时杀掉进程。非零退出码时带上 stderr 末尾几行。
    pub(crate) fn wait(mut self, cancel: &AtomicBool) -> Result<(), String> {
        let status = loop {
            if cancel.load(Ordering::Relaxed) {
                let _ = self.child.kill();
                let _ = self.child.wait();
                return Err("已取消".to_owned());
            }
            match self.child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                Err(e) => return Err(format!("等待 ffmpeg 失败：{e}")),
            }
        };
        let log = self.stderr.take().and_then(|h| h.join().ok());
        if status.success() {
            Ok(())
        } else {
            Err(error_text(log.as_deref().unwrap_or_default()))
        }
    }
}

/// ffmpeg stderr → 简短错误（最后两行非空行）。
fn error_text(log: &str) -> String {
    let lines: Vec<&str> = log
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let tail = lines[lines.len().saturating_sub(2)..].join(" / ");
    if tail.is_empty() {
        "ffmpeg 转码失败".to_owned()
    } else {
        format!("ffmpeg：{tail}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_text_keeps_last_lines() {
        assert_eq!(error_text(""), "ffmpeg 转码失败");
        assert_eq!(error_text("a\n\nb\nc\n"), "ffmpeg：b / c");
    }

    #[test]
    fn missing_override_is_an_error() {
        let err = locate(Some("/definitely/not/here/ffmpeg"), true).unwrap_err();
        assert!(err.contains("不存在"), "{err}");
    }
}
