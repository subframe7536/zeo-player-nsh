use super::*;
use std::collections::HashMap;
use std::fs;
use std::path::PathBuf;
use std::sync::atomic::{AtomicU64, Ordering};

/// Isolated temporary directory (tests do not interfere with each other).
fn scratch_dir() -> PathBuf {
    static NEXT: AtomicU64 = AtomicU64::new(0);
    let dir = std::env::temp_dir().join(format!(
        "zeo-rename-{}-{}",
        std::process::id(),
        NEXT.fetch_add(1, Ordering::Relaxed)
    ));
    fs::create_dir_all(&dir).unwrap();
    dir
}

fn fields(pairs: &[(TagField, &str)]) -> HashMap<TagField, String> {
    pairs.iter().map(|(f, v)| (*f, (*v).to_owned())).collect()
}

/// Path separators are a hard rule (checked first even if the rest of the template is valid).
#[test]
fn template_rejects_separators() {
    for bad in ["a/b", "{artist}/{title}", "a\\b", "{artist}\\{title}"] {
        assert_eq!(Template::parse(bad), Err(RenameError::Separator), "{bad}");
    }
}

/// Template syntax: empty template, unknown placeholder, unclosed/unmatched braces.
#[test]
fn template_rejects_bad_syntax() {
    assert_eq!(Template::parse("   "), Err(RenameError::EmptyTemplate));
    assert_eq!(
        Template::parse("{artis}"),
        Err(RenameError::UnknownPlaceholder("artis".to_owned()))
    );
    assert_eq!(Template::parse("{title"), Err(RenameError::UnclosedBrace));
    assert_eq!(Template::parse("title}"), Err(RenameError::UnmatchedBrace));
}

/// `{name}` / `{name:N}` / `{name:0N}` / `{name:0Nd}` and `{{` `}}`.
#[test]
fn template_renders_fields_and_padding() {
    let t = Template::parse("{track:02d} - {title}").unwrap();
    assert_eq!(
        t.render(
            &fields(&[(TagField::Track, "1"), (TagField::Title, "夜曲")]),
            "x"
        ),
        "01 - 夜曲"
    );
    // Explicit `d` and space padding; non-numeric values are not zero-padded.
    let t = Template::parse("{track:03d},{title:6},{track}").unwrap();
    assert_eq!(
        t.render(
            &fields(&[(TagField::Track, "abc"), (TagField::Title, "歌")]),
            "x"
        ),
        "abc,     歌,abc"
    );
    // Literal braces.
    let t = Template::parse("{{{title}}}").unwrap();
    assert_eq!(t.render(&fields(&[(TagField::Title, "歌")]), "x"), "{歌}");
}

/// `/` and `\` inside values become `_` (no directory creation), other illegal chars are sanitized;
/// Windows reserved names get a `_` prefix.
#[test]
fn template_sanitizes_values() {
    let t = Template::parse("{artist} - {title}").unwrap();
    assert_eq!(
        t.render(
            &fields(&[(TagField::Artist, "AC/DC"), (TagField::Title, "a\\b")]),
            "x"
        ),
        "AC_DC - a_b"
    );
    let t = Template::parse("{title}").unwrap();
    assert_eq!(
        t.render(&fields(&[(TagField::Title, "a<b>:\"c|?*d")]), "x"),
        "a_b___c___d"
    );
    assert_eq!(t.render(&fields(&[(TagField::Title, "CON")]), "x"), "_CON");
    assert_eq!(
        t.render(&fields(&[(TagField::Title, "com1")]), "x"),
        "_com1"
    );
    // Trim leading/trailing whitespace and trailing dots.
    assert_eq!(
        t.render(&fields(&[(TagField::Title, "  name.  ")]), "x"),
        "name"
    );
}

/// `{filename}` uses original stem; same rendered name -> Unchanged, case-only diff -> Ok.
#[test]
fn plan_unchanged_and_case_only() {
    let dir = scratch_dir();
    let src = dir.join("Song.mp3");
    fs::write(&src, b"x").unwrap();
    let t = Template::parse("{filename}").unwrap();
    let out = plan(&[(src.to_string_lossy().into_owned(), HashMap::new())], &t);
    assert_eq!(out[0].status, Status::Unchanged);

    let t = Template::parse("{title}").unwrap();
    let out = plan(
        &[(
            src.to_string_lossy().into_owned(),
            fields(&[(TagField::Title, "SONG")]),
        )],
        &t,
    );
    assert_eq!(
        out[0].status,
        Status::Ok,
        "case-only difference should be allowed"
    );
    assert!(out[0].dest.ends_with("SONG.mp3"));
}

