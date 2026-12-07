use std::fs;
use std::path::Path;

use super::read::read_tag_type;
use super::{CoverEdit, Edit, TagEdits, TagField};
use super::{
    ensure_writable, temp_path, validate, write_cover_sidecar, write_lrc_sidecar, write_temp,
};
use crate::{pair, parse_gain, parse_peak};
use lofty::file::{TaggedFile, TaggedFileExt};
use lofty::picture::{MimeType, Picture, PictureType};
use lofty::tag::items::Timestamp;
use lofty::tag::items::popularimeter::{Popularimeter, StarRating};
use lofty::tag::{Accessor, ItemKey, Tag, TagItem, TagType};

/// Apply `edits` to `path`'s tags: atomic write (copy to same-dir `.<filename>.zeo-tmp`
/// -> lofty write -> `rename` overwrite); original file is untouched on any failure.
/// Numeric fields are validated before copying. Writing only `.lrc` sidecar (`edits.lrc`) does not touch audio.
pub fn write_tags(path: &Path, edits: &TagEdits) -> Result<(), String> {
    // Resolve mojibake repair to concrete Set first (reads full text); callers usually resolve already, fallback here.
    let resolved;
    let edits = if edits.has_redecode() {
        let mut copy = edits.clone();
        super::resolve_redecode(path, &mut copy)?;
        resolved = copy;
        &resolved
    } else {
        edits
    };
    if let Some((cue_path, track_no)) = crate::cue::split(path) {
        return super::cue::write_cue_batch(&cue_path, &[(track_no, edits)]);
    }
    validate(edits)?;
    // Write to the real file pointed to by a symlink (leaving the symlink itself intact).
    let target =
        fs::canonicalize(path).map_err(|e| format!("Cannot access {}: {e}", path.display()))?;
    if edits.has_tag_changes() {
        ensure_writable(&target)?;
        let tmp = temp_path(&target)?;
        let result = write_temp(&target, &tmp, edits);
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        // Stop on tag write failure so `.lrc` is not touched either (retried together).
        result?;
    }
    if let Some(lrc) = &edits.lrc {
        write_lrc_sidecar(&target, lrc)?;
    }
    if let Some(cover_file) = &edits.cover_file {
        write_cover_sidecar(&target, cover_file)?;
    }
    Ok(())
}

/// Select a tag and apply all edits (matching music-tag-native's `tag_mut`):
/// after writing primary tag, sync existing ID3v1 (skipping unsupported fields) so stale values don't linger.
pub(crate) fn apply_tag_edits(tagged: &mut TaggedFile, edits: &TagEdits) -> Result<(), String> {
    write_tag(tagged, &|tag| apply_edits(tag, edits))?;
    if tagged.primary_tag_type() != TagType::Id3v1
        && let Some(id3v1) = tagged.tag_mut(TagType::Id3v1)
    {
        let _ = apply_edits(id3v1, edits);
    }
    Ok(())
}

/// Choose the tag `f` writes to (matching music-tag-native's `write_tag`):
/// - use primary tag if present;
/// - otherwise try the tag used for reading (e.g. APE on MP3), falling back to a newly created
///   primary tag seeded with the existing tag's items and pictures if a field isn't supported;
/// - ID3v1 never receives direct writes (cannot store pictures, truncates text);
/// - removal-only edits do not create a new tag (creating one would just switch `tagType` while
///   existing tags still lose the removed fields as usual).
fn write_tag(
    tagged: &mut TaggedFile,
    f: &dyn Fn(&mut Tag) -> Result<(), String>,
) -> Result<(), String> {
    let primary_type = tagged.primary_tag_type();
    if let Some(tag) = tagged.tag_mut(primary_type) {
        return f(tag);
    }

    let existing_type = read_tag_type(tagged);
    let existing_error = match existing_type {
        Some(tag_type) if tag_type != TagType::Id3v1 => match tagged.tag_mut(tag_type).map(f) {
            Some(Ok(())) => return Ok(()),
            Some(Err(error)) => Some(error),
            None => None,
        },
        _ => None,
    };

    let mut candidate = Tag::new(primary_type);
    if let Some(existing) = existing_type.and_then(|tag_type| tagged.tag(tag_type)) {
        seed_tag(&mut candidate, existing);
    }
    let seed = candidate.clone();
    match f(&mut candidate) {
        Ok(()) => {
            if !only_removes(&seed, &candidate) {
                tagged.insert_tag(candidate);
            }
            Ok(())
        }
        Err(error) => Err(existing_error.unwrap_or(error)),
    }
}

