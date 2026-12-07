use std::collections::HashMap;
use std::path::Path;

use super::TagField;
use crate::{first, joined, number, open_probe, pair, parse_gain, parse_peak, strings};
use lofty::config::ParseOptions;
use lofty::file::{TaggedFile, TaggedFileExt};
use lofty::tag::{Accessor, ItemKey, Tag, TagType};

/// Read current tag values as initial values for "Edit Metadata": missing fields are empty strings;
/// tag selection and read order match `read_meta` (primary -> first non-ID3v1 -> ID3v1).
pub fn read_fields(path: &Path) -> Result<HashMap<TagField, String>, String> {
    read_row(path).map(|(fields, _)| fields)
}

/// Same as [`read_fields`], plus the display name of the source tag type (for the metadata view's
/// technical specs card; `None` if the file has no tags). Shares a single lofty read.
pub fn read_row(path: &Path) -> Result<(HashMap<TagField, String>, Option<&'static str>), String> {
    if crate::cue::is_virtual(path) {
        return cue_row(path);
    }
    let tagged = open_probe(path)
        .map_err(|e| format!("Failed to open file: {e}"))?
        .options(
            ParseOptions::new()
                .read_properties(false)
                .read_cover_art(false),
        )
        .read()
        .map_err(|e| format!("Failed to read tags: {e}"))?;
    let mut values: HashMap<TagField, String> =
        TagField::ALL.iter().map(|f| (*f, String::new())).collect();
    let tag_type = read_tag_type(&tagged).map(tag_type_display);
    let Some(tag) = read_tag(&tagged) else {
        return Ok((values, tag_type));
    };
    let mut put = |field: TagField, value: Option<String>| {
        if let Some(v) = value.filter(|s| !s.trim().is_empty()) {
            values.insert(field, v);
        }
    };
    put(TagField::Title, first(tag, ItemKey::TrackTitle));
    put(
        TagField::Artist,
        joined(tag, &[ItemKey::TrackArtist, ItemKey::TrackArtists]),
    );
    put(TagField::Album, first(tag, ItemKey::AlbumTitle));
    put(
        TagField::AlbumArtist,
        joined(tag, &[ItemKey::AlbumArtist, ItemKey::AlbumArtists]),
    );
    put(TagField::Genre, {
        let list = strings(tag, ItemKey::Genre);
        (!list.is_empty()).then(|| list.join("; "))
    });
    put(
        TagField::Year,
        number(tag, ItemKey::Year)
            .or_else(|| tag.date().map(|d| u32::from(d.year)))
            .map(|y| y.to_string()),
    );
    let (track, track_total) = pair(tag, ItemKey::TrackNumber);
    put(TagField::Track, track.map(|n| n.to_string()));
    put(
        TagField::TrackTotal,
        number(tag, ItemKey::TrackTotal)
            .or(track_total)
            .map(|n| n.to_string()),
    );
    let (disc, disc_total) = pair(tag, ItemKey::DiscNumber);
    put(TagField::Disc, disc.map(|n| n.to_string()));
    put(
        TagField::DiscTotal,
        number(tag, ItemKey::DiscTotal)
            .or(disc_total)
            .map(|n| n.to_string()),
    );
    put(TagField::Composer, {
        let list = strings(tag, ItemKey::Composer);
        (!list.is_empty()).then(|| list.join("; "))
    });
    put(TagField::Comment, first(tag, ItemKey::Comment));
    put(
        TagField::Lyrics,
        first(tag, ItemKey::Lyrics).or_else(|| first(tag, ItemKey::UnsyncLyrics)),
    );
    put(TagField::Conductor, first(tag, ItemKey::Conductor));
    put(TagField::Lyricist, first(tag, ItemKey::Lyricist));
    // Label is an alias key for Publisher (same frame): use it if Publisher is absent.
    put(
        TagField::Publisher,
        first(tag, ItemKey::Publisher).or_else(|| first(tag, ItemKey::Label)),
    );
    put(TagField::Copyright, first(tag, ItemKey::CopyrightMessage));
    put(
        TagField::Rating,
        tag.ratings().next().map(|p| (p.rating() as u8).to_string()),
    );
    // Read ReplayGain back in canonical form (gain 2 decimals without unit, peak 6 decimals),
    // matching the write side; treat unparseable values as absent.
    put(
        TagField::TrackGain,
        first(tag, ItemKey::ReplayGainTrackGain)
            .and_then(|s| parse_gain(&s))
            .map(|v| format!("{v:.2}")),
    );
    put(
        TagField::TrackPeak,
        first(tag, ItemKey::ReplayGainTrackPeak)
            .and_then(|s| parse_peak(&s))
            .map(|v| format!("{v:.6}")),
    );
    put(
        TagField::AlbumGain,
        first(tag, ItemKey::ReplayGainAlbumGain)
            .and_then(|s| parse_gain(&s))
            .map(|v| format!("{v:.2}")),
    );
    put(
        TagField::AlbumPeak,
        first(tag, ItemKey::ReplayGainAlbumPeak)
            .and_then(|s| parse_peak(&s))
            .map(|v| format!("{v:.6}")),
    );
    Ok((values, tag_type))
}

