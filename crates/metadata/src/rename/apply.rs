use super::sidecars_of;
use super::{Planned, Status};
use std::fs;
use std::path::Path;
use std::time::Duration;

/// Execute a single plan: `fs::rename` the audio file first (retries 10x150ms in case player/indexer
/// holds a handle, matching folders.rs background rename), then rename each pre-listed sidecar to
/// the new stem. Returns all `(old, new)` moves that occurred plus an optional error — if audio
/// moved but a sidecar failed, the caller still gets the first half to update the library index.
pub fn apply(item: &Planned) -> (Vec<(String, String)>, Option<String>) {
    match &item.status {
        Status::Unchanged => return (Vec::new(), None),
        Status::Ok => {}
        Status::Conflict(reason) | Status::Invalid(reason) => {
            return (Vec::new(), Some(reason.to_string()));
        }
    }
    let src = Path::new(&item.src);
    let dest = Path::new(&item.dest);
    // Find sidecars by old stem before renaming audio (old stem won't match afterwards).
    let sidecars = sidecars_of(src);
    let mut moves = Vec::new();
    if let Err(e) = rename_retry(src, dest) {
        return (
            moves,
            Some(format!("Failed to rename {}: {e}", src.display())),
        );
    }
    moves.push((item.src.clone(), item.dest.clone()));
    let Some(new_stem) = dest.file_stem().map(|s| s.to_string_lossy().into_owned()) else {
        return (moves, None);
    };
    for sidecar in sidecars {
        let Some(ext) = sidecar
            .extension()
            .map(|e| e.to_string_lossy().into_owned())
        else {
            continue;
        };
        let target = dest.with_file_name(format!("{new_stem}.{ext}"));
        match rename_retry(&sidecar, &target) {
            Ok(()) => moves.push((
                sidecar.to_string_lossy().into_owned(),
                target.to_string_lossy().into_owned(),
            )),
            Err(e) => {
                return (
                    moves,
                    Some(format!("Failed to rename {}: {e}", sidecar.display())),
                );
            }
        }
    }
    (moves, None)
}

/// `fs::rename` with retries (file handle contention is common on Windows, matching folders.rs).
fn rename_retry(src: &Path, dest: &Path) -> Result<(), String> {
    let mut last = String::new();
    for attempt in 0..10 {
        match fs::rename(src, dest) {
            Ok(()) => return Ok(()),
            Err(e) => {
                last = e.to_string();
                if attempt < 9 {
                    std::thread::sleep(Duration::from_millis(150));
                }
            }
        }
    }
    Err(last)
}
