//! 音频解码封装：打开文件、逐块解码为交错 f32、精确 seek。
//! 支持 MP3 / FLAC / WAV / AIFF / AAC / ALAC（M4A）/ OGG（Vorbis / Opus）/ Opus / WavPack / APE。

use std::fs::File;
use std::io::BufReader;
use std::path::Path;
use std::sync::mpsc::{Receiver, Sender, channel};
use std::sync::{Arc, Condvar, Mutex, OnceLock};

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

/// APE 解码在独立线程里提前一帧做。APE 只能整帧解码，一帧动辄几十万
/// 样本（「超高」压缩约 27 秒）、解一帧要几十毫秒到一秒多——放在引擎线程
/// 的 `next_block` 里同步解，会让 2 秒的输出缓冲见底、断续爆音，命令也跟着
/// 卡住。现在解码线程比播放超前一帧，`next_block` 只取现成的样本；只有刚
/// 打开 / seek 后的第一帧要等（那时缓冲本来就是空的）。
struct ApeSource {
    sample_rate: u32,
    channels: usize,
    ctl: Arc<ApeCtl>,
    frames: Receiver<ApeMsg>,
    /// 当前代数：seek 递增，旧代的帧到了直接丢。
    generation: u64,
    frame_buf: Vec<f32>,
    frame_pos: usize,
    pending_skip_samples: usize,
}

/// 解码线程最多领先消费端的帧数（已解好、还没被取走的）。
const APE_LOOKAHEAD: usize = 1;

struct ApeCtl {
    state: Mutex<ApeState>,
    wake: Condvar,
}

