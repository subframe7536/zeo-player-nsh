use serde::{Deserialize, Serialize};

use std::path::Path;

use zeo_types::config::TrackEntry;

/// 条件可用的字段。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Field {
    // 元数据
    Title,
    Artist,
    Album,
    AlbumArtist,
    /// 标签：genre 按设置的分隔符拆开的值。文件里沿用旧名 `genre`。
    #[serde(rename = "genre")]
    Tag,
    Year,
    // 音频
    Format,
    Duration,
    SampleRate,
    BitRate,
    Channels,
    // 文件
    Folder,
    FileName,
    Size,
    Modified,
}

/// 字段的取值类型（决定可用的比较方式与值的解析）。
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum FieldType {
    Text,
    Number,
    /// 修改时间：按「天前」比较。
    Date,
}

impl Field {
    pub fn kind(self) -> FieldType {
        match self {
            Field::Year
            | Field::Duration
            | Field::SampleRate
            | Field::BitRate
            | Field::Channels
            | Field::Size => FieldType::Number,
            Field::Modified => FieldType::Date,
            _ => FieldType::Text,
        }
    }

    /// 文本字段的取值（标签可能有多个）。
    pub(crate) fn texts(self, t: &TrackEntry) -> Vec<String> {
        match self {
            Field::Title => vec![t.title.clone()],
            Field::Artist => vec![t.artist.clone()],
            Field::Album => vec![t.album.clone()],
            Field::AlbumArtist => vec![t.album_artist.clone()],
            Field::Tag => t.genres.clone(),
            Field::Format => vec![extension(&t.path)],
            Field::Folder => vec![
                Path::new(&t.path)
                    .parent()
                    .map(|p| p.to_string_lossy().into_owned())
                    .unwrap_or_default(),
            ],
            Field::FileName => vec![t.file_name.clone()],
            _ => Vec::new(),
        }
    }

    /// 数值字段的取值，单位：时长秒、采样率 kHz、比特率 kbps、大小 MB（没有这项数据时为 `None`）。
    pub(crate) fn number(self, t: &TrackEntry) -> Option<f64> {
        match self {
            Field::Year => t.year.map(f64::from),
            Field::Duration => Some(t.duration),
            Field::SampleRate => t.sample_rate.map(|r| r as f64 / 1000.0),
            Field::BitRate => t.bit_rate.map(f64::from),
            Field::Channels => t.channels.map(f64::from),
            Field::Size => Some(t.size_bytes as f64 / 1_000_000.0),
            _ => None,
        }
    }
}

/// 比较方式。
#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Op {
    Contains,
    NotContains,
    Is,
    IsNot,
    StartsWith,
    EndsWith,
    Greater,
    Less,
    /// 最近 N 天内。
    InLast,
    /// N 天之前。
    NotInLast,
}

/// 智能歌单的排序。
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum Sort {
    /// 曲库顺序（艺术家、专辑、碟号、音轨号）。
    #[default]
    Library,
    Title,
    Artist,
    Album,
    /// 年份，新的在前。
    YearDesc,
    /// 最近修改的在前。
    ModifiedDesc,
    /// 最长的在前。
    DurationDesc,
    /// 比特率高的在前。
    BitRateDesc,
}

/// 小写扩展名；CUE 分轨曲目（`专辑.cue#3`）为 `cue`。
fn extension(path: &str) -> String {
    Path::new(path)
        .extension()
        .map(|e| e.to_string_lossy().to_lowercase())
        .map(|e| {
            e.split_once('#')
                .map_or(e.clone(), |(ext, _)| ext.to_owned())
        })
        .unwrap_or_default()
}

/// 解析数值条件的值：时长接受 `m:ss` / `h:mm:ss` 或秒数，其余为十进制数。
pub fn parse_number(field: Field, value: &str) -> Option<f64> {
    let value = value.trim();
    if field == Field::Duration && value.contains(':') {
        let mut total = 0.0;
        for part in value.split(':') {
            total = total * 60.0 + part.trim().parse::<f64>().ok()?;
        }
        return Some(total);
    }
    value.parse::<f64>().ok().filter(|v| v.is_finite())
}
