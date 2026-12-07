use super::*;
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicU64, Ordering};
pub(crate) fn corpus(name: &str) -> Option<PathBuf> {
    for dir in ["zeo-player-test-music", "zeo-player-test-formats"] {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .join(".nsh/tmp")
            .join(dir)
            .join(name);
        if path.is_file() {
            return Some(path);
        }
    }
    None
}

/// Copy to an isolated temp directory (corpus files are shared and must never be modified).
pub(crate) fn scratch(source: &Path) -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!(
        "zeo-tag-write-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    let dest = dir.join(source.file_name().unwrap());
    fs::copy(source, &dest).unwrap();
    dest
}

/// `.zeo-tmp` files in `dir` (tests assert failure paths leave no leftovers).
pub(crate) fn temp_files(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .unwrap()
        .filter_map(|e| e.ok())
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "zeo-tmp"))
        .collect()
}

/// Number of frames decoded in the first 1 second by `Source::open` (written files must stay readable).
pub(crate) fn decoded_frames(path: &Path) -> usize {
    let mut source = zeo_engine::codec::Source::open(path)
        .unwrap_or_else(|e| panic!("failed to decode written {}: {e}", path.display()));
    let mut frames = 0;
    while frames < source.sample_rate as usize {
        match source.next_block() {
            Ok(Some(block)) => frames += block.len() / source.channels.max(1),
            Ok(None) => break,
            Err(e) => panic!("decode error on written {}: {e}", path.display()),
        }
    }
    frames
}

pub(crate) fn edits(pairs: &[(TagField, &str)]) -> TagEdits {
    TagEdits {
        fields: pairs
            .iter()
            .map(|(f, v)| (*f, Edit::Set((*v).to_owned())))
            .collect(),
        cover: None,
        cover_file: None,
        lrc: None,
    }
}
