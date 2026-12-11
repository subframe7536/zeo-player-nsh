use super::testutil::*;
use super::*;
use lofty::config::WriteOptions;
use lofty::file::{AudioFile, TaggedFileExt};
use lofty::probe::Probe;

/// Ten-container round-trip: write all fields -> `read_meta` / `read_fields` match;
/// written files remain decodable via `Source::open`. Any container failure reports its name immediately.
#[test]
fn tag_write_roundtrip() {
    for name in [
        "sine.flac",
        "quiet.mp3",
        "sine.wav",
        "aac.m4a",
        "alac.m4a",
        "vorbis.ogg",
        "opus.opus",
        "lossless.wv",
        "lossless.ape",
        "pcm.aiff",
    ] {
        let Some(source) = corpus(name) else {
            eprintln!("skip {name}: missing test corpus");
            continue;
        };
        let path = scratch(&source);
        let set = edits(&[
            (TagField::Title, "New Title"),
            (TagField::Artist, "Artist A"),
            (TagField::Album, "Album B"),
            (TagField::AlbumArtist, "Album Artist C"),
            (TagField::Genre, "Rock"),
            (TagField::Year, "2024"),
            (TagField::Track, "3"),
            (TagField::TrackTotal, "12"),
            (TagField::Disc, "1"),
            (TagField::DiscTotal, "2"),
            (TagField::Composer, "Composer D"),
            (TagField::Comment, "Comment E"),
        ]);
        write_tags(&path, &set).unwrap_or_else(|e| panic!("{name} write_tags failed: {e}"));

        let meta =
            crate::read_meta(&path).unwrap_or_else(|e| panic!("{name} read_meta failed: {e}"));
        assert_eq!(meta.title, "New Title", "{name}");
        assert_eq!(meta.artist, "Artist A", "{name}");
        assert_eq!(meta.album, "Album B", "{name}");
        assert_eq!(meta.album_artist, "Album Artist C", "{name}");
        assert_eq!(meta.genres, ["Rock"], "{name}");
        assert_eq!(meta.year, Some(2024), "{name}");
        assert_eq!(meta.track, Some(3), "{name}");
        assert_eq!(meta.track_total, Some(12), "{name}");
        assert_eq!(meta.disk, Some(1), "{name}");
        assert_eq!(meta.disk_total, Some(2), "{name}");
        assert_eq!(meta.composers, ["Composer D"], "{name}");

        let fields =
            read_fields(&path).unwrap_or_else(|e| panic!("{name} read_fields failed: {e}"));
        assert_eq!(fields[&TagField::Comment], "Comment E", "{name}");

        assert!(
            decoded_frames(&path) > 0,
            "{name} failed to decode after write"
        );
        assert!(
            temp_files(path.parent().unwrap()).is_empty(),
            "{name} left .zeo-tmp"
        );
    }
}

/// APE tag (.wv / .ape) cover: replace writes and reads back (`save_ape_cover`); a text-only edit
/// keeps the existing cover through lofty's generic save (fails on lofty < 0.26); remove clears it.
#[test]
fn ape_tag_cover_roundtrip() {
    let jpeg = include_bytes!("../../../../resources/icon.png").to_vec();
    for name in ["lossless.wv", "lossless.ape"] {
        let Some(source) = corpus(name) else {
            eprintln!("skip {name}: missing test corpus");
            continue;
        };
        let path = scratch(&source);
        let cover = TagEdits {
            cover: Some(CoverEdit::Replace {
                data: jpeg.clone(),
                mime: "image/png".to_owned(),
            }),
            ..Default::default()
        };
        write_tags(&path, &cover).unwrap_or_else(|e| panic!("{name} write cover failed: {e}"));
        let (data, mime) =
            crate::read_artwork(&path).unwrap_or_else(|| panic!("{name} cover was not written"));
        assert_eq!(data, jpeg, "{name}");
        assert_eq!(mime.as_deref(), Some("image/png"), "{name}");
        assert!(crate::read_meta(&path).unwrap().has_art, "{name}");

        write_tags(&path, &edits(&[(TagField::Title, "Title Only")])).unwrap();
        assert_eq!(
            crate::read_meta(&path).unwrap().title,
            "Title Only",
            "{name}"
        );
        assert_eq!(
            crate::read_artwork(&path).map(|(d, _)| d),
            Some(jpeg.clone()),
            "{name} cover lost on text-only edit"
        );

        let remove = TagEdits {
            cover: Some(CoverEdit::Remove),
            ..Default::default()
        };
        write_tags(&path, &remove).unwrap();
        assert!(
            crate::read_artwork(&path).is_none(),
            "{name} cover was not removed"
        );
        assert!(
            decoded_frames(&path) > 0,
            "{name} failed to decode after write"
        );
    }
}

/// Set writes a field then Clear removes it (`Set("")` is equivalent to `Clear`).
#[test]
fn tag_write_clear_removes_key() {
    let Some(source) = corpus("sine.flac") else {
        return eprintln!("skip: missing test corpus");
    };
    let path = scratch(&source);
    let set = edits(&[(TagField::Album, "Temp Album")]);
    write_tags(&path, &set).unwrap();
    assert_eq!(crate::read_meta(&path).unwrap().album, "Temp Album");
    let clear = TagEdits {
        fields: vec![(TagField::Album, Edit::Clear)],
        cover: None,
        cover_file: None,
        lrc: None,
    };
    write_tags(&path, &clear).unwrap();
    assert_eq!(crate::read_meta(&path).unwrap().album, "");
    let blank = edits(&[(TagField::Title, "")]);
    write_tags(&path, &blank).unwrap();
    // Empty string = Clear: title does not fall back to filename, stays empty.
    assert_eq!(crate::read_meta(&path).unwrap().title, "");
}

