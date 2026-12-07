use super::testutil::*;
use super::*;

/// Invalid numbers: error immediately, file bytes unchanged, no `.zeo-tmp` in directory.
#[test]
fn tag_write_rejects_bad_numbers_without_touching_file() {
    let Some(source) = corpus("sine.flac") else {
        return eprintln!("skip: missing test corpus");
    };
    let path = scratch(&source);
    let before = fs::read(&path).unwrap();
    for bad in ["abc", "0", "-1", "3.5"] {
        let err = write_tags(&path, &edits(&[(TagField::Track, bad)]))
            .expect_err(&format!("{bad} should be rejected"));
        assert!(err.contains("positive integer"), "{bad}: {err}");
    }
    assert_eq!(
        fs::read(&path).unwrap(),
        before,
        "original file must not change"
    );
    assert!(temp_files(path.parent().unwrap()).is_empty());
}

/// Cover replace (raw bytes and MIME written as-is) and remove.
#[test]
fn tag_write_cover_replace_and_remove() {
    let Some(source) = corpus("sine.flac") else {
        return eprintln!("skip: missing test corpus");
    };
    let path = scratch(&source);
    // 8x8 red PNG.
    let mut png = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image::ImageBuffer::from_pixel(
        8,
        8,
        image::Rgba([220, 40, 40, 255]),
    ))
    .write_to(&mut png, image::ImageFormat::Png)
    .unwrap();
    let png = png.into_inner();

    let replace = TagEdits {
        fields: Vec::new(),
        cover: Some(CoverEdit::Replace {
            data: png.clone(),
            mime: "image/png".to_owned(),
        }),
        cover_file: None,
        lrc: None,
    };
    write_tags(&path, &replace).unwrap();
    assert!(crate::read_meta(&path).unwrap().has_art);
    let (data, mime) = crate::read_artwork(&path).unwrap();
    assert_eq!(data, png, "cover bytes should be stored verbatim");
    assert_eq!(mime.as_deref(), Some("image/png"));

    let remove = TagEdits {
        fields: Vec::new(),
        cover: Some(CoverEdit::Remove),
        cover_file: None,
        lrc: None,
    };
    write_tags(&path, &remove).unwrap();
    assert!(!crate::read_meta(&path).unwrap().has_art);
    assert!(decoded_frames(&path) > 0);
}

/// Same-name image sidecar: Replace creates/updates `<stem>.<ext>` (mime sets ext, bmp transcodes to PNG)
/// and deletes old sidecars with other extensions afterwards; Remove deletes the file. Audio is untouched.
#[test]
fn tag_write_cover_sidecar() {
    let Some(source) = corpus("sine.flac") else {
        return eprintln!("skip: missing test corpus");
    };
    let png8 = |px: [u8; 4]| {
        let mut png = std::io::Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(image::ImageBuffer::from_pixel(8, 8, image::Rgba(px)))
            .write_to(&mut png, image::ImageFormat::Png)
            .unwrap();
        png.into_inner()
    };
    let replace = |data, mime: &str| TagEdits {
        fields: Vec::new(),
        cover: None,
        cover_file: Some(CoverEdit::Replace {
            data,
            mime: mime.to_owned(),
        }),
        lrc: None,
    };

    // Create .png; audio bytes untouched.
    let path = scratch(&source);
    let png_path = path.with_extension("png");
    let before = fs::read(&path).unwrap();
    let png = png8([220, 40, 40, 255]);
    write_tags(&path, &replace(png.clone(), "image/png")).unwrap();
    assert_eq!(fs::read(&png_path).unwrap(), png);
    assert_eq!(
        fs::read(&path).unwrap(),
        before,
        "sidecar edit must not touch audio file"
    );

    // Write .jpg: old .png is deleted (jpg comes first in read order and would shadow new image).
    let jpg_path = path.with_extension("jpg");
    write_tags(&path, &replace(b"fake-jpeg".to_vec(), "image/jpeg")).unwrap();
    assert_eq!(fs::read(&jpg_path).unwrap(), b"fake-jpeg");
    assert!(
        !png_path.exists(),
        "old sidecar extension should be deleted"
    );

    // bmp transcodes to PNG and writes .png; .jpg is likewise removed.
    let mut bmp = std::io::Cursor::new(Vec::new());
    image::DynamicImage::ImageRgba8(image::ImageBuffer::from_pixel(
        8,
        8,
        image::Rgba([40, 40, 220, 255]),
    ))
    .write_to(&mut bmp, image::ImageFormat::Bmp)
    .unwrap();
    write_tags(&path, &replace(bmp.into_inner(), "image/bmp")).unwrap();
    assert!(png_path.exists(), "bmp should transcode to .png");
    assert!(!jpg_path.exists());
    assert_eq!(
        image::open(&png_path).unwrap().to_rgba8().get_pixel(0, 0).0,
        [40, 40, 220, 255],
        "transcoding should preserve original image content"
    );

    // Remove deletes same-name image file.
    let remove = TagEdits {
        fields: Vec::new(),
        cover: None,
        cover_file: Some(CoverEdit::Remove),
        lrc: None,
    };
    write_tags(&path, &remove).unwrap();
    assert!(!png_path.exists(), "Remove should delete same-name image");
    assert!(
        temp_files(path.parent().unwrap()).is_empty(),
        "must not leave .zeo-tmp on failure"
    );
}

