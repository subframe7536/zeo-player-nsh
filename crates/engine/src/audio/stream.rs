use super::*;

/// Decode one block and push into the ring buffer; returns `Ok(true)` at EOF.
/// Samples that don't fit stay in `backlog` and are pushed first next time (no new
/// packets decoded while `backlog` is non-empty). After `l.eof`, switches source to
/// prefetched `next` for gapless playback in the same ring buffer.
pub(crate) fn fill_ring(
    l: &mut Loaded,
    shared: &Arc<Shared>,
    dev_channels: usize,
) -> Result<bool, String> {
    if l.backlog_pos < l.backlog.len() {
        let n = shared.ring.push(&l.backlog[l.backlog_pos..], dev_channels);
        l.backlog_pos += n;
        if l.backlog_pos < l.backlog.len() {
            return Ok(false);
        }
        l.backlog.clear();
        l.backlog_pos = 0;
    }
    let (src, src_channels, resampler) = match &mut l.tail {
        Tail::Gapless(s) => (
            &mut s.0.next.source,
            s.0.next.src_channels,
            &mut s.0.next.resampler,
        ),
        Tail::GaplessDraining(s) => (
            &mut s.0.next.source,
            s.0.next.src_channels,
            &mut s.0.next.resampler,
        ),
        Tail::Streaming(_) | Tail::Draining(_) | Tail::Transitioning => {
            (&mut l.source, l.src_channels, &mut l.resampler)
        }
    };
    let Some(block) = src.next_block()? else {
        return Ok(true);
    };
    if block.len() / src_channels.max(1) == 0 {
        return Ok(false);
    }
    // 1) Borrow decoded block directly when channel counts match, avoiding a full copy.
    let aligned: &[f32] = if src_channels.max(1) == dev_channels.max(1) {
        block
    } else {
        convert_channels(block, src_channels, dev_channels, &mut l.carry);
        &l.carry
    };
    // 2) Resample or pass through
    let samples: &[f32] = if let Some(r) = resampler.as_mut() {
        l.out.clear();
        r.push(aligned, &mut l.out)?;
        &l.out
    } else {
        aligned
    };
    let n = shared.ring.push(samples, dev_channels);
    if n < samples.len() {
        l.backlog.extend_from_slice(&samples[n..]);
    }
    Ok(false)
}

/// Interleaved sample channel conversion (mono <-> stereo, multi-channel downmix).
pub(crate) fn convert_channels(input: &[f32], from: usize, to: usize, out: &mut Vec<f32>) {
    out.clear();
    let from = from.max(1);
    let to = to.max(1);
    if from == to {
        out.extend_from_slice(input);
        return;
    }
    let frames = input.len() / from;
    out.reserve(frames * to);
    for frame in 0..frames {
        let start = frame * from;
        match (from, to) {
            (1, 2) => {
                let s = input[start];
                out.push(s);
                out.push(s);
            }
            (2, 1) => out.push((input[start] + input[start + 1]) * 0.5),
            _ => {
                // Average multi-channel to mono, then duplicate to all target channels.
                let sum: f32 = input[start..start + from].iter().sum();
                let avg = sum / from as f32;
                for _ in 0..to {
                    out.push(avg);
                }
            }
        }
    }
}

/// Fade out to silence before returning (returns immediately if not playing or
/// fade is disabled). Keeps filling the ring buffer while waiting so long fades
/// never underrun.
pub(crate) fn fade_out(
    shared: &Arc<Shared>,
    loaded: &mut Option<Loaded>,
    target: usize,
    dev_channels: usize,
) {
    let ms = shared.fade_ms.load(Ordering::Relaxed);
    if ms == 0 || !shared.playing.load(Ordering::Relaxed) {
        return;
    }
    shared.fade_target.store(0f32.to_bits(), Ordering::Relaxed);
    let deadline = std::time::Instant::now() + Duration::from_millis(ms as u64 + 150);
    while std::time::Instant::now() < deadline {
        if f32::from_bits(shared.gain.load(Ordering::Relaxed)) <= 0.0 {
            return;
        }
        if let Some(l) = loaded.as_mut() {
            while shared.ring.len() < target {
                if !matches!(fill_ring(l, shared, dev_channels), Ok(false)) {
                    break;
                }
            }
        }
        std::thread::sleep(Duration::from_millis(2));
    }
}

