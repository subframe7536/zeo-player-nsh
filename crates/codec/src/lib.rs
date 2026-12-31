//! Audio decoding wrapper: opens files, decodes blocks to interleaved f32, and
//! performs accurate seeks. Supports MP3 / FLAC / WAV / AIFF / AAC / ALAC (M4A) /
//! OGG (Vorbis / Opus) / Opus / WavPack / APE.

use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Condvar, Mutex, OnceLock};

use symphonia::core::audio::{Channels, Position};
use symphonia::core::codecs::audio::{AudioDecoder, AudioDecoderOptions};
use symphonia::core::codecs::registry::CodecRegistry;
use symphonia::core::errors::Error;
use symphonia::core::formats::TrackType;
use symphonia::core::formats::probe::{Hint, Probe};
use symphonia::core::formats::{FormatOptions, FormatReader, SeekMode, SeekTo};
use symphonia::core::io::MediaSourceStream;
use symphonia::core::meta::MetadataOptions;
use symphonia::core::units::Time;

const APE_CHUNK_FRAMES: usize = 4096;

fn codecs() -> &'static CodecRegistry {
    static CODECS: OnceLock<CodecRegistry> = OnceLock::new();
    CODECS.get_or_init(|| {
        let mut registry = CodecRegistry::new();
        symphonia::default::register_enabled_codecs(&mut registry);
        registry.register_audio_decoder::<symphonia_opus::OpusDecoder>();
        registry.register_audio_decoder::<symphonia_codec_wavpack::WavPackDecoder>();
        registry
    })
}

fn probe() -> &'static Probe {
    static PROBE: OnceLock<Probe> = OnceLock::new();
    PROBE.get_or_init(|| {
        let mut probe = Probe::default();
        symphonia::default::register_enabled_formats(&mut probe);
        probe.register_format::<symphonia_codec_wavpack::WavPackReader<'_>>();
        probe
    })
}

struct SymphoniaSource {
    format: Box<dyn FormatReader>,
    decoder: Box<dyn AudioDecoder>,
    track_id: u32,
    scratch: Vec<f32>,
}

/// APE decoding runs one frame ahead on a dedicated thread. APE can only decode
/// whole frames—a single frame can hold hundreds of thousands of samples (~27s at
/// "Extra High") and take tens of ms to >1s to decode. Decoding synchronously in
/// `next_block` would drain the 2s output buffer, cause stuttering/clicks, and
/// stall commands. With lookahead, `next_block` only pops ready samples and only
/// waits on the first frame after open/seek (when the buffer is already empty).
struct ApeSource {
    sample_rate: u32,
    channels: usize,
    ctl: Arc<ApeCtl>,
    frames: Receiver<ApeMsg>,
    /// Current generation: incremented on seek so stale frames are discarded.
    generation: u64,
    frame_buf: Vec<f32>,
    frame_pos: usize,
    pending_skip_samples: usize,
}

/// Max frames the decode thread may stay ahead of the consumer (decoded but unread).
const APE_LOOKAHEAD: usize = 1;

struct ApeCtl {
    state: Mutex<ApeState>,
    wake: Condvar,
}

#[derive(Default)]
struct ApeState {
    generation: u64,
    /// Frames decoded and unread in the current generation.
    ahead: usize,
    /// Pending seek: target sample + reply channel.
    seek: Option<(u64, Sender<Result<ape_decoder::SeekResult, String>>)>,
    quit: bool,
}

enum ApeMsg {
    Frame(u64, Vec<f32>),
    End(u64),
    Error(u64, String),
}

enum Backend {
    Symphonia(Box<SymphoniaSource>),
    Ape(Box<ApeSource>),
}

/// Decode window for CUE virtual tracks: outputs only `[start, end)` frames from the image file.
struct Window {
    start: u64,
    end: Option<u64>,
    /// Position of the next block's first frame within the whole file.
    pos: u64,
    buf: Vec<f32>,
}

