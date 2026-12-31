//! Position-aware channel mapping from a source layout to the output device.
//!
//! The output device only reports a channel count (CPAL exposes no speaker
//! positions), so its layout is inferred with [`ChannelLayout::from_count`]:
//! 1 mono, 2 stereo, 4 quad, 6 5.1, 8 7.1. Other counts have no known layout.
//!
//! Rules (all gains are linear):
//! - Same speakers in the same order: zero-copy passthrough.
//! - Front L/R, centre and LFE go to the same speaker when the device has it.
//!   Without a centre, it feeds L and R at -3 dB. LFE is dropped when the
//!   device has no LFE.
//! - Back/side surrounds go to the same-side surround of the device (back or
//!   side, whichever it has). Several source surrounds that land on one device
//!   channel are averaged. Without surrounds they feed the same-side front at
//!   -3 dB.
//! - Mono sources feed L and R at full gain; mono devices get (L + R) / 2.
//! - Stereo sources only feed the device's front L/R.
//! - If any side has unlabeled positions (`Speaker::Unknown`, e.g. odd channel
//!   counts), channel `i` maps to channel `i` for the first `min(src, dst)`
//!   channels and the rest are dropped or left silent.
//! - When a row would sum above 1.0, the whole matrix is divided by the largest
//!   row sum, so a full-scale in-phase signal never clips.

use zeo_codec::{ChannelLayout, Speaker};

/// -3 dB.
const MINUS_3_DB: f32 = std::f32::consts::FRAC_1_SQRT_2;

/// Precomputed mixing matrix for one source against the device channel count.
pub(crate) struct ChannelMap {
    layout: ChannelLayout,
    dst: usize,
    /// Non-zero `(source channel, gain)` taps of every output channel, in order.
    taps: Vec<(usize, f32)>,
    /// End offset into `taps` of every output channel.
    row_ends: Vec<usize>,
    passthrough: bool,
}

impl ChannelMap {
    pub(crate) fn new(layout: ChannelLayout, dst_channels: usize) -> Self {
        let dst = dst_channels.max(1);
        let dst_layout = ChannelLayout::from_count(dst);
        let matrix = build_matrix(layout.speakers(), dst_layout.speakers());
        let src = layout.len();
        let passthrough = src == dst
            && matrix.iter().enumerate().all(|(r, row)| {
                row.iter()
                    .enumerate()
                    .all(|(c, g)| *g == if r == c { 1.0 } else { 0.0 })
            });
        let mut taps = Vec::new();
        let mut row_ends = Vec::with_capacity(dst);
        for row in &matrix {
            taps.extend(row.iter().copied().enumerate().filter(|(_, g)| *g != 0.0));
            row_ends.push(taps.len());
        }
        Self {
            layout,
            dst,
            taps,
            row_ends,
            passthrough,
        }
    }

    /// Same source, different device channel count.
    pub(crate) fn retarget(&mut self, dst_channels: usize) {
        if self.dst != dst_channels.max(1) {
            *self = Self::new(self.layout.clone(), dst_channels);
        }
    }

    pub(crate) fn src_channels(&self) -> usize {
        self.layout.len().max(1)
    }

    /// Input can be used as-is (same speakers, same order).
    pub(crate) fn is_passthrough(&self) -> bool {
        self.passthrough
    }

    /// Mix interleaved `input` into `out` (cleared first, capacity reused).
    pub(crate) fn apply(&self, input: &[f32], out: &mut Vec<f32>) {
        out.clear();
        let src = self.src_channels();
        out.reserve(input.len() / src * self.dst);
        for frame in input.chunks_exact(src) {
            let mut start = 0;
            for &end in &self.row_ends {
                out.push(
                    self.taps[start..end]
                        .iter()
                        .map(|&(c, g)| frame[c] * g)
                        .sum(),
                );
                start = end;
            }
        }
    }
}

fn is_left_surround(s: Speaker) -> bool {
    matches!(s, Speaker::BackLeft | Speaker::SideLeft)
}

