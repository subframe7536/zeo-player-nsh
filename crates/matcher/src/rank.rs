//! Query building, filename fallback parsing, text normalization (with lightweight
//! Traditional-to-Simplified Chinese folding), and multi-dimensional candidate scoring.
//!
//! Scoring combines SPlayer-Next `tagMatch.ts` (strong duration check + `duration_far`
//! demotion) and music-tag-web `utils.py` (Trad/Simp folding + artist mismatch penalty
//! + strict/relaxed thresholds).

use std::path::Path;

use zeo_types::config::MatchStrictness;

use crate::model::{MatchCandidate, MatchQuery, MatchedTags, RankedCandidate};

/// Duration difference > 20s indicates a clearly different version (e.g. Live / Remix / Instrumental).
pub const DURATION_FAR_MS: i64 = 20_000;
/// Duration difference <= 5s is treated as a match and awarded bonus points.
pub const DURATION_CLOSE_MS: i64 = 5_000;

/// Lightweight Traditional -> Simplified Chinese mapping for comparison normalization
/// (never alters written metadata).
const TRAD_TO_SIMP: &[(char, char)] = &[
    ('來', '来'),
    ('個', '个'),
    ('們', '们'),
    ('倫', '伦'),
    ('偉', '伟'),
    ('傑', '杰'),
    ('傷', '伤'),
    ('億', '亿'),
    ('別', '别'),
    ('劉', '刘'),
    ('動', '动'),
    ('嗎', '吗'),
    ('嘆', '叹'),
    ('國', '国'),
    ('夢', '梦'),
    ('孫', '孙'),
    ('學', '学'),
    ('實', '实'),
    ('專', '专'),
    ('對', '对'),
    ('張', '张'),
    ('後', '后'),
    ('從', '从'),
    ('愛', '爱'),
    ('憶', '忆'),
    ('戀', '恋'),
    ('時', '时'),
    ('書', '书'),
    ('會', '会'),
    ('東', '东'),
    ('楊', '杨'),
    ('榮', '荣'),
    ('樂', '乐'),
    ('樣', '样'),
    ('機', '机'),
    ('歡', '欢'),
    ('歲', '岁'),
    ('淚', '泪'),
    ('潔', '洁'),
    ('為', '为'),
    ('無', '无'),
    ('獨', '独'),
    ('現', '现'),
    ('畫', '画'),
    ('當', '当'),
    ('發', '发'),
    ('盧', '卢'),
    ('紅', '红'),
    ('紙', '纸'),
    ('終', '终'),
    ('結', '结'),
    ('絕', '绝'),
    ('給', '给'),
    ('經', '经'),
    ('綠', '绿'),
    ('線', '线'),
    ('總', '总'),
    ('續', '续'),
    ('羅', '罗'),
    ('聲', '声'),
    ('聽', '听'),
    ('臉', '脸'),
    ('與', '与'),
    ('舊', '旧'),
    ('華', '华'),
    ('萬', '万'),
    ('葉', '叶'),
    ('藍', '蓝'),
    ('蘇', '苏'),
    ('裏', '里'),
    ('裡', '里'),
    ('見', '见'),
    ('親', '亲'),
    ('覺', '觉'),
    ('記', '记'),
    ('許', '许'),
    ('詞', '词'),
    ('詩', '诗'),
    ('話', '话'),
    ('語', '语'),
    ('說', '说'),
    ('誰', '谁'),
    ('請', '请'),
    ('謝', '谢'),
    ('變', '变'),
    ('讓', '让'),
    ('趙', '赵'),
    ('車', '车'),
    ('軒', '轩'),
    ('輯', '辑'),
    ('這', '这'),
    ('進', '进'),
    ('過', '过'),
    ('遠', '远'),
    ('還', '还'),
    ('邊', '边'),
    ('鄧', '邓'),
    ('鄭', '郑'),
    ('銀', '银'),
    ('鋼', '钢'),
    ('錄', '录'),
    ('錯', '错'),
    ('鏡', '镜'),
    ('鐘', '钟'),
    ('鐵', '铁'),
    ('長', '长'),
    ('門', '门'),
    ('開', '开'),
    ('間', '间'),
    ('關', '关'),
    ('陳', '陈'),
    ('際', '际'),
    ('隻', '只'),
    ('雙', '双'),
    ('離', '离'),
    ('難', '难'),
    ('雲', '云'),
    ('電', '电'),
    ('靜', '静'),
    ('韻', '韵'),
    ('頭', '头'),
    ('願', '愿'),
    ('風', '风'),
    ('飛', '飞'),
    ('馬', '马'),
    ('魚', '鱼'),
    ('鳥', '鸟'),
    ('麗', '丽'),
    ('麼', '么'),
    ('黃', '黄'),
    ('點', '点'),
    ('龍', '龙'),
];