/// Speaker position of one interleaved PCM channel.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Speaker {
    FrontLeft,
    FrontRight,
    FrontCenter,
    Lfe,
    BackLeft,
    BackRight,
    BackCenter,
    SideLeft,
    SideRight,
    /// Position the player has no mixing rule for (or that the container did not label).
    Unknown,
}

/// Channel positions of a source in interleaved PCM order.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct ChannelLayout(Vec<Speaker>);

impl ChannelLayout {
    pub fn new(speakers: Vec<Speaker>) -> Self {
        Self(speakers)
    }

    /// Positions in PCM order.
    pub fn speakers(&self) -> &[Speaker] {
        &self.0
    }

    pub fn len(&self) -> usize {
        self.0.len()
    }

    pub fn is_empty(&self) -> bool {
        self.0.is_empty()
    }

    /// Standard layout assumed for a bare channel count (used for APE, discrete
    /// streams and output devices, where only the count is known): 1 mono,
    /// 2 stereo, 4 quad, 6 5.1 (back surrounds), 8 7.1. Other counts have no
    /// standard layout and yield all-`Unknown` positions.
    pub fn from_count(count: usize) -> Self {
        use Speaker::*;
        let speakers = match count {
            1 => vec![FrontCenter],
            2 => vec![FrontLeft, FrontRight],
            4 => vec![FrontLeft, FrontRight, BackLeft, BackRight],
            6 => vec![FrontLeft, FrontRight, FrontCenter, Lfe, BackLeft, BackRight],
            8 => vec![
                FrontLeft,
                FrontRight,
                FrontCenter,
                Lfe,
                BackLeft,
                BackRight,
                SideLeft,
                SideRight,
            ],
            n => vec![Unknown; n.max(1)],
        };
        Self(speakers)
    }

    /// Layout from symphonia channels. Positioned channels are interleaved in
    /// ascending bit order, so the 5.1 variants (back or side surrounds) are told
    /// apart by their position bits. Anything else falls back to the count.
    fn from_symphonia(channels: Option<&Channels>) -> Self {
        let Some(channels) = channels else {
            return Self::from_count(2);
        };
        let Channels::Positioned(mask) = channels else {
            return Self::from_count(channels.count().max(1));
        };
        // Symphonia assigns the first position bit to plain mono PCM WAVs.
        // Treat that lone front-left channel as mono, just like front-centre.
        if *mask == Position::FRONT_LEFT {
            return Self::from_count(1);
        }
        let speakers: Vec<Speaker> = (0..64)
            .map(|bit| Position::from_bits_retain(1u64 << bit))
            .filter(|p| mask.contains(*p))
            .map(|p| {
                if p == Position::FRONT_LEFT {
                    Speaker::FrontLeft
                } else if p == Position::FRONT_RIGHT {
                    Speaker::FrontRight
                } else if p == Position::FRONT_CENTER {
                    Speaker::FrontCenter
                } else if p == Position::LFE1 {
                    Speaker::Lfe
                } else if p == Position::REAR_LEFT {
                    Speaker::BackLeft
                } else if p == Position::REAR_RIGHT {
                    Speaker::BackRight
                } else if p == Position::REAR_CENTER {
                    Speaker::BackCenter
                } else if p == Position::SIDE_LEFT {
                    Speaker::SideLeft
                } else if p == Position::SIDE_RIGHT {
                    Speaker::SideRight
                } else {
                    Speaker::Unknown
                }
            })
            .collect();
        if speakers.is_empty() {
            Self::from_count(2)
        } else {
            Self(speakers)
        }
    }
}

/// An open decode source.
pub struct Source {
    backend: Backend,
    window: Option<Window>,
    pub sample_rate: u32,
    pub channels: usize,
    /// Channel positions in PCM order (`layout.len() == channels`).
    pub layout: ChannelLayout,
}

