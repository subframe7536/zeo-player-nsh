//! 10-band graphic equalizer: RBJ Audio EQ Cookbook peaking biquads running
//! in real time inside the cpal output callback—no allocations, no locks.
//! Filter state (z1/z2 per band per channel) lives in the callback closure;
//! parameters arrive via `Shared` generation + `Mutex`, and coefficients are
//! recomputed on stream rebuild (device switch) for the new sample rate.

// EQ config types and band constants live in zeo-types; re-exported here for `engine::eq::BANDS`, etc.
pub use zeo_types::audio::{BANDS, EqConfig, MAX_DB, PRESETS};
const Q: f32 = 1.41;
/// Max supported channels (channels beyond this bypass EQ untouched).
pub const MAX_CHANNELS: usize = 8;

/// Passthrough coefficients (b0=1, others 0): disabling a band ramps smoothly
/// to identity before setting `on=false`, avoiding coefficient jumps on toggles/drags.
const IDENTITY: [f32; 5] = [1.0, 0.0, 0.0, 0.0, 0.0];

/// Coefficient ramp duration divisor (~5ms): long enough to mask clicks, short enough to feel responsive.
const RAMP_DIVISOR: u32 = 200;

/// RBJ cookbook peaking EQ; returns coefficients normalized by a0 `(b0, b1, b2, a1, a2)`.
fn peaking(f0: f32, rate: f32, db: f32) -> [f32; 5] {
    let a = 10f32.powf(db / 40.0);
    let w0 = 2.0 * std::f32::consts::PI * f0 / rate;
    let alpha = w0.sin() / (2.0 * Q);
    let cos = w0.cos();
    let a0 = 1.0 + alpha / a;
    [
        (1.0 + alpha * a) / a0,
        -2.0 * cos / a0,
        (1.0 - alpha * a) / a0,
        -2.0 * cos / a0,
        (1.0 - alpha / a) / a0,
    ]
}

/// Peak magnitude response (dB) of the cascaded biquads at `rate`: sampled at
/// band centers, geometric midpoints, and band edges. Preamp backs off by this
/// amount so EQ boosts don't push loud passages into ±1 hard clipping.
fn combined_headroom_db(tgts: &[[f32; 5]; 10], rate: f32) -> f32 {
    // Fixed 21 sample points (20Hz + 10 centers + 9 geometric midpoints + 20kHz);
    // stack array avoids heap allocation on the real-time audio callback.
    let nyq = 0.45 * rate;
    let mut freqs = [0.0f32; 21];
    let mut idx = 0;
    freqs[idx] = 20.0f32.min(nyq);
    idx += 1;
    for (i, &f0) in BANDS.iter().enumerate() {
        freqs[idx] = f0.min(nyq);
        idx += 1;
        if let Some(&next) = BANDS.get(i + 1) {
            freqs[idx] = (f0 * next).sqrt().min(nyq);
            idx += 1;
        }
    }
    freqs[idx] = 20_000.0f32.min(nyq);
    let mut max_db = 0.0_f64;
    for f in freqs {
        let w = f64::from(2.0 * std::f32::consts::PI * f / rate);
        let (c1, c2) = (w.cos(), (2.0 * w).cos());
        let mut mag2 = 1.0_f64;
        for c in tgts {
            if *c == IDENTITY {
                continue;
            }
            let (b0, b1, b2, a1, a2) = (
                f64::from(c[0]),
                f64::from(c[1]),
                f64::from(c[2]),
                f64::from(c[3]),
                f64::from(c[4]),
            );
            let num =
                b0 * b0 + b1 * b1 + b2 * b2 + 2.0 * (b0 * b1 + b1 * b2) * c1 + 2.0 * b0 * b2 * c2;
            let den = 1.0 + a1 * a1 + a2 * a2 + 2.0 * (a1 + a1 * a2) * c1 + 2.0 * a2 * c2;
            mag2 *= num / den.max(1e-12);
        }
        max_db = max_db.max(10.0 * mag2.log10());
    }
    (max_db.max(0.0)) as f32
}

