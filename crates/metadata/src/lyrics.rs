//! LRC lyrics parser, ported from the audio-playground spec:
//! timestamps, karaoke fragment stripping, sorting, leading metadata merging,
//! translation lines, empty-line policy, and untimed fallback. Implemented once
//! here in Rust; TSX consumes the parsed result directly.

/// Read an external lyric file for both playback and the tag editor.
pub fn read_lrc(path: &std::path::Path) -> std::io::Result<String> {
    Ok(decode_lrc(&std::fs::read(path)?))
}

fn decode_lrc(bytes: &[u8]) -> String {
    // BOM-less UTF-16 LRC has alternating NULs in ASCII timestamps. Keep
    // this heuristic local to lyrics so CUE write-back stays lossless.
    if encoding_rs::Encoding::for_bom(bytes).is_none() && bytes.len().is_multiple_of(2) {
        for (encoding, zero) in [(encoding_rs::UTF_16LE, 1), (encoding_rs::UTF_16BE, 0)] {
            if bytes
                .chunks_exact(2)
                .take(1024)
                .filter(|pair| pair[zero] == 0 && pair[1 - zero].is_ascii_graphic())
                .take(4)
                .count()
                == 4
                && let Some(text) =
                    encoding.decode_without_bom_handling_and_without_replacement(bytes)
                && text.lines().any(|line| line.trim_start().starts_with('['))
            {
                return text.into_owned();
            }
        }
    }
    crate::export::decode_text_file(bytes)
}

/// A single lyric line (`LrcObj`).
#[derive(Debug, Clone, PartialEq)]
pub struct LrcLine {
    /// Line index; `-1` for multi-line untimed fallback.
    pub index: i64,
    /// Seconds; `-1` when untimed.
    pub time: f64,
    /// Original text.
    pub raw_content: String,
    /// Additional lines at this timestamp, joined with newlines in source order.
    pub trans_content: Option<String>,
    /// Leading merged metadata lines (style marker excluded from active-line highlight).
    pub metadata: bool,
}

/// Parse result.
#[derive(Debug, Clone, PartialEq)]
pub struct LyricsOutput {
    pub lines: Vec<LrcLine>,
    /// Whether any timestamped lines exist (synced karaoke mode).
    pub timed: bool,
}

/// Parse options; defaults match the reference player.
#[derive(Debug, Clone, Copy)]
pub struct LyricOptions {
    /// Skip short empty lines.
    pub ignore_short_empty_lines: bool,
    /// Minimum duration (seconds) for an empty line to be kept.
    pub min_empty_line_duration: f64,
}

impl Default for LyricOptions {
    fn default() -> Self {
        LyricOptions {
            ignore_short_empty_lines: true,
            min_empty_line_duration: 3.0,
        }
    }
}

/// `[offset:+500]` / `[offset:-250]` / `[offset: 300 ]` -> milliseconds; `None` if not an
/// offset line or if parsing fails.
fn parse_offset_tag(line: &str) -> Option<i64> {
    let rest = line.strip_prefix('[')?;
    let (key, value) = rest.split_once(':')?;
    if !key.eq_ignore_ascii_case("offset") {
        return None;
    }
    value.strip_suffix(']')?.trim().parse::<i64>().ok()
}

/// Parse LRC text.
pub fn parse_lyric(text: &str, options: LyricOptions) -> LyricsOutput {
    let mut timed_entries: Vec<(f64, String)> = Vec::new();
    let mut untimed: Vec<String> = Vec::new();
    // `[offset:±ms]`: positive = lyrics shown earlier (subtracted from each line's time).
    let mut offset_ms = 0_i64;

    for line in text.lines() {
        let line = line.trim_end_matches(['\r', '\n']);
        let (times, content) = split_timestamps(line);
        if times.is_empty() {
            // Pure metadata tag lines (`[ti:…]`, etc.) are discarded; others kept as untimed text.
            // `[offset:]` is also a metadata line, but its value is retained to shift line times.
            if !is_meta_tag_line(line) {
                untimed.push(clean_content(line).trim().to_owned());
            } else if let Some(v) = parse_offset_tag(line) {
                offset_ms = v;
            }
            continue;
        }
        let content = clean_content(&content).trim().to_owned();
        for t in times {
            timed_entries.push((t, content.clone()));
        }
    }

    if timed_entries.is_empty() {
        // Untimed fallback: single line -> time=0; multiple lines -> time=-1, index=-1 (display only).
        let texts: Vec<String> = untimed.into_iter().filter(|c| !c.is_empty()).collect();
        return match texts.len() {
            0 => LyricsOutput {
                lines: Vec::new(),
                timed: false,
            },
            1 => LyricsOutput {
                lines: vec![LrcLine {
                    index: 0,
                    time: 0.0,
                    raw_content: texts.into_iter().next().unwrap(),
                    trans_content: None,
                    metadata: false,
                }],
                timed: true,
            },
            _ => LyricsOutput {
                lines: texts
                    .into_iter()
                    .map(|c| LrcLine {
                        index: -1,
                        time: -1.0,
                        raw_content: c,
                        trans_content: None,
                        metadata: false,
                    })
                    .collect(),
                timed: false,
            },
        };
    }

    // Sort ascending by time (stable: preserves original order for equal timestamps).
    timed_entries.sort_by(|a, b| a.0.partial_cmp(&b.0).unwrap_or(std::cmp::Ordering::Equal));

    // Untimed lines mixed into a timed file are noise and discarded.
    let entries: Vec<Entry> = timed_entries
        .into_iter()
        .map(|(time, content)| Entry {
            time,
            content,
            trans: None,
            metadata: false,
        })
        .collect();

    let mut entries = merge_same_time(entries);
    // Clamp only after grouping: distinct timestamps can both move to zero.
    for entry in &mut entries {
        entry.time = (entry.time - offset_ms as f64 / 1000.0).max(0.0);
    }
    apply_empty_line_policy(&mut entries, options);

    let lines = entries
        .into_iter()
        .enumerate()
        .map(|(i, e)| LrcLine {
            index: i as i64,
            time: e.time,
            raw_content: e.content,
            trans_content: e.trans,
            metadata: e.metadata,
        })
        .collect();
    LyricsOutput { lines, timed: true }
}