/// Failure path: read-only file -> `ensure_writable` errors before copying; original file
/// unchanged, no `.zeo-tmp` in directory.
#[cfg(unix)]
#[test]
fn tag_write_leaves_no_temp_on_failure() {
    use std::os::unix::fs::PermissionsExt;
    let Some(source) = corpus("sine.flac") else {
        return eprintln!("skip: missing test corpus");
    };
    let path = scratch(&source);
    fs::set_permissions(&path, fs::Permissions::from_mode(0o444)).unwrap();
    let before = fs::read(&path).unwrap();
    let err = write_tags(&path, &edits(&[(TagField::Title, "New Title")]))
        .expect_err("read-only file should not be writable");
    assert!(err.contains("not writable"), "{err}");
    fs::set_permissions(&path, fs::Permissions::from_mode(0o644)).unwrap();
    assert_eq!(
        fs::read(&path).unwrap(),
        before,
        "original file must not change"
    );
    assert!(
        temp_files(path.parent().unwrap()).is_empty(),
        "must not leave .zeo-tmp on failure"
    );
}

/// raw.aac (ADTS raw stream): no tag container; writing tags should fail explicitly rather than
/// silently dropping; failure must not touch the file.
#[test]
fn tag_write_reports_unsupported_container() {
    let Some(source) = corpus("raw.aac") else {
        return eprintln!("skip: missing test corpus");
    };
    let path = scratch(&source);
    let before = fs::read(&path).unwrap();
    match write_tags(&path, &edits(&[(TagField::Title, "New Title")])) {
        Ok(()) => {
            // If lofty wraps ADTS with ID3v2, the file must still be decodable.
            assert!(decoded_frames(&path) > 0, "written ADTS failed to decode");
        }
        Err(e) => {
            eprintln!("raw.aac tag write failed (expected): {e}");
            assert_eq!(
                fs::read(&path).unwrap(),
                before,
                "original file must not change on failure"
            );
        }
    }
    assert!(temp_files(path.parent().unwrap()).is_empty());
}