impl Source {
    /// Open and probe an audio file; CUE virtual tracks (`<cue>#<track_num>`) open
    /// the referenced image file and decode only that track's range.
    pub fn open(path: &Path) -> Result<Source, String> {
        if let Some(r) = zeo_metadata::cue::resolve(path) {
            let mut source = Self::open_file(&r.audio)?;
            let rate = f64::from(source.sample_rate);
            let start = (r.start * rate).round() as u64;
            source.window = Some(Window {
                start,
                end: r.end.map(|e| (e * rate).round() as u64),
                pos: 0,
                buf: Vec::new(),
            });
            if start > 0 {
                source.seek(0.0)?;
            }
            return Ok(source);
        }
        if zeo_metadata::cue::is_virtual(path) {
            return Err("CUE: track or audio file not found".to_owned());
        }
        Self::open_file(path)
    }

    fn open_file(path: &Path) -> Result<Source, String> {
        if path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("ape"))
        {
            return Self::open_ape(path);
        }
        Self::open_symphonia(path)
    }

    fn open_ape(path: &Path) -> Result<Source, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open: {e}"))?;
        let decoder = ape_decoder::ApeDecoder::new(BufReader::new(file))
            .map_err(|e| format!("Failed to open APE: {e}"))?;
        let info = decoder.info().clone();
        let sample_rate = info.sample_rate.max(1);
        let channels = usize::from(info.channels).max(1);
        let ctl = Arc::new(ApeCtl {
            state: Mutex::new(ApeState::default()),
            wake: Condvar::new(),
        });
        let (tx, frames) = channel();
        let worker_ctl = ctl.clone();
        std::thread::Builder::new()
            .name("zeo-ape-decode".to_owned())
            .spawn(move || ape_worker(decoder, info, worker_ctl, tx))
            .map_err(|e| format!("Failed to spawn APE decode thread: {e}"))?;
        Ok(Source {
            backend: Backend::Ape(Box::new(ApeSource {
                sample_rate,
                channels,
                ctl,
                frames,
                generation: 0,
                frame_buf: Vec::new(),
                frame_pos: 0,
                pending_skip_samples: 0,
            })),
            window: None,
            sample_rate,
            channels,
            layout: ChannelLayout::from_count(channels),
        })
    }

    fn open_symphonia(path: &Path) -> Result<Source, String> {
        let file = File::open(path).map_err(|e| format!("Failed to open: {e}"))?;
        let mss = MediaSourceStream::new(Box::new(file), Default::default());
        let mut hint = Hint::new();
        if let Some(ext) = path.extension() {
            hint.with_extension(&ext.to_string_lossy());
        }
        let format = probe()
            .probe(
                &hint,
                mss,
                FormatOptions::default(),
                MetadataOptions::default(),
            )
            .map_err(|e| format!("Unsupported format: {e}"))?;
        let track = format
            .default_track(TrackType::Audio)
            .ok_or_else(|| "No audio track found".to_owned())?
            .clone();
        let params = track
            .codec_params
            .as_ref()
            .and_then(|p| p.audio().cloned())
            .ok_or_else(|| "Missing audio codec parameters".to_owned())?;
        let decoder = codecs()
            .make_audio_decoder(&params, &AudioDecoderOptions::default())
            .map_err(|e| format!("Failed to create decoder: {e}"))?;
        let sample_rate = params.sample_rate.unwrap_or(44_100).max(1);
        let layout = ChannelLayout::from_symphonia(params.channels.as_ref());
        let channels = layout.len();
        Ok(Source {
            backend: Backend::Symphonia(Box::new(SymphoniaSource {
                format,
                decoder,
                track_id: track.id,
                scratch: Vec::new(),
            })),
            window: None,
            sample_rate,
            channels,
            layout,
        })
    }

    /// Decode next block: returns interleaved f32 samples (frames = len / channels), or `None` at EOF.
    pub fn next_block(&mut self) -> Result<Option<&[f32]>, String> {
        let Some(win) = self.window.as_mut() else {
            return self.backend.next_block();
        };
        let channels = self.channels as u64;
        loop {
            if win.end.is_some_and(|end| win.pos >= end) {
                return Ok(None);
            }
            let Some(block) = self.backend.next_block()? else {
                return Ok(None);
            };
            let frames = block.len() as u64 / channels;
            let first = win.pos;
            win.pos += frames;
            // Drop samples before range (when seek lands slightly early) and trim after range.
            let from = win.start.saturating_sub(first).min(frames);
            let to = win
                .end
                .map_or(frames, |end| end.saturating_sub(first).min(frames));
            if from >= to {
                continue;
            }
            win.buf.clear();
            win.buf
                .extend_from_slice(&block[(from * channels) as usize..(to * channels) as usize]);
            return Ok(Some(&win.buf));
        }
    }

    /// Accurate seek to `seconds`; returns the actual landed position in seconds
    /// (may be slightly earlier than requested). For CUE virtual tracks, time is
    /// relative to the track start.
    pub fn seek(&mut self, seconds: f64) -> Result<f64, String> {
        let Some(win) = self.window.as_mut() else {
            return self.backend.seek(seconds);
        };
        let rate = f64::from(self.sample_rate);
        let start = win.start as f64 / rate;
        let actual = self.backend.seek(start + seconds.max(0.0))?;
        win.pos = (actual * rate).round().max(0.0) as u64;
        Ok((actual - start).max(0.0))
    }
}

