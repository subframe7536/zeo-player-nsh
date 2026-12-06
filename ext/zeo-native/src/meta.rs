//! 元数据、歌词、波形面向 TSX 的接口（读取都在后台线程）。

use std::path::Path;
use std::sync::{Condvar, Mutex, OnceLock};

use nsh_core::prelude::*;
use zeo_metadata::MetaCache;

/// 当前曲目的详情元数据（全屏播放页信息栏、编辑弹窗）。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct MetaInfoJs {
    /// 标题。
    pub title: String,
    /// 艺术家。
    pub artist: String,
    /// 专辑。
    pub album: String,
    /// 专辑艺术家。
    pub album_artist: String,
    /// 时长（秒）。
    pub duration: f64,
    /// 有内嵌封面。
    pub has_art: bool,
    /// 码率（kbps）。
    pub bit_rate: Option<u32>,
    /// 位深。
    pub bit_depth: Option<u32>,
    /// 采样率（Hz）。
    pub sample_rate: Option<u32>,
    /// 声道数。
    pub channels: Option<u32>,
    /// 编码。
    pub codec: Option<String>,
    /// 无损 / 有损。
    pub quality: Option<String>,
    /// 音质小标签（`"Hi-Res"` / `"SQ"` / `"HQ"`）。
    pub quality_tag: Option<String>,
    /// 流派。
    pub genres: Vec<String>,
    /// 年份。
    pub year: Option<u32>,
    /// 曲目号。
    pub track: Option<u32>,
    /// 总曲目数。
    pub track_total: Option<u32>,
    /// 碟号。
    pub disk: Option<u32>,
    /// 总碟数。
    pub disk_total: Option<u32>,
    /// 作曲。
    pub composers: Vec<String>,
    /// 指挥。
    pub conductor: Option<String>,
    /// 作词。
    pub lyricist: Option<String>,
    /// 发行商。
    pub publisher: Option<String>,
    /// 版权。
    pub copyright: Option<String>,
    /// 注释。
    pub comment: Option<String>,
    /// 评分。
    pub rating: Option<u32>,
    /// ReplayGain 曲目增益（dB）。
    pub track_gain: Option<f64>,
    /// ReplayGain 专辑增益（dB）。
    pub album_gain: Option<f64>,
}

fn meta_js(m: &zeo_metadata::MetaInfo) -> MetaInfoJs {
    MetaInfoJs {
        title: m.title.clone(),
        artist: m.artist.clone(),
        album: m.album.clone(),
        album_artist: m.album_artist.clone(),
        duration: m.duration,
        has_art: m.has_art,
        bit_rate: m.bit_rate,
        bit_depth: m.bit_depth,
        sample_rate: m.sample_rate,
        channels: m.channels,
        codec: m.codec.clone(),
        quality: m.quality.clone(),
        quality_tag: m.quality_tag().map(str::to_owned),
        genres: m.genres.clone(),
        year: m.year,
        track: m.track,
        track_total: m.track_total,
        disk: m.disk,
        disk_total: m.disk_total,
        composers: m.composers.clone(),
        conductor: m.conductor.clone(),
        lyricist: m.lyricist.clone(),
        publisher: m.publisher.clone(),
        copyright: m.copyright.clone(),
        comment: m.comment.clone(),
        rating: m.rating,
        track_gain: m.replaygain.track_gain.map(f64::from),
        album_gain: m.replaygain.album_gain.map(f64::from),
    }
}

/// 一行歌词。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct LyricLineJs {
    /// 行序号；无时间戳回退时为 -1。
    pub index: f64,
    /// 秒；无时间信息时为 -1。
    pub time: f64,
    /// 原文。
    pub text: String,
    /// 翻译。
    pub translation: Option<String>,
    /// 开头的元数据头合并行（不参与跟唱高亮）。
    pub metadata: bool,
}

/// 一首的歌词。
#[derive(Debug, Clone, Default, PartialEq, JsObject)]
pub struct LyricsJs {
    /// 歌词行（按时间升序）。
    pub lines: Vec<LyricLineJs>,
    /// 有带时间戳的行（跟唱模式）。
    pub timed: bool,
    /// 来源：`"external"`（同名 .lrc）/ `"embedded"` / `"none"`。
    pub source: String,
}

/// 元数据、歌词与波形。
#[module]
pub struct Meta;