/// Copy `src` items and pictures to `dest` of another tag type: items unmapped in target type
/// are skipped (`push` preserves multi-value items unlike `insert`); both lyrics keys are swapped
/// according to target type (this plan doesn't write lyrics, but copying old tags must carry them).
fn seed_tag(dest: &mut Tag, src: &Tag) {
    for item in src.items() {
        if dest.push(item.clone()) {
            continue;
        }
        let alternate = match item.key() {
            ItemKey::Lyrics => ItemKey::UnsyncLyrics,
            ItemKey::UnsyncLyrics => ItemKey::Lyrics,
            _ => continue,
        };
        if src.get(alternate).is_some() {
            continue;
        }
        dest.push(TagItem::new(alternate, item.value().clone()));
    }
    for picture in src.pictures() {
        dest.push_picture(picture.clone());
    }
}

/// `after` only removed items/pictures relative to `before` (nothing added or modified).
fn only_removes(before: &Tag, after: &Tag) -> bool {
    after
        .items()
        .all(|item| before.items().any(|existing| existing == item))
        && after
            .pictures()
            .iter()
            .all(|picture| before.pictures().contains(picture))
}

/// Write a text item: `Tag::insert_text` returns `false` and silently drops the value when the tag
/// type does not support `ItemKey` — must check return value to avoid reporting success on a no-op.
fn insert_text_checked(
    tag: &mut Tag,
    item_key: ItemKey,
    field: &str,
    text: String,
) -> Result<(), String> {
    if tag.insert_text(item_key, text) {
        return Ok(());
    }
    Err(format!(
        "{field} is not supported by {:?} tags",
        tag.tag_type()
    ))
}

/// Leap-year Feb 29.
fn days_in_month(year: u16, month: u8) -> u8 {
    match month {
        2 if (year.is_multiple_of(4) && !year.is_multiple_of(100)) || year.is_multiple_of(400) => {
            29
        }
        2 => 28,
        4 | 6 | 9 | 11 => 30,
        _ => 31,
    }
}

/// Replace year while preserving month/day/time; clamp invalid dates (e.g. Feb 29).
fn with_year(existing: Option<Timestamp>, year: u16) -> Timestamp {
    let mut date = existing.unwrap_or_default();
    date.year = year;
    if let (Some(month), Some(day)) = (date.month, date.day) {
        date.day = Some(day.min(days_in_month(year, month)));
    }
    date
}

fn apply_edits(tag: &mut Tag, edits: &TagEdits) -> Result<(), String> {
    for (field, edit) in &edits.fields {
        apply_field(tag, *field, edit)?;
    }
    if let Some(cover) = &edits.cover {
        apply_cover(tag, cover);
    }
    Ok(())
}

fn apply_field(tag: &mut Tag, field: TagField, edit: &Edit) -> Result<(), String> {
    match edit {
        // `Redecode` was resolved to Set/Keep at `write_tags` entry; kept here only as fallback.
        Edit::Keep | Edit::Redecode => Ok(()),
        Edit::Clear => clear_field(tag, field),
        Edit::Set(raw) => {
            let value = raw.trim();
            if value.is_empty() {
                clear_field(tag, field)
            } else {
                set_field(tag, field, value)
            }
        }
    }
}

