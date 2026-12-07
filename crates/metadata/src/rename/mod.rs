//! Filename-only template renaming (Metadata view): only the filename itself may change —
//! templates containing path separators are rejected immediately, `/` and `\` in tag values
//! are sanitized to `_`, and target paths always stay in the original parent directory without
//! ever creating new directories. Same-name `.lrc` and image sidecars follow audio renames
//! to the new stem (keeping their extensions).

use std::collections::HashMap;
use std::fmt;

use super::write::TagField;

mod apply;
mod plan;
#[cfg(test)]
mod tests;

pub use apply::*;
pub use plan::*;

/// Structured error/status reason for template parsing and rename planning.
#[derive(Debug, Clone, PartialEq, Eq)]
pub enum RenameError {
    Separator,
    EmptyTemplate,
    UnclosedBrace,
    UnmatchedBrace,
    UnknownPlaceholder(String),
    InvalidPlaceholderFormat(String),
    CueReadOnly,
    EmptyFilename,
    BatchConflict,
    FileExists,
    SidecarExists,
    Other(String),
}

impl RenameError {
    /// Machine-readable error key and optional argument for UI localization.
    pub fn code(&self) -> (&'static str, Option<&str>) {
        match self {
            RenameError::Separator => ("separator", None),
            RenameError::EmptyTemplate => ("emptyTemplate", None),
            RenameError::UnclosedBrace => ("unclosedBrace", None),
            RenameError::UnmatchedBrace => ("unmatchedBrace", None),
            RenameError::UnknownPlaceholder(s) => ("unknownPlaceholder", Some(s)),
            RenameError::InvalidPlaceholderFormat(s) => ("invalidPlaceholderFormat", Some(s)),
            RenameError::CueReadOnly => ("cueReadOnly", None),
            RenameError::EmptyFilename => ("emptyFilename", None),
            RenameError::BatchConflict => ("batchConflict", None),
            RenameError::FileExists => ("fileExists", None),
            RenameError::SidecarExists => ("sidecarExists", None),
            RenameError::Other(s) => ("other", Some(s)),
        }
    }
}

impl fmt::Display for RenameError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            RenameError::Separator => f.write_str(
                "Only filename renaming is supported; cannot contain path separators (/ or \\)",
            ),
            RenameError::EmptyTemplate => f.write_str("Template cannot be empty"),
            RenameError::UnclosedBrace => f.write_str("Unclosed { in template"),
            RenameError::UnmatchedBrace => f.write_str("Unmatched } in template"),
            RenameError::UnknownPlaceholder(s) => write!(f, "Unknown placeholder {{{s}}}"),
            RenameError::InvalidPlaceholderFormat(s) => {
                write!(f, "Invalid placeholder format {{{s}}}")
            }
            RenameError::CueReadOnly => f.write_str("CUE virtual tracks cannot be renamed"),
            RenameError::EmptyFilename => f.write_str("Filename is empty"),
            RenameError::BatchConflict => f.write_str("Conflicts with another file in batch"),
            RenameError::FileExists => {
                f.write_str("A file with that name already exists in the folder")
            }
            RenameError::SidecarExists => {
                f.write_str("A matching lyrics or cover file already exists")
            }
            RenameError::Other(s) => f.write_str(s),
        }
    }
}

/// Max filename length in bytes (`stem + "." + ext`, consistent across ext4 / NTFS / APFS).
pub(crate) const MAX_NAME_BYTES: usize = 255;

/// Parsed rename template (literal text and placeholders in order).
#[derive(Debug, Clone, PartialEq)]
pub struct Template(Vec<Part>);

/// One segment of a template: literal text or a placeholder.
#[derive(Debug, Clone, PartialEq)]
enum Part {
    Text(String),
    Field {
        field: FieldKind,
        /// Width for `{name:N}` (0 = no padding).
        width: usize,
        /// Zero-padding (`{name:0N}` / `{name:0Nd}`, numeric values only).
        zero: bool,
    },
}

/// Source of a placeholder's value: a tag field or the original filename stem.
#[derive(Clone, Copy, Debug, PartialEq)]
enum FieldKind {
    Tag(TagField),
    Filename,
}

impl Template {
    /// Parse template: reject path separators first, then parse `{name}` / `{name:N}` /
    /// `{name:0N}` / `{name:0Nd}` placeholders and `{{` `}}` literal braces.
    pub fn parse(src: &str) -> Result<Template, RenameError> {
        if src.contains('/') || src.contains('\\') {
            return Err(RenameError::Separator);
        }
        if src.trim().is_empty() {
            return Err(RenameError::EmptyTemplate);
        }
        let mut parts = Vec::new();
        let mut text = String::new();
        let mut chars = src.chars().peekable();
        while let Some(c) = chars.next() {
            match c {
                '{' => {
                    if chars.next_if_eq(&'{').is_some() {
                        text.push('{');
                        continue;
                    }
                    let mut inside = String::new();
                    let mut closed = false;
                    for c in chars.by_ref() {
                        if c == '}' {
                            closed = true;
                            break;
                        }
                        inside.push(c);
                    }
                    if !closed {
                        return Err(RenameError::UnclosedBrace);
                    }
                    if !text.is_empty() {
                        parts.push(Part::Text(std::mem::take(&mut text)));
                    }
                    parts.push(parse_placeholder(&inside)?);
                }
                '}' => {
                    if chars.next_if_eq(&'}').is_some() {
                        text.push('}');
                    } else {
                        return Err(RenameError::UnmatchedBrace);
                    }
                }
                _ => text.push(c),
            }
        }
        if !text.is_empty() {
            parts.push(Part::Text(text));
        }
        Ok(Template(parts))
    }