#[derive(Debug, Clone)]
struct Entry {
    time: f64,
    content: String,
    trans: Option<String>,
    metadata: bool,
}

/// Extract all leading `[mm:ss.xx]` / `[mm:ss.xxx]` timestamps; returns `(times, remaining_body)`.
pub(crate) fn split_timestamps(line: &str) -> (Vec<f64>, String) {
    let mut times = Vec::new();
    let mut rest = line;
    while rest.starts_with('[') {
        let Some(tag_end) = rest.find(']') else { break };
        if tag_end < 2 {
            break; // empty "[]" tag
        }
        // '[' and ']' are ASCII, so byte slicing is safe.
        let inner = &rest[1..tag_end];
        let Some(seconds) = parse_time_tag(inner) else {
            break;
        };
        times.push(seconds);
        rest = &rest[tag_end + 1..];
    }
    (times, rest.to_owned())
}

/// Inside `[mm:ss.xx]` -> seconds. `mm` is 1-3 digits, `ss` is 2 digits, fraction is 1-3 digits (lenient).
fn parse_time_tag(inner: &str) -> Option<f64> {
    let (mins, secs) = inner.split_once(':')?;
    if mins.is_empty() || mins.len() > 3 || !mins.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    let (int, frac) = match secs.split_once('.') {
        Some((int, frac)) => (int, Some(frac)),
        None => (secs, None),
    };
    if int.len() != 2 || !int.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    if let Some(frac) = frac
        && (frac.is_empty() || frac.len() > 3 || !frac.bytes().all(|b| b.is_ascii_digit()))
    {
        return None;
    }
    let minutes: f64 = mins.parse().ok()?;
    let seconds: f64 = int.parse().ok()?;
    let fraction = match frac {
        Some(frac) => {
            let digits: f64 = frac.parse().ok()?;
            digits / 10f64.powi(frac.len() as i32)
        }
        None => 0.0,
    };
    Some(minutes * 60.0 + seconds + fraction)
}

/// Strip inline karaoke fragment timestamps (`<00:12.30>`, `[00:12.30]`) from lyric body.
pub(crate) fn clean_content(content: &str) -> String {
    let chars: Vec<char> = content.chars().collect();
    let mut out = String::with_capacity(content.len());
    let mut i = 0;
    while i < chars.len() {
        let open = chars[i];
        if open == '<' || open == '[' {
            let close = if open == '<' { '>' } else { ']' };
            if let Some(end) = chars[i + 1..].iter().position(|&c| c == close) {
                let inner: String = chars[i + 1..i + 1 + end].iter().collect();
                if parse_time_tag(&inner).is_some() {
                    i += 1 + end + 1; // discard entire tag
                    continue;
                }
            }
        }
        out.push(chars[i]);
        i += 1;
    }
    out
}

/// LRC metadata header tag lines such as `[ti:…]`, `[ar:…]`.
pub(crate) fn is_meta_tag_line(line: &str) -> bool {
    let Some(rest) = line.strip_prefix('[') else {
        return false;
    };
    let Some((key, value)) = rest.split_once(':') else {
        return false;
    };
    if !value.ends_with(']') || value.len() < 2 {
        return false;
    }
    matches!(
        key.to_ascii_lowercase().as_str(),
        "ti" | "ar" | "al" | "by" | "offset" | "re" | "ve" | "length" | "au"
    )
}

