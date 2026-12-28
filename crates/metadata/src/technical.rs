//! Preserve format-specific properties before Lofty converts them to generic tags.
use std::path::Path;

use lofty::file::{AudioFile, FileType, TaggedFile};
use lofty::iff::aiff::{AiffCompressionType as Aiff, AiffFile};
use lofty::iff::wav::{WavFile, WavFormat};
use lofty::mp4::{Mp4Codec, Mp4File};
use lofty::mpeg::{Layer, MpegFile};
use lofty::wavpack::WavPackFile;

pub(super) struct Encoding {
    pub codec: Option<&'static str>,
    pub quality: Option<&'static str>,
    pub channels: Option<u32>,
}

fn encoding(codec: &'static str, quality: Option<&'static str>) -> Encoding {
    Encoding {
        codec: Some(codec),
        quality,
        channels: None,
    }
}

fn lossless(codec: &'static str) -> Encoding {
    encoding(codec, Some("Lossless"))
}

fn lossy(codec: &'static str) -> Encoding {
    encoding(codec, Some("Lossy"))
}

pub(super) fn read(path: &Path) -> Result<(TaggedFile, Encoding), String> {
    let probe = super::read::open_probe(path)?;
    let err = |e: lofty::error::FileParseError| format!("lofty: {e}");
    // Probe::read performs the same dispatch but discards the typed properties.
    macro_rules! parse {
        ($format:ty) => {
            <$format>::read_from(&mut probe.into_inner(), Default::default()).map_err(err)?
        };
    }
    let pair = match probe.file_type() {
        Some(FileType::Wav) => {
            let file = match WavFile::read_from(&mut probe.into_inner(), Default::default()) {
                Ok(file) => file,
                Err(error) => return adpcm_wav(path).ok_or_else(|| err(error)),
            };
            let audio = match file.properties().format() {
                WavFormat::PCM => lossless("PCM"),
                WavFormat::IEEE_FLOAT => lossless("Float PCM"),
                WavFormat::Other(2) => lossy("MS ADPCM"),
                WavFormat::Other(6) => lossy("A-law"),
                WavFormat::Other(7) => lossy("μ-law"),
                WavFormat::Other(0x11) => lossy("IMA ADPCM"),
                WavFormat::Other(0x55) => lossy("MP3"),
                _ => encoding("WAV", None),
            };
            (file.into(), audio)
        }
        Some(FileType::Aiff) => {
            let file = parse!(AiffFile);
            let audio = match file.properties().compression_type() {
                None | Some(Aiff::None | Aiff::sowt) => lossless("PCM"),
                Some(Aiff::fl32 | Aiff::FL32 | Aiff::fl64) => lossless("Float PCM"),
                Some(Aiff::alaw | Aiff::ALAW) => lossy("A-law"),
                Some(Aiff::ulaw | Aiff::ULAW) => lossy("μ-law"),
                Some(Aiff::MAC3 | Aiff::MAC6) => lossy("MACE"),
                Some(Aiff::Other {
                    compression_type, ..
                }) if compression_type == b"ima4" => lossy("IMA ADPCM"),
                _ => encoding("AIFF", None),
            };
            (file.into(), audio)
        }
        Some(FileType::WavPack) => {
            let file = parse!(WavPackFile);
            let audio = if file.properties().is_lossless() {
                lossless("WavPack")
            } else {
                lossy("WavPack")
            };
            (file.into(), audio)
        }
        Some(FileType::Mpeg) => {
            let file = parse!(MpegFile);
            let audio = lossy(match file.properties().layer() {
                Layer::Layer1 => "MP1",
                Layer::Layer2 => "MP2",
                Layer::Layer3 => "MP3",
            });
            (file.into(), audio)
        }
        Some(FileType::Mp4) => {
            let file = parse!(Mp4File);
            let audio = match file.properties().codec() {
                Some(Mp4Codec::AAC) => lossy("AAC"),
                Some(Mp4Codec::ALAC) => lossless("ALAC"),
                Some(Mp4Codec::FLAC) => lossless("FLAC"),
                Some(Mp4Codec::MP3) => lossy("MP3"),
                _ => probe_m4a(path).unwrap_or_else(|| encoding("MP4", None)),
            };
            (file.into(), audio)
        }
        other => {
            let audio = match other {
                Some(FileType::Flac) => lossless("FLAC"),
                Some(FileType::Ape) => lossless("APE"),
                Some(FileType::Opus) => lossy("OPUS"),
                Some(FileType::Vorbis) => lossy("Vorbis"),
                Some(FileType::Aac) => lossy("AAC"),
                _ => Encoding {
                    codec: None,
                    quality: None,
                    channels: None,
                },
            };
            (probe.read().map_err(err)?, audio)
        }
    };
    Ok(pair)
}