/// Display name of tag type (second item of [`read_row`]).
fn tag_type_display(tag_type: TagType) -> &'static str {
    match tag_type {
        TagType::Ape => "APE",
        TagType::Id3v1 => "ID3v1",
        TagType::Id3v2 => "ID3v2",
        TagType::Mp4Ilst => "MP4 ilst",
        TagType::VorbisComments => "Vorbis Comments",
        TagType::RiffInfo => "RIFF INFO",
        TagType::AiffText => "AIFF Text",
        // TagType is non_exhaustive: fallback name for future upstream variants.
        _ => "Other",
    }
}

/// Source tag type for reading: primary -> first non-ID3v1 -> ID3v1 (ID3v1 has short fields and
/// cannot store pictures, so it comes last).
pub(crate) fn read_tag_type(tagged: &TaggedFile) -> Option<TagType> {
    let primary = tagged.primary_tag_type();
    let tags = tagged.tags();
    tags.iter()
        .find(|tag| tag.tag_type() == primary)
        .or_else(|| tags.iter().find(|tag| tag.tag_type() != TagType::Id3v1))
        .or_else(|| tags.first())
        .map(Tag::tag_type)
}

/// Tag used for reading (source for `read_fields` / `seed_tag`).
pub(crate) fn read_tag(tagged: &TaggedFile) -> Option<&Tag> {
    read_tag_type(tagged).and_then(|tag_type| tagged.tag(tag_type))
}

/// Fields for a CUE virtual track: derived from CUE + image audio file metadata (read-only).
fn cue_row(path: &Path) -> Result<(HashMap<TagField, String>, Option<&'static str>), String> {
    let meta = crate::read_meta(path)?;
    let mut values: HashMap<TagField, String> =
        TagField::ALL.iter().map(|f| (*f, String::new())).collect();
    let num = |n: Option<u32>| n.map(|n| n.to_string()).unwrap_or_default();
    let opt = |s: &Option<String>| s.clone().unwrap_or_default();
    let gain = |g: Option<f32>| g.map(|g| format!("{g:.2} dB")).unwrap_or_default();
    let peak = |p: Option<f32>| p.map(|p| format!("{p:.6}")).unwrap_or_default();
    for (field, value) in [
        (TagField::Title, meta.title.clone()),
        (TagField::Artist, meta.artist.clone()),
        (TagField::Album, meta.album.clone()),
        (TagField::AlbumArtist, meta.album_artist.clone()),
        (TagField::Genre, meta.genres.join("; ")),
        (TagField::Year, num(meta.year)),
        (TagField::Track, num(meta.track)),
        (TagField::TrackTotal, num(meta.track_total)),
        (TagField::Disc, num(meta.disk)),
        (TagField::DiscTotal, num(meta.disk_total)),
        (TagField::Composer, meta.composers.join("; ")),
        (TagField::Comment, opt(&meta.comment)),
        (TagField::Conductor, opt(&meta.conductor)),
        (TagField::Lyricist, opt(&meta.lyricist)),
        (TagField::Publisher, opt(&meta.publisher)),
        (TagField::Copyright, opt(&meta.copyright)),
        (TagField::Rating, num(meta.rating)),
        (TagField::TrackGain, gain(meta.replaygain.track_gain)),
        (TagField::TrackPeak, peak(meta.replaygain.track_peak)),
        (TagField::AlbumGain, gain(meta.replaygain.album_gain)),
        (TagField::AlbumPeak, peak(meta.replaygain.album_peak)),
    ] {
        values.insert(field, value);
    }
    Ok((values, Some("CUE")))
}