/// Fade curve: smoothstep of linear gain, which sounds smoother than linear.
pub(crate) fn fade_curve(gain: f32) -> f32 {
    gain * gain * (3.0 - 2.0 * gain)
}

/// Per-frame gain step (0 to 1 over `ms` milliseconds).
pub(crate) fn fade_step(ms: u32, rate: u32) -> f32 {
    if ms == 0 {
        1.0
    } else {
        1000.0 / (ms as f32 * rate.max(1) as f32)
    }
}

pub(crate) fn output_callback(
    shared: &Shared,
    eq: &mut crate::eq::Equalizer,
    starved: &mut bool,
    data: &mut [f32],
    channels: usize,
) {
    let volume = f32::from_bits(shared.volume.load(Ordering::Relaxed));
    let rg = f32::from_bits(shared.rg_factor.load(Ordering::Relaxed));
    let playing = shared.playing.load(Ordering::Relaxed);
    let mut taken_samples = 0usize;
    if playing && !data.is_empty() {
        let target = f32::from_bits(shared.fade_target.load(Ordering::Relaxed));
        let step = fade_step(
            shared.fade_ms.load(Ordering::Relaxed),
            shared.dev_rate.load(Ordering::Relaxed),
        );
        let mut gain = f32::from_bits(shared.gain.load(Ordering::Relaxed));
        let ch = channels.max(1);
        // Pop -> EQ -> rg * volume * fade -> clamp to ±1.
        let take = shared.ring.pop(data.len(), |i, sample| data[i] = sample);
        eq.process(&mut data[..take], ch);
        if gain == target {
            // Steady-state fast path: precompute total scale without modulo branches for LLVM auto-vectorization.
            let scale = rg * volume * fade_curve(gain);
            for x in &mut data[..take] {
                *x = (*x * scale).clamp(-1.0, 1.0);
            }
        } else {
            let base = rg * volume;
            let frames_len = (take / ch) * ch;
            for frame in data[..frames_len].chunks_exact_mut(ch) {
                if gain != target {
                    gain = if gain < target {
                        (gain + step).min(target)
                    } else {
                        (gain - step).max(target)
                    };
                }
                let scale = base * fade_curve(gain);
                for x in frame {
                    *x = (*x * scale).clamp(-1.0, 1.0);
                }
            }
            if frames_len < take {
                let scale = base * fade_curve(gain);
                for x in &mut data[frames_len..take] {
                    *x = (*x * scale).clamp(-1.0, 1.0);
                }
            }
        }
        // Underrun edge softening (~2ms): ramp tail down to 0 on underrun and resume
        // head from 0 to avoid hard-zero clicks. Only touches underrun boundaries.
        if take > 0 {
            let edge =
                ((shared.dev_rate.load(Ordering::Relaxed) / 500).max(1) as usize).min(take / ch);
            if *starved {
                for f in 0..edge {
                    let g = fade_curve(f as f32 / edge as f32);
                    for c in 0..ch {
                        data[f * ch + c] *= g;
                    }
                }
            }
            if take < data.len() {
                let last = take / ch;
                for f in 0..edge {
                    let g = fade_curve(1.0 - f as f32 / edge as f32);
                    for c in 0..ch {
                        data[(last - 1 - f) * ch + c] *= g;
                    }
                }
            }
        }
        *starved = take < data.len();
        // Advance fade-out even when the ring buffer is empty so the engine doesn't stall.
        if take == 0 && target < gain {
            gain = (gain - step * (data.len() / ch) as f32).max(target);
        }
        shared.gain.store(gain.to_bits(), Ordering::Relaxed);
        taken_samples = take;
    }
    if taken_samples < data.len() {
        for slot in data[taken_samples..].iter_mut() {
            *slot = 0.0;
        }
    }
    if taken_samples > 0 {
        let frames = (taken_samples / channels.max(1)) as u64;
        shared.played.fetch_add(frames, Ordering::Relaxed);
        shared.listened.fetch_add(frames, Ordering::Relaxed);
    }
}

/// Publish media session state.
pub(crate) fn publish_media(shared: &Arc<Shared>, media: &MediaSession, _force: bool) {
    let snap = shared.snapshot();
    media.publish(&snap);
}