impl Backend {
    fn next_block(&mut self) -> Result<Option<&[f32]>, String> {
        match self {
            Backend::Symphonia(src) => src.next_block(),
            Backend::Ape(src) => src.next_block(),
        }
    }

    fn seek(&mut self, seconds: f64) -> Result<f64, String> {
        match self {
            Backend::Symphonia(src) => src.seek(seconds),
            Backend::Ape(src) => src.seek(seconds),
        }
    }
}

impl SymphoniaSource {
    fn next_block(&mut self) -> Result<Option<&[f32]>, String> {
        loop {
            match self.format.next_packet() {
                Ok(Some(packet)) => {
                    if packet.track_id != self.track_id {
                        continue;
                    }
                    match self.decoder.decode(&packet) {
                        Ok(buf) => {
                            let count = buf.samples_interleaved();
                            self.scratch.clear();
                            self.scratch.resize(count, 0.0);
                            buf.copy_to_slice_interleaved(&mut self.scratch);
                            return Ok(Some(&self.scratch));
                        }
                        Err(Error::DecodeError(_)) | Err(Error::IoError(_)) => continue,
                        Err(e) => return Err(format!("Decode error: {e}")),
                    }
                }
                Ok(None) => return Ok(None),
                Err(Error::ResetRequired) => {
                    // Track list changed (chained stream): re-select default track and rebuild decoder.
                    let track = self
                        .format
                        .default_track(TrackType::Audio)
                        .ok_or_else(|| "No audio track after stream reset".to_owned())?
                        .clone();
                    let params = track
                        .codec_params
                        .as_ref()
                        .and_then(|p| p.audio().cloned())
                        .ok_or_else(|| "Missing audio parameters after stream reset".to_owned())?;
                    self.decoder = codecs()
                        .make_audio_decoder(&params, &AudioDecoderOptions::default())
                        .map_err(|e| format!("Failed to rebuild decoder: {e}"))?;
                    self.track_id = track.id;
                }
                Err(Error::IoError(_)) => return Ok(None), // Treat truncated file as EOF
                Err(e) => return Err(format!("Read error: {e}")),
            }
        }
    }

