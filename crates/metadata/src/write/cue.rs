//! CUE split track metadata write-back: lossless line-level in-place editing of `.cue` text,
//! preserving source encoding, BOM, line endings (LF / CRLF), indentation, and all untouched
//! directives (`INDEX`, `PREGAP`, `POSTGAP`, `FLAGS`, `CATALOG`, `ISRC`, custom `REM`, etc.).

use std::fs;
use std::path::Path;

use crate::cue::{CueFieldScope, field_scope, invalidate_cache, tokens};
use crate::export::{decode_text_file_with_encoding, encode_text_file};
use crate::{parse_gain, parse_peak};

use super::{
    CoverEdit, Edit, TagEdits, TagField, ensure_writable, temp_path, validate, write_cover_sidecar,
};

/// Write one or more edits belonging to the same `.cue` (shared by single-track and batch edits):
/// - single disk read + single atomic write-back (`.<filename>.zeo-tmp` -> `rename`), preserving
///   original permissions, encoding, BOM, and line endings;
/// - rejects unsupported fields, embedded covers, and `.lrc` sidecar lyrics;
/// - sidecar image (`cover_file`) is written to `<cue stem>.<ext>`.
pub fn write_cue_batch(cue_path: &Path, items: &[(u32, &TagEdits)]) -> Result<(), String> {
    if items.is_empty() {
        return Ok(());
    }
    let mut has_field_changes = false;
    let mut cover_file: Option<&CoverEdit> = None;
    for (_, edits) in items {
        validate(edits)?;
        if edits.cover.is_some() {
            return Err("CUE split tracks do not support embedded covers".to_owned());
        }
        if edits.lrc.is_some() {
            return Err("CUE split tracks do not support editing lyrics".to_owned());
        }
        for (field, edit) in &edits.fields {
            if *edit == Edit::Keep {
                continue;
            }
            if field_scope(*field) == CueFieldScope::ReadOnly {
                return Err(format!(
                    "CUE split tracks do not support editing '{}'",
                    field.label()
                ));
            }
            has_field_changes = true;
        }
        if let Some(cf) = &edits.cover_file {
            cover_file = Some(cf);
        }
    }

    let target = fs::canonicalize(cue_path)
        .map_err(|e| format!("Cannot access {}: {e}", cue_path.display()))?;

    if has_field_changes {
        ensure_writable(&target)?;
        let raw_bytes = fs::read(&target)
            .map_err(|e| format!("Failed to read CUE file {}: {e}", target.display()))?;
        let (text, encoding) = decode_text_file_with_encoding(&raw_bytes);
        let updated = apply_cue_text(&text, items)?;
        let out_bytes = encode_text_file(&updated, encoding);
        let permissions = fs::metadata(&target)
            .map_err(|e| format!("Failed to read CUE file attributes: {e}"))?
            .permissions();
        let tmp = temp_path(&target)?;
        let result = fs::write(&tmp, &out_bytes)
            .map_err(|e| format!("Failed to write temp CUE file: {e}"))
            .and_then(|()| {
                fs::set_permissions(&tmp, permissions)
                    .map_err(|e| format!("Failed to restore CUE file permissions: {e}"))
            })
            .and_then(|()| {
                fs::rename(&tmp, &target).map_err(|e| format!("Failed to replace CUE file: {e}"))
            });
        if result.is_err() {
            let _ = fs::remove_file(&tmp);
        }
        result?;
        invalidate_cache(cue_path);
        invalidate_cache(&target);
    }

    if let Some(cf) = cover_file {
        write_cover_sidecar(&target, cf)?;
    }
    Ok(())
}

/// Apply edits in-place at the plain-text level (convenient for direct unit testing).
pub(crate) fn apply_cue_text(text: &str, items: &[(u32, &TagEdits)]) -> Result<String, String> {
    let eol = if text.contains("\r\n") { "\r\n" } else { "\n" };
    let trailing_newline = text.ends_with('\n');
    let mut lines: Vec<String> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l).to_owned())
        .collect();
    if trailing_newline && lines.last().is_some_and(|l| l.is_empty()) {
        lines.pop();
    }

    for &(track_no, edits) in items {
        for (field, edit) in &edits.fields {
            if *edit == Edit::Keep {
                continue;
            }
            let scope = field_scope(*field);
            let formatted = match edit {
                Edit::Keep | Edit::Redecode => continue,
                Edit::Clear => None,
                Edit::Set(raw) => format_value(*field, raw)?,
            };
            match scope {
                CueFieldScope::Album => {
                    apply_header_field(&mut lines, *field, formatted.as_deref());
                }
                CueFieldScope::Track => {
                    apply_track_field(&mut lines, track_no, *field, formatted.as_deref())?;
                }
                CueFieldScope::ReadOnly => {
                    return Err(format!(
                        "CUE split tracks do not support editing '{}'",
                        field.label()
                    ));
                }
            }
        }
    }

    let mut out = lines.join(eol);
    if trailing_newline {
        out.push_str(eol);
    }
    Ok(out)
}