#[module]
impl Meta {
    /// 曲目的详情元数据（元数据缓存，没有时读文件）；读不出时为 `null`。
    pub async fn info(path: String) -> Option<MetaInfoJs> {
        blocking(move || MetaCache::global().get(Path::new(&path)).ok())
            .await
            .ok()
            .flatten()
            .map(|m| meta_js(&m))
    }

    /// 曲目的歌词（外部 .lrc 优先或内嵌，按设置）。
    pub async fn lyrics(path: String) -> LyricsJs {
        let (output, source) = blocking(move || zeo_engine::Meta::lyrics(&path))
            .await
            .unwrap_or_else(|_| {
                (
                    zeo_metadata::lyrics::LyricsOutput {
                        lines: Vec::new(),
                        timed: false,
                    },
                    zeo_engine::LyricsSource::None,
                )
            });
        LyricsJs {
            lines: output
                .lines
                .iter()
                .map(|l| LyricLineJs {
                    index: l.index as f64,
                    time: l.time,
                    text: l.raw_content.clone(),
                    translation: l.trans_content.clone(),
                    metadata: l.metadata,
                })
                .collect(),
            timed: output.timed,
            source: match source {
                zeo_engine::LyricsSource::External => "external",
                zeo_engine::LyricsSource::Embedded => "embedded",
                zeo_engine::LyricsSource::None => "none",
            }
            .to_owned(),
        }
    }

    /// 曲目的手动歌词偏移（毫秒，正值 = 提前）。
    pub async fn lyrics_offset(path: String) -> f64 {
        blocking(move || zeo_db::lyrics_offset(&path))
            .await
            .unwrap_or(0) as f64
    }

    /// 设曲目的手动歌词偏移（钳到 ±30000 毫秒，后台写库）；返回实际值。
    pub fn set_lyrics_offset(path: String, ms: f64) -> f64 {
        let v = (ms as i64).clamp(-30000, 30000);
        zeo_db::later(move || zeo_db::set_lyrics_offset(&path, v));
        v as f64
    }

    /// 曲目的波形（`waveformBars()` 根竖条，0..1）；算不出时为 `null`。
    pub async fn waveform(path: String) -> Option<Vec<f64>> {
        blocking(move || zeo_engine::waveform::waveform(Path::new(&path)))
            .await
            .ok()
            .and_then(Result::ok)
            .map(|bars| bars.as_ref().clone())
    }

    /// 波形竖条的最小值（算出来之前的占位高度）。
    pub fn waveform_floor() -> f64 {
        zeo_engine::waveform::WaveformOptions::default().min
    }

    /// 波形竖条数。
    pub fn waveform_bars() -> u32 {
        zeo_engine::waveform::BARS as u32
    }

    /// 队尾预载：提前生成这几首的全部封面尺寸、解析歌词、（`wave` 时）算好波形。
    /// 复用单一后台槽位，快速切歌时覆盖旧队列，不并发派生多个解码线程。
    pub fn preload(paths: Vec<String>, wave: bool) {
        if !paths.is_empty() {
            preload(paths, wave);
        }
    }
}

type PreloadSlot = (Mutex<Option<(Vec<String>, bool)>>, Condvar);

fn preload(paths: Vec<String>, wave: bool) {
    static PRELOAD: OnceLock<PreloadSlot> = OnceLock::new();
    let slot = PRELOAD.get_or_init(|| {
        std::thread::Builder::new()
            .name("zeo-player-preload".into())
            .spawn(|| {
                // 槽位在 `get_or_init` 返回后才可见：线程先等它就位。
                let (m, cv) = loop {
                    if let Some(slot) = PRELOAD.get() {
                        break slot;
                    }
                    std::thread::yield_now();
                };
                loop {
                    let (batch, wave) = {
                        let mut guard = m.lock().unwrap();
                        loop {
                            if let Some(list) = guard.take() {
                                break list;
                            }
                            guard = cv.wait(guard).unwrap();
                        }
                    };
                    for p in batch {
                        if m.lock().unwrap().is_some() {
                            break;
                        }
                        zeo_metadata::covers::request_warm(&p);
                        zeo_engine::Meta::lyrics(&p);
                        if wave {
                            let _ = zeo_engine::waveform::waveform(Path::new(&p));
                        }
                    }
                }
            })
            .expect("spawn preload worker");
        (Mutex::new(None), Condvar::new())
    });
    *slot.0.lock().unwrap() = Some((paths, wave));
    slot.1.notify_one();
}