    /// Render filename stem from tag values: placeholder values go through [`sanitize_value`]
    /// (`/` and `\` -> `_`, never creating directories), then the whole string goes through [`sanitize`]
    /// for remaining illegal characters.
    pub fn render(&self, fields: &HashMap<TagField, String>, stem: &str) -> String {
        let mut out = String::new();
        for part in &self.0 {
            match part {
                Part::Text(text) => out.push_str(text),
                Part::Field { field, width, zero } => {
                    let raw = match field {
                        FieldKind::Tag(tag) => fields.get(tag).map(String::as_str).unwrap_or(""),
                        FieldKind::Filename => stem,
                    };
                    out.push_str(&pad(&sanitize_value(raw), *width, *zero));
                }
            }
        }
        sanitize(&out)
    }
}

/// `{name}` / `{name:spec}`: spec is `[0]N[d]` (leading 0 = zero-pad,
/// trailing `d` = explicit numeric marker; combinable).
fn parse_placeholder(inside: &str) -> Result<Part, RenameError> {
    let (name, spec) = inside
        .split_once(':')
        .map_or((inside, None), |(n, s)| (n, Some(s)));
    let name = name.trim();
    let field = field_kind(name).ok_or_else(|| RenameError::UnknownPlaceholder(name.to_owned()))?;
    let (width, zero) = match spec {
        None => (0, false),
        Some(spec) => {
            let digits = spec.strip_suffix('d').unwrap_or(spec);
            let width: usize = digits
                .parse()
                .map_err(|_| RenameError::InvalidPlaceholderFormat(inside.to_owned()))?;
            (width, digits.starts_with('0'))
        }
    };
    Ok(Part::Field { field, width, zero })
}

/// Placeholder name -> value source.
fn field_kind(name: &str) -> Option<FieldKind> {
    use TagField::*;
    Some(match name {
        "title" => FieldKind::Tag(Title),
        "artist" => FieldKind::Tag(Artist),
        "album" => FieldKind::Tag(Album),
        "album_artist" => FieldKind::Tag(AlbumArtist),
        "genre" => FieldKind::Tag(Genre),
        "year" => FieldKind::Tag(Year),
        "track" => FieldKind::Tag(Track),
        "track_total" => FieldKind::Tag(TrackTotal),
        "disc" => FieldKind::Tag(Disc),
        "disc_total" => FieldKind::Tag(DiscTotal),
        "composer" => FieldKind::Tag(Composer),
        "conductor" => FieldKind::Tag(Conductor),
        "lyricist" => FieldKind::Tag(Lyricist),
        "publisher" => FieldKind::Tag(Publisher),
        "filename" => FieldKind::Filename,
        _ => return None,
    })
}

/// Width padding: zero-pad only prepends `0` for numeric values (non-numeric and empty strings
/// are returned as-is); space padding left-pads spaces for right alignment.
fn pad(value: &str, width: usize, zero: bool) -> String {
    if width == 0 || value.chars().count() >= width {
        return value.to_owned();
    }
    if zero {
        if let Ok(n) = value.parse::<u64>() {
            return format!("{n:0width$}");
        }
        return value.to_owned();
    }
    format!("{}{value}", " ".repeat(width - value.chars().count()))
}

/// Sanitize placeholder value: only replace `/` and `\` with `_` (values must not create directories);
/// other illegal characters are handled by [`sanitize`] on the whole string.
fn sanitize_value(value: &str) -> String {
    value.replace(['/', '\\'], "_")
}

/// General filename sanitization: `< > : " / \ | ? *` and ASCII control chars -> `_`,
/// trim leading/trailing whitespace and trailing dots; Windows reserved names (CON, PRN, AUX, NUL,
/// COM1-9, LPT1-9, case-insensitive) get a `_` prefix.
pub fn sanitize(name: &str) -> String {
    let cleaned: String = name
        .chars()
        .map(|c| {
            if matches!(c, '<' | '>' | ':' | '"' | '/' | '\\' | '|' | '?' | '*')
                || (c.is_ascii() && c.is_control())
            {
                '_'
            } else {
                c
            }
        })
        .collect();
    let trimmed = cleaned
        .trim()
        .trim_end_matches(|c: char| c == '.' || c.is_whitespace());
    const RESERVED: [&str; 22] = [
        "CON", "PRN", "AUX", "NUL", "COM1", "COM2", "COM3", "COM4", "COM5", "COM6", "COM7", "COM8",
        "COM9", "LPT1", "LPT2", "LPT3", "LPT4", "LPT5", "LPT6", "LPT7", "LPT8", "LPT9",
    ];
    if RESERVED.iter().any(|r| trimmed.eq_ignore_ascii_case(r)) {
        return format!("_{trimmed}");
    }
    trimmed.to_owned()
}

/// Truncate to byte limit (stopping on a char boundary).
pub(crate) fn truncate_bytes(name: &str, max: usize) -> &str {
    if name.len() <= max {
        return name;
    }
    let mut end = max;
    while !name.is_char_boundary(end) {
        end -= 1;
    }
    &name[..end]
}