/// Keep one seek target per timestamp. Only a leading block of labelled
/// credits gets metadata styling; the first lyric can also have three lines.
fn merge_same_time(entries: Vec<Entry>) -> Vec<Entry> {
    let mut rows: Vec<Entry> = Vec::with_capacity(entries.len());
    for entry in entries {
        let Some(row) = rows.last_mut().filter(|row| row.time == entry.time) else {
            rows.push(entry);
            continue;
        };
        if entry.content.is_empty() {
            continue;
        }
        if row.content.is_empty() {
            row.content = entry.content;
        } else if let Some(extra) = &mut row.trans {
            extra.push('\n');
            extra.push_str(&entry.content);
        } else {
            row.trans = Some(entry.content);
        }
    }
    if let Some(first) = rows.first_mut()
        && let Some(extra) = &first.trans
        && extra.contains('\n')
        && first
            .content
            .lines()
            .chain(extra.lines())
            .all(|line| line.contains([':', '：']))
    {
        first.metadata = true;
        first.content.push('\n');
        first.content.push_str(extra);
        first.trans = None;
    }
    rows
}

/// Empty-line policy: skip short empty lines; merge consecutive empty lines (measured from first to next non-empty line).
fn apply_empty_line_policy(entries: &mut Vec<Entry>, options: LyricOptions) {
    if !options.ignore_short_empty_lines {
        return;
    }
    let mut kept: Vec<Entry> = Vec::with_capacity(entries.len());
    let mut i = 0;
    while i < entries.len() {
        if !entries[i].content.is_empty() {
            kept.push(entries[i].clone());
            i += 1;
            continue;
        }
        // A run of consecutive empty lines: measure duration from the first one to the next non-empty line.
        let start = i;
        let run_end = entries[i..]
            .iter()
            .position(|e| !e.content.is_empty())
            .map_or(entries.len(), |n| i + n);
        let next_time = entries.get(run_end).map(|e| e.time);
        let keep = match next_time {
            Some(next) => next - entries[start].time >= options.min_empty_line_duration,
            None => false, // drop trailing empty lines
        };
        if keep {
            kept.push(entries[start].clone());
        }
        i = run_end;
    }
    *entries = kept;
}

#[cfg(test)]
mod tests {
    use super::*;

    fn times(out: &LyricsOutput) -> Vec<f64> {
        out.lines.iter().map(|l| l.time).collect()
    }

    #[test]
    fn basic_timestamps() {
        let out = parse_lyric("[00:01.00]hello\n[00:05.50]world", LyricOptions::default());
        assert_eq!(times(&out), vec![1.0, 5.5]);
        assert_eq!(out.lines[0].raw_content, "hello");
        assert!(out.timed);
    }

    #[test]
    fn multiple_timestamps_share_content() {
        let out = parse_lyric("[00:01.00][00:10.00]chorus", LyricOptions::default());
        assert_eq!(times(&out), vec![1.0, 10.0]);
        assert_eq!(out.lines[0].raw_content, "chorus");
        assert_eq!(out.lines[1].raw_content, "chorus");
    }

    #[test]
    fn three_digit_fraction() {
        let out = parse_lyric("[01:02.345]x", LyricOptions::default());
        assert!((times(&out)[0] - 62.345).abs() < 1e-9);
    }

    #[test]
    fn sorts_by_time() {
        let out = parse_lyric("[00:09.00]b\n[00:02.00]a", LyricOptions::default());
        assert_eq!(times(&out), vec![2.0, 9.0]);
    }

    #[test]
    fn lyric_offset_tag_shifts_times() {
        // Positive shifts earlier: subtract offset from each line, clamped at 0.
        let out = parse_lyric(
            "[offset:+500]\n[00:02.00]a\n[00:05.00]b",
            LyricOptions::default(),
        );
        assert_eq!(times(&out), vec![1.5, 4.5]);
        let out = parse_lyric("[offset:-1000]\n[00:01.00]a", LyricOptions::default());
        assert_eq!(times(&out), vec![2.0]);
        let out = parse_lyric("[offset:+3000]\n[00:01.00]a", LyricOptions::default());
        assert_eq!(times(&out), vec![0.0]);
        // Invalid value ignored, treated as no offset.
        let out = parse_lyric("[offset:abc]\n[00:01.00]a", LyricOptions::default());
        assert_eq!(times(&out), vec![1.0]);
    }

    #[test]
    fn karaoke_fragments_removed() {
        let out = parse_lyric(
            "[00:01.00]你<00:01.50>好[00:02.00]呀",
            LyricOptions::default(),
        );
        assert_eq!(out.lines[0].raw_content, "你好呀");
    }