fn trad_to_simp(c: char) -> char {
    if c.is_ascii() || c < '\u{4E00}' {
        return c;
    }
    TRAD_TO_SIMP
        .binary_search_by_key(&c, |&(trad, _)| trad)
        .map_or(c, |idx| TRAD_TO_SIMP[idx].1)
}

/// Normalize text for comparison: lowercase, strip punctuation/whitespace, fold Trad -> Simp.
pub fn normalize_text(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    for ch in input.chars() {
        if ch.is_whitespace() || is_ignored_punct(ch) {
            continue;
        }
        for lc in ch.to_lowercase() {
            out.push(trad_to_simp(lc));
        }
    }
    out
}

fn is_ignored_punct(c: char) -> bool {
    matches!(
        c,
        '、' | '&'
            | ';'
            | '，'
            | ','
            | '/'
            | '|'
            | '('
            | ')'
            | '（'
            | '）'
            | '['
            | ']'
            | '【'
            | '】'
            | '·'
            | '・'
            | '-'
            | '_'
            | '\''
            | '"'
            | '`'
            | '~'
            | '!'
            | '?'
            | '？'
            | '！'
            | '.'
            | '。'
            | '《'
            | '》'
            | ':'
            | '：'
    )
}

fn both_contains(left: &str, right: &str) -> bool {
    !left.is_empty() && !right.is_empty() && (left.contains(right) || right.contains(left))
}

/// Parse fallback `(title, artist)` from a filename stem.
///
/// Common formats: `01. 周杰伦 - 晴天.flac` -> `("晴天", "周杰伦")`,
/// `02 - 稻香.mp3` -> `("稻香", "")`.
pub fn parse_filename_fallback(file_name: &str) -> (String, String) {
    let stem = Path::new(file_name)
        .file_stem()
        .and_then(|s| s.to_str())
        .unwrap_or(file_name)
        .trim();
    let cleaned = strip_leading_track_num(stem).trim();
    if let Some((left, right)) = cleaned.split_once(" - ") {
        let l = left.trim();
        let r = right.trim();
        if !l.is_empty() && !r.is_empty() {
            return (r.to_owned(), l.to_owned());
        }
    }
    (cleaned.to_owned(), String::new())
}

fn strip_leading_track_num(s: &str) -> &str {
    let bytes = s.as_bytes();
    let mut i = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    if i == 0 || i > 3 {
        return s;
    }
    let rest = &s[i..];
    for prefix in [". ", ".", " - ", "-", "、", " "] {
        if let Some(after) = rest.strip_prefix(prefix) {
            return after;
        }
    }
    s
}

/// Build a [`MatchQuery`] from existing track tags and filename.
pub fn build_query(
    file_name: &str,
    title: &str,
    artist: &str,
    album: &str,
    duration_ms: Option<u64>,
) -> MatchQuery {
    let (fb_title, fb_artist) = parse_filename_fallback(file_name);
    let title = if title.trim().is_empty() {
        fb_title
    } else {
        title.trim().to_owned()
    };
    let artist = if artist.trim().is_empty() {
        fb_artist
    } else {
        artist.trim().to_owned()
    };
    let keyword = match (title.is_empty(), artist.is_empty()) {
        (false, false) => format!("{title} {artist}"),
        (false, true) => title.clone(),
        (true, false) => artist.clone(),
        (true, true) => file_name.trim().to_owned(),
    };
    MatchQuery {
        keyword,
        title,
        artist,
        album: album.trim().to_owned(),
        duration_ms,
    }
}