fn clear_field(tag: &mut Tag, field: TagField) -> Result<(), String> {
    match field {
        // `remove_date` clears both `Year` and `RecordingDate`.
        TagField::Year => tag.remove_date(),
        // `read_meta` reads both singular and plural keys: deleting only one leaves the old value visible.
        TagField::Artist => {
            tag.remove_key(ItemKey::TrackArtist);
            tag.remove_key(ItemKey::TrackArtists);
        }
        TagField::AlbumArtist => {
            tag.remove_key(ItemKey::AlbumArtist);
            tag.remove_key(ItemKey::AlbumArtists);
        }
        // Combined `"n/m"` like `TRACKNUMBER="3/12"`: preserve total in its own key before clearing
        // the number (otherwise `/12` is lost too).
        TagField::Track => {
            preserve_pair_total(tag, ItemKey::TrackNumber, ItemKey::TrackTotal);
            tag.remove_key(ItemKey::TrackNumber);
        }
        TagField::Disc => {
            preserve_pair_total(tag, ItemKey::DiscNumber, ItemKey::DiscTotal);
            tag.remove_key(ItemKey::DiscNumber);
        }
        // When clearing total, also strip `/total` suffix from the number key (otherwise total is still read back).
        TagField::TrackTotal => {
            strip_pair_total(tag, ItemKey::TrackNumber);
            tag.remove_key(ItemKey::TrackTotal);
        }
        TagField::DiscTotal => {
            strip_pair_total(tag, ItemKey::DiscNumber);
            tag.remove_key(ItemKey::DiscTotal);
        }
        // Two lyrics keys (`LYRICS` / `UNSYNCEDLYRICS`): reader checks `Lyrics` then falls back;
        // deleting only one leaves the old value visible.
        TagField::Lyrics => {
            tag.remove_key(ItemKey::Lyrics);
            tag.remove_key(ItemKey::UnsyncLyrics);
        }
        // Two publisher keys (`Publisher` first, `Label` fallback): deleting only one leaves old value visible.
        TagField::Publisher => {
            tag.remove_key(ItemKey::Publisher);
            tag.remove_key(ItemKey::Label);
        }
        _ => tag.remove_key(field.key()),
    }
    Ok(())
}

/// When `key` is `"n/total"`, trim it to `"n"` (removing the `/total` suffix).
fn strip_pair_total(tag: &mut Tag, key: ItemKey) {
    let (number, total) = pair(tag, key);
    if let (Some(number), Some(_)) = (number, total) {
        let _ = tag.insert_text(key, number.to_string());
    }
}

/// Extract `total` from `"n/total"` into `total_key` so subsequent `Set`/`Clear` on `key` doesn't lose the total.
fn preserve_pair_total(tag: &mut Tag, key: ItemKey, total_key: ItemKey) {
    if tag.get(total_key).is_some() {
        return;
    }
    let (_, total) = pair(tag, key);
    if let Some(total) = total {
        let _ = tag.insert_text(total_key, total.to_string());
    }
}