    fn seek(&mut self, seconds: f64) -> Result<f64, String> {
        let clamped = seconds.clamp(0.0, 24.0 * 3600.0);
        let nanos = (clamped.fract() * 1e9) as u32;
        let time = Time::try_new(clamped.floor() as i64, nanos.min(999_999_999))
            .ok_or_else(|| "Invalid seek time".to_owned())?;
        let seeked = self
            .format
            .seek(
                SeekMode::Accurate,
                SeekTo::Time {
                    time,
                    track_id: Some(self.track_id),
                },
            )
            .map_err(|e| format!("Seek failed: {e}"))?;
        self.decoder.reset();
        // `actual_ts` is in track time_base units; convert back to seconds.
        if let Some(track) = self.format.tracks().iter().find(|t| t.id == self.track_id)
            && let Some(tb) = track.time_base
        {
            return Ok(tb.calc_time_saturating(seeked.actual_ts).as_secs_f64());
        }
        Ok(clamped)
    }
}

impl ApeSource {
    fn next_block(&mut self) -> Result<Option<&[f32]>, String> {
        loop {
            if self.frame_pos < self.frame_buf.len() {
                let start = self.frame_pos;
                let end = (start + APE_CHUNK_FRAMES * self.channels).min(self.frame_buf.len());
                self.frame_pos = end;
                return Ok(Some(&self.frame_buf[start..end]));
            }
            let msg = self
                .frames
                .recv()
                .map_err(|_| "APE decode thread exited".to_owned())?;
            let generation = match &msg {
                ApeMsg::Frame(g, _) | ApeMsg::End(g) | ApeMsg::Error(g, _) => *g,
            };
            if generation != self.generation {
                continue; // Stale frame decoded before seek
            }
            match msg {
                ApeMsg::Frame(_, pcm) => {
                    {
                        let mut st = self.ctl.state.lock().unwrap();
                        if st.generation == generation {
                            st.ahead = st.ahead.saturating_sub(1);
                        }
                    }
                    self.ctl.wake.notify_all();
                    // Swap buffer to next frame; old buffer drops with the message.
                    self.frame_buf = pcm;
                    let skip = self
                        .pending_skip_samples
                        .saturating_mul(self.channels)
                        .min(self.frame_buf.len());
                    self.pending_skip_samples = 0;
                    self.frame_pos = skip;
                }
                ApeMsg::End(_) => return Ok(None),
                ApeMsg::Error(_, e) => return Err(e),
            }
        }
    }

    fn seek(&mut self, seconds: f64) -> Result<f64, String> {
        let clamped = seconds.clamp(0.0, 24.0 * 3600.0);
        let target_sample = (clamped * f64::from(self.sample_rate)).round() as u64;
        let (reply, answer) = channel();
        {
            let mut st = self.ctl.state.lock().unwrap();
            st.generation += 1;
            st.ahead = 0;
            st.seek = Some((target_sample, reply));
            self.generation = st.generation;
        }
        self.ctl.wake.notify_all();
        let res = answer
            .recv()
            .map_err(|_| "APE decode thread exited".to_owned())??;
        self.pending_skip_samples = res.skip_samples as usize;
        self.frame_buf.clear();
        self.frame_pos = 0;
        Ok(res.actual_sample as f64 / f64::from(self.sample_rate))
    }
}

impl Drop for ApeSource {
    /// Ask decode thread to exit (finishes its current in-flight frame without waiting here).
    fn drop(&mut self) {
        self.ctl.state.lock().unwrap().quit = true;
        self.ctl.wake.notify_all();
    }
}