/// Score and sort candidates in descending order; `duration_far` candidates sink to the bottom.
pub fn rank_candidates(
    candidates: Vec<MatchCandidate>,
    query: &MatchQuery,
) -> Vec<RankedCandidate> {
    let ctx_title = normalize_text(&query.title);
    let ctx_artist = normalize_text(&query.artist);
    let ctx_album = normalize_text(&query.album);

    let mut ranked: Vec<RankedCandidate> = candidates
        .into_iter()
        .map(|candidate| {
            let cand_title = normalize_text(&candidate.title);
            let (cand_artists_norm, cand_artist_joined) = if candidate.artists.len() == 1 {
                let single = normalize_text(&candidate.artists[0]);
                if single.is_empty() {
                    (Vec::new(), String::new())
                } else {
                    (vec![single.clone()], single)
                }
            } else {
                let norm: Vec<String> = candidate
                    .artists
                    .iter()
                    .map(|a| normalize_text(a))
                    .filter(|a| !a.is_empty())
                    .collect();
                let joined = norm.join("");
                (norm, joined)
            };
            let cand_album = candidate
                .album
                .as_deref()
                .map(normalize_text)
                .unwrap_or_default();

            let duration_diff_ms = match (candidate.duration_ms, query.duration_ms) {
                (Some(cand), Some(local)) if cand > 0 && local > 0 => {
                    Some(cand as i64 - local as i64)
                }
                _ => None,
            };
            let abs_diff = duration_diff_ms.map(i64::abs);
            let duration_far = abs_diff.is_some_and(|d| d > DURATION_FAR_MS);
            let duration_close = abs_diff.is_some_and(|d| d <= DURATION_CLOSE_MS);

            let title_exact = !cand_title.is_empty() && cand_title == ctx_title;
            let artist_exact = !ctx_artist.is_empty() && cand_artist_joined == ctx_artist;
            let artist_any_hit = !ctx_artist.is_empty()
                && (both_contains(&cand_artist_joined, &ctx_artist)
                    || cand_artists_norm
                        .iter()
                        .any(|a| both_contains(a, &ctx_artist)));

            let mut score = 0;
            if title_exact {
                score += 10;
            } else if both_contains(&cand_title, &ctx_title) {
                score += 4;
            }

            if artist_exact {
                score += 5;
            } else if artist_any_hit {
                score += 2;
            } else if !ctx_artist.is_empty() && !cand_artist_joined.is_empty() {
                // Local track has an explicit artist but candidate doesn't match: penalize to avoid cover mismatches.
                score -= 2;
            }

            if !ctx_album.is_empty() && !cand_album.is_empty() {
                if cand_album == ctx_album {
                    score += 2;
                } else if both_contains(&cand_album, &ctx_album) {
                    score += 1;
                }
            }

            if duration_close {
                score += 3;
            }

            RankedCandidate {
                candidate,
                score,
                duration_diff_ms,
                duration_far,
                tags: MatchedTags {
                    title_exact,
                    artist_match: artist_exact || artist_any_hit,
                    duration_close,
                    best: false,
                },
            }
        })
        .collect();

    ranked.sort_by(|a, b| {
        a.duration_far
            .cmp(&b.duration_far)
            .then_with(|| b.score.cmp(&a.score))
    });

    if let Some(top) = ranked.first_mut()
        && !top.duration_far
        && top.score >= 10
    {
        top.tags.best = true;
    }

    ranked
}

/// Determine whether the top candidate meets the auto-accept threshold for batch matching.
pub fn passes_batch_threshold(top: &RankedCandidate, strictness: MatchStrictness) -> bool {
    if top.duration_far {
        return false;
    }
    match strictness {
        MatchStrictness::Standard => {
            top.score >= 12
                || (top.tags.title_exact && (top.tags.artist_match || top.tags.duration_close))
        }
        MatchStrictness::Relaxed => top.score >= 10 || top.tags.title_exact,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use zeo_types::config::MatchSource;

    fn sample(title: &str, artist: &str, album: &str, duration_ms: u64) -> MatchCandidate {
        MatchCandidate {
            source: MatchSource::QQMusic,
            source_id: format!("{title}-{artist}"),
            ext_id: None,
            title: title.into(),
            artists: vec![artist.into()],
            album: Some(album.into()),
            album_artist: None,
            year: Some("2003".into()),
            track_number: Some(3),
            disc_number: Some(1),
            duration_ms: Some(duration_ms),
            cover_thumb_url: None,
            cover_original_url: None,
        }
    }

    #[test]
    fn filename_fallback_parses_track_num_and_artist() {
        assert_eq!(
            parse_filename_fallback("03. 周杰伦 - 晴天.flac"),
            ("晴天".into(), "周杰伦".into())
        );
        assert_eq!(
            parse_filename_fallback("01 - 稻香.mp3"),
            ("稻香".into(), "".into())
        );
    }

    #[test]
    fn traditional_and_simplified_match_equally() {
        let q = build_query("晴天.flac", "晴天", "周杰倫", "葉惠美", Some(269_000));
        let ranked = rank_candidates(
            vec![
                sample("晴天 (Live)", "周杰伦", "演唱会", 310_000),
                sample("晴天", "周杰伦", "叶惠美", 269_500),
                sample("晴天", "某翻唱", "翻唱集", 269_000),
            ],
            &q,
        );
        assert_eq!(ranked[0].candidate.album.as_deref(), Some("叶惠美"));
        assert!(ranked[0].tags.best);
        assert!(passes_batch_threshold(
            &ranked[0],
            MatchStrictness::Standard
        ));
        assert!(ranked[2].duration_far);
    }
}