/// Both disk collisions and in-batch collisions produce Conflict.
#[test]
fn plan_conflicts() {
    let dir = scratch_dir();
    let taken = dir.join("taken.mp3");
    let other = dir.join("other.mp3");
    fs::write(&taken, b"x").unwrap();
    fs::write(&other, b"x").unwrap();
    let t = Template::parse("{title}").unwrap();

    // File with same name already exists on disk.
    let out = plan(
        &[(
            other.to_string_lossy().into_owned(),
            fields(&[(TagField::Title, "taken")]),
        )],
        &t,
    );
    assert_eq!(out[0].status, Status::Conflict(RenameError::FileExists));

    // Two plans in the batch render to the same name.
    let a = dir.join("a.mp3");
    let b = dir.join("b.mp3");
    fs::write(&a, b"x").unwrap();
    fs::write(&b, b"x").unwrap();
    let out = plan(
        &[
            (
                a.to_string_lossy().into_owned(),
                fields(&[(TagField::Title, "same")]),
            ),
            (
                b.to_string_lossy().into_owned(),
                fields(&[(TagField::Title, "SAME")]),
            ),
        ],
        &t,
    );
    for p in &out {
        assert_eq!(
            p.status,
            Status::Conflict(RenameError::BatchConflict),
            "{p:?}"
        );
    }
}

/// Empty rendered result -> Invalid; occupied sidecar target -> Conflict.
#[test]
fn plan_invalid_and_sidecar_conflict() {
    let dir = scratch_dir();
    let src = dir.join("a.mp3");
    fs::write(&src, b"x").unwrap();
    let t = Template::parse("{title}").unwrap();
    let out = plan(&[(src.to_string_lossy().into_owned(), HashMap::new())], &t);
    assert_eq!(out[0].status, Status::Invalid(RenameError::EmptyFilename));

    // a.lrc would be renamed to b.lrc, but b.lrc already exists.
    fs::write(dir.join("a.lrc"), b"[00:00]x").unwrap();
    fs::write(dir.join("b.lrc"), b"occupied").unwrap();
    let out = plan(
        &[(
            src.to_string_lossy().into_owned(),
            fields(&[(TagField::Title, "b")]),
        )],
        &t,
    );
    assert_eq!(out[0].status, Status::Conflict(RenameError::SidecarExists));
}

/// apply: audio + `.lrc` + `.jpg` sidecars rename to the new stem together, all staying in the same dir.
#[test]
fn apply_renames_audio_and_sidecars() {
    let dir = scratch_dir();
    let src = dir.join("old.flac");
    fs::write(&src, b"audio").unwrap();
    fs::write(dir.join("old.lrc"), b"[00:00]x").unwrap();
    fs::write(dir.join("old.jpg"), b"img").unwrap();
    let t = Template::parse("{track:02d} - {title}").unwrap();
    let out = plan(
        &[(
            src.to_string_lossy().into_owned(),
            fields(&[(TagField::Track, "7"), (TagField::Title, "新歌")]),
        )],
        &t,
    );
    assert_eq!(out[0].status, Status::Ok);
    let (moves, error) = apply(&out[0]);
    assert_eq!(error, None);
    let dest = dir.join("07 - 新歌.flac");
    assert_eq!(
        moves,
        vec![
            (
                src.to_string_lossy().into_owned(),
                dest.to_string_lossy().into_owned()
            ),
            (
                dir.join("old.lrc").to_string_lossy().into_owned(),
                dir.join("07 - 新歌.lrc").to_string_lossy().into_owned()
            ),
            (
                dir.join("old.jpg").to_string_lossy().into_owned(),
                dir.join("07 - 新歌.jpg").to_string_lossy().into_owned()
            ),
        ]
    );
    // Directory contains only the three renamed files; no new directories or leftovers.
    let names: Vec<String> = fs::read_dir(&dir)
        .unwrap()
        .map(|e| e.unwrap().file_name().to_string_lossy().into_owned())
        .collect();
    assert_eq!(
        {
            let mut n = names;
            n.sort();
            n
        },
        ["07 - 新歌.flac", "07 - 新歌.jpg", "07 - 新歌.lrc"]
    );
    assert_eq!(fs::read(dir.join("07 - 新歌.flac")).unwrap(), b"audio");
}

