use std::path::Path;

use lofty::config::ParseOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::prelude::ItemKey;
use lofty::probe::Probe;
use lofty::tag::Tag;

use crate::{MetaInfo, ReplayGain};

/// `-6.54 dB` / `+1.2dB` / `-6.54` -> -6.54; `None` if parsing fails.
pub fn parse_gain(text: &str) -> Option<f32> {
    let lower = text.trim().to_lowercase();
    let digits = lower.strip_suffix("db").unwrap_or(&lower).trim();
    let value: f32 = digits.parse().ok()?;
    (value.is_finite() && (-60.0..=60.0).contains(&value)).then_some(value)
}

/// `0.988525` -> 0.988525; `None` if non-positive or parsing fails.
pub fn parse_peak(text: &str) -> Option<f32> {
    let value: f32 = text.trim().parse().ok()?;
    (value.is_finite() && value > 0.0).then_some(value)
}

/// Pictures inside a tag. APE tags (.ape / .wv / .mpc) store covers as `Cover Art (…)` binary
/// items: when lofty (0.26) converts to a generic `Tag`, they have no `ItemKey` and stay in its
/// private format-specific items, so `pictures()` is empty; convert back to `ApeTag` and read by key.
pub(crate) fn tag_pictures(tag: &Tag) -> Vec<lofty::picture::Picture> {
    if tag.tag_type() != lofty::tag::TagType::Ape {
        return tag.pictures().to_vec();
    }
    let mut out = tag.pictures().to_vec();
    out.extend(ape_pictures(&lofty::ape::ApeTag::from(tag.clone())));
    out
}

/// Pictures stored in `ApeTag` under `APE_PICTURE_TYPES` keys (front cover first).
pub(crate) fn ape_pictures(ape: &lofty::ape::ApeTag) -> Vec<lofty::picture::Picture> {
    let mut pictures: Vec<_> = lofty::ape::APE_PICTURE_TYPES
        .iter()
        .filter_map(|key| {
            let lofty::tag::ItemValue::Binary(bytes) = ape.get(key)?.value() else {
                return None;
            };
            lofty::picture::Picture::from_ape_bytes(key, bytes).ok()
        })
        .collect();
    // Stable sort: front cover first, others preserve key order.
    pictures.sort_by_key(|p| p.pic_type() != lofty::picture::PictureType::CoverFront);
    pictures
}

/// Check primary tag first, then remaining tags, taking the first parseable value.
pub(crate) fn rg_from_tagged(tagged: &lofty::file::TaggedFile) -> ReplayGain {
    let find = |key: ItemKey, parse: fn(&str) -> Option<f32>| {
        tagged
            .primary_tag()
            .into_iter()
            .chain(tagged.tags().iter())
            .find_map(|tag| first(tag, key).and_then(|text| parse(&text)))
    };
    ReplayGain {
        track_gain: find(ItemKey::ReplayGainTrackGain, parse_gain),
        track_peak: find(ItemKey::ReplayGainTrackPeak, parse_peak),
        album_gain: find(ItemKey::ReplayGainAlbumGain, parse_gain),
        album_peak: find(ItemKey::ReplayGainAlbumPeak, parse_peak),
    }
}

/// Open a lofty probe by path and guess actual format from file header (handles Opus in `.ogg`, etc.).
pub(crate) fn open_probe(path: &Path) -> Result<Probe<std::io::BufReader<std::fs::File>>, String> {
    Probe::open(path)
        .map_err(|e| e.to_string())?
        .guess_file_type()
        .map_err(|e| e.to_string())
}

/// Read ReplayGain by path standalone (used when engine falls back for pre-migration rows).
pub fn read_replaygain(path: &Path) -> ReplayGain {
    if crate::cue::is_virtual(path) {
        return crate::cue::read_meta(path)
            .map(|(m, _)| m.replaygain)
            .unwrap_or_default();
    }
    open_probe(path)
        .ok()
        .and_then(|p| {
            p.options(
                ParseOptions::new()
                    .read_properties(false)
                    .read_cover_art(false),
            )
            .read()
            .ok()
        })
        .map(|tagged| rg_from_tagged(&tagged))
        .unwrap_or_default()
}

pub(crate) fn strings(tag: &Tag, key: ItemKey) -> Vec<String> {
    tag.get_strings(key).map(|s| s.to_owned()).collect()
}

pub(crate) fn first(tag: &Tag, key: ItemKey) -> Option<String> {
    tag.get_string(key).map(|s| s.to_owned())
}