/// Per-band coefficients and per-channel state (Transposed Direct Form II).
/// Coefficients ramp toward `tgt` per frame (`Equalizer::ramp_left`); filter
/// state z1/z2 is preserved across reconfigurations (much smaller transient than
/// zeroing state + jumping coefficients).
#[derive(Clone, Copy)]
struct Band {
    /// Whether this band participates in processing (stays true while ramping to identity).
    on: bool,
    /// Current coefficients `(b0, b1, b2, a1, a2)` normalized by a0; always `IDENTITY` when `on=false`.
    coef: [f32; 5],
    tgt: [f32; 5],
    step: [f32; 5],
    z1: [f32; MAX_CHANNELS],
    z2: [f32; MAX_CHANNELS],
}

impl Band {
    fn off() -> Band {
        Band {
            on: false,
            coef: IDENTITY,
            tgt: IDENTITY,
            step: [0.0; 5],
            z1: [0.0; MAX_CHANNELS],
            z2: [0.0; MAX_CHANNELS],
        }
    }
}

/// Callback-side EQ instance: created per output stream, configured for its sample rate.
pub struct Equalizer {
    /// Linear preamp gain (ramps per frame toward `preamp_tgt`).
    preamp: f32,
    preamp_tgt: f32,
    preamp_step: f32,
    bands: [Band; 10],
    /// Remaining ramp frames (0 = coefficients have reached target).
    ramp_left: u32,
    /// Return to bypass after ramp finishes (transitioning to off / flat).
    deactivating: bool,
    /// `false` = full bypass (flat or disabled, and transition finished).
    active: bool,
}

impl Equalizer {
    /// Unconfigured bypass state (used before the first callback reads config).
    pub fn new() -> Equalizer {
        Equalizer {
            preamp: 1.0,
            preamp_tgt: 1.0,
            preamp_step: 0.0,
            bands: [Band::off(); 10],
            ramp_left: 0,
            deactivating: false,
            active: false,
        }
    }

    /// Compute target coefficients for `rate`: bands with 0 dB or f0 >= 0.45*rate
    /// target identity. When active, ramps toward new targets (preserving filter
    /// state); when inactive and flat, stays bypassed.
    pub fn configure(&mut self, cfg: &EqConfig, rate: u32) {
        if !self.active && cfg.is_flat() {
            return;
        }
        let rate_f = rate as f32;
        let enabled = cfg.enabled;
        let mut tgts = [IDENTITY; 10];
        if enabled {
            for (tgt, (&f0, &db)) in tgts.iter_mut().zip(BANDS.iter().zip(cfg.bands.iter())) {
                if db != 0.0 && f0 < 0.45 * rate_f {
                    *tgt = peaking(f0, rate_f, db.clamp(-MAX_DB, MAX_DB));
                }
            }
        }
        // Deduct combined peak response from preamp: net EQ boost never exceeds the
        // user's preamp setting, preventing clipping.
        let headroom = if enabled {
            combined_headroom_db(&tgts, rate_f)
        } else {
            0.0
        };
        let preamp_tgt = if enabled {
            10f32.powf((cfg.preamp_db.clamp(-MAX_DB, MAX_DB) - headroom) / 20.0)
        } else {
            1.0
        };
        // Bypass -> active uses the same ~5ms ramp from identity so non-zero
        // coefficients with zeroed state don't produce a (b0-1)*x step on sample 0.
        self.active = true;
        // Already active: ramp all bands toward targets (including bands turning off -> identity).
        let ramp = (rate / RAMP_DIVISOR).max(64);
        self.ramp_left = ramp;
        self.deactivating = cfg.is_flat();
        self.preamp_tgt = preamp_tgt;
        self.preamp_step = (preamp_tgt - self.preamp) / ramp as f32;
        for (band, &t) in self.bands.iter_mut().zip(tgts.iter()) {
            if !band.on && t == IDENTITY {
                continue;
            }
            band.on = true;
            band.tgt = t;
            for k in 0..5 {
                band.step[k] = (t[k] - band.coef[k]) / ramp as f32;
            }
        }
    }

    /// Advance ramp by one frame; snap to target at end, clear `on` for identity
    /// bands, and enter bypass if `deactivating`.
    fn advance(&mut self) {
        self.ramp_left -= 1;
        if self.ramp_left > 0 {
            self.preamp += self.preamp_step;
            for band in self.bands.iter_mut() {
                if band.on {
                    for k in 0..5 {
                        band.coef[k] += band.step[k];
                    }
                }
            }
            return;
        }
        self.preamp = self.preamp_tgt;
        for band in self.bands.iter_mut() {
            band.coef = band.tgt;
            if band.on && band.coef == IDENTITY {
                band.on = false;
            }
        }
        if self.deactivating {
            self.deactivating = false;
            self.active = false;
        }
    }