/// apply only runs Ok: Unchanged is a no-op, Conflict / Invalid return with their error.
#[test]
fn apply_gates_on_status() {
    let unchanged = Planned {
        src: "a.mp3".to_owned(),
        dest: "a.mp3".to_owned(),
        status: Status::Unchanged,
    };
    assert_eq!(apply(&unchanged), (Vec::new(), None));
    let conflict = Planned {
        src: "a.mp3".to_owned(),
        dest: "b.mp3".to_owned(),
        status: Status::Conflict(RenameError::Other("conflict".to_owned())),
    };
    assert_eq!(apply(&conflict), (Vec::new(), Some("conflict".to_owned())));
}

/// `plan_name`: path separators always Invalid (hard rule, checked first); `dest` keeps `src` unchanged.
#[test]
fn plan_name_rejects_separators() {
    let dir = scratch_dir();
    let src = dir.join("song.flac");
    fs::write(&src, b"x").unwrap();
    let src = src.to_string_lossy().into_owned();
    for bad in ["a/b", "a\\b", "x / y"] {
        let p = plan_name(&src, bad);
        assert_eq!(p.status, Status::Invalid(RenameError::Separator), "{bad}");
        assert_eq!(p.dest, src, "{bad}");
    }
}

/// `plan_name`: strips trailing `.original_ext` if typed (case-insensitive) before sanitizing;
/// non-matching extensions are kept as regular characters.
#[test]
fn plan_name_strips_original_ext() {
    let dir = scratch_dir();
    let src = dir.join("song.flac");
    fs::write(&src, b"x").unwrap();
    let src = src.to_string_lossy().into_owned();
    for typed in ["new name.flac", "new name.FLAC", "new name"] {
        let p = plan_name(&src, typed);
        assert_eq!(p.status, Status::Ok, "{typed}: {p:?}");
        assert!(p.dest.ends_with("new name.flac"), "{typed}: {}", p.dest);
    }
    // `.mp3` is not the original extension: stays in stem, extension remains `.flac`.
    let p = plan_name(&src, "new.mp3");
    assert_eq!(p.status, Status::Ok);
    assert!(p.dest.ends_with("new.mp3.flac"), "{}", p.dest);
    // Only typed the extension: stripping leaves empty name -> Invalid.
    assert_eq!(
        plan_name(&src, ".flac").status,
        Status::Invalid(RenameError::EmptyFilename)
    );
}

/// `plan_name`: illegal chars / Windows reserved names go through the same `sanitize`.
#[test]
fn plan_name_sanitizes() {
    let dir = scratch_dir();
    let src = dir.join("song.flac");
    fs::write(&src, b"x").unwrap();
    let src = src.to_string_lossy().into_owned();
    let p = plan_name(&src, "a:b*c");
    assert_eq!(p.status, Status::Ok);
    assert!(p.dest.ends_with("a_b_c.flac"), "{}", p.dest);
    let p = plan_name(&src, "con");
    assert_eq!(p.status, Status::Ok);
    assert!(p.dest.ends_with("_con.flac"), "{}", p.dest);
    // Trim leading/trailing whitespace and trailing dots.
    let p = plan_name(&src, "  done.  ");
    assert_eq!(p.status, Status::Ok);
    assert!(p.dest.ends_with("done.flac"), "{}", p.dest);
}

/// `plan_name`: original name -> Unchanged; disk collision -> Conflict; empty -> Invalid.
/// In-batch collision does not apply (single plan).
#[test]
fn plan_name_statuses() {
    let dir = scratch_dir();
    let src = dir.join("song.flac");
    fs::write(&src, b"x").unwrap();
    let src = src.to_string_lossy().into_owned();
    assert_eq!(plan_name(&src, "song").status, Status::Unchanged);
    // Case-only in-place rename -> Ok.
    let p = plan_name(&src, "SONG");
    assert_eq!(p.status, Status::Ok);
    assert!(p.dest.ends_with("SONG.flac"), "{}", p.dest);
    // Same-name file already on disk -> Conflict.
    fs::write(dir.join("taken.flac"), b"x").unwrap();
    assert_eq!(
        plan_name(&src, "taken").status,
        Status::Conflict(RenameError::FileExists)
    );
    // Same-name `.lrc` sidecar target occupied -> Conflict (same rule as template plan).
    fs::write(dir.join("song.lrc"), b"[00:00]x").unwrap();
    fs::write(dir.join("b.lrc"), b"occupied").unwrap();
    assert_eq!(
        plan_name(&src, "b").status,
        Status::Conflict(RenameError::SidecarExists)
    );
}