#[derive(Default)]
struct ApeState {
    generation: u64,
    /// 当前代已解好、未取走的帧数。
    ahead: usize,
    /// 待执行的 seek：目标样本 + 回执。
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

/// CUE 虚拟曲目的解码窗口：只输出整轨文件里 `[start, end)` 这一段（帧）。
struct Window {
    start: u64,
    end: Option<u64>,
    /// 下一块第一帧在整个文件里的位置。
    pos: u64,
    buf: Vec<f32>,
}

/// 一个打开的解码源。
pub struct Source {
    backend: Backend,
    window: Option<Window>,
    pub sample_rate: u32,
    pub channels: usize,
}

impl Source {
    /// 打开并探测一个音频文件；CUE 虚拟曲目（`<cue>#<音轨号>`）打开被
    /// 引用的整轨文件，只解码这条音轨的区段。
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
            return Err("CUE: 找不到音轨或音频文件".to_owned());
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
        let file = File::open(path).map_err(|e| format!("打开失败: {e}"))?;
        let decoder = ape_decoder::ApeDecoder::new(BufReader::new(file))
            .map_err(|e| format!("APE 打开失败: {e}"))?;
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
            .map_err(|e| format!("APE 解码线程启动失败: {e}"))?;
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
        })
    }

    fn open_symphonia(path: &Path) -> Result<Source, String> {
        let file = File::open(path).map_err(|e| format!("打开失败: {e}"))?;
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
            .map_err(|e| format!("不支持的格式: {e}"))?;
        let track = format
            .default_track(TrackType::Audio)
            .ok_or_else(|| "没有音频轨道".to_owned())?
            .clone();
        let params = track
            .codec_params
            .as_ref()
            .and_then(|p| p.audio().cloned())
            .ok_or_else(|| "缺少音频参数".to_owned())?;
        let decoder = codecs()
            .make_audio_decoder(&params, &AudioDecoderOptions::default())
            .map_err(|e| format!("解码器创建失败: {e}"))?;
        let sample_rate = params.sample_rate.unwrap_or(44_100).max(1);
        let channels = params.channels.map(|c| c.count()).unwrap_or(2).max(1);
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
        })
    }

    /// 解码下一块：返回交错 f32 样本（帧数 = len / channels）。`None` 表示结束。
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
            // 区段前的（seek 落点略早于起点）丢掉，区段后的截掉。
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

    /// 精确 seek 到 `seconds`；返回实际落点（秒，可能略早于请求值）。
    /// CUE 虚拟曲目的时间相对音轨起点。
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
                        Err(e) => return Err(format!("解码错误: {e}")),
                    }
                }
                Ok(None) => return Ok(None),
                Err(Error::ResetRequired) => {
                    // 轨道列表变化（链式流）：重新取默认轨道并重建解码器。
                    let track = self
                        .format
                        .default_track(TrackType::Audio)
                        .ok_or_else(|| "轨道重置后没有音频轨道".to_owned())?
                        .clone();
                    let params = track
                        .codec_params
                        .as_ref()
                        .and_then(|p| p.audio().cloned())
                        .ok_or_else(|| "轨道重置后缺少音频参数".to_owned())?;
                    self.decoder = codecs()
                        .make_audio_decoder(&params, &AudioDecoderOptions::default())
                        .map_err(|e| format!("解码器重建失败: {e}"))?;
                    self.track_id = track.id;
                }
                Err(Error::IoError(_)) => return Ok(None), // 截断文件按结束处理
                Err(e) => return Err(format!("读取错误: {e}")),
            }
        }
    }

    fn seek(&mut self, seconds: f64) -> Result<f64, String> {
        let clamped = seconds.clamp(0.0, 24.0 * 3600.0);
        let nanos = (clamped.fract() * 1e9) as u32;
        let time = Time::try_new(clamped.floor() as i64, nanos.min(999_999_999))
            .ok_or_else(|| "seek 时间非法".to_owned())?;
        let seeked = self
            .format
            .seek(
                SeekMode::Accurate,
                SeekTo::Time {
                    time,
                    track_id: Some(self.track_id),
                },
            )
            .map_err(|e| format!("seek 失败: {e}"))?;
        self.decoder.reset();
        // actual_ts 是轨道时间基单位；用 fmt 的时间基换回秒。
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
                .map_err(|_| "APE 解码线程已退出".to_owned())?;
            let generation = match &msg {
                ApeMsg::Frame(g, _) | ApeMsg::End(g) | ApeMsg::Error(g, _) => *g,
            };
            if generation != self.generation {
                continue; // seek 之前解好的旧帧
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
                    // 用过的缓冲换给下一帧，旧的随消息丢掉。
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
            .map_err(|_| "APE 解码线程已退出".to_owned())??;
        self.pending_skip_samples = res.skip_samples as usize;
        self.frame_buf.clear();
        self.frame_pos = 0;
        Ok(res.actual_sample as f64 / f64::from(self.sample_rate))
    }
}

impl Drop for ApeSource {
    /// 让解码线程退出（它正在解的那一帧解完就走，不在这里等）。
    fn drop(&mut self) {
        self.ctl.state.lock().unwrap().quit = true;
        self.ctl.wake.notify_all();
    }
}