/// APE decode thread: decodes from frame 0, waits when [`APE_LOOKAHEAD`] frames
/// ahead; on seek, bumps generation and resumes from the new position; sends `End`
/// at EOF and waits for next seek or quit.
fn ape_worker(
    mut decoder: ape_decoder::ApeDecoder<BufReader<File>>,
    info: ape_decoder::ApeInfo,
    ctl: Arc<ApeCtl>,
    out: Sender<ApeMsg>,
) {
    let mut next_frame = 0u32;
    let mut ended = false;
    loop {
        let generation;
        {
            let mut st = ctl.state.lock().unwrap();
            loop {
                if st.quit {
                    return;
                }
                if let Some((target, reply)) = st.seek.take() {
                    let res = decoder
                        .seek(target)
                        .map_err(|e| format!("APE seek failed: {e}"));
                    if let Ok(r) = &res {
                        next_frame = r.frame_index;
                    }
                    ended = false;
                    let _ = reply.send(res);
                    continue;
                }
                if !ended && st.ahead < APE_LOOKAHEAD {
                    break;
                }
                st = ctl.wake.wait(st).unwrap();
            }
            generation = st.generation;
        }
        // Decode without holding the lock so the consumer can seek/pop anytime.
        let msg = if next_frame >= info.total_frames {
            ended = true;
            ApeMsg::End(generation)
        } else {
            let decoded = decoder
                .decode_frame(next_frame)
                .map_err(|e| format!("APE decode error: {e}"))
                .and_then(|pcm| {
                    let mut buf = Vec::new();
                    pcm_bytes_to_f32(
                        &pcm,
                        info.bits_per_sample,
                        info.is_floating_point,
                        info.is_signed_8bit,
                        &mut buf,
                    )
                    .map(|()| buf)
                });
            next_frame += 1;
            match decoded {
                Ok(buf) => ApeMsg::Frame(generation, buf),
                Err(e) => {
                    ended = true;
                    ApeMsg::Error(generation, e)
                }
            }
        };
        {
            let mut st = ctl.state.lock().unwrap();
            if st.generation != generation {
                continue; // Seek occurred while decoding: discard this frame
            }
            if matches!(msg, ApeMsg::Frame(..)) {
                st.ahead += 1;
            }
        }
        if out.send(msg).is_err() {
            return; // Consumer dropped
        }
    }
}

