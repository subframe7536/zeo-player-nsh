use super::*;
use std::path::Path;

use zeo_types::config::TrackEntry;

fn track(
    path: &str,
    artist: &str,
    genres: &[&str],
    year: Option<u32>,
    duration: f64,
) -> TrackEntry {
    TrackEntry(std::sync::Arc::new(zeo_types::config::TrackShared {
        provider: zeo_types::config::ProviderId::Local,
        path: path.to_owned(),
        file_name: Path::new(path)
            .file_name()
            .unwrap()
            .to_string_lossy()
            .into_owned(),
        album_artist: String::new(),
        genres: genres.iter().map(|g| (*g).to_owned()).collect(),
        artists: Vec::new(),
        size_bytes: 8_000_000,
        modified: 1_000_000,
        stamp: 0,
        meta: std::sync::Arc::new(zeo_types::meta::MetaInfo {
            title: Path::new(path)
                .file_stem()
                .unwrap()
                .to_string_lossy()
                .into_owned(),
            artist: artist.to_owned(),
            album: "Album".to_owned(),
            year,
            duration,
            bit_rate: Some(320),
            sample_rate: Some(44_100),
            channels: Some(2),
            ..Default::default()
        }),
    }))
}

fn library() -> Vec<TrackEntry> {
    vec![
        track(
            "/m/rock/a.flac",
            "Alpha",
            &["Rock", "Indie"],
            Some(1999),
            200.0,
        ),
        track("/m/pop/b.mp3", "Beta", &["Pop"], Some(2015), 185.0),
        track("/m/rock/c.mp3", "Alpha; Gamma", &["Rock"], None, 400.0),
    ]
}

fn cond(field: Field, op: Op, value: &str) -> Condition {
    Condition {
        field,
        op,
        value: value.to_owned(),
    }
}

fn names(tracks: &[TrackEntry]) -> Vec<&str> {
    tracks.iter().map(|t| t.title.as_str()).collect()
}

#[test]
fn text_conditions_ignore_case_and_cover_every_tag() {
    let lib = library();
    let rule = |c: Condition| Rule {
        conditions: vec![c],
        ..Rule::default()
    };
    assert_eq!(
        names(&rule(cond(Field::Artist, Op::Contains, "alpha")).select(&lib, 0)),
        ["a", "c"]
    );
    assert_eq!(
        names(&rule(cond(Field::Tag, Op::Is, "indie")).select(&lib, 0)),
        ["a"]
    );
    assert_eq!(
        names(&rule(cond(Field::Tag, Op::IsNot, "rock")).select(&lib, 0)),
        ["b"]
    );
    assert_eq!(
        names(&rule(cond(Field::Format, Op::Is, "MP3")).select(&lib, 0)),
        ["b", "c"]
    );
    assert_eq!(
        names(&rule(cond(Field::Folder, Op::EndsWith, "/rock")).select(&lib, 0)),
        ["a", "c"]
    );
    // Empty condition is ignored: matches the whole library.
    assert_eq!(
        rule(cond(Field::Title, Op::Contains, "  "))
            .select(&lib, 0)
            .len(),
        3
    );
}

#[test]
fn number_and_date_conditions_use_field_units() {
    let lib = library();
    let rule = |c: Condition| Rule {
        conditions: vec![c],
        ..Rule::default()
    };
    assert_eq!(
        names(&rule(cond(Field::Duration, Op::Greater, "5:00")).select(&lib, 0)),
        ["c"]
    );
    assert_eq!(
        names(&rule(cond(Field::Duration, Op::Is, "3:05")).select(&lib, 0)),
        ["b"]
    );
    assert_eq!(
        names(&rule(cond(Field::Year, Op::Less, "2000")).select(&lib, 0)),
        ["a"],
        "tracks without year are excluded"
    );
    assert_eq!(
        rule(cond(Field::SampleRate, Op::Is, "44.1"))
            .select(&lib, 0)
            .len(),
        3
    );
    assert_eq!(
        rule(cond(Field::Size, Op::Greater, "7.5"))
            .select(&lib, 0)
            .len(),
        3
    );
    assert!(parse_number(Field::Duration, "1:02:03") == Some(3723.0));
    let now = 1_000_000 + 3 * 86_400;
    assert_eq!(
        rule(cond(Field::Modified, Op::InLast, "7"))
            .select(&lib, now)
            .len(),
        3
    );
    assert_eq!(
        rule(cond(Field::Modified, Op::InLast, "2"))
            .select(&lib, now)
            .len(),
        0
    );
    assert_eq!(
        rule(cond(Field::Modified, Op::NotInLast, "2"))
            .select(&lib, now)
            .len(),
        3
    );
}

#[test]
fn all_or_any_then_sort_and_limit() {
    let lib = library();
    let conditions = vec![
        cond(Field::Tag, Op::Is, "rock"),
        cond(Field::Format, Op::Is, "mp3"),
    ];
    let all = Rule {
        conditions: conditions.clone(),
        ..Rule::default()
    };
    assert_eq!(names(&all.select(&lib, 0)), ["c"]);
    let any = Rule {
        match_all: false,
        conditions,
        sort: Sort::DurationDesc,
        limit: Some(2),
    };
    assert_eq!(names(&any.select(&lib, 0)), ["c", "a"]);
}

#[test]
fn genre_field_reads_as_tag() {
    // Legacy files name the field "genre"; deserializes as Tag and re-serializes as "genre".
    let c: Condition =
        serde_json::from_str(r#"{"field":"genre","op":"is","value":"rock"}"#).unwrap();
    assert_eq!(c.field, Field::Tag);
    assert!(
        serde_json::to_string(&c)
            .unwrap()
            .contains(r#""field":"genre""#)
    );
}
