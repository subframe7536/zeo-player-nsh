use std::path::{Path, PathBuf};
use std::sync::OnceLock;

/// Scan progress.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct ScanProgress {
    pub scanning: bool,
    /// Processed / total (total is 0 during directory traversal).
    pub done: usize,
    pub total: usize,
    /// File name currently being read.
    pub current: String,
}

/// Application data directory:
/// 1. `ZEO_PLAYER_DATA_DIR` env var if set;
/// 2. `.nsh/dev-data` in debug builds;
/// 3. Portable `./data` directory next to the executable (or next to `*.app` on macOS, like VS Code)
///    if it already exists as a directory (cached once per process);
/// 4. OS data directory (`dirs::data_dir()/ZeoPlayer`).
pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("ZEO_PLAYER_DATA_DIR") {
        return PathBuf::from(dir);
    }
    if cfg!(debug_assertions) {
        // CARGO_MANIFEST_DIR is crates/types: go up two levels to the repo root.
        // Avoid joining `../..` because Windows `StorageFile` rejects paths with `..`
        // (SMTC artwork fails with 0x800700A1).
        let manifest = Path::new(env!("CARGO_MANIFEST_DIR"));
        let root = manifest.ancestors().nth(2).unwrap_or(manifest);
        return root.join(".nsh").join("dev-data");
    }
    static PORTABLE: OnceLock<Option<PathBuf>> = OnceLock::new();
    if let Some(dir) = PORTABLE.get_or_init(|| {
        let exe = std::env::current_exe().ok()?;
        portable_data_dir(&exe, cfg!(target_os = "macos"))
    }) {
        return dir.clone();
    }
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ZeoPlayer")
}

/// Resolves VS Code-style portable `data` directory next to the executable, or next to the
/// `.app` bundle on macOS (`<root>/ZeoPlayer.app/Contents/MacOS/ZeoPlayer` -> `<root>/data`).
fn portable_base_dir(exe: &Path, is_macos: bool) -> Option<&Path> {
    let exe_dir = exe.parent()?;
    if is_macos
        && exe_dir.file_name().is_some_and(|n| n == "MacOS")
        && let Some(contents) = exe_dir.parent()
        && contents.file_name().is_some_and(|n| n == "Contents")
        && let Some(bundle) = contents.parent()
        && bundle.extension().is_some_and(|e| e == "app")
        && let Some(bundle_parent) = bundle.parent()
    {
        return Some(bundle_parent);
    }
    Some(exe_dir)
}

fn portable_data_dir(exe: &Path, is_macos: bool) -> Option<PathBuf> {
    let candidate = portable_base_dir(exe, is_macos)?.join("data");
    candidate.is_dir().then_some(candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn portable_data_next_to_executable() {
        let root = std::env::temp_dir().join(format!("zeo-portable-exe-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        std::fs::create_dir_all(&root).unwrap();
        let exe = root.join("ZeoPlayer.exe");

        assert_eq!(portable_data_dir(&exe, false), None);

        // Regular file named `data` does not activate portable mode.
        std::fs::write(root.join("data"), b"").unwrap();
        assert_eq!(portable_data_dir(&exe, false), None);
        std::fs::remove_file(root.join("data")).unwrap();

        // Directory `data` activates portable mode.
        let data = root.join("data");
        std::fs::create_dir_all(&data).unwrap();
        assert_eq!(portable_data_dir(&exe, false), Some(data));
        std::fs::remove_dir_all(&root).unwrap();
    }

    #[test]
    fn portable_data_next_to_macos_app_bundle() {
        let root = std::env::temp_dir().join(format!("zeo-portable-app-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&root);
        let macos_dir = root.join("ZeoPlayer.app").join("Contents").join("MacOS");
        std::fs::create_dir_all(&macos_dir).unwrap();
        let exe = macos_dir.join("ZeoPlayer");

        // `data` inside Contents/MacOS must be ignored in favor of sibling to `.app`.
        std::fs::create_dir_all(macos_dir.join("data")).unwrap();
        assert_eq!(portable_data_dir(&exe, true), None);

        let bundle_sibling_data = root.join("data");
        std::fs::create_dir_all(&bundle_sibling_data).unwrap();
        assert_eq!(portable_data_dir(&exe, true), Some(bundle_sibling_data));

        // Bare binary outside `.app` on macOS falls back to `<exe_dir>/data`.
        let bare_dir = root.join("bare");
        std::fs::create_dir_all(bare_dir.join("data")).unwrap();
        assert_eq!(
            portable_data_dir(&bare_dir.join("zeo-player"), true),
            Some(bare_dir.join("data"))
        );

        std::fs::remove_dir_all(&root).unwrap();
    }
}