fn pcm_bytes_to_f32(
    pcm: &[u8],
    bits_per_sample: u16,
    is_floating_point: bool,
    is_signed_8bit: bool,
    out: &mut Vec<f32>,
) -> Result<(), String> {
    out.clear();
    match bits_per_sample {
        8 => {
            out.reserve(pcm.len());
            if is_signed_8bit {
                out.extend(pcm.iter().map(|&b| f32::from(b as i8) / 128.0));
            } else {
                out.extend(pcm.iter().map(|&b| (f32::from(b) - 128.0) / 128.0));
            }
        }
        16 => {
            out.reserve(pcm.len() / 2);
            for c in pcm.chunks_exact(2) {
                out.push(f32::from(i16::from_le_bytes([c[0], c[1]])) / 32_768.0);
            }
        }
        24 => {
            out.reserve(pcm.len() / 3);
            for c in pcm.chunks_exact(3) {
                let raw = i32::from(c[0]) | (i32::from(c[1]) << 8) | (i32::from(c[2]) << 16);
                let signed = (raw << 8) >> 8;
                out.push(signed as f32 / 8_388_608.0);
            }
        }
        32 => {
            out.reserve(pcm.len() / 4);
            for c in pcm.chunks_exact(4) {
                let bytes = [c[0], c[1], c[2], c[3]];
                if is_floating_point {
                    out.push(f32::from_le_bytes(bytes));
                } else {
                    out.push(i32::from_le_bytes(bytes) as f32 / 2_147_483_648.0);
                }
            }
        }
        other => return Err(format!("Unsupported APE bit depth: {other}")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{ChannelLayout, Source, Speaker, pcm_bytes_to_f32};
    use std::path::Path;
    use symphonia::core::audio::{Channels, Position};

    #[test]
    fn layout_from_positions_tells_5_1_variants_apart() {
        let back = Position::FRONT_LEFT
            | Position::FRONT_RIGHT
            | Position::FRONT_CENTER
            | Position::LFE1
            | Position::REAR_LEFT
            | Position::REAR_RIGHT;
        let l = ChannelLayout::from_symphonia(Some(&Channels::Positioned(back)));
        assert_eq!(l, ChannelLayout::from_count(6));
        let side = Position::FRONT_LEFT
            | Position::FRONT_RIGHT
            | Position::FRONT_CENTER
            | Position::LFE1
            | Position::SIDE_LEFT
            | Position::SIDE_RIGHT;
        let l = ChannelLayout::from_symphonia(Some(&Channels::Positioned(side)));
        assert_eq!(l.speakers()[4], Speaker::SideLeft);
        assert_eq!(l.speakers()[5], Speaker::SideRight);
        let all8 = back | Position::SIDE_LEFT | Position::SIDE_RIGHT;
        let l = ChannelLayout::from_symphonia(Some(&Channels::Positioned(all8)));
        assert_eq!(l, ChannelLayout::from_count(8));
    }

    #[test]
    fn layout_falls_back_to_count() {
        assert_eq!(ChannelLayout::from_symphonia(None).len(), 2);
        let l = ChannelLayout::from_symphonia(Some(&Channels::Discrete(3)));
        assert_eq!(l.speakers(), &[Speaker::Unknown; 3]);
        assert_eq!(
            ChannelLayout::from_count(1).speakers(),
            &[Speaker::FrontCenter]
        );
    }

    #[test]
    fn ape_pcm_conversion_handles_common_bit_depths() {
        let mut out = Vec::new();
        pcm_bytes_to_f32(&[0, 128, 255], 8, false, false, &mut out).unwrap();
        assert!((out[0] + 1.0).abs() < 1e-6 && out[1].abs() < 1e-6 && out[2] > 0.99);

        let mut pcm16 = Vec::new();
        pcm16.extend_from_slice(&i16::MIN.to_le_bytes());
        pcm16.extend_from_slice(&0i16.to_le_bytes());
        pcm16.extend_from_slice(&i16::MAX.to_le_bytes());
        pcm_bytes_to_f32(&pcm16, 16, false, false, &mut out).unwrap();
        assert!((out[0] + 1.0).abs() < 1e-6 && out[1].abs() < 1e-6 && out[2] > 0.999);

        // 24-bit: -8388608 (0x800000 LE), 0, +8388607 (0x7fffff LE)
        pcm_bytes_to_f32(
            &[0x00, 0x00, 0x80, 0x00, 0x00, 0x00, 0xff, 0xff, 0x7f],
            24,
            false,
            false,
            &mut out,
        )
        .unwrap();
        assert!((out[0] + 1.0).abs() < 1e-6 && out[1].abs() < 1e-6 && out[2] > 0.9999);
    }

    /// APE (background decode thread, 1 frame lookahead): full decode, seek after EOF,
    /// and back-and-forth seeks match full-decode samples at the same offset; dropping
    /// `Source` early does not hang. Requires `mac`-generated sample; skipped if missing.
    #[test]
    fn ape_background_decode_seeks_consistently() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .join(".nsh/tmp/zeo-player-test-formats/lossless.ape");
        if !path.is_file() {
            eprintln!(
                "Skipped: missing {} (requires brew install mac)",
                path.display()
            );
            return;
        }
        let mut src = Source::open(&path).expect("open");
        let (rate, channels) = (src.sample_rate as usize, src.channels);
        let mut all = Vec::new();
        while let Some(block) = src.next_block().expect("next_block") {
            all.extend_from_slice(block);
        }
        assert!(
            all.len() / channels >= rate * 3 / 2,
            "insufficient decoded frames"
        );
        // After EOF and back-and-forth seeks: samples at landed offset match full decode.
        for seconds in [1.0, 0.25, 1.5, 0.0, 1.0] {
            let at = src.seek(seconds).expect("seek");
            let offset = (at * rate as f64).round() as usize * channels;
            let block = src
                .next_block()
                .expect("next_block")
                .expect("data after seek");
            assert_eq!(
                block,
                &all[offset..offset + block.len()],
                "seek({seconds}) samples at {at} mismatch"
            );
        }
        // Drop after reading one block: decode thread exits cleanly without hanging.
        let mut early = Source::open(&path).expect("open");
        early.next_block().expect("next_block");
        drop(early);
    }
}
