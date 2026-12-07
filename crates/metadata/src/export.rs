//! External file import/export: tag mojibake repair, external text file decoding,
//! lyrics export formatting (strip timestamps / blank lines), cover transcoding, and atomic writes.
//! Mostly pure functions, called off the UI thread.

use std::collections::HashSet;
use std::fs;
use std::io::Cursor;
use std::path::Path;

use encoding_rs::Encoding;

use crate::lyrics::{clean_content, is_meta_tag_line, split_timestamps};

// --- Tag mojibake repair -----------------------------------------------------

/// Candidate source encodings tried during mojibake repair, in tie-breaking priority order:
/// UTF-8 (double-encoded), Simplified Chinese, Traditional Chinese, Japanese, Korean.
/// Cyrillic and single-byte Western European encodings are excluded because they decode any
/// byte sequence "successfully" and would corrupt valid accented Latin text into Cyrillic.
const MOJIBAKE_CANDIDATES: [&Encoding; 5] = [
    encoding_rs::UTF_8,
    encoding_rs::GB18030,
    encoding_rs::BIG5,
    encoding_rs::SHIFT_JIS,
    encoding_rs::EUC_KR,
];

/// Mojibake characters -> original bytes: Latin-1 code points map directly; higher ones
/// (where Windows-1252 maps 0x80-0x9F to `€`, `‚`, `™`, etc.) are reverse-mapped via Windows-1252;
/// returns `None` if unmappable (not this kind of mojibake).
fn mojibake_bytes(text: &str) -> Option<Vec<u8>> {
    text.chars()
        .map(|c| {
            if let Ok(byte) = u8::try_from(u32::from(c)) {
                return Some(byte);
            }
            let mut buf = [0u8; 4];
            let (bytes, _, unmappable) = encoding_rs::WINDOWS_1252.encode(c.encode_utf8(&mut buf));
            (!unmappable && bytes.len() == 1).then(|| bytes[0])
        })
        .collect()
}

/// Character belongs to CJK/Kana/Hangul scripts.
fn is_script_char(c: char) -> bool {
    matches!(u32::from(c),
        0x3400..=0x4DBF | 0x4E00..=0x9FFF | 0x3040..=0x30FF | 0xAC00..=0xD7AF)
}

/// Characters that should not appear in decoded output: replacement char, control chars
/// (except newline/tab which appear in lyrics), and Private Use Area.
fn is_garbage_char(c: char) -> bool {
    c == '\u{FFFD}'
        || (c.is_control() && !matches!(c, '\n' | '\r' | '\t'))
        || matches!(u32::from(c), 0xE000..=0xF8FF)
}

/// How "common" a decoded char is in the candidate encoding (higher = more likely real text):
/// common Han/Kana/Hangul blocks score 2, other Han chars score 1, non-script scores 0.
/// Used to pick the most plausible decoding when GBK / Big5 / Shift-JIS / EUC-KR all succeed.
fn char_weight(encoding: &'static Encoding, c: char) -> i32 {
    if !is_script_char(c) {
        return 0;
    }
    if std::ptr::eq(encoding, encoding_rs::UTF_8) {
        return 3; // Strictly valid UTF-8 byte sequences are rarely accidental
    }
    let mut buf = [0u8; 4];
    let (bytes, _, unmappable) = encoding.encode(c.encode_utf8(&mut buf));
    if unmappable || bytes.len() != 2 {
        return 1;
    }
    let (lead, trail) = (bytes[0], bytes[1]);
    let common = if std::ptr::eq(encoding, encoding_rs::GB18030) {
        // GB2312 level 1 & 2 Hanzi blocks.
        (0xB0..=0xF7).contains(&lead) && trail >= 0xA1
    } else if std::ptr::eq(encoding, encoding_rs::BIG5) {
        // Big5 common character block.
        (0xA4..=0xC6).contains(&lead)
    } else if std::ptr::eq(encoding, encoding_rs::SHIFT_JIS) {
        // Kana and JIS level 1 Kanji.
        (0x81..=0x98).contains(&lead)
    } else {
        // EUC-KR: Hangul syllables block (Hanja starting at 0xCA is not treated as common).
        (0xB0..=0xC8).contains(&lead)
    };
    if common { 2 } else { 1 }
}