fn is_right_surround(s: Speaker) -> bool {
    matches!(s, Speaker::BackRight | Speaker::SideRight)
}

/// `dst` rows x `src` columns.
fn build_matrix(src: &[Speaker], dst: &[Speaker]) -> Vec<Vec<f32>> {
    let (n, m) = (src.len(), dst.len());
    let mut mat = vec![vec![0.0f32; n]; m];
    let unlabeled = src.iter().chain(dst).any(|s| *s == Speaker::Unknown);
    if src == dst || unlabeled {
        for (i, row) in mat.iter_mut().enumerate().take(n.min(m)) {
            row[i] = 1.0;
        }
        return mat;
    }
    if dst == [Speaker::FrontCenter] {
        let stereo = build_matrix(src, &[Speaker::FrontLeft, Speaker::FrontRight]);
        for (c, g) in mat[0].iter_mut().enumerate() {
            *g = 0.5 * (stereo[0][c] + stereo[1][c]);
        }
        return mat;
    }
    let find = |sp: Speaker| dst.iter().position(|d| *d == sp);
    if src == [Speaker::FrontCenter] {
        for sp in [Speaker::FrontLeft, Speaker::FrontRight] {
            if let Some(r) = find(sp) {
                mat[r][0] = 1.0;
            }
        }
        return mat;
    }
    // Front, centre and LFE.
    for (c, &sp) in src.iter().enumerate() {
        match sp {
            Speaker::FrontLeft | Speaker::FrontRight | Speaker::Lfe => {
                if let Some(r) = find(sp) {
                    mat[r][c] = 1.0;
                }
            }
            Speaker::FrontCenter => {
                if let Some(r) = find(sp) {
                    mat[r][c] = 1.0;
                } else {
                    for side in [Speaker::FrontLeft, Speaker::FrontRight] {
                        if let Some(r) = find(side) {
                            mat[r][c] = MINUS_3_DB;
                        }
                    }
                }
            }
            _ => {}
        }
    }
    // Surrounds, per side.
    type IsSide = fn(Speaker) -> bool;
    let sides: [(IsSide, Speaker); 2] = [
        (is_left_surround, Speaker::FrontLeft),
        (is_right_surround, Speaker::FrontRight),
    ];
    for (is_side, front) in sides {
        let target = |sp: Speaker| find(sp).or_else(|| dst.iter().position(|d| is_side(*d)));
        let routed: Vec<(usize, Option<usize>)> = src
            .iter()
            .enumerate()
            .filter(|(_, s)| is_side(**s))
            .map(|(c, s)| (c, target(*s)))
            .collect();
        for &(c, row) in &routed {
            if let Some(r) = row {
                let shared = routed.iter().filter(|(_, o)| *o == Some(r)).count();
                mat[r][c] = 1.0 / shared as f32;
            } else if let Some(r) = find(front) {
                mat[r][c] = MINUS_3_DB;
            }
        }
    }
    // Back centre goes to both surrounds, or both fronts without surrounds.
    for (c, _) in src
        .iter()
        .enumerate()
        .filter(|(_, s)| **s == Speaker::BackCenter)
    {
        if let Some(r) = find(Speaker::BackCenter) {
            mat[r][c] = 1.0;
            continue;
        }
        let left = dst.iter().position(|d| is_left_surround(*d));
        let right = dst.iter().position(|d| is_right_surround(*d));
        let (l, r) = if left.is_some() && right.is_some() {
            (left, right)
        } else {
            (find(Speaker::FrontLeft), find(Speaker::FrontRight))
        };
        for row in [l, r].into_iter().flatten() {
            mat[row][c] = MINUS_3_DB;
        }
    }
    let peak = mat
        .iter()
        .map(|row| row.iter().map(|g| g.abs()).sum::<f32>())
        .fold(0.0f32, f32::max);
    if peak > 1.0 {
        for g in mat.iter_mut().flatten() {
            *g /= peak;
        }
    }
    mat
}