    /// Process interleaved samples in place (returns immediately when bypassed;
    /// channels >= `MAX_CHANNELS` are left untouched).
    pub fn process(&mut self, data: &mut [f32], channels: usize) {
        if !self.active || channels == 0 {
            return;
        }
        let nch = channels.min(MAX_CHANNELS);
        let frames = data.len() / channels;
        if self.ramp_left == 0 {
            // Steady-state fast path: outer loop by band, inner loop by block, keeping
            // coefficients and z1/z2 in registers and skipping per-sample `band.on`.
            let preamp = self.preamp;
            if preamp != 1.0 {
                if nch == channels {
                    for s in data[..frames * channels].iter_mut() {
                        *s *= preamp;
                    }
                } else {
                    for frame in data[..frames * channels].chunks_exact_mut(channels) {
                        for s in &mut frame[..nch] {
                            *s *= preamp;
                        }
                    }
                }
            }
            for band in self.bands.iter_mut() {
                if !band.on {
                    continue;
                }
                let [b0, b1, b2, a1, a2] = band.coef;
                if channels == 2 && nch == 2 {
                    let (mut z1_l, mut z2_l) = (band.z1[0], band.z2[0]);
                    let (mut z1_r, mut z2_r) = (band.z1[1], band.z2[1]);
                    for frame in data[..frames * 2].chunks_exact_mut(2) {
                        let xl = frame[0];
                        let yl = b0 * xl + z1_l;
                        z1_l = b1 * xl - a1 * yl + z2_l;
                        z2_l = b2 * xl - a2 * yl;
                        frame[0] = if yl.abs() < 1e-15 { 0.0 } else { yl };

                        let xr = frame[1];
                        let yr = b0 * xr + z1_r;
                        z1_r = b1 * xr - a1 * yr + z2_r;
                        z2_r = b2 * xr - a2 * yr;
                        frame[1] = if yr.abs() < 1e-15 { 0.0 } else { yr };
                    }
                    band.z1[0] = z1_l;
                    band.z2[0] = z2_l;
                    band.z1[1] = z1_r;
                    band.z2[1] = z2_r;
                } else {
                    for ch in 0..nch {
                        let (mut z1, mut z2) = (band.z1[ch], band.z2[ch]);
                        for frame in data[..frames * channels].chunks_exact_mut(channels) {
                            let x = frame[ch];
                            let y = b0 * x + z1;
                            z1 = b1 * x - a1 * y + z2;
                            z2 = b2 * x - a2 * y;
                            frame[ch] = if y.abs() < 1e-15 { 0.0 } else { y };
                        }
                        band.z1[ch] = z1;
                        band.z2[ch] = z2;
                    }
                }
            }
            return;
        }
        for f in 0..frames {
            if self.ramp_left > 0 {
                self.advance();
            }
            let base = f * channels;
            let preamp = self.preamp;
            for ch in 0..nch {
                let mut x = data[base + ch] * preamp;
                for band in self.bands.iter_mut() {
                    if !band.on {
                        continue;
                    }
                    let c = &band.coef;
                    let y = c[0] * x + band.z1[ch];
                    band.z1[ch] = c[1] * x - c[3] * y + band.z2[ch];
                    band.z2[ch] = c[2] * x - c[4] * y;
                    x = if y.abs() < 1e-15 { 0.0 } else { y };
                }
                data[base + ch] = x;
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cfg(enabled: bool, preamp: f32, bands: [f32; 10]) -> EqConfig {
        EqConfig {
            enabled,
            preamp_db: preamp,
            bands,
        }
    }

    /// Interleaved sine wave (in-phase across channels).
    fn sine(freq: f32, rate: u32, secs: f32, channels: usize) -> Vec<f32> {
        let frames = (rate as f32 * secs) as usize;
        let mut data = Vec::with_capacity(frames * channels);
        for f in 0..frames {
            let v = (f as f32 * freq * std::f32::consts::TAU / rate as f32).sin() * 0.25;
            for _ in 0..channels {
                data.push(v);
            }
        }
        data
    }

    /// RMS after discarding the first `skip_frames` (filter transient).
    fn rms(data: &[f32], channels: usize, skip_frames: usize) -> f32 {
        let tail = &data[skip_frames * channels..];
        (tail.iter().map(|x| x * x).sum::<f32>() / tail.len().max(1) as f32).sqrt()
    }

    /// All-zero config = passthrough: output equals input sample-for-sample.
    #[test]
    fn eq_flat_is_identity() {
        let input = sine(1000.0, 48_000, 0.1, 2);
        let mut data = input.clone();
        let mut eq = Equalizer::new();
        eq.configure(&cfg(true, 0.0, [0.0; 10]), 48_000);
        eq.process(&mut data, 2);
        assert_eq!(data, input);
        // Disabled config also passes through.
        let mut eq = Equalizer::new();
        eq.configure(&cfg(false, 6.0, [3.0; 10]), 48_000);
        eq.process(&mut data, 2);
        assert_eq!(data, input);
    }

    /// Only 1 kHz band +6 dB: relative gain 1 kHz vs 100 Hz ≈ ×1.995.
    /// Headroom backs off absolute level, so verify by relative ratio and assert
    /// absolute level does not exceed input (no clipping).
    #[test]
    fn eq_boost_at_center_frequency() {
        let mut bands = [0.0; 10];
        bands[5] = 6.0; // 1 kHz
        let rate = 48_000;
        let skip = (rate as f32 * 0.2) as usize;
        let run = |freq: f32| {
            let input = sine(freq, rate, 2.0, 2);
            let mut data = input.clone();
            let mut eq = Equalizer::new();
            eq.configure(&cfg(true, 0.0, bands), rate);
            eq.process(&mut data, 2);
            rms(&data, 2, skip) / rms(&input, 2, skip)
        };
        let at_1k = run(1000.0);
        let at_100 = run(100.0);
        let ratio = at_1k / at_100;
        assert!(
            (ratio - 1.995).abs() / 1.995 < 0.05,
            "1k/100Hz relative gain {ratio} (expected ~1.995)"
        );
        assert!(
            at_1k <= 1.05 && at_100 <= 1.05,
            "absolute level should be held down by headroom: 1k {at_1k} / 100 {at_100}"
        );
    }

    /// 1 kHz band -6 dB: RMS ≈ ×0.501.
    #[test]
    fn eq_cut_reduces_level() {
        let mut bands = [0.0; 10];
        bands[5] = -6.0;
        let rate = 48_000;
        let input = sine(1000.0, rate, 2.0, 2);
        let mut data = input.clone();
        let mut eq = Equalizer::new();
        eq.configure(&cfg(true, 0.0, bands), rate);
        eq.process(&mut data, 2);
        let skip = (rate as f32 * 0.2) as usize;
        let ratio = rms(&data, 2, skip) / rms(&input, 2, skip);
        assert!(
            (ratio - 0.501).abs() / 0.501 < 0.03,
            "RMS ratio {ratio} (expected ~0.501)"
        );
    }

    /// 32 kHz sample rate: 16 kHz band (>=0.45*rate) is skipped; white noise
    /// produces no NaN / Inf / clipping output.
    #[test]
    fn eq_skips_bands_near_nyquist() {
        let mut bands = [0.0; 10];
        bands[9] = 12.0; // 16 kHz
        let rate = 32_000;
        // Simple deterministic noise (LCG).
        let mut seed = 0x1234_5678u32;
        let mut data: Vec<f32> = (0..rate as usize * 2)
            .map(|_| {
                seed = seed.wrapping_mul(1_664_525).wrapping_add(1_013_904_223);
                (seed >> 8) as f32 / (1 << 24) as f32 - 0.5
            })
            .collect();
        let mut eq = Equalizer::new();
        eq.configure(&cfg(true, 0.0, bands), rate);
        eq.process(&mut data, 2);
        let peak = data.iter().fold(0.0f32, |m, x| m.max(x.abs()));
        assert!(peak.is_finite() && peak < 4.0, "peak {peak}");
        assert!(data.iter().all(|x| x.is_finite()));
    }

    /// Flat bands with preamp -6 dB: output ≈ input × 0.501.
    #[test]
    fn eq_preamp_scales() {
        let input = sine(1000.0, 48_000, 0.1, 2);
        let mut data = input.clone();
        let mut eq = Equalizer::new();
        eq.configure(&cfg(true, -6.0, [0.0; 10]), 48_000);
        eq.process(&mut data, 2);
        let want = 10f32.powf(-6.0 / 20.0);
        // Skip first ~10ms (preamp also ramps before reaching target).
        for (i, (got, src)) in data.iter().zip(input.iter()).enumerate().skip(960) {
            assert!(
                (got - src * want).abs() < 1e-6,
                "sample {i}: {got} != {} * {want}",
                src
            );
        }
    }

    /// Channel independence: left sine, right 0 -> right output remains 0.
    #[test]
    fn eq_channels_are_independent() {
        let rate = 48_000;
        let frames = rate as usize / 10;
        let mut data = vec![0.0f32; frames * 2];
        for f in 0..frames {
            data[f * 2] = (f as f32 * 1000.0 * std::f32::consts::TAU / rate as f32).sin() * 0.25;
        }
        let mut bands = [0.0; 10];
        bands[0] = 6.0;
        bands[5] = 6.0;
        let mut eq = Equalizer::new();
        eq.configure(&cfg(true, 3.0, bands), rate);
        eq.process(&mut data, 2);
        assert!(
            data.iter().skip(1).step_by(2).all(|x| *x == 0.0),
            "right channel should remain 0"
        );
        assert!(
            data.iter().step_by(2).skip(960).any(|x| x.abs() > 0.3),
            "left channel should have +6dB boost"
        );
    }

    /// Reconfiguring preserves filter state and ramps coefficients: boosting 31 Hz
    /// to +12 dB mid-1 kHz sine produces no click-level sample jump.
    #[test]
    fn eq_reconfigure_does_not_click() {
        let rate = 48_000;
        let input = sine(1000.0, rate, 0.2, 2);
        let mut data = input;
        let mut eq = Equalizer::new();
        let mut bands = [0.0; 10];
        bands[5] = 6.0;
        eq.configure(&cfg(true, 0.0, bands), rate);
        let half = data.len() / 4 * 2;
        eq.process(&mut data[..half], 2);
        bands[0] = 12.0;
        eq.configure(&cfg(true, 0.0, bands), rate);
        eq.process(&mut data[half..], 2);
        // Normal adjacent-sample delta for 0.25-amp 1 kHz sine is ~0.033; allow 6x margin.
        let max_step = data
            .windows(2)
            .fold(0.0f32, |m, w| m.max((w[1] - w[0]).abs()));
        assert!(max_step < 0.2, "sample jump after reconfigure: {max_step}");
    }

    /// Disabling EQ ramps to identity then bypasses: output matches input
    /// sample-for-sample (residual state decays to zero within two frames).
    #[test]
    fn eq_disable_returns_to_bypass() {
        let rate = 48_000;
        let input = sine(500.0, rate, 0.2, 2);
        let mut data = input.clone();
        let mut eq = Equalizer::new();
        let mut bands = [0.0; 10];
        bands[2] = 8.0;
        eq.configure(&cfg(true, 0.0, bands), rate);
        eq.process(&mut data[..960], 2); // 10ms: activation ramp completes
        eq.configure(&cfg(false, 0.0, bands), rate);
        eq.process(&mut data[960..], 2);
        assert_eq!(
            &data[4800..],
            &input[4800..],
            "should pass through after disabling EQ"
        );
    }

    /// Max boost doesn't clip: +12 dB band on near-full-scale 31 Hz sine stays
    /// <= input peak (headroom preamp keeps net boost within 0 dB).
    #[test]
    fn eq_headroom_prevents_clip() {
        let rate = 48_000;
        let input = sine(31.0, rate, 1.0, 2);
        let in_peak = input.iter().fold(0.0f32, |m, x| m.max(x.abs()));
        let mut data = input;
        let mut eq = Equalizer::new();
        let mut bands = [0.0; 10];
        bands[0] = 12.0;
        eq.configure(&cfg(true, 0.0, bands), rate);
        eq.process(&mut data, 2);
        let out_peak = data[4800 * 2..].iter().fold(0.0f32, |m, x| m.max(x.abs()));
        assert!(
            out_peak <= in_peak * 1.05,
            "output peak {out_peak} should be <= input {in_peak}"
        );
    }
}