/// Sanitize single-line CUE text value: strip newlines and turn double quotes into single quotes
/// to avoid breaking CUE token boundaries.
fn sanitize_text(raw: &str) -> String {
    raw.replace(['\r', '\n'], " ")
        .replace('"', "'")
        .trim()
        .to_owned()
}

/// Format field value; whitespace-only is treated as `None` (delete that line).
fn format_value(field: TagField, raw: &str) -> Result<Option<String>, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    let val = match field {
        TagField::Title
        | TagField::Artist
        | TagField::Album
        | TagField::AlbumArtist
        | TagField::Composer
        | TagField::Genre
        | TagField::Comment => {
            let clean = sanitize_text(raw);
            if clean.is_empty() {
                return Ok(None);
            }
            format!("\"{clean}\"")
        }
        TagField::Year | TagField::Disc | TagField::DiscTotal => trimmed.to_owned(),
        TagField::TrackGain | TagField::AlbumGain => {
            let g = parse_gain(trimmed).ok_or_else(|| {
                format!("{} must be a number between -60 and 60 (dB)", field.label())
            })?;
            format!("{g:+.2} dB")
        }
        TagField::TrackPeak | TagField::AlbumPeak => {
            let p = parse_peak(trimmed)
                .ok_or_else(|| format!("{} must be a positive number", field.label()))?;
            format!("{p:.6}")
        }
        _ => {
            return Err(format!(
                "CUE split tracks do not support editing '{}'",
                field.label()
            ));
        }
    };
    Ok(Some(val))
}

fn line_key(line: &str) -> (String, String) {
    let toks = tokens(line);
    let k1 = toks
        .first()
        .map(|s| s.to_ascii_uppercase())
        .unwrap_or_default();
    let k2 = toks
        .get(1)
        .map(|s| s.to_ascii_uppercase())
        .unwrap_or_default();
    (k1, k2)
}

fn leading_ws(line: &str) -> &str {
    let n = line
        .bytes()
        .take_while(|&b| b == b' ' || b == b'\t')
        .count();
    &line[..n]
}

fn header_spec(field: TagField) -> Option<(&'static str, Option<&'static str>)> {
    match field {
        TagField::Album => Some(("TITLE", None)),
        TagField::AlbumArtist => Some(("PERFORMER", None)),
        TagField::Genre => Some(("REM", Some("GENRE"))),
        TagField::Year => Some(("REM", Some("DATE"))),
        TagField::Disc => Some(("REM", Some("DISCNUMBER"))),
        TagField::DiscTotal => Some(("REM", Some("TOTALDISCS"))),
        TagField::Comment => Some(("REM", Some("COMMENT"))),
        TagField::AlbumGain => Some(("REM", Some("REPLAYGAIN_ALBUM_GAIN"))),
        TagField::AlbumPeak => Some(("REM", Some("REPLAYGAIN_ALBUM_PEAK"))),
        _ => None,
    }
}

fn track_spec(field: TagField) -> Option<(&'static str, Option<&'static str>)> {
    match field {
        TagField::Title => Some(("TITLE", None)),
        TagField::Artist => Some(("PERFORMER", None)),
        TagField::Composer => Some(("SONGWRITER", None)),
        TagField::TrackGain => Some(("REM", Some("REPLAYGAIN_TRACK_GAIN"))),
        TagField::TrackPeak => Some(("REM", Some("REPLAYGAIN_TRACK_PEAK"))),
        _ => None,
    }
}

fn matches_spec(line: &str, key: &str, sub: Option<&str>) -> bool {
    let (k1, k2) = line_key(line);
    if k1 != key {
        return false;
    }
    match sub {
        Some(s) => k2 == s,
        None => true,
    }
}

fn build_line(indent: &str, key: &str, sub: Option<&str>, val: &str) -> String {
    match sub {
        Some(s) => format!("{indent}{key} {s} {val}"),
        None => format!("{indent}{key} {val}"),
    }
}

fn first_file_index(lines: &[String]) -> usize {
    lines
        .iter()
        .position(|l| line_key(l).0 == "FILE")
        .unwrap_or(lines.len())
}