/// Best-effort conversion of mojibake (other encodings misread as Latin-1 / Windows-1252)
/// back to normal UTF-8 text: automatically picks the most plausible decoding among UTF-8
/// (double-encoded), GBK, Big5, Shift-JIS, and EUC-KR; returns `None` (keep original) if
/// uncertain, unlikely to be mojibake, or suspect.
///
/// Limitations: Simplified Chinese and Korean byte ranges nearly overlap; without a dictionary
/// ties favor Simplified Chinese. Traditional Chinese and Japanese are distinguished by common-char
/// scoring, though short strings may still misidentify — the UI provides preview and undo (tag history).
///
/// Guards against false positives on valid accented Latin text (`Björk`, `Ações`): pure ASCII is
/// untouched; requires at least one consecutive pair of high bytes; high bytes must be >= 4 or
/// cover all non-whitespace chars; decoded text cannot contain replacement/control/PUA chars,
/// and the vast majority of non-ASCII chars must be Han/Kana/Hangul.
pub fn fix_mojibake(text: &str) -> Option<String> {
    let bytes = mojibake_bytes(text)?;
    let high = bytes.iter().filter(|b| **b >= 0x80).count();
    if high == 0 {
        return None;
    }
    let has_pair = bytes.windows(2).any(|w| w[0] >= 0x80 && w[1] >= 0x80);
    let total = text.chars().filter(|c| !c.is_whitespace()).count();
    if !has_pair || (high < 4 && high != total) {
        return None;
    }
    MOJIBAKE_CANDIDATES
        .iter()
        .filter_map(|encoding| {
            let decoded = encoding
                .decode_without_bom_handling_and_without_replacement(&bytes)?
                .into_owned();
            if decoded.chars().any(is_garbage_char) {
                return None;
            }
            // A CJK char sandwiched between two ASCII letters (`A?es`) is a classic sign of accented Latin misdecoded.
            let chars: Vec<char> = decoded.chars().collect();
            if chars.windows(3).any(|w| {
                w[0].is_ascii_alphabetic() && is_script_char(w[1]) && w[2].is_ascii_alphabetic()
            }) {
                return None;
            }
            let non_ascii = decoded.chars().filter(|c| !c.is_ascii()).count();
            let script = decoded.chars().filter(|c| is_script_char(*c)).count();
            if script == 0 || script * 10 < non_ascii * 8 {
                return None;
            }
            let score: i32 = decoded.chars().map(|c| char_weight(encoding, c)).sum();
            Some((score, decoded))
        })
        // On tie, prefer earlier candidate (`max_by_key` picks last on tie, so compare explicitly).
        .reduce(|best, next| if next.0 > best.0 { next } else { best })
        .map(|(_, decoded)| decoded)
        .filter(|decoded| decoded != text)
}

/// External text file (lyrics) bytes -> text: recognizes UTF-8 / UTF-16 BOM; without BOM tries
/// strict UTF-8 first, then GB18030 (superset of GBK, most common for domestic LRC files);
/// falls back to lossy UTF-8.
/// Detected source encoding of a text file (for lossless write-back in the original encoding, e.g. `.cue`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum TextEncoding {
    Utf8,
    Utf8Bom,
    Utf16Le,
    Utf16Be,
    Gb18030,
}

/// Decode a text file and return the detected source encoding.
pub fn decode_text_file_with_encoding(bytes: &[u8]) -> (String, TextEncoding) {
    if let Some((encoding, bom)) = Encoding::for_bom(bytes) {
        let enc = if encoding == encoding_rs::UTF_8 {
            TextEncoding::Utf8Bom
        } else if encoding == encoding_rs::UTF_16LE {
            TextEncoding::Utf16Le
        } else {
            TextEncoding::Utf16Be
        };
        let text = encoding
            .decode_without_bom_handling(&bytes[bom..])
            .0
            .into_owned();
        return (text, enc);
    }
    if let Some(text) =
        encoding_rs::UTF_8.decode_without_bom_handling_and_without_replacement(bytes)
    {
        return (text.into_owned(), TextEncoding::Utf8);
    }
    if let Some(text) =
        encoding_rs::GB18030.decode_without_bom_handling_and_without_replacement(bytes)
    {
        return (text.into_owned(), TextEncoding::Gb18030);
    }
    (
        String::from_utf8_lossy(bytes).into_owned(),
        TextEncoding::Utf8,
    )
}

