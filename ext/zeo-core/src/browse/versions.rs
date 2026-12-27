//! Album-local audio versions. Keep the library's album keys and track IDs intact.

use std::collections::{BTreeMap, HashMap, HashSet};

use nsh_core::prelude::*;
use zeo_types::config::TrackEntry;

#[derive(Debug, Default, JsObject)]
pub struct AlbumVersionJs {
    /// Stable selection key, empty for all tracks.
    pub key: String,
    /// Channel count, without guessing a speaker layout.
    pub channels: Option<u32>,
    /// Codec when the version uses a single known encoding.
    pub codec: Option<String>,
    /// Track IDs in the original album order.
    pub ids: Vec<u32>,
    /// Total playing time in seconds.
    pub duration: f64,
    /// Initial selection for this album visit.
    pub preferred: bool,
}

type Row<'a> = (u32, &'a TrackEntry);

fn version(rows: &[Row<'_>], channels: Option<u32>, codec: Option<String>) -> AlbumVersionJs {
    AlbumVersionJs {
        key: channels.map_or_else(String::new, |n| {
            format!("{n}:{}", codec.as_deref().unwrap_or_default())
        }),
        channels,
        codec,
        ids: rows.iter().map(|(id, _)| *id).collect(),
        duration: rows.iter().map(|(_, t)| t.duration).sum(),
        preferred: false,
    }
}

// A disc boundary matters even if each disc restarts the numbering. For
// unnumbered tracks use their title (or filename stem) within the disc.
fn identity(track: &TrackEntry) -> (u32, u32, String) {
    let number = track.track.unwrap_or_default();
    let title = if number == 0 {
        track.display_title()
    } else {
        &track.title
    };
    (
        track.disk.unwrap_or(1).max(1),
        number,
        title.trim().to_lowercase(),
    )
}

pub(super) fn split(rows: &[Row<'_>], source: Option<u32>) -> Vec<AlbumVersionJs> {
    let mut all = version(rows, None, None);
    all.preferred = true;
    // Unknown Album is a catch-all. Unknown channel counts cannot identify a version.
    if rows.len() < 2
        || rows
            .iter()
            .any(|(_, t)| t.album.trim().is_empty() || t.channels.unwrap_or(0) == 0)
    {
        return vec![all];
    }
    let mut channels = BTreeMap::<u32, Vec<Row<'_>>>::new();
    for &(id, t) in rows {
        channels
            .entry(t.channels.unwrap())
            .or_default()
            .push((id, t));
    }
    let mut choices = Vec::new();
    let mut sets = Vec::new();
    for (count, tracks) in channels {
        // Mixed codecs alone don't imply separate editions. Split a channel
        // group by codec only if a song is actually repeated across codecs.
        let mut codecs = BTreeMap::<String, Vec<Row<'_>>>::new();
        let mut seen = HashMap::new();
        let mut repeated = false;
        for &(id, track) in &tracks {
            let codec = track
                .codec
                .as_deref()
                .unwrap_or_default()
                .trim()
                .to_uppercase();
            if let Some(previous) = seen.insert(identity(track), codec.clone()) {
                repeated |= previous != codec;
            }
            codecs.entry(codec).or_default().push((id, track));
        }
        if repeated && !codecs.contains_key("") {
            for (codec, part) in codecs {
                choices.push(version(&part, Some(count), Some(codec)));
                sets.push(
                    part.iter()
                        .map(|(_, t)| identity(t))
                        .collect::<HashSet<_>>(),
                );
            }
        } else {
            let codec = (codecs.len() == 1 && !codecs.contains_key(""))
                .then(|| codecs.into_keys().next().unwrap());
            choices.push(version(&tracks, Some(count), codec));
            sets.push(seen.into_keys().collect());
        }
    }
    let mut union = HashSet::new();
    if !sets.iter().flatten().any(|song| !union.insert(song)) {
        return vec![all];
    }
    // Never hide bonus tracks or ambiguous duplicates on an ordinary visit.
    let complete = sets
        .iter()
        .zip(&choices)
        .all(|(songs, choice)| songs == &sets[0] && songs.len() == choice.ids.len());
    let selected = source
        .and_then(|id| choices.iter().position(|v| v.ids.contains(&id)))
        .or_else(|| {
            complete.then(|| {
                choices
                    .iter()
                    .position(|v| v.channels == Some(2))
                    .unwrap_or(0)
            })
        });
    if let Some(i) = selected {
        choices[i].preferred = true;
        all.preferred = false;
    }
    choices.insert(0, all);
    choices
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use zeo_types::{config::TrackShared, meta::MetaInfo};

    fn track(disc: u32, number: u32, channels: u32, codec: &str) -> TrackEntry {
        TrackEntry(Arc::new(TrackShared {
            provider: Default::default(),
            path: format!("{disc}/{number}-{channels}.{codec}"),
            file_name: String::new(),
            album_artist: "Artist".into(),
            genres: vec![],
            artists: vec![],
            size_bytes: 0,
            modified: 0,
            stamp: 0,
            meta: Arc::new(MetaInfo {
                album: "Album".into(),
                title: format!("Track {number}"),
                disk: Some(disc),
                track: (number > 0).then_some(number),
                duration: 90.0,
                channels: (channels > 0).then_some(channels),
                codec: Some(codec.into()),
                ..Default::default()
            }),
        }))
    }

    fn versions(tracks: &[TrackEntry], source: Option<u32>) -> Vec<AlbumVersionJs> {
        let rows: Vec<_> = (0u32..).zip(tracks).collect();
        split(&rows, source)
    }

    #[test]
    fn stereo_preferred_unless_linking_to_a_specific_track() {
        let tracks = [
            track(1, 1, 6, "FLAC"),
            track(1, 1, 2, "flac"),
            track(1, 2, 6, "FLAC"),
            track(1, 2, 2, "FLAC"),
        ];
        let choices = versions(&tracks, None);
        assert_eq!(choices.len(), 3);
        assert_eq!(choices[0].ids, [0, 1, 2, 3]);
        assert_eq!(choices[0].duration, 360.0);
        assert_eq!(choices[1].key, "2:FLAC");
        assert_eq!(choices[1].ids, [1, 3]);
        assert_eq!(choices[1].duration, 180.0);
        assert!(choices[1].preferred);
        assert_eq!(choices[2].ids, [0, 2]);
        let linked = versions(&tracks, Some(0));
        assert!(linked[2].preferred);
        assert_eq!(linked.iter().filter(|v| v.preferred).count(), 1);
    }

    #[test]
    fn mixed_formats_and_distinct_discs_do_not_split() {
        let tracks = [
            track(1, 1, 2, "FLAC"),
            track(1, 2, 2, "MP3"),
            track(2, 1, 6, "FLAC"),
        ];
        assert_eq!(versions(&tracks, None).len(), 1);
        let tracks = [track(1, 1, 2, "FLAC"), track(1, 1, 2, "FLAC")];
        assert_eq!(versions(&tracks, None).len(), 1);
        let tracks = [track(1, 1, 0, "FLAC"), track(1, 1, 2, "FLAC")];
        assert_eq!(versions(&tracks, None).len(), 1);
    }

    #[test]
    fn repeated_titles_across_codecs_can_split_without_track_numbers() {
        let tracks = [track(1, 0, 2, "ALAC"), track(1, 0, 2, "FLAC")];
        let choices = versions(&tracks, None);
        assert_eq!(choices.len(), 3);
        assert_eq!(choices[1].key, "2:ALAC");
        assert_eq!(choices[2].key, "2:FLAC");
    }

    #[test]
    fn incomplete_sets_default_to_all_and_keep_mixed_codec_tracks_together() {
        let tracks = [
            track(1, 1, 2, "FLAC"),
            track(1, 1, 6, "FLAC"),
            track(1, 2, 2, "MP3"),
        ];
        let choices = versions(&tracks, None);
        assert_eq!(choices.len(), 3);
        assert!(choices[0].preferred);
        assert_eq!(choices[1].ids, [0, 2]);
        assert_eq!(choices[1].codec, None);
        assert!(versions(&tracks, Some(1))[2].preferred);
    }
}