fn apply_header_field(lines: &mut Vec<String>, field: TagField, value: Option<&str>) {
    let Some((key, sub)) = header_spec(field) else {
        return;
    };
    let end = first_file_index(lines);
    let matches: Vec<usize> = (0..end)
        .filter(|&i| matches_spec(&lines[i], key, sub))
        .collect();
    match value {
        None => {
            for &i in matches.iter().rev() {
                lines.remove(i);
            }
        }
        Some(val) => {
            if let Some(&first) = matches.first() {
                let indent = leading_ws(&lines[first]).to_owned();
                lines[first] = build_line(&indent, key, sub, val);
                for &i in matches[1..].iter().rev() {
                    lines.remove(i);
                }
            } else {
                // Insert REM after existing REM lines; insert non-REM before the first FILE.
                let insert_at = if key == "REM" {
                    (0..end)
                        .rfind(|&i| line_key(&lines[i]).0 == "REM")
                        .map_or(0, |i| i + 1)
                } else {
                    end
                };
                let indent = if insert_at > 0 && insert_at <= end {
                    leading_ws(&lines[insert_at - 1]).to_owned()
                } else {
                    String::new()
                };
                lines.insert(insert_at, build_line(&indent, key, sub, val));
            }
        }
    }
}

fn find_track_range(lines: &[String], track_no: u32) -> Option<(usize, usize)> {
    let mut start = None;
    for (i, line) in lines.iter().enumerate() {
        let toks = tokens(line);
        let key = toks
            .first()
            .map(|s| s.to_ascii_uppercase())
            .unwrap_or_default();
        if let Some(s) = start {
            if key == "TRACK" || key == "FILE" {
                return Some((s, i));
            }
        } else if key == "TRACK" {
            let num = toks.get(1).and_then(|n| n.parse::<u32>().ok());
            let is_audio = toks.get(2).is_none_or(|t| t.eq_ignore_ascii_case("AUDIO"));
            if is_audio && num == Some(track_no) {
                start = Some(i);
            }
        }
    }
    start.map(|s| (s, lines.len()))
}

