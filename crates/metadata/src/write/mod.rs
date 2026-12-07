//! Tag write-back: copy the original file to a same-dir temp file `.<filename>.zeo-tmp`,
//! edit tags on the copy with lofty, and atomically overwrite the original via `rename` on success;
//! if any step fails, delete the temp file and leave the original untouched.
//!
//! Tag selection and field mapping match music-tag-native: write to the primary tag
//! (`primary_tag_type()`); if absent, try the tag used for reading first (non-ID3v1),
//! falling back to a newly created primary tag seeded from the existing tag's items and pictures;
//! ID3v1 is only synced and never receives direct writes.

mod apply;
mod atomic;
mod cue;
mod read;
mod sidecar;
#[cfg(test)]
mod tests_edge;
#[cfg(test)]
mod tests_tags;
#[cfg(test)]
pub(crate) mod testutil;

pub(crate) use apply::apply_tag_edits;
pub use apply::write_tags;
pub(crate) use atomic::*;
pub use cue::write_cue_batch;
pub use read::{read_fields, read_row};
pub(crate) use sidecar::*;

use std::fs;
use std::path::Path;

use lofty::tag::ItemKey;

/// Editable tag fields (one per input in the "Edit Metadata" dialog).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, PartialOrd, Ord)]
pub enum TagField {
    Title,
    Artist,
    Album,
    AlbumArtist,
    Genre,
    Year,
    Track,
    TrackTotal,
    Disc,
    DiscTotal,
    Composer,
    Comment,
    Lyrics,
    Conductor,
    Lyricist,
    Publisher,
    Copyright,
    Rating,
    TrackGain,
    TrackPeak,
    AlbumGain,
    AlbumPeak,
}

impl TagField {
    /// All fields (key set returned by [`read_fields`]).
    pub const ALL: [TagField; 22] = [
        TagField::Title,
        TagField::Artist,
        TagField::Album,
        TagField::AlbumArtist,
        TagField::Genre,
        TagField::Year,
        TagField::Track,
        TagField::TrackTotal,
        TagField::Disc,
        TagField::DiscTotal,
        TagField::Composer,
        TagField::Comment,
        TagField::Lyrics,
        TagField::Conductor,
        TagField::Lyricist,
        TagField::Publisher,
        TagField::Copyright,
        TagField::Rating,
        TagField::TrackGain,
        TagField::TrackPeak,
        TagField::AlbumGain,
        TagField::AlbumPeak,
    ];

    /// Stable field ID (for persisting tag history snapshots; never persist `label`, which is for display).
    pub fn id(self) -> String {
        format!("{self:?}")
    }

    /// Inverse of [`TagField::id`]; returns `None` if unknown (e.g. a field removed between versions).
    pub fn from_id(id: &str) -> Option<TagField> {
        TagField::ALL.into_iter().find(|f| f.id() == id)
    }

    /// Field name used in error messages.
    pub fn label(self) -> &'static str {
        match self {
            TagField::Title => "Title",
            TagField::Artist => "Artist",
            TagField::Album => "Album",
            TagField::AlbumArtist => "Album Artist",
            TagField::Genre => "Genre",
            TagField::Year => "Year",
            TagField::Track => "Track Number",
            TagField::TrackTotal => "Total Tracks",
            TagField::Disc => "Disc Number",
            TagField::DiscTotal => "Total Discs",
            TagField::Composer => "Composer",
            TagField::Comment => "Comment",
            TagField::Lyrics => "Lyrics",
            TagField::Conductor => "Conductor",
            TagField::Lyricist => "Lyricist",
            TagField::Publisher => "Publisher",
            TagField::Copyright => "Copyright",
            TagField::Rating => "Rating",
            TagField::TrackGain => "Track Gain",
            TagField::TrackPeak => "Track Peak",
            TagField::AlbumGain => "Album Gain",
            TagField::AlbumPeak => "Album Peak",
        }
    }

    /// `ItemKey` for direct text writes (Artist / AlbumArtist / Year take special paths;
    /// used here by `Clear` to remove the primary key).
    fn key(self) -> ItemKey {
        match self {
            TagField::Title => ItemKey::TrackTitle,
            TagField::Artist => ItemKey::TrackArtist,
            TagField::Album => ItemKey::AlbumTitle,
            TagField::AlbumArtist => ItemKey::AlbumArtist,
            TagField::Genre => ItemKey::Genre,
            TagField::Year => ItemKey::Year,
            TagField::Track => ItemKey::TrackNumber,
            TagField::TrackTotal => ItemKey::TrackTotal,
            TagField::Disc => ItemKey::DiscNumber,
            TagField::DiscTotal => ItemKey::DiscTotal,
            TagField::Composer => ItemKey::Composer,
            TagField::Comment => ItemKey::Comment,
            TagField::Lyrics => ItemKey::Lyrics,
            TagField::Conductor => ItemKey::Conductor,
            TagField::Lyricist => ItemKey::Lyricist,
            TagField::Publisher => ItemKey::Publisher,
            TagField::Copyright => ItemKey::CopyrightMessage,
            TagField::Rating => ItemKey::Popularimeter,
            TagField::TrackGain => ItemKey::ReplayGainTrackGain,
            TagField::TrackPeak => ItemKey::ReplayGainTrackPeak,
            TagField::AlbumGain => ItemKey::ReplayGainAlbumGain,
            TagField::AlbumPeak => ItemKey::ReplayGainAlbumPeak,
        }
    }
}