/// Merge multiple keys, deduplicate, and join with `; ` (matching reference `tag.artists`).
pub(crate) fn joined(tag: &Tag, keys: &[ItemKey]) -> Option<String> {
    let mut all: Vec<String> = Vec::new();
    for key in keys {
        for value in strings(tag, *key) {
            if !all.contains(&value) {
                all.push(value);
            }
        }
    }
    if all.is_empty() {
        None
    } else {
        Some(all.join("; "))
    }
}

pub(crate) fn number(tag: &Tag, key: ItemKey) -> Option<u32> {
    tag.get_string(key)?.trim().parse().ok()
}

/// Parse `n/n` track or disc number.
pub(crate) fn pair(tag: &Tag, key: ItemKey) -> (Option<u32>, Option<u32>) {
    match tag.get_string(key) {
        Some(raw) => {
            let raw = raw.trim();
            match raw.split_once('/') {
                Some((left, right)) => (left.trim().parse().ok(), right.trim().parse().ok()),
                None => (raw.parse().ok(), None),
            }
        }
        None => (None, None),
    }
}

pub(crate) fn codec_of(file_type: lofty::file::FileType) -> Option<&'static str> {
    use lofty::file::FileType::*;
    Some(match file_type {
        Mpeg => "MP3",
        Flac => "FLAC",
        Wav => "WAV",
        Ape => "APE",
        Opus => "OPUS",
        Vorbis => "Vorbis",
        Aac => "AAC",
        Mp4 => "MP4",
        WavPack => "WavPack",
        Aiff => "AIFF",
        _ => return None,
    })
}

// MP4 audio sample entries can advertise stereo even for surround sound.
// ETSI TS 102 366 Annex F defines acmod and lfeon in dac3 and in the
// first independent substream of dec3. JOC objects are not extra channels.
fn dolby_channels(mode: u8) -> u32 {
    [2, 1, 2, 3, 3, 4, 4, 5][usize::from((mode >> 1) & 7)] + u32::from(mode & 1)
}

fn mp4_audio(path: &Path) -> Option<(&'static str, Option<u32>)> {
    use symphonia::core::codecs::audio::well_known::*;
    use symphonia::core::formats::TrackType;
    use symphonia::core::io::MediaSourceStream;

    let stream = MediaSourceStream::new(
        Box::new(std::fs::File::open(path).ok()?),
        Default::default(),
    );
    let format = symphonia::default::get_probe()
        .probe(
            &Default::default(),
            stream,
            Default::default(),
            Default::default(),
        )
        .ok()?;
    let audio = format
        .default_track(TrackType::Audio)?
        .codec_params
        .as_ref()?
        .audio()?;
    let data = audio.extra_data.as_deref().unwrap_or_default();
    match audio.codec {
        CODEC_ID_EAC3 => Some(("EAC3", data.get(3).map(|&b| dolby_channels(b)))),
        CODEC_ID_AC3 => Some(("AC3", data.get(1).map(|&b| dolby_channels(b >> 2)))),
        CODEC_ID_AAC => Some(("AAC", None)),
        CODEC_ID_ALAC => Some(("ALAC", None)),
        _ => None,
    }
}