/// Extended metadata view fields: Conductor / Lyricist / Publisher / Copyright / Rating /
/// 4 ReplayGain fields round-trip via `read_row` (rating, gain, peak normalized); all empty after Clear.
#[test]
fn tag_write_extended_fields_roundtrip() {
    let extended = [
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
    let mut covered = 0;
    for (name, tag_type) in [("sine.flac", "Vorbis Comments"), ("quiet.mp3", "ID3v2")] {
        let Some(source) = corpus(name) else {
            eprintln!("skip {name}: missing test corpus");
            continue;
        };
        covered += 1;
        let path = scratch(&source);
        let set = edits(&[
            (TagField::Conductor, "Conductor A"),
            (TagField::Lyricist, "Lyricist B"),
            (TagField::Publisher, "Publisher C"),
            (TagField::Copyright, "Copyright D"),
            (TagField::Rating, "4"),
            (TagField::TrackGain, "-6.5"),
            (TagField::TrackPeak, "0.98"),
            (TagField::AlbumGain, "-3.25"),
            (TagField::AlbumPeak, "1.05"),
        ]);
        write_tags(&path, &set).unwrap_or_else(|e| panic!("{name} write_tags failed: {e}"));

        let (fields, read_type) =
            read_row(&path).unwrap_or_else(|e| panic!("{name} read_row failed: {e}"));
        assert_eq!(read_type, Some(tag_type), "{name} tag type name");
        assert_eq!(fields[&TagField::Conductor], "Conductor A", "{name}");
        assert_eq!(fields[&TagField::Lyricist], "Lyricist B", "{name}");
        assert_eq!(fields[&TagField::Publisher], "Publisher C", "{name}");
        assert_eq!(fields[&TagField::Copyright], "Copyright D", "{name}");
        assert_eq!(fields[&TagField::Rating], "4", "{name}");
        assert_eq!(fields[&TagField::TrackGain], "-6.50", "{name}");
        assert_eq!(fields[&TagField::TrackPeak], "0.980000", "{name}");
        assert_eq!(fields[&TagField::AlbumGain], "-3.25", "{name}");
        assert_eq!(fields[&TagField::AlbumPeak], "1.050000", "{name}");

        let clear = TagEdits {
            fields: extended.iter().map(|f| (*f, Edit::Clear)).collect(),
            cover: None,
            cover_file: None,
            lrc: None,
        };
        write_tags(&path, &clear).unwrap_or_else(|e| panic!("{name} clear failed: {e}"));
        let fields = read_fields(&path).unwrap();
        for field in extended {
            assert!(
                fields[&field].is_empty(),
                "{name} {:?} should be empty after Clear",
                field
            );
        }
        assert!(
            decoded_frames(&path) > 0,
            "{name} failed to decode after write"
        );
        assert!(
            temp_files(path.parent().unwrap()).is_empty(),
            "{name} left .zeo-tmp"
        );
    }
    assert!(covered > 0, "test corpus missing, nothing ran");
}

/// Rating and ReplayGain validation: invalid values error before copying file; file untouched.
#[test]
fn tag_write_rejects_bad_rating_and_gain() {
    let Some(source) = corpus("sine.flac") else {
        return eprintln!("skip: missing test corpus");
    };
    let path = scratch(&source);
    let before = fs::read(&path).unwrap();
    for bad in ["0", "6", "x", "3.5"] {
        let err = write_tags(&path, &edits(&[(TagField::Rating, bad)]))
            .expect_err(&format!("rating {bad} should be rejected"));
        assert!(err.contains("1 to 5"), "{bad}: {err}");
    }
    for bad in ["abc", "100", "-61"] {
        for field in [TagField::TrackGain, TagField::AlbumGain] {
            let err = write_tags(&path, &edits(&[(field, bad)]))
                .expect_err(&format!("gain {bad} should be rejected"));
            assert!(err.contains("dB"), "{bad}: {err}");
        }
    }
    for bad in ["abc", "0", "-1"] {
        for field in [TagField::TrackPeak, TagField::AlbumPeak] {
            let err = write_tags(&path, &edits(&[(field, bad)]))
                .expect_err(&format!("peak {bad} should be rejected"));
            assert!(err.contains("positive number"), "{bad}: {err}");
        }
    }
    assert_eq!(
        fs::read(&path).unwrap(),
        before,
        "original file must not change"
    );
    assert!(temp_files(path.parent().unwrap()).is_empty());
}