/// Re-encode text in the specified source encoding (preserving original BOM bytes).
pub fn encode_text_file(text: &str, encoding: TextEncoding) -> Vec<u8> {
    match encoding {
        TextEncoding::Utf8 => text.as_bytes().to_vec(),
        TextEncoding::Utf8Bom => {
            let mut out = Vec::with_capacity(3 + text.len());
            out.extend_from_slice(&[0xEF, 0xBB, 0xBF]);
            out.extend_from_slice(text.as_bytes());
            out
        }
        TextEncoding::Utf16Le => {
            let mut out = Vec::with_capacity(2 + text.len() * 2);
            out.extend_from_slice(&[0xFF, 0xFE]);
            for u in text.encode_utf16() {
                out.extend_from_slice(&u.to_le_bytes());
            }
            out
        }
        TextEncoding::Utf16Be => {
            let mut out = Vec::with_capacity(2 + text.len() * 2);
            out.extend_from_slice(&[0xFE, 0xFF]);
            for u in text.encode_utf16() {
                out.extend_from_slice(&u.to_be_bytes());
            }
            out
        }
        TextEncoding::Gb18030 => encoding_rs::GB18030.encode(text).0.into_owned(),
    }
}

pub fn decode_text_file(bytes: &[u8]) -> String {
    decode_text_file_with_encoding(bytes).0
}

// --- Lyrics export formatting ------------------------------------------------

/// Formatting options when exporting lyrics.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct LyricsFormat {
    /// Strip timestamps (including karaoke fragments and header tags like `[ti:]`), keeping only lyrics text;
    /// lines with multiple timestamps (chorus) are expanded into multiple lines and sorted by time when all lines are timed.
    pub strip_timestamps: bool,
    /// Remove blank lines (including timestamp-only empty lyric lines).
    pub remove_blank_lines: bool,
}

/// Format lyrics text according to [`LyricsFormat`]; normalizes line endings to `\n` with a trailing newline.
/// With both options off, only normalizes line endings.
pub fn format_lyrics(text: &str, format: LyricsFormat) -> String {
    // (time, output line): time is used only for sorting when stripping timestamps.
    let mut out: Vec<(Option<f64>, String)> = Vec::new();
    for raw in text.lines() {
        let line = raw.trim_end_matches(['\r', '\n']);
        let (times, content) = split_timestamps(line);
        let meta = times.is_empty() && is_meta_tag_line(line);
        let blank = !meta && clean_content(&content).trim().is_empty();
        if format.remove_blank_lines && blank {
            continue;
        }
        if !format.strip_timestamps {
            out.push((None, line.to_owned()));
            continue;
        }
        if meta {
            continue;
        }
        let content = clean_content(&content).trim().to_owned();
        if times.is_empty() {
            out.push((None, clean_content(line).trim().to_owned()));
        } else {
            out.extend(times.into_iter().map(|t| (Some(t), content.clone())));
        }
    }
    if format.strip_timestamps && out.iter().any(|(t, _)| t.is_some()) {
        // In a timed file, untimed blank lines between lines are formatting noise; if all remaining
        // lines are timed, sort by time (preserve file order if untimed lyric lines are mixed in).
        out.retain(|(t, line)| t.is_some() || !line.is_empty());
        if out.iter().all(|(t, _)| t.is_some()) {
            out.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));
        }
    }
    let mut text = out
        .into_iter()
        .map(|(_, line)| line)
        .collect::<Vec<_>>()
        .join("\n");
    if !text.is_empty() {
        text.push('\n');
    }
    text
}

// --- Cover export ------------------------------------------------------------

/// Image format for exported covers.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum CoverFormat {
    /// Write embedded image as-is (bytes untouched, extension from original format).
    Original,
    Jpeg,
    Png,
    Webp,
}