fn apply_track_field(
    lines: &mut Vec<String>,
    track_no: u32,
    field: TagField,
    value: Option<&str>,
) -> Result<(), String> {
    let Some((key, sub)) = track_spec(field) else {
        return Ok(());
    };
    let Some((start, end)) = find_track_range(lines, track_no) else {
        return Err(format!("Track {track_no:02} not found in CUE"));
    };
    let body_start = start + 1;
    let matches: Vec<usize> = (body_start..end)
        .filter(|&i| matches_spec(&lines[i], key, sub))
        .collect();
    match value {
        None => {
            for &i in matches.iter().rev() {
                lines.remove(i);
            }
        }
        Some(val) => {
            if let Some(&first) = matches.first() {
                let indent = leading_ws(&lines[first]).to_owned();
                lines[first] = build_line(&indent, key, sub, val);
                for &i in matches[1..].iter().rev() {
                    lines.remove(i);
                }
            } else {
                // Prefer inserting before the first INDEX line to match standard CUE layout.
                let insert_at = (body_start..end)
                    .find(|&i| line_key(&lines[i]).0 == "INDEX")
                    .unwrap_or(end);
                let indent = (body_start..end)
                    .find(|&i| !lines[i].trim().is_empty())
                    .map(|i| leading_ws(&lines[i]).to_owned())
                    .unwrap_or_else(|| format!("{}  ", leading_ws(&lines[start])));
                lines.insert(insert_at, build_line(&indent, key, sub, val));
            }
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::export::TextEncoding;

    const SAMPLE: &str = concat!(
        "REM GENRE \"Pop\"\r\n",
        "REM DATE 1999\r\n",
        "REM DISCID 12345678\r\n",
        "CATALOG 0000000000000\r\n",
        "PERFORMER \"Various\"\r\n",
        "TITLE \"Best Of\"\r\n",
        "FILE \"Best Of.flac\" WAVE\r\n",
        "  TRACK 01 AUDIO\r\n",
        "    TITLE \"First\"\r\n",
        "    PERFORMER \"Alice\"\r\n",
        "    FLAGS PRE\r\n",
        "    ISRC USRC17607839\r\n",
        "    INDEX 01 00:00:00\r\n",
        "  TRACK 02 AUDIO\r\n",
        "    TITLE \"Second\"\r\n",
        "    INDEX 00 03:10:00\r\n",
        "    INDEX 01 03:12:37\r\n",
    );

    #[test]
    fn lossless_in_place_edit_preserves_unknown_lines_and_crlf() {
        let e1 = TagEdits {
            fields: vec![
                (
                    TagField::Title,
                    Edit::Set("First \"Remix\"\nLive".to_owned()),
                ),
                (TagField::Composer, Edit::Set("Bob".to_owned())),
                (TagField::TrackGain, Edit::Set("-5.5".to_owned())),
                (TagField::Album, Edit::Set("Greatest Hits".to_owned())),
                (TagField::Year, Edit::Set("2005".to_owned())),
                (TagField::Disc, Edit::Set("1".to_owned())),
                (TagField::DiscTotal, Edit::Set("2".to_owned())),
                (TagField::Genre, Edit::Clear),
            ],
            ..Default::default()
        };
        let e2 = TagEdits {
            fields: vec![(TagField::Artist, Edit::Set("Charlie".to_owned()))],
            ..Default::default()
        };
        let out = apply_cue_text(SAMPLE, &[(1, &e1), (2, &e2)]).unwrap();
        // Preserve CRLF and trailing newline.
        assert!(out.contains("\r\n"));
        assert!(out.ends_with("\r\n"));
        // Preserve unrecognized directives.
        assert!(out.contains("REM DISCID 12345678\r\n"));
        assert!(out.contains("CATALOG 0000000000000\r\n"));
        assert!(out.contains("    FLAGS PRE\r\n"));
        assert!(out.contains("    ISRC USRC17607839\r\n"));
        assert!(out.contains("    INDEX 00 03:10:00\r\n"));
        assert!(out.contains("    INDEX 01 03:12:37\r\n"));
        // Deleted fields no longer appear.
        assert!(!out.contains("REM GENRE"));
        // Verify by reading back with parser.
        let sheet = crate::cue::parse(&out, Path::new("/m"));
        assert_eq!(sheet.title, "Greatest Hits");
        assert_eq!(sheet.date, "2005");
        assert_eq!(sheet.genre, "");
        assert_eq!(sheet.disc, Some(1));
        assert_eq!(sheet.disc_total, Some(2));
        assert_eq!(sheet.files[0].tracks[0].title, "First 'Remix' Live");
        assert_eq!(sheet.files[0].tracks[0].songwriter, "Bob");
        assert_eq!(sheet.files[0].tracks[0].track_gain, Some(-5.5));
        assert_eq!(sheet.files[0].tracks[1].performer, "Charlie");
    }

    #[test]
    fn preserves_source_encoding_gb18030_and_utf8_bom() {
        let dir = std::env::temp_dir().join(format!(
            "zeo_cue_write_{}",
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();

        // 1. GB18030 encoding stays GB18030 after saving
        let gbk_cue = dir.join("gbk.cue");
        let src = "TITLE \"旧专辑\"\r\nFILE \"a.flac\" WAVE\r\n  TRACK 01 AUDIO\r\n    TITLE \"旧曲名\"\r\n    INDEX 01 00:00:00\r\n  TRACK 02 AUDIO\r\n    TITLE \"第二首\"\r\n    INDEX 01 01:00:00\r\n";
        let gbk_bytes = encode_text_file(src, TextEncoding::Gb18030);
        fs::write(&gbk_cue, &gbk_bytes).unwrap();
        let edits = TagEdits {
            fields: vec![
                (TagField::Title, Edit::Set("新曲名".to_owned())),
                (TagField::Album, Edit::Set("新专辑".to_owned())),
            ],
            ..Default::default()
        };
        write_cue_batch(&gbk_cue, &[(1, &edits)]).unwrap();
        let after = fs::read(&gbk_cue).unwrap();
        let (decoded, enc) = decode_text_file_with_encoding(&after);
        assert_eq!(enc, TextEncoding::Gb18030);
        assert!(decoded.contains("TITLE \"新专辑\""));
        assert!(decoded.contains("TITLE \"新曲名\""));

        // 2. UTF-8 with BOM preserves BOM
        let bom_cue = dir.join("bom.cue");
        let bom_bytes = encode_text_file(src, TextEncoding::Utf8Bom);
        fs::write(&bom_cue, &bom_bytes).unwrap();
        write_cue_batch(&bom_cue, &[(1, &edits)]).unwrap();
        let after_bom = fs::read(&bom_cue).unwrap();
        assert!(after_bom.starts_with(&[0xEF, 0xBB, 0xBF]));
        let (decoded_bom, enc_bom) = decode_text_file_with_encoding(&after_bom);
        assert_eq!(enc_bom, TextEncoding::Utf8Bom);
        assert!(decoded_bom.contains("TITLE \"新曲名\""));

        let _ = fs::remove_dir_all(&dir);
    }

    #[test]
    fn rejects_readonly_fields_and_embedded_cover() {
        let e = TagEdits {
            fields: vec![(TagField::Track, Edit::Set("2".to_owned()))],
            ..Default::default()
        };
        assert!(write_cue_batch(Path::new("/nonexistent.cue"), &[(1, &e)]).is_err());

        let e_cover = TagEdits {
            cover: Some(CoverEdit::Remove),
            ..Default::default()
        };
        assert!(write_cue_batch(Path::new("/nonexistent.cue"), &[(1, &e_cover)]).is_err());
    }
}
