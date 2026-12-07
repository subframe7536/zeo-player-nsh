use std::path::PathBuf;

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

/// Application data directory (overridable via `ZEO_PLAYER_DATA_DIR`; debug builds
/// write to `.nsh/dev-data` in the repo without touching system dirs; release builds
/// use the OS data directory).
pub fn data_dir() -> PathBuf {
    if let Some(dir) = std::env::var_os("ZEO_PLAYER_DATA_DIR") {
        return PathBuf::from(dir);
    }
    if cfg!(debug_assertions) {
        // CARGO_MANIFEST_DIR is crates/types: go up two levels to the repo root.
        // Avoid joining `../..` because Windows `StorageFile` rejects paths with `..`
        // (SMTC artwork fails with 0x800700A1).
        let manifest = std::path::Path::new(env!("CARGO_MANIFEST_DIR"));
        let root = manifest.ancestors().nth(2).unwrap_or(manifest);
        return root.join(".nsh").join("dev-data");
    }
    dirs::data_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("ZeoPlayer")
}