// ETSI TS 102 366 Annex F. The low four bits contain acmod and lfeon.
fn dolby_channels(mode: u8) -> u32 {
    [2, 1, 2, 3, 3, 4, 4, 5][usize::from((mode >> 1) & 7)] + u32::from(mode & 1)
}

fn eac3(data: &[u8]) -> Option<Encoding> {
    let streams = (data.get(1)? & 7) + 1;
    let mut rest = data.get(2..)?;
    let mut channels = 0;
    // Independent substreams are alternative presentations. Only dependent
    // channel locations belonging to the first presentation add speakers.
    for index in 0..streams {
        let header = rest.get(..3)?;
        let dependent = header[2] & 0x1e != 0;
        if index == 0 {
            channels = dolby_channels(header[1]);
            if dependent {
                let locations = u16::from_be_bytes([header[2] & 1, *rest.get(3)?]);
                // Lc/Rc, Lrs/Rrs, Cs, Ts, Lsd/Rsd, Lw/Rw, Lvh/Rvh, Cvh, LFE2.
                channels += locations.count_ones() + (locations & 0x73).count_ones();
            }
        }
        rest = rest.get(3 + usize::from(dependent)..)?;
    }
    // Extension type A signals JOC. Object count does not change the bed layout.
    let joc = rest.len() >= 2 && rest[0] & 1 != 0;
    Some(Encoding {
        channels: Some(channels),
        ..lossy(if joc {
            "EAC3 JOC (Dolby Atmos)"
        } else {
            "EAC3"
        })
    })
}

fn audio_track(path: &Path) -> Option<symphonia::core::formats::Track> {
    use symphonia::core::formats::TrackType;
    use symphonia::core::io::MediaSourceStream;

    let stream = MediaSourceStream::new(
        Box::new(std::fs::File::open(path).ok()?),
        Default::default(),
    );
    let format = symphonia::default::get_probe()
        .probe(
            &Default::default(),
            stream,
            Default::default(),
            Default::default(),
        )
        .ok()?;
    format.default_track(TrackType::Audio).cloned()
}

// Lofty 0.26 rejects 4-bit WAV properties. Keep Lofty's tags and read the
// stream layout and frame count from the RIFF demuxer in this case.
fn adpcm_wav(path: &Path) -> Option<(TaggedFile, Encoding)> {
    use lofty::file::TaggedFileExt;
    use symphonia::core::codecs::audio::well_known::{CODEC_ID_ADPCM_IMA_WAV, CODEC_ID_ADPCM_MS};

    let track = audio_track(path)?;
    let audio = track.codec_params.as_ref()?.audio()?;
    let codec = match audio.codec {
        CODEC_ID_ADPCM_IMA_WAV => "IMA ADPCM",
        CODEC_ID_ADPCM_MS => "MS ADPCM",
        _ => return None,
    };
    let rate = audio.sample_rate?;
    let channels = u8::try_from(audio.channels.as_ref()?.count()).ok()?;
    let duration =
        std::time::Duration::try_from_secs_f64(track.num_frames? as f64 / f64::from(rate)).ok()?;
    let props = lofty::properties::FileProperties::new(
        duration,
        None,
        None,
        Some(rate),
        Some(4),
        Some(channels),
        None,
    );
    let tags = super::read::open_probe(path)
        .ok()?
        .options(lofty::config::ParseOptions::new().read_properties(false))
        .read()
        .ok()?;
    Some((
        TaggedFile::new(FileType::Wav, props, tags.tags().to_vec()),
        lossy(codec),
    ))
}

fn probe_m4a(path: &Path) -> Option<Encoding> {
    use symphonia::core::codecs::audio::well_known::*;
    let track = audio_track(path)?;
    let audio = track.codec_params.as_ref()?.audio()?;
    let data = audio.extra_data.as_deref().unwrap_or_default();
    match audio.codec {
        CODEC_ID_EAC3 => Some(eac3(data).unwrap_or_else(|| lossy("EAC3"))),
        CODEC_ID_AC3 => Some(Encoding {
            channels: data.get(1).map(|&b| dolby_channels(b >> 2)),
            ..lossy("AC3")
        }),
        CODEC_ID_OPUS => Some(lossy("OPUS")),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dec3_counts_dependent_channels_and_reads_joc_after_all_streams() {
        // 5.1 + rear pair, another independent stereo presentation, JOC.
        let config = [0, 1, 0x20, 15, 2, 2, 0x20, 4, 0, 1, 16];
        let audio = eac3(&config).unwrap();
        assert_eq!(audio.channels, Some(8));
        assert_eq!(audio.codec, Some("EAC3 JOC (Dolby Atmos)"));
        assert_eq!(eac3(&config[..9]).unwrap().codec, Some("EAC3"));
        for len in 0..9 {
            assert!(eac3(&config[..len]).is_none());
        }
    }
}