    #[test]
    fn leading_metadata_merged() {
        let text = "[00:00.00]作词：A\n[00:00.00]作曲：B\n[00:00.00]编曲：C\n[00:01.00]第一句";
        let out = parse_lyric(text, LyricOptions::default());
        assert_eq!(out.lines.len(), 2);
        assert!(out.lines[0].metadata);
        assert_eq!(out.lines[0].raw_content, "作词：A\n作曲：B\n编曲：C");
        assert_eq!(out.lines[0].time, 0.0);
        assert_eq!(out.lines[1].raw_content, "第一句");
    }

    #[test]
    fn multilingual_groups_keep_order_and_one_seek_target() {
        let out = parse_lyric(
            "[00:00]原文\n[00:02]B\n[00:00.00]romanization\n[00:00]\n[00:00]translation\n[00:02]C\n[00:02]D\n[00:02]E",
            LyricOptions::default(),
        );
        assert_eq!(out.lines.len(), 2);
        assert!(!out.lines[0].metadata);
        assert_eq!(out.lines[0].raw_content, "原文");
        assert_eq!(
            out.lines[0].trans_content.as_deref(),
            Some("romanization\ntranslation")
        );
        assert_eq!(out.lines[1].trans_content.as_deref(), Some("C\nD\nE"));
    }

    #[test]
    fn sidecar_encodings() {
        let text = "[00:01.00]原文\r\n[00:01.00]traducción";
        for (bom, encode) in [
            ([0xff, 0xfe], u16::to_le_bytes as fn(u16) -> [u8; 2]),
            ([0xfe, 0xff], u16::to_be_bytes),
        ] {
            let bytes: Vec<_> = text.encode_utf16().flat_map(encode).collect();
            assert_eq!(decode_lrc(&bytes), text);
            assert_eq!(decode_lrc(&[&bom[..], &bytes].concat()), text);
        }
        assert_eq!(decode_lrc(text.as_bytes()), text);
        assert_eq!(decode_lrc(format!("\u{feff}{text}").as_bytes()), text);
    }

    #[test]
    fn translation_lines() {
        let text = "[00:01.00]hello\n[00:01.00]你好\n[00:05.00]bye";
        let out = parse_lyric(text, LyricOptions::default());
        assert_eq!(out.lines.len(), 2);
        assert_eq!(out.lines[0].raw_content, "hello");
        assert_eq!(out.lines[0].trans_content.as_deref(), Some("你好"));
        assert_eq!(out.lines[1].raw_content, "bye");
    }

    #[test]
    fn short_empty_lines_dropped() {
        let text = "[00:01.00]a\n[00:02.00]\n[00:03.00]b";
        let out = parse_lyric(text, LyricOptions::default());
        assert_eq!(out.lines.len(), 2);
    }

    #[test]
    fn long_empty_kept_and_consecutive_merged() {
        // First empty line to next non-empty line is 5s -> keep one; second is merged.
        let text = "[00:01.00]a\n[00:02.00]\n[00:04.00]\n[00:07.00]b";
        let out = parse_lyric(text, LyricOptions::default());
        assert_eq!(out.lines.len(), 3);
        assert_eq!(out.lines[1].time, 2.0);
        assert_eq!(out.lines[1].raw_content, "");
    }

    #[test]
    fn consecutive_short_empties_all_dropped() {
        let text = "[00:01.00]a\n[00:02.00]\n[00:03.00]\n[00:04.00]b";
        let out = parse_lyric(text, LyricOptions::default());
        assert_eq!(out.lines.len(), 2);
    }

    #[test]
    fn trailing_empty_dropped() {
        let text = "[00:01.00]a\n[00:30.00]";
        let out = parse_lyric(text, LyricOptions::default());
        assert_eq!(out.lines.len(), 1);
    }

    #[test]
    fn untimed_single_line() {
        let out = parse_lyric("only line", LyricOptions::default());
        assert_eq!(out.lines.len(), 1);
        assert_eq!(out.lines[0].time, 0.0);
        assert_eq!(out.lines[0].index, 0);
    }

    #[test]
    fn untimed_multi_line() {
        let out = parse_lyric("line1\nline2", LyricOptions::default());
        assert_eq!(out.lines.len(), 2);
        assert!(out.lines.iter().all(|l| l.time == -1.0 && l.index == -1));
        assert!(!out.timed);
    }

    #[test]
    fn meta_tag_lines_dropped() {
        let out = parse_lyric(
            "[ti:Song]\n[ar:Artist]\n[00:01.00]a",
            LyricOptions::default(),
        );
        assert_eq!(out.lines.len(), 1);
    }

    #[test]
    fn indexes_sequential() {
        let out = parse_lyric(
            "[00:01.00]a\n[00:02.00]b\n[00:03.00]c",
            LyricOptions::default(),
        );
        assert_eq!(
            out.lines.iter().map(|l| l.index).collect::<Vec<_>>(),
            vec![0, 1, 2]
        );
    }
}