/// Edit to a single field.
#[derive(Debug, Clone, PartialEq)]
pub enum Edit {
    /// Leave untouched (never produced by single-edit dialog; placeholder for "Keep" in batch edit).
    Keep,
    /// Set to a new value; whitespace-only is equivalent to `Clear`.
    Set(String),
    /// Remove this field.
    Clear,
    /// Best-effort automatic mojibake repair (`export::fix_mojibake`; used by batch "Fix Mojibake",
    /// supporting only Lyrics and Comment whose full text lives only in the file while the table
    /// shows a truncated preview). Resolved to a concrete `Set` (or `Keep` if unfixable) by
    /// [`resolve_redecode`] before writing.
    Redecode,
}

/// Cover edit (`TagEdits::cover == None` means leave untouched).
#[derive(Debug, Clone, PartialEq)]
pub enum CoverEdit {
    /// Replace with a new cover (raw bytes + MIME type); replaces all embedded pictures in the
    /// file — the UI only shows the first picture as cover, so leaving old picture types behind
    /// would still display the old image.
    Replace { data: Vec<u8>, mime: String },
    /// Remove all embedded pictures.
    Remove,
}

/// Collection of edits for a write-back; batch edit (plan 012) reuses the same struct per track.
#[derive(Debug, Clone, Default, PartialEq)]
pub struct TagEdits {
    pub fields: Vec<(TagField, Edit)>,
    /// Embedded cover edit (`None` = leave untouched).
    pub cover: Option<CoverEdit>,
    /// Same-name image sidecar edit (`None` = leave untouched; not a tag, a sibling image file
    /// written separately from tags, like `.lrc`). `Replace`'s `mime` determines extension;
    /// bmp / gif are transcoded to PNG before writing.
    pub cover_file: Option<CoverEdit>,
    /// Same-name `.lrc` sidecar lyrics edit (`None` = leave untouched; not a tag, a sibling text
    /// file written separately from tags).
    pub lrc: Option<Edit>,
}

impl TagEdits {
    /// Whether any part of the audio file itself will be modified (if false, only sidecars are written without copying the audio).
    fn has_tag_changes(&self) -> bool {
        self.fields.iter().any(|(_, e)| *e != Edit::Keep) || self.cover.is_some()
    }

    fn has_redecode(&self) -> bool {
        self.fields.iter().any(|(_, e)| matches!(e, Edit::Redecode))
    }

    /// No edits at all (used by batch edit to skip no-op tracks).
    pub fn is_empty(&self) -> bool {
        !self.has_tag_changes() && self.cover_file.is_none() && self.lrc.is_none()
    }

    /// Filter out edits supported by CUE split tracks (skips read-only fields and `.lrc` sidecars,
    /// keeps writable fields, and routes cover edits to the same-name external sidecar image; used for mixed batch save).
    pub fn filter_for_cue(&self) -> TagEdits {
        let fields = self
            .fields
            .iter()
            .filter(|(f, e)| *e != Edit::Keep && crate::cue::is_field_editable(*f))
            .cloned()
            .collect();
        TagEdits {
            fields,
            cover: None,
            cover_file: self.cover_file.clone().or_else(|| self.cover.clone()),
            lrc: None,
        }
    }
}

/// Resolve [`Edit::Redecode`] entries in `edits` into concrete edits: reads the field's full
/// current value from the file, turning fixable values into `Set(fixed)` and unfixable ones
/// (not mojibake / unsupported encoding) into `Keep` — so files without mojibake end up with
/// empty `edits` and the caller can skip writing. Does not read the file if no `Redecode` is present.
pub fn resolve_redecode(path: &Path, edits: &mut TagEdits) -> Result<(), String> {
    if !edits.has_redecode() {
        return Ok(());
    }
    let current = read_fields(path)?;
    for (field, edit) in &mut edits.fields {
        if *edit == Edit::Redecode {
            let fixed = current
                .get(field)
                .and_then(|text| crate::export::fix_mojibake(text));
            *edit = fixed.map_or(Edit::Keep, Edit::Set);
        }
    }
    Ok(())
}

/// User-selected cover image -> MIME type: check extension first, then sniff magic bytes.
/// Returns `None` if unrecognized (caller rejects the image).
pub fn cover_mime(path: &Path) -> Option<String> {
    let by_ext = match path
        .extension()
        .and_then(|e| e.to_str())
        .map(|e| e.to_ascii_lowercase())
        .as_deref()
    {
        Some("png") => Some("image/png"),
        Some("jpg" | "jpeg") => Some("image/jpeg"),
        Some("gif") => Some("image/gif"),
        Some("bmp") => Some("image/bmp"),
        Some("webp") => Some("image/webp"),
        _ => None,
    };
    by_ext.map(str::to_owned).or_else(|| {
        use std::io::Read;
        let mut head = [0u8; 12];
        let n = fs::File::open(path).ok()?.read(&mut head).ok()?;
        let head = &head[..n];
        let mime = if head.starts_with(b"\x89PNG\r\n\x1a\n") {
            "image/png"
        } else if head.starts_with(b"\xff\xd8\xff") {
            "image/jpeg"
        } else if head.starts_with(b"GIF8") {
            "image/gif"
        } else if head.starts_with(b"BM") {
            "image/bmp"
        } else if head.len() >= 12 && &head[..4] == b"RIFF" && &head[8..12] == b"WEBP" {
            "image/webp"
        } else {
            return None;
        };
        Some(mime.to_owned())
    })
}