/// Combined `TRACKNUMBER="3/12"` format: editing/clearing number or total must not lose the
/// other side or leave a readable stale value.
#[test]
fn tag_write_pair_format_total_survives() {
    let Some(source) = corpus("sine.flac") else {
        return eprintln!("skip: missing test corpus");
    };
    // Create a file with combined `TRACKNUMBER="3/12"`.
    let pair_file = |path: &Path| {
        let mut tagged = Probe::open(path)
            .unwrap()
            .guess_file_type()
            .unwrap()
            .read()
            .unwrap();
        let tag = tagged.primary_tag_mut().unwrap();
        tag.insert_text(ItemKey::TrackNumber, "3/12".to_owned());
        tag.remove_key(ItemKey::TrackTotal);
        tagged.save_to_path(path, WriteOptions::default()).unwrap();
    };
    let meta = |path: &Path| crate::read_meta(path).unwrap();

    let path = scratch(&source);
    pair_file(&path);
    let clear_track = TagEdits {
        fields: vec![(TagField::Track, Edit::Clear)],
        cover: None,
        cover_file: None,
        lrc: None,
    };
    write_tags(&path, &clear_track).unwrap();
    // Cleared number; total remains (split to separate key).
    assert_eq!(
        (meta(&path).track, meta(&path).track_total),
        (None, Some(12))
    );

    let path = scratch(&source);
    pair_file(&path);
    write_tags(&path, &edits(&[(TagField::Track, "5")])).unwrap();
    assert_eq!(
        (meta(&path).track, meta(&path).track_total),
        (Some(5), Some(12))
    );

    let path = scratch(&source);
    pair_file(&path);
    write_tags(&path, &edits(&[(TagField::TrackTotal, "15")])).unwrap();
    assert_eq!(
        (meta(&path).track, meta(&path).track_total),
        (Some(3), Some(15))
    );

    let path = scratch(&source);
    pair_file(&path);
    let clear_total = TagEdits {
        fields: vec![(TagField::TrackTotal, Edit::Clear)],
        cover: None,
        cover_file: None,
        lrc: None,
    };
    write_tags(&path, &clear_total).unwrap();
    assert_eq!(
        (meta(&path).track, meta(&path).track_total),
        (Some(3), None)
    );
}

/// Lyrics: write -> `read_lyrics` reads back; after Clear, `read_lyrics` is `None`.
/// Neither `LYRICS` nor `UNSYNCEDLYRICS` may retain stale values.
#[test]
fn tag_write_lyrics_roundtrip() {
    for name in ["sine.flac", "quiet.mp3", "vorbis.ogg", "aac.m4a"] {
        let Some(source) = corpus(name) else {
            eprintln!("skip {name}: missing test corpus");
            continue;
        };
        let path = scratch(&source);
        let text = "[00:01.00]Line 1\n[00:02.00]Line 2";
        let set = TagEdits {
            fields: vec![(TagField::Lyrics, Edit::Set(text.to_owned()))],
            cover: None,
            cover_file: None,
            lrc: None,
        };
        match write_tags(&path, &set) {
            Ok(()) => assert_eq!(
                crate::read_lyrics(&path).as_deref(),
                Some(text),
                "{name} lyrics should read back verbatim"
            ),
            Err(e) => {
                eprintln!("{name} does not support lyrics key: {e}");
                continue;
            }
        }
        let clear = TagEdits {
            fields: vec![(TagField::Lyrics, Edit::Clear)],
            cover: None,
            cover_file: None,
            lrc: None,
        };
        write_tags(&path, &clear).unwrap();
        assert_eq!(crate::read_lyrics(&path), None, "{name}");
        assert!(
            decoded_frames(&path) > 0,
            "{name} failed to decode after write"
        );
    }
}

/// `.lrc` sidecar: Set creates/updates same-name lyrics file (without touching audio), Clear
/// deletes file; leaves no `.zeo-tmp` on failure. Existing uppercase `.LRC` is updated in place.
#[test]
fn tag_write_lrc_sidecar() {
    let Some(source) = corpus("sine.flac") else {
        return eprintln!("skip: missing test corpus");
    };
    let path = scratch(&source);
    let lrc_path = path.with_extension("lrc");
    let before = fs::read(&path).unwrap();
    let set = TagEdits {
        fields: Vec::new(),
        cover: None,
        cover_file: None,
        lrc: Some(Edit::Set("[00:01.00]Sidecar lyrics".to_owned())),
    };
    write_tags(&path, &set).unwrap();
    assert_eq!(
        fs::read_to_string(&lrc_path).unwrap(),
        "[00:01.00]Sidecar lyrics"
    );
    assert_eq!(
        fs::read(&path).unwrap(),
        before,
        "sidecar edit must not touch audio file"
    );
    assert!(decoded_frames(&path) > 0);

    let clear = TagEdits {
        fields: Vec::new(),
        cover: None,
        cover_file: None,
        lrc: Some(Edit::Clear),
    };
    write_tags(&path, &clear).unwrap();
    assert!(!lrc_path.exists(), "Clear should delete .lrc");
    assert!(
        temp_files(path.parent().unwrap()).is_empty(),
        "must not leave .zeo-tmp on failure"
    );
}