fn set_field(tag: &mut Tag, field: TagField, value: &str) -> Result<(), String> {
    match field {
        TagField::Year => set_year(tag, value),
        // Combined `"n/m"`: extract `m` to the separate total key before writing the number.
        TagField::Track => {
            preserve_pair_total(tag, ItemKey::TrackNumber, ItemKey::TrackTotal);
            insert_text_checked(tag, ItemKey::TrackNumber, field.label(), value.to_owned())
        }
        TagField::Disc => {
            preserve_pair_total(tag, ItemKey::DiscNumber, ItemKey::DiscTotal);
            insert_text_checked(tag, ItemKey::DiscNumber, field.label(), value.to_owned())
        }
        // Strip `/total` suffix from the number key when writing total: `read_meta` prefers combined
        // form, which would otherwise shadow the newly written separate total key.
        TagField::TrackTotal => {
            strip_pair_total(tag, ItemKey::TrackNumber);
            insert_text_checked(tag, ItemKey::TrackTotal, field.label(), value.to_owned())
        }
        TagField::DiscTotal => {
            strip_pair_total(tag, ItemKey::DiscNumber);
            insert_text_checked(tag, ItemKey::DiscTotal, field.label(), value.to_owned())
        }
        // Clear plural key after writing singular key so `joined` doesn't read back `"new; old"`.
        TagField::Artist => {
            insert_text_checked(tag, ItemKey::TrackArtist, field.label(), value.to_owned())?;
            tag.remove_key(ItemKey::TrackArtists);
            Ok(())
        }
        TagField::AlbumArtist => {
            insert_text_checked(tag, ItemKey::AlbumArtist, field.label(), value.to_owned())?;
            tag.remove_key(ItemKey::AlbumArtists);
            Ok(())
        }
        // Lyrics: try `Lyrics` first, falling back to `UnsyncLyrics` if unsupported;
        // clear the other key so stale values don't conflict with read order.
        TagField::Lyrics => {
            let key = if tag.insert_text(ItemKey::Lyrics, value.to_owned()) {
                ItemKey::Lyrics
            } else {
                insert_text_checked(tag, ItemKey::UnsyncLyrics, field.label(), value.to_owned())?;
                ItemKey::UnsyncLyrics
            };
            tag.remove_key(if key == ItemKey::Lyrics {
                ItemKey::UnsyncLyrics
            } else {
                ItemKey::Lyrics
            });
            Ok(())
        }
        // Write Publisher and clear Label alias (Publisher takes precedence on read, so old Label won't linger).
        TagField::Publisher => {
            insert_text_checked(tag, ItemKey::Publisher, field.label(), value.to_owned())?;
            tag.remove_key(ItemKey::Label);
            Ok(())
        }
        // Rating written as Popularimeter text (`email|stars|play_count`): preserve existing email
        // and play counter if present, otherwise use MusicBee format.
        TagField::Rating => {
            let star = match value.parse::<u8>() {
                Ok(1) => StarRating::One,
                Ok(2) => StarRating::Two,
                Ok(3) => StarRating::Three,
                Ok(4) => StarRating::Four,
                Ok(5) => StarRating::Five,
                _ => return Err(format!("{} must be an integer from 1 to 5", field.label())),
            };
            let pop = match tag.ratings().next() {
                Some(p) => Popularimeter::custom(p.email().to_owned(), star, p.play_counter),
                None => Popularimeter::musicbee(star, 0),
            };
            tag.remove_key(ItemKey::Popularimeter);
            insert_text_checked(tag, ItemKey::Popularimeter, field.label(), pop.to_string())
        }
        // ReplayGain: gain formatted as `-6.50 dB`, peak as 6 decimals; normalized by `parse_*`
        // on readback so UI matches what was written.
        TagField::TrackGain | TagField::AlbumGain => {
            let gain = parse_gain(value).ok_or_else(|| {
                format!("{} must be a number between -60 and 60 (dB)", field.label())
            })?;
            insert_text_checked(tag, field.key(), field.label(), format!("{gain:.2} dB"))
        }
        TagField::TrackPeak | TagField::AlbumPeak => {
            let peak = parse_peak(value)
                .ok_or_else(|| format!("{} must be a positive number", field.label()))?;
            insert_text_checked(tag, field.key(), field.label(), format!("{peak:.6}"))
        }
        _ => insert_text_checked(tag, field.key(), field.label(), value.to_owned()),
    }
}

/// Year: write `RecordingDate` (preserving existing month/day/time) and clear legacy `Year` key;
/// fall back to `Year` if tag type does not support `RecordingDate`.
fn set_year(tag: &mut Tag, value: &str) -> Result<(), String> {
    let year: u16 = value
        .parse()
        .map_err(|_| "Year must be an integer".to_owned())?;
    let date = with_year(tag.date(), year);
    if tag.insert_text(ItemKey::RecordingDate, date.to_string()) {
        tag.remove_key(ItemKey::Year);
        Ok(())
    } else {
        insert_text_checked(tag, ItemKey::Year, "Year", year.to_string())
    }
}

/// Cover replace/remove. ID3v1 cannot store pictures, so skip it (synced in `apply_tag_edits`).
fn apply_cover(tag: &mut Tag, cover: &CoverEdit) {
    if tag.tag_type() == TagType::Id3v1 {
        return;
    }
    let clear = |tag: &mut Tag| {
        for i in (0..tag.picture_count() as usize).rev() {
            tag.remove_picture(i);
        }
    };
    match cover {
        CoverEdit::Replace { data, mime } => {
            clear(tag);
            tag.push_picture(
                Picture::unchecked(data.clone())
                    .pic_type(PictureType::CoverFront)
                    .mime_type(MimeType::from_str(mime))
                    .build(),
            );
        }
        CoverEdit::Remove => clear(tag),
    }
}