/// APE 解码线程：从第 0 帧起往前解，领先 [`APE_LOOKAHEAD`] 帧就等；收到 seek
/// 换代、从新落点接着解；解到尾发 `End` 后等下一次 seek 或退出。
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
                        .map_err(|e| format!("APE seek 失败: {e}"));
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
        // 解码不持锁：消费端随时能发 seek、取帧。
        let msg = if next_frame >= info.total_frames {
            ended = true;
            ApeMsg::End(generation)
        } else {
            let decoded = decoder
                .decode_frame(next_frame)
                .map_err(|e| format!("APE 解码错误: {e}"))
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
                continue; // 解的时候 seek 过了：这帧作废
            }
            if matches!(msg, ApeMsg::Frame(..)) {
                st.ahead += 1;
            }
        }
        if out.send(msg).is_err() {
            return; // 消费端没了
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
        other => return Err(format!("不支持的 APE 位深: {other}")),
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::{Source, pcm_bytes_to_f32};
    use std::path::Path;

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

    /// 每种新格式一个 2 秒样本（scripts/make-test-music.sh 的
    /// APE（解码线程提前一帧）：整首解完、到尾后再 seek 回来、来回 seek 的样本
    /// 与从头解的同一位置一致；中途丢掉 `Source` 不挂住。样本靠 `mac` 生成，
    /// 没有就跳过。
    #[test]
    fn ape_background_decode_seeks_consistently() {
        let path = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .join(".nsh/tmp/zeo-player-test-formats/lossless.ape");
        if !path.is_file() {
            eprintln!("跳过：没有 {}（需要 brew install mac）", path.display());
            return;
        }
        let mut src = Source::open(&path).expect("open");
        let (rate, channels) = (src.sample_rate as usize, src.channels);
        let mut all = Vec::new();
        while let Some(block) = src.next_block().expect("next_block") {
            all.extend_from_slice(block);
        }
        assert!(all.len() / channels >= rate * 3 / 2, "解码帧数不足");
        // 到尾后、以及来回跳：落点开始的样本与整首解码的同一位置一致。
        for seconds in [1.0, 0.25, 1.5, 0.0, 1.0] {
            let at = src.seek(seconds).expect("seek");
            let offset = (at * rate as f64).round() as usize * channels;
            let block = src
                .next_block()
                .expect("next_block")
                .expect("seek 后有数据");
            assert_eq!(
                block,
                &all[offset..offset + block.len()],
                "seek({seconds}) 落点 {at} 的样本不一致"
            );
        }
        // 只取一块就丢：解码线程自己退出，这里不挂住。
        let mut early = Source::open(&path).expect("open");
        early.next_block().expect("next_block");
        drop(early);
    }

    /// zeo-player-test-formats）：能打开、总帧数够、seek(1.0) 落点准确、
    /// 标题与 quality 对、波形生成成功。
    #[test]
    fn decodes_every_supported_format() {
        let dir = Path::new(env!("CARGO_MANIFEST_DIR"))
            .join("../..")
            .join(".nsh/tmp/zeo-player-test-formats");
        if !dir.is_dir() {
            eprintln!("跳过：没有 {} 测试语料", dir.display());
            return;
        }
        // （文件名, 期望标题, 期望 quality）
        let cases = [
            ("aac.m4a", "格式 aac", "Lossy"),
            ("alac.m4a", "格式 alac", "Lossless"),
            ("raw.aac", "", "Lossy"),
            ("vorbis.ogg", "格式 vorbis", "Lossy"),
            ("opus.opus", "格式 opus", "Lossy"),
            ("opus_in_ogg.ogg", "格式 ogg opus", "Lossy"),
            ("lossless.wv", "格式 wv", "Lossless"),
            ("pcm.aiff", "格式 pcm", "Lossless"),
            ("rg.flac", "格式 rg", "Lossless"),
        ];
        for (name, title, quality) in cases {
            let path = dir.join(name);
            let mut src =
                Source::open(&path).unwrap_or_else(|e| panic!("{name}: Source::open: {e}"));
            let channels = src.channels;
            let mut frames = 0usize;
            while let Some(block) = src
                .next_block()
                .unwrap_or_else(|e| panic!("{name}: next_block: {e}"))
            {
                frames += block.len() / channels;
            }
            assert!(
                frames as f64 >= src.sample_rate as f64 * 1.5,
                "{name}: 解码帧数 {frames} 不足（sample_rate {}）",
                src.sample_rate
            );
            match src.seek(1.0) {
                Ok(at) => assert!((0.9..=1.05).contains(&at), "{name}: seek(1.0) 落点 {at}"),
                // ADTS 裸流没有索引，symphonia 对它不做精确 seek——只有它允许跳过断言。
                Err(_) if name == "raw.aac" => {}
                Err(e) => panic!("{name}: seek(1.0): {e}"),
            }
            let meta =
                zeo_metadata::read_meta(&path).unwrap_or_else(|e| panic!("{name}: read_meta: {e}"));
            assert_eq!(meta.title, title, "{name}: 标题不符");
            assert_eq!(
                meta.quality.as_deref(),
                Some(quality),
                "{name}: quality 不符"
            );
            crate::waveform::waveform(&path).unwrap_or_else(|e| panic!("{name}: waveform: {e}"));
        }
    }

    /// 写一个 `secs` 秒的 16-bit 单声道 PCM WAV：第 n 秒的样本值都是 n（便于验证区段）。
    fn write_wav(path: &Path, rate: u32, secs: u32) {
        let frames = rate * secs;
        let mut bytes = Vec::new();
        let data_len = frames * 2;
        bytes.extend_from_slice(b"RIFF");
        bytes.extend_from_slice(&(36 + data_len).to_le_bytes());
        bytes.extend_from_slice(b"WAVEfmt ");
        bytes.extend_from_slice(&16u32.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&1u16.to_le_bytes());
        bytes.extend_from_slice(&rate.to_le_bytes());
        bytes.extend_from_slice(&(rate * 2).to_le_bytes());
        bytes.extend_from_slice(&2u16.to_le_bytes());
        bytes.extend_from_slice(&16u16.to_le_bytes());
        bytes.extend_from_slice(b"data");
        bytes.extend_from_slice(&data_len.to_le_bytes());
        for i in 0..frames {
            let v = ((i / rate + 1) * 1000) as i16;
            bytes.extend_from_slice(&v.to_le_bytes());
        }
        std::fs::write(path, bytes).unwrap();
    }

    #[test]
    fn decodes_cue_virtual_tracks() {
        let dir = std::env::temp_dir().join(format!("zeo-cue-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let rate = 8000;
        // CUE 写的是 .wav 以外的名字也能按同名找到（这里故意写 .flac）。
        write_wav(&dir.join("Album.wav"), rate, 6);
        let cue = dir.join("Album.cue");
        std::fs::write(
            &cue,
            "PERFORMER \"Band\"\nTITLE \"Album\"\nREM DATE 2001\nFILE \"Album.flac\" WAVE\n\
TRACK 01 AUDIO\nTITLE \"One\"\nINDEX 01 00:00:00\n\
TRACK 02 AUDIO\nTITLE \"Two\"\nINDEX 01 00:02:00\n\
TRACK 03 AUDIO\nTITLE \"Three\"\nPERFORMER \"Guest\"\nINDEX 01 00:05:00\n",
        )
        .unwrap();

        let (tracks, audio) = zeo_metadata::cue::expand(&cue);
        assert_eq!(tracks.len(), 3);
        assert_eq!(audio, vec![dir.join("Album.wav")]);

        let two = Path::new(&tracks[1]);
        assert!(zeo_metadata::cue::exists(two));
        let meta = zeo_metadata::read_meta(two).unwrap();
        assert_eq!(meta.title, "Two");
        assert_eq!(meta.artist, "Band");
        assert_eq!(meta.album, "Album");
        assert_eq!(meta.year, Some(2001));
        assert_eq!(meta.track, Some(2));
        assert_eq!(meta.track_total, Some(3));
        assert!((meta.duration - 3.0).abs() < 0.01, "{}", meta.duration);
        let three = zeo_metadata::read_meta(Path::new(&tracks[2])).unwrap();
        assert_eq!(three.artist, "Guest");
        assert!((three.duration - 1.0).abs() < 0.01, "{}", three.duration);

        // 解码只出本轨区段：第 3..5 秒，样本值 3000 / 4000 / 5000。
        let mut src = Source::open(two).unwrap();
        let mut samples = Vec::new();
        while let Some(block) = src.next_block().unwrap() {
            samples.extend_from_slice(block);
        }
        assert_eq!(samples.len(), (rate * 3) as usize);
        let level = |s: f32| (s * 32768.0).round() as i32;
        assert_eq!(level(samples[0]), 3000);
        assert_eq!(level(*samples.last().unwrap()), 5000);

        // seek 相对音轨起点。
        let at = src.seek(1.5).unwrap();
        assert!((0.0..=1.5).contains(&at) && at > 1.0, "{at}");
        let block = src.next_block().unwrap().unwrap();
        assert_eq!(level(block[0]), 4000);

        let entry = zeo_metadata::MetaCache::global().entry(two).unwrap();
        assert!(entry.size > 0);
        assert!(crate::waveform::waveform(two).is_ok());

        let _ = std::fs::remove_dir_all(&dir);
    }
}
