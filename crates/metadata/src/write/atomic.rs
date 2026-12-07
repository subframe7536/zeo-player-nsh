use std::fs;
use std::path::{Path, PathBuf};

use super::apply_tag_edits;
use super::{Edit, TagEdits, TagField};
use crate::{parse_gain, parse_peak};
use lofty::ape::{APE_PICTURE_TYPES, ApeItem, ApeTag};
use lofty::config::{ParseOptions, WriteOptions};
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::probe::Probe;
use lofty::tag::{ItemValue, Tag, TagExt, TagType};

/// Validate numeric fields before copying the file: track/disc must be positive integers,
/// year must fit in `u16`; invalid values error out immediately without touching the file.
pub(crate) fn validate(edits: &TagEdits) -> Result<(), String> {
    for (field, edit) in &edits.fields {
        let Edit::Set(raw) = edit else { continue };
        let value = raw.trim();
        if value.is_empty() {
            continue; // Whitespace-only = Clear
        }
        match field {
            TagField::Track | TagField::TrackTotal | TagField::Disc | TagField::DiscTotal => {
                match value.parse::<u32>() {
                    Ok(n) if n > 0 => {}
                    _ => return Err(format!("{} must be a positive integer", field.label())),
                }
            }
            TagField::Year => {
                if value.parse::<u16>().is_err() {
                    return Err("Year must be an integer".to_owned());
                }
            }
            TagField::Rating => match value.parse::<u8>() {
                Ok(1..=5) => {}
                _ => return Err(format!("{} must be an integer from 1 to 5", field.label())),
            },
            TagField::TrackGain | TagField::AlbumGain => {
                if parse_gain(value).is_none() {
                    return Err(format!(
                        "{} must be a number between -60 and 60 (dB)",
                        field.label()
                    ));
                }
            }
            TagField::TrackPeak | TagField::AlbumPeak => {
                if parse_peak(value).is_none() {
                    return Err(format!("{} must be a positive number", field.label()));
                }
            }
            _ => {}
        }
    }
    Ok(())
}

/// `rename` only requires directory write permission: a read-only file is silently replaced on Unix
/// (whereas Windows fails at `rename`); open for write once to check real permissions without modifying.
pub(crate) fn ensure_writable(path: &Path) -> Result<(), String> {
    fs::OpenOptions::new()
        .write(true)
        .open(path)
        .map(|_| ())
        .map_err(|e| format!("File is not writable {}: {e}", path.display()))
}

/// Same-directory temp file: `.<filename>.zeo-tmp`.
pub(crate) fn temp_path(target: &Path) -> Result<PathBuf, String> {
    let dir = target
        .parent()
        .ok_or_else(|| "File path has no parent directory".to_owned())?;
    let name = target
        .file_name()
        .ok_or_else(|| "File path has no filename".to_owned())?;
    Ok(dir.join(format!(".{}.zeo-tmp", name.to_string_lossy())))
}

/// Grant only owner write permission: `Permissions::set_readonly(false)` on Unix makes the file
/// world-writable.
pub(crate) fn owner_writable(mut permissions: fs::Permissions) -> fs::Permissions {
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        permissions.set_mode(permissions.mode() | 0o200);
    }
    #[cfg(not(unix))]
    {
        #[allow(clippy::permissions_set_readonly_false)]
        permissions.set_readonly(false);
    }
    permissions
}

/// Copy -> edit tags on copy and save -> restore permissions -> rename overwrite.
/// On any `Err`, the caller deletes the temp file.
/// Rewrite APE tags (.ape / .wv / .mpc) via `ApeTag`. When lofty saves APE tags through generic
/// `TaggedFile`, it only writes mapped text items (`tagitems_into_ape`): new covers cannot be written
/// and existing `Cover Art (…)` pictures or custom items would be dropped. `ApeTag::from` merges
/// leftover custom items (including original covers) and converts generic tag pictures to binary items.
/// `cover_changed`: cover was modified — clear all picture keys first, then write pictures from
/// the generic tag (`apply_cover` result; empty if removed).
fn save_ape_tag(tmp: &Path, tag: &Tag, cover_changed: bool) -> Result<(), String> {
    let mut ape = ApeTag::from(tag.clone());
    if cover_changed {
        for key in APE_PICTURE_TYPES {
            ape.remove(key);
        }
        for picture in tag.pictures() {
            let pic_type = picture.pic_type();
            let Some(key) = pic_type.as_ape_key() else {
                continue;
            };
            let item = ApeItem::new(key.to_owned(), ItemValue::Binary(picture.as_ape_bytes()))
                .map_err(|e| format!("Failed to write cover: {e}"))?;
            ape.insert(item);
        }
    }
    ape.save_to_path(tmp, WriteOptions::default())
        .map_err(|e| format!("Failed to write tags: {e}"))
}

pub(crate) fn write_temp(target: &Path, tmp: &Path, edits: &TagEdits) -> Result<(), String> {
    fs::copy(target, tmp).map_err(|e| format!("Failed to copy to temp file: {e}"))?;
    // `fs::copy` preserves source read-only attribute; make temp writable, then restore permissions afterwards.
    let permissions = fs::metadata(tmp)
        .map_err(|e| format!("Failed to read temp file metadata: {e}"))?
        .permissions();
    fs::set_permissions(tmp, owner_writable(permissions.clone()))
        .map_err(|e| format!("Failed to set temp file permissions: {e}"))?;
    // Temp filename has `.zeo-tmp` extension so lofty's type guessing fails —
    // force parse using the `FileType` probed from the original file.
    let file_type = Probe::open(target)
        .ok()
        .and_then(|p| p.guess_file_type().ok())
        .and_then(|p| p.file_type())
        .ok_or_else(|| format!("Unrecognized file type {}", target.display()))?;
    let mut tagged = Probe::open(tmp)
        .map_err(|e| format!("Failed to read tags: {e}"))?
        .set_file_type(file_type)
        .options(ParseOptions::new().read_properties(false))
        .read()
        .map_err(|e| format!("Failed to read tags: {e}"))?;
    apply_tag_edits(&mut tagged, edits)?;
    tagged
        .save_to_path(tmp, WriteOptions::default())
        .map_err(|e| format!("Failed to write tags: {e}"))?;
    if let Some(tag) = tagged.tag(TagType::Ape) {
        save_ape_tag(tmp, tag, edits.cover.is_some())?;
    }
    fs::set_permissions(tmp, permissions)
        .map_err(|e| format!("Failed to restore permissions: {e}"))?;
    fs::rename(tmp, target).map_err(|e| format!("Failed to replace original file: {e}"))
}