/// Read metadata for an audio file (or CUE virtual track).
pub fn read_meta(path: &Path) -> Result<MetaInfo, String> {
    if crate::cue::is_virtual(path) {
        return crate::cue::read_meta(path).map(|(m, _)| m);
    }
    let tagged = open_probe(path)
        .map_err(|e| format!("lofty: {e}"))?
        .read()
        .map_err(|e| format!("lofty: {e}"))?;
    let props = tagged.properties();
    let file_type = tagged.file_type();
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag());

    let mut codec = codec_of(file_type).map(|s| s.to_owned());
    let mut channels = props.channels().map(u32::from);
    let quality = match file_type {
        lofty::file::FileType::Flac
        | lofty::file::FileType::Wav
        | lofty::file::FileType::Aiff
        | lofty::file::FileType::WavPack
        | lofty::file::FileType::Ape => Some("Lossless".to_owned()),
        lofty::file::FileType::Mpeg
        | lofty::file::FileType::Vorbis
        | lofty::file::FileType::Opus
        | lofty::file::FileType::Aac => Some("Lossy".to_owned()),
        lofty::file::FileType::Mp4 => {
            if let Some((name, count)) = mp4_audio(path) {
                codec = Some(name.to_owned());
                channels = count.or(channels);
                Some(if name == "ALAC" { "Lossless" } else { "Lossy" }.to_owned())
            } else {
                None
            }
        }
        _ => None,
    };

    let mut info = MetaInfo {
        title: String::new(),
        artist: String::new(),
        album: String::new(),
        album_artist: String::new(),
        duration: props.duration().as_secs_f64(),
        has_art: false,
        bit_rate: props.overall_bitrate().or(props.audio_bitrate()),
        bit_depth: props.bit_depth().map(u32::from),
        sample_rate: props.sample_rate(),
        channels,
        codec,
        quality,
        genres: Vec::new(),
        year: None,
        track: None,
        track_total: None,
        disk: None,
        disk_total: None,
        album_artists: Vec::new(),
        composers: Vec::new(),
        conductor: None,
        lyricist: None,
        publisher: None,
        copyright: None,
        comment: None,
        rating: None,
        lyrics: None,
        art_hue: None,
        // File is already open, read ReplayGain along with it (no extra I/O).
        replaygain: rg_from_tagged(&tagged),
    };

    if let Some(tag) = tag {
        if let Some(title) = first(tag, ItemKey::TrackTitle)
            && !title.trim().is_empty()
        {
            info.title = title;
        }
        if let Some(artist) = joined(tag, &[ItemKey::TrackArtist, ItemKey::TrackArtists]) {
            info.artist = artist;
        }
        if let Some(album) = first(tag, ItemKey::AlbumTitle)
            && !album.trim().is_empty()
        {
            info.album = album;
        }
        if let Some(album_artist) = joined(tag, &[ItemKey::AlbumArtist, ItemKey::AlbumArtists]) {
            info.album_artist = album_artist;
        }
        info.genres = strings(tag, ItemKey::Genre);
        info.year = number(tag, ItemKey::Year).or_else(|| number(tag, ItemKey::RecordingDate));
        let (track, track_total) = pair(tag, ItemKey::TrackNumber);
        info.track = track;
        info.track_total = track_total.or_else(|| number(tag, ItemKey::TrackTotal));
        let (disk, disk_total) = pair(tag, ItemKey::DiscNumber);
        info.disk = disk;
        info.disk_total = disk_total.or_else(|| number(tag, ItemKey::DiscTotal));
        info.album_artists = strings(tag, ItemKey::AlbumArtist);
        info.composers = strings(tag, ItemKey::Composer);
        info.conductor = first(tag, ItemKey::Conductor);
        info.lyricist = first(tag, ItemKey::Lyricist);
        info.publisher = first(tag, ItemKey::Publisher).or_else(|| first(tag, ItemKey::Label));
        info.copyright = first(tag, ItemKey::CopyrightMessage);
        info.comment = first(tag, ItemKey::Comment);
        info.rating = tag.ratings().next().map(|p| p.rating() as u32);
        info.lyrics = first(tag, ItemKey::Lyrics).or_else(|| first(tag, ItemKey::UnsyncLyrics));
        info.has_art = !tag_pictures(tag).is_empty();
    }

    Ok(info)
}

/// Read embedded cover on demand (raw bytes + MIME). Not cached: freed immediately after use.
pub fn read_artwork(path: &Path) -> Option<(Vec<u8>, Option<String>)> {
    // CUE virtual track: use the embedded cover of the backing image audio file.
    let resolved = crate::cue::resolve(path);
    let path = resolved.as_ref().map_or(path, |r| r.audio.as_path());
    let tagged = open_probe(path)
        .ok()?
        .options(ParseOptions::new().read_properties(false))
        .read()
        .ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    let picture = tag_pictures(tag)
        .into_iter()
        .next()
        .or_else(|| tagged.tags().iter().flat_map(tag_pictures).next())?;
    Some((
        picture.data().to_vec(),
        picture.mime_type().map(|m| m.as_str().to_owned()),
    ))
}

/// Read raw embedded lyrics on demand (like [`read_artwork`]: freed immediately after use).
/// Lyrics are excluded from the global metadata cache / DB — keeping all lyrics in memory
/// uses too much RAM, so only tracks near the playback position are cached (`engine::Meta::lyrics`).
pub fn read_lyrics(path: &Path) -> Option<String> {
    // Whole-disc image lyrics do not match individual tracks.
    if crate::cue::is_virtual(path) {
        return None;
    }
    let tagged = open_probe(path)
        .ok()?
        .options(
            ParseOptions::new()
                .read_properties(false)
                .read_cover_art(false),
        )
        .read()
        .ok()?;
    let tag = tagged.primary_tag().or_else(|| tagged.first_tag())?;
    first(tag, ItemKey::Lyrics).or_else(|| first(tag, ItemKey::UnsyncLyrics))
}