impl CoverFormat {
    pub const ALL: [CoverFormat; 4] = [
        CoverFormat::Original,
        CoverFormat::Jpeg,
        CoverFormat::Png,
        CoverFormat::Webp,
    ];
}

/// JPEG transcode quality.
const JPEG_QUALITY: u8 = 92;

/// Embedded cover bytes -> `(exported_bytes, extension)`. When target matches source format,
/// skips re-encoding (lossless); otherwise decodes and transcodes (drops alpha channel for JPEG).
pub fn encode_cover(data: &[u8], format: CoverFormat) -> Result<(Vec<u8>, &'static str), String> {
    use image::ImageFormat;
    let source =
        image::guess_format(data).map_err(|e| format!("Unrecognized cover image format: {e}"))?;
    let (target, ext) = match (format, source) {
        (CoverFormat::Original, ImageFormat::Jpeg) | (CoverFormat::Jpeg, _) => {
            (ImageFormat::Jpeg, "jpg")
        }
        (CoverFormat::Original, ImageFormat::Png) | (CoverFormat::Png, _) => {
            (ImageFormat::Png, "png")
        }
        (CoverFormat::Original, ImageFormat::WebP) | (CoverFormat::Webp, _) => {
            (ImageFormat::WebP, "webp")
        }
        (CoverFormat::Original, ImageFormat::Gif) => (ImageFormat::Gif, "gif"),
        (CoverFormat::Original, ImageFormat::Bmp) => (ImageFormat::Bmp, "bmp"),
        (CoverFormat::Original, other) => {
            return Err(format!("Unsupported cover export format: {other:?}"));
        }
    };
    if target == source {
        return Ok((data.to_vec(), ext));
    }
    let img =
        image::load_from_memory(data).map_err(|e| format!("Failed to decode cover image: {e}"))?;
    let mut out = Cursor::new(Vec::new());
    match target {
        ImageFormat::Jpeg => {
            let rgb = img.to_rgb8();
            image::codecs::jpeg::JpegEncoder::new_with_quality(&mut out, JPEG_QUALITY)
                .encode_image(&rgb)
                .map_err(|e| format!("Failed to transcode cover to JPEG: {e}"))?;
        }
        other => img
            .write_to(&mut out, other)
            .map_err(|e| format!("Failed to transcode cover to {ext}: {e}"))?,
    }
    Ok((out.into_inner(), ext))
}

// --- Disk write --------------------------------------------------------------

/// Atomically write an export file (temp file in same dir -> `rename`). If target exists and
/// `overwrite` is false, leaves it untouched and returns `Ok(false)`; returns `Ok(true)` on write.
/// Creates parent directories if needed.
pub fn write_export(target: &Path, bytes: &[u8], overwrite: bool) -> Result<bool, String> {
    if !overwrite && target.exists() {
        return Ok(false);
    }
    let Some(dir) = target.parent() else {
        return Err(format!("Invalid export path {}", target.display()));
    };
    fs::create_dir_all(dir)
        .map_err(|e| format!("Cannot create directory {}: {e}", dir.display()))?;
    let name = target
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_default();
    let tmp = dir.join(format!(".{name}.zeo-tmp"));
    let result = fs::write(&tmp, bytes)
        .map_err(|e| format!("Failed to write temp file: {e}"))
        .and_then(|()| {
            fs::rename(&tmp, target)
                .map_err(|e| format!("Failed to write {}: {e}", target.display()))
        });
    if result.is_err() {
        let _ = fs::remove_file(&tmp);
    }
    result.map(|()| true)
}

/// Append ` (2)`, ` (3)`, ... to duplicate filenames when batch-exporting into the same folder
/// (case-insensitive, matching default Windows / macOS filesystems); `used` tracks names taken in this batch.
pub fn dedupe_stem(used: &mut HashSet<String>, stem: &str) -> String {
    let mut candidate = stem.to_owned();
    let mut n = 2;
    while !used.insert(candidate.to_lowercase()) {
        candidate = format!("{stem} ({n})");
        n += 1;
    }
    candidate
}

// --- Batch export ------------------------------------------------------------

