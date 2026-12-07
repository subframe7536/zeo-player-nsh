use std::fs;
use std::path::Path;

use super::{CoverEdit, Edit};

/// Same-name `.lrc` sidecar lyrics file: `Set` writes atomically (temp file in same dir -> `rename`;
/// updates existing uppercase `.LRC` if present, otherwise creates lowercase `.lrc`); `Clear` deletes
/// the file — an empty file would shadow embedded lyrics, so deleting lets reads fall back to embedded.
pub(crate) fn write_lrc_sidecar(audio: &Path, edit: &Edit) -> Result<(), String> {
    let Some(stem) = audio.file_stem().map(|s| s.to_string_lossy().into_owned()) else {
        return Err(format!("Audio file has no filename {}", audio.display()));
    };
    let Some(dir) = audio.parent() else {
        return Err(format!(
            "Audio file has no parent directory {}",
            audio.display()
        ));
    };
    let lrc = ["lrc", "LRC"]
        .into_iter()
        .map(|ext| dir.join(format!("{stem}.{ext}")))
        .find(|p| p.is_file())
        .unwrap_or_else(|| dir.join(format!("{stem}.lrc")));
    match edit {
        Edit::Keep | Edit::Redecode => Ok(()),
        Edit::Clear => match fs::remove_file(&lrc) {
            Ok(()) => Ok(()),
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
            Err(e) => Err(format!("Failed to delete {}: {e}", lrc.display())),
        },
        Edit::Set(text) => {
            let name = lrc
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let tmp = dir.join(format!(".{name}.zeo-tmp"));
            let result = fs::write(&tmp, text.as_bytes())
                .map_err(|e| format!("Failed to write temp lyrics file: {e}"))
                .and_then(|()| {
                    fs::rename(&tmp, &lrc)
                        .map_err(|e| format!("Failed to replace lyrics file: {e}"))
                });
            if result.is_err() {
                let _ = fs::remove_file(&tmp);
            }
            result
        }
    }
}

/// Same-name image sidecar: `Replace` atomically writes `<stem>.<ext>` (`mime` -> `jpg` / `png` / `webp`;
/// bmp / gif are not recognized when reading sidecars so transcode to PNG first), updating an existing
/// same-extension (case variant) file if present; afterwards deletes old sidecars with other extensions —
/// `jpg` comes first in read order so a leftover `.jpg` would shadow a newly written `.png`. `Remove`
/// deletes same-name image files (no-op if absent). Neither touches the audio file.
pub(crate) fn write_cover_sidecar(audio: &Path, edit: &CoverEdit) -> Result<(), String> {
    let Some(stem) = audio.file_stem().map(|s| s.to_string_lossy().into_owned()) else {
        return Err(format!("Audio file has no filename {}", audio.display()));
    };
    let Some(dir) = audio.parent() else {
        return Err(format!(
            "Audio file has no parent directory {}",
            audio.display()
        ));
    };
    match edit {
        CoverEdit::Remove => {
            for old in crate::covers::sidecar_files(audio) {
                fs::remove_file(&old)
                    .map_err(|e| format!("Failed to delete {}: {e}", old.display()))?;
            }
            Ok(())
        }
        CoverEdit::Replace { data, mime } => {
            let (data, ext) = match mime.as_str() {
                "image/jpeg" => (data.clone(), "jpg"),
                "image/png" => (data.clone(), "png"),
                "image/webp" => (data.clone(), "webp"),
                _ => {
                    let img = image::load_from_memory(data)
                        .map_err(|e| format!("Failed to decode cover image: {e}"))?;
                    let mut png = std::io::Cursor::new(Vec::new());
                    img.write_to(&mut png, image::ImageFormat::Png)
                        .map_err(|e| format!("Failed to transcode cover to PNG: {e}"))?;
                    (png.into_inner(), "png")
                }
            };
            // Update existing sidecar with the same extension (case variant) if present (same strategy as `.lrc`).
            let target = crate::covers::sidecar_files(audio)
                .into_iter()
                .find(|p| {
                    p.extension()
                        .and_then(|e| e.to_str())
                        .is_some_and(|e| e.eq_ignore_ascii_case(ext))
                })
                .unwrap_or_else(|| dir.join(format!("{stem}.{ext}")));
            let name = target
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            let tmp = dir.join(format!(".{name}.zeo-tmp"));
            let result = fs::write(&tmp, &data)
                .map_err(|e| format!("Failed to write temp cover file: {e}"))
                .and_then(|()| {
                    fs::rename(&tmp, &target)
                        .map_err(|e| format!("Failed to replace cover file: {e}"))
                });
            if result.is_err() {
                let _ = fs::remove_file(&tmp);
            }
            result?;
            for old in crate::covers::sidecar_files(audio) {
                if old != target {
                    fs::remove_file(&old).map_err(|e| {
                        format!("Failed to delete old cover {}: {e}", old.display())
                    })?;
                }
            }
            Ok(())
        }
    }
}
