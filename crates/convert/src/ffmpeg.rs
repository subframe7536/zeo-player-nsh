//! ffmpeg CLI wrapper: locate binary (settings override -> PATH -> common install
//! locations), probe version, and run cancellable transcode processes.

use std::io::Read;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Mutex, OnceLock};
use std::time::Duration;

/// Located ffmpeg binary info.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct FfmpegInfo {
    pub path: PathBuf,
    /// Version string from the first line of `ffmpeg -version` (e.g. `7.1.1`).
    pub version: String,
    /// Whether this path came from the settings override (otherwise auto-detected).
    pub overridden: bool,
}

#[cfg(target_os = "windows")]
const EXE: &str = "ffmpeg.exe";
#[cfg(not(target_os = "windows"))]
const EXE: &str = "ffmpeg";

/// Common locations outside PATH: GUI apps launched from Finder / Start Menu
/// don't inherit shell PATH (Homebrew, winget, scoop, choco aren't in default PATH).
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

/// Search for ffmpeg in PATH and common install locations.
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

/// Suppress console window (Windows GUI processes flash a console box by default).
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

/// Run `-version` and extract the version string; errors if not a working ffmpeg.
pub fn probe(path: &Path) -> Result<String, String> {
    let out = command(path)
        .arg("-version")
        .stdin(Stdio::null())
        .stderr(Stdio::null())
        .output()
        .map_err(|e| format!("Failed to run {}: {e}", path.display()))?;
    let text = String::from_utf8_lossy(&out.stdout);
    let first = text.lines().next().unwrap_or_default();
    // `ffmpeg version 7.1.1 Copyright (c) …`
    let mut words = first.split_whitespace();
    match (words.next(), words.next(), words.next()) {
        (Some("ffmpeg"), Some("version"), Some(v)) if out.status.success() => Ok(v.to_owned()),
        _ => Err(format!("{} is not a valid ffmpeg binary", path.display())),
    }
}

/// Locate ffmpeg per settings (uses `override_path` exclusively if non-empty);
/// caches by override path and re-probes when `refresh` is true.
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
                Err(format!("Configured ffmpeg path does not exist: {p}"))
            }
        }
        None => match find_in_path() {
            Some(path) => probe(&path).map(|version| FfmpegInfo {
                path,
                version,
                overridden: false,
            }),
            None => Err("ffmpeg not found".to_owned()),
        },
    };
    *cache.lock().unwrap() = Some((key, result.clone()));
    result
}

/// Running ffmpeg process: drains stderr on a separate thread to avoid pipe deadlock.
pub(crate) struct Running {
    child: Child,
    stderr: Option<std::thread::JoinHandle<String>>,
}

impl Running {
    pub(crate) fn spawn(mut cmd: Command) -> Result<Self, String> {
        cmd.stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::piped());
        let mut child = cmd
            .spawn()
            .map_err(|e| format!("Failed to launch ffmpeg: {e}"))?;
        let stderr = child.stderr.take().map(|mut err| {
            std::thread::spawn(move || {
                let mut text = String::new();
                let _ = err.read_to_string(&mut text);
                text
            })
        });
        Ok(Self { child, stderr })
    }

    /// Wait for completion; kills the process if `cancel` is set. Includes tail of stderr on non-zero exit.
    pub(crate) fn wait(mut self, cancel: &AtomicBool) -> Result<(), String> {
        let status = loop {
            if cancel.load(Ordering::Relaxed) {
                let _ = self.child.kill();
                let _ = self.child.wait();
                return Err("Cancelled".to_owned());
            }
            match self.child.try_wait() {
                Ok(Some(status)) => break status,
                Ok(None) => std::thread::sleep(Duration::from_millis(50)),
                Err(e) => return Err(format!("Failed waiting for ffmpeg: {e}")),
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

/// ffmpeg stderr -> short error (last two non-empty lines).
fn error_text(log: &str) -> String {
    let lines: Vec<&str> = log
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .collect();
    let tail = lines[lines.len().saturating_sub(2)..].join(" / ");
    if tail.is_empty() {
        "ffmpeg transcode failed".to_owned()
    } else {
        format!("ffmpeg: {tail}")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn error_text_keeps_last_lines() {
        assert_eq!(error_text(""), "ffmpeg transcode failed");
        assert_eq!(error_text("a\n\nb\nc\n"), "ffmpeg: b / c");
    }

    #[test]
    fn missing_override_is_an_error() {
        let err = locate(Some("/definitely/not/here/ffmpeg"), true).unwrap_err();
        assert!(err.contains("does not exist"), "{err}");
    }
}