/// Content to batch export.
#[derive(Debug, Clone, Copy)]
pub enum ExportKind {
    /// Embedded lyrics -> text file (extension set by caller, `lrc` / `txt`).
    /// Content is always UTF-8 without BOM (raw bytes from `format_lyrics` `String`).
    Lyrics {
        ext: &'static str,
        format: LyricsFormat,
    },
    /// Embedded cover -> image file.
    Cover(CoverFormat),
}

/// Summary statistics for a batch export.
#[derive(Debug, Default, PartialEq, Eq)]
pub struct ExportSummary {
    pub written: usize,
    /// Target already existed and `overwrite` was false.
    pub skipped: usize,
    /// Track had no embedded lyrics / cover.
    pub no_data: usize,
    pub failed: Vec<String>,
}

/// Export embedded lyrics/covers for `jobs` (`(audio_path, folder_mode_stem)`) to external files:
/// `dir = None` writes next to the audio with the same stem; `Some(dir)` writes into `dir` using
/// the rendered stem (deduplicating with ` (2)`). Does not touch audio or tags.
pub fn export_files(
    kind: ExportKind,
    dir: Option<&Path>,
    overwrite: bool,
    jobs: &[(String, String)],
) -> ExportSummary {
    let mut summary = ExportSummary::default();
    let mut used = HashSet::new();
    for (audio, folder_stem) in jobs {
        let audio_path = Path::new(audio);
        let name = audio_path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_else(|| audio.clone());
        let (bytes, ext) = match kind {
            ExportKind::Lyrics { ext, format } => {
                let text = crate::read_lyrics(audio_path)
                    .map(|raw| format_lyrics(&raw, format))
                    .filter(|text| !text.trim().is_empty());
                match text {
                    Some(text) => (text.into_bytes(), ext),
                    None => {
                        summary.no_data += 1;
                        continue;
                    }
                }
            }
            ExportKind::Cover(format) => {
                let Some((data, _)) = crate::read_artwork(audio_path) else {
                    summary.no_data += 1;
                    continue;
                };
                match encode_cover(&data, format) {
                    Ok(encoded) => encoded,
                    Err(e) => {
                        summary.failed.push(format!("{name}: {e}"));
                        continue;
                    }
                }
            }
        };
        let (folder, stem) = match dir {
            Some(dir) => (dir.to_path_buf(), dedupe_stem(&mut used, folder_stem)),
            None => {
                let Some(parent) = audio_path.parent() else {
                    summary
                        .failed
                        .push(format!("{name}: missing parent directory"));
                    continue;
                };
                let stem = audio_path
                    .file_stem()
                    .map(|s| s.to_string_lossy().into_owned())
                    .unwrap_or_default();
                (parent.to_path_buf(), stem)
            }
        };
        match write_export(&folder.join(format!("{stem}.{ext}")), &bytes, overwrite) {
            Ok(true) => summary.written += 1,
            Ok(false) => summary.skipped += 1,
            Err(e) => summary.failed.push(format!("{name}: {e}")),
        }
    }
    summary
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Encode `text` with `encoding` and read each byte as Latin-1 to simulate tag mojibake.
    fn garble(text: &str, encoding: &'static Encoding) -> String {
        encoding
            .encode(text)
            .0
            .iter()
            .map(|b| char::from(*b))
            .collect()
    }

    /// Auto-detection: recovers Simplified / Traditional Chinese, Japanese, Korean, and double-encoded
    /// UTF-8 mojibake, including mixed ASCII titles; Windows-1252 misreads (`–`, `‡`, etc.) as well.
    #[test]
    fn fix_mojibake_auto_detects_encoding() {
        // Korean (EUC-KR) byte range nearly overlaps Simplified Chinese (GBK), indistinguishable without
        // a dictionary, and ties favor Simplified Chinese — so EUC-KR is not tested here (see `fix_mojibake` docs).
        let cases: [(&str, &'static Encoding); 6] = [
            ("周杰伦", encoding_rs::GBK),
            ("周杰伦 - 晴天 (Live)", encoding_rs::GBK),
            ("周杰倫", encoding_rs::BIG5),
            ("すずめの戸締まり", encoding_rs::SHIFT_JIS),
            ("周杰伦", encoding_rs::UTF_8),
            ("歌", encoding_rs::GBK),
        ];
        for (text, encoding) in cases {
            let garbled = garble(text, encoding);
            assert_ne!(garbled, text);
            assert_eq!(
                fix_mojibake(&garbled).as_deref(),
                Some(text),
                "{text} via {}",
                encoding.name()
            );
        }
        // UTF-8 bytes misread as Windows-1252 (0x96 -> `–`, 0x87 -> `‡`).
        let cp1252 = encoding_rs::WINDOWS_1252
            .decode("中文".as_bytes())
            .0
            .into_owned();
        assert!(cp1252.chars().any(|c| u32::from(c) > 0xFF));
        assert_eq!(fix_mojibake(&cp1252).as_deref(), Some("中文"));
    }

    /// Best-effort: normal text, accented Latin, and undecodable strings remain untouched (`None`).
    #[test]
    fn fix_mojibake_leaves_normal_text_alone() {
        for text in [
            "plain ascii",
            "已经是中文",
            "Björk",
            "Ações",
            "Ações das Ações",
            "Café au lait",
            "Mötley Crüe",
            "Beyoncé",
            "\u{ff}\u{ff}",
            "",
        ] {
            assert_eq!(fix_mojibake(text), None, "{text:?}");
        }
        // Running again on already-fixed text produces no change.
        let fixed = fix_mojibake(&garble("周杰伦", encoding_rs::GBK)).unwrap();
        assert_eq!(fix_mojibake(&fixed), None);
    }

    #[test]
    fn decode_text_file_detects_encoding() {
        assert_eq!(decode_text_file("héllo 你好".as_bytes()), "héllo 你好");
        let mut bom = vec![0xEF, 0xBB, 0xBF];
        bom.extend_from_slice("歌词".as_bytes());
        assert_eq!(decode_text_file(&bom), "歌词");
        let (gbk, _, _) = encoding_rs::GBK.encode("[00:01.00]你好");
        assert_eq!(decode_text_file(&gbk), "[00:01.00]你好");
        let utf16: Vec<u8> = [0xFF, 0xFE]
            .into_iter()
            .chain("hi 你".encode_utf16().flat_map(|u| u.to_le_bytes()))
            .collect();
        assert_eq!(decode_text_file(&utf16), "hi 你");
    }

    const LRC: &str = "[ti:Song]\r\n[ar:Me]\r\n[00:05.00]second\r\n[00:01.00]first\r\n[00:03.00]\r\n[00:02.00][00:08.00]chorus\r\n\r\n";

    #[test]
    fn format_lyrics_strips_timestamps_and_sorts() {
        let out = format_lyrics(
            LRC,
            LyricsFormat {
                strip_timestamps: true,
                remove_blank_lines: false,
            },
        );
        // Header tags dropped; chorus expanded by time; empty lyric lines sorted by time (kept as blank lines).
        assert_eq!(out, "first\nchorus\n\nsecond\nchorus\n");
    }

    #[test]
    fn format_lyrics_remove_blank_lines_keeps_timestamps() {
        let out = format_lyrics(
            LRC,
            LyricsFormat {
                strip_timestamps: false,
                remove_blank_lines: true,
            },
        );
        // Timestamp-only empty lyric lines and pure blank lines removed; others kept as-is (including header tags).
        assert_eq!(
            out,
            "[ti:Song]\n[ar:Me]\n[00:05.00]second\n[00:01.00]first\n[00:02.00][00:08.00]chorus\n"
        );
        let both = format_lyrics(
            LRC,
            LyricsFormat {
                strip_timestamps: true,
                remove_blank_lines: true,
            },
        );
        assert_eq!(both, "first\nchorus\nsecond\nchorus\n");
        // Both disabled: only normalizes line endings.
        assert_eq!(format_lyrics("a\r\nb", LyricsFormat::default()), "a\nb\n");
    }

    fn tiny_png() -> Vec<u8> {
        let img = image::RgbaImage::from_pixel(4, 4, image::Rgba([200, 10, 10, 128]));
        let mut out = Cursor::new(Vec::new());
        image::DynamicImage::ImageRgba8(img)
            .write_to(&mut out, image::ImageFormat::Png)
            .unwrap();
        out.into_inner()
    }

    #[test]
    fn encode_cover_passthrough_and_convert() {
        let png = tiny_png();
        // Same / Original format: bytes untouched.
        assert_eq!(
            encode_cover(&png, CoverFormat::Original).unwrap(),
            (png.clone(), "png")
        );
        assert_eq!(encode_cover(&png, CoverFormat::Png).unwrap().0, png);
        // Convert to JPEG (including PNG with alpha) and WebP.
        let (jpg, ext) = encode_cover(&png, CoverFormat::Jpeg).unwrap();
        assert_eq!(ext, "jpg");
        assert_eq!(image::guess_format(&jpg).unwrap(), image::ImageFormat::Jpeg);
        let (webp, ext) = encode_cover(&png, CoverFormat::Webp).unwrap();
        assert_eq!(ext, "webp");
        assert_eq!(
            image::guess_format(&webp).unwrap(),
            image::ImageFormat::WebP
        );
        assert!(encode_cover(b"not an image", CoverFormat::Png).is_err());
    }

    #[test]
    fn write_export_respects_overwrite_and_dedupe() {
        let dir = std::env::temp_dir().join(format!("zeo-export-{}", std::process::id()));
        let _ = fs::remove_dir_all(&dir);
        let target = dir.join("sub").join("a.lrc");
        assert_eq!(write_export(&target, b"one", false), Ok(true));
        assert_eq!(write_export(&target, b"two", false), Ok(false));
        assert_eq!(fs::read(&target).unwrap(), b"one");
        assert_eq!(write_export(&target, b"two", true), Ok(true));
        assert_eq!(fs::read(&target).unwrap(), b"two");
        let _ = fs::remove_dir_all(&dir);

        let mut used = HashSet::new();
        assert_eq!(dedupe_stem(&mut used, "A - B"), "A - B");
        assert_eq!(dedupe_stem(&mut used, "a - b"), "a - b (2)");
        assert_eq!(dedupe_stem(&mut used, "A - B"), "A - B (3)");
    }

    /// End-to-end: write lyrics and cover to a corpus copy, then batch export —
    /// both same-dir and folder-template destinations, timestamp stripping, transcoding,
    /// skip/overwrite, and no_data counting.
    #[test]
    fn export_files_writes_lyrics_and_cover() {
        use crate::write::testutil::{corpus, scratch};
        use crate::write::{CoverEdit, Edit, TagEdits, TagField, write_tags};
        let Some(source) = corpus("sine.flac") else {
            return eprintln!("skip: missing test corpus");
        };
        let audio = scratch(&source);
        let bare = scratch(&corpus("sine.wav").unwrap_or(source.clone()));
        let png = {
            let img = image::RgbaImage::from_pixel(4, 4, image::Rgba([1, 2, 3, 255]));
            let mut out = Cursor::new(Vec::new());
            image::DynamicImage::ImageRgba8(img)
                .write_to(&mut out, image::ImageFormat::Png)
                .unwrap();
            out.into_inner()
        };
        write_tags(
            &audio,
            &TagEdits {
                fields: vec![(
                    TagField::Lyrics,
                    Edit::Set("[00:01.00]你好\n\n[00:02.00]世界".to_owned()),
                )],
                cover: Some(CoverEdit::Replace {
                    data: png,
                    mime: "image/png".to_owned(),
                }),
                ..TagEdits::default()
            },
        )
        .unwrap();
        let audio_str = audio.to_string_lossy().into_owned();
        let bare_str = bare.to_string_lossy().into_owned();
        let stem = audio.file_stem().unwrap().to_string_lossy().into_owned();
        let kind = ExportKind::Lyrics {
            ext: "txt",
            format: LyricsFormat {
                strip_timestamps: true,
                remove_blank_lines: true,
            },
        };

        // Same-dir same-name: written next to the audio file.
        let jobs = vec![(audio_str.clone(), String::new())];
        let s = export_files(kind, None, false, &jobs);
        assert_eq!((s.written, s.skipped, s.no_data), (1, 0, 0), "{s:?}");
        let txt = audio.with_extension("txt");
        assert_eq!(fs::read_to_string(&txt).unwrap(), "你好\n世界\n");
        // Always UTF-8 without BOM.
        assert_eq!(fs::read(&txt).unwrap(), "你好\n世界\n".as_bytes());
        // Already exists: skipped by default, overwritten when `overwrite` is true.
        fs::write(&txt, "old").unwrap();
        let s = export_files(kind, None, false, &jobs);
        assert_eq!((s.written, s.skipped), (0, 1));
        assert_eq!(fs::read_to_string(&txt).unwrap(), "old");
        let s = export_files(kind, None, true, &jobs);
        assert_eq!(s.written, 1);
        assert_eq!(fs::read_to_string(&txt).unwrap(), "你好\n世界\n");

        // Folder mode + cover to JPEG; tracks without cover/lyrics count as no_data; duplicates get numbered.
        let out = audio.parent().unwrap().join("out");
        let jobs = vec![
            (audio_str.clone(), "Cover".to_owned()),
            (audio_str.clone(), "Cover".to_owned()),
            (bare_str.clone(), "Bare".to_owned()),
        ];
        let s = export_files(
            ExportKind::Cover(CoverFormat::Jpeg),
            Some(&out),
            false,
            &jobs,
        );
        assert_eq!((s.written, s.no_data), (2, 1), "{s:?}");
        assert!(out.join("Cover.jpg").is_file());
        assert!(out.join("Cover (2).jpg").is_file());
        let (jpg, _) = (fs::read(out.join("Cover.jpg")).unwrap(), ());
        assert_eq!(image::guess_format(&jpg).unwrap(), image::ImageFormat::Jpeg);
        let _ = stem;
        let _ = fs::remove_dir_all(audio.parent().unwrap());
        let _ = fs::remove_dir_all(bare.parent().unwrap());
    }

    /// `Edit::Redecode`: fixes lyrics/comment from full text on write-back; non-garbled files
    /// resolve to empty edits (no unnecessary rewrite); newlines and ASCII lines in lyrics are preserved.
    #[test]
    fn redecode_fixes_lyrics_and_comment_from_file_text() {
        use crate::write::testutil::{corpus, scratch};
        use crate::write::{Edit, TagEdits, TagField, read_fields, resolve_redecode, write_tags};
        let Some(source) = corpus("sine.flac") else {
            return eprintln!("skip: missing test corpus");
        };
        let audio = scratch(&source);
        // GBK bytes of "周杰伦" / "你好" misread as Latin-1.
        let garbled_name = garble("周杰伦", encoding_rs::GBK);
        let garbled_hi = garble("你好", encoding_rs::GBK);
        let lyrics = format!("[00:01.00]{garbled_hi}\n[00:02.00]plain ascii\n{garbled_name}");
        write_tags(
            &audio,
            &TagEdits {
                fields: vec![
                    (TagField::Lyrics, Edit::Set(lyrics)),
                    (TagField::Comment, Edit::Set(garbled_name.clone())),
                ],
                ..TagEdits::default()
            },
        )
        .unwrap();
        let redecode = TagEdits {
            fields: vec![
                (TagField::Lyrics, Edit::Redecode),
                (TagField::Comment, Edit::Redecode),
            ],
            ..TagEdits::default()
        };
        // Resolve: both fields can be repaired.
        let mut resolved = redecode.clone();
        resolve_redecode(&audio, &mut resolved).unwrap();
        assert!(matches!(resolved.fields[0].1, Edit::Set(_)));
        write_tags(&audio, &redecode).unwrap();
        let fields = read_fields(&audio).unwrap();
        assert_eq!(
            fields[&TagField::Lyrics],
            "[00:01.00]你好\n[00:02.00]plain ascii\n周杰伦"
        );
        assert_eq!(fields[&TagField::Comment], "周杰伦");
        // Already fixed: resolving again yields only Keep (empty edits).
        let mut again = redecode.clone();
        resolve_redecode(&audio, &mut again).unwrap();
        assert!(again.is_empty(), "{again:?}");
        let _ = fs::remove_dir_all(audio.parent().unwrap());
    }
}
