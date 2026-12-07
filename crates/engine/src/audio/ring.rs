use super::*;

/// Lock-free sample ring buffer from decode thread -> output callback: single
/// producer (engine thread), single consumer (cpal callback).
///
/// Previously used `Mutex<VecDeque>`: under CPU load, the engine thread could be
/// preempted while holding the lock, stalling the real-time callback and causing
/// dropouts. Now both sides only touch atomics: `write`/`read` are cumulative
/// sample counts, and samples before `discard` are invalid (set to current `write`
/// by engine on seek/track change, skipped by callback on next pop).
#[repr(align(64))]
struct CachePadded<T>(T);

pub struct Ring {
    pub(crate) slots: OnceLock<Box<[AtomicU32]>>,
    write: CachePadded<AtomicU64>,
    read: CachePadded<AtomicU64>,
    discard: CachePadded<AtomicU64>,
}

impl Ring {
    pub fn new() -> Ring {
        Ring {
            slots: OnceLock::new(),
            write: CachePadded(AtomicU64::new(0)),
            read: CachePadded(AtomicU64::new(0)),
            discard: CachePadded(AtomicU64::new(0)),
        }
    }

    /// Allocate capacity (samples); only takes effect on the first call.
    pub(crate) fn init(&self, capacity: usize) {
        let _ = self
            .slots
            .set((0..capacity.max(1)).map(|_| AtomicU32::new(0)).collect());
    }

    /// Allocated capacity (samples; 0 if unallocated).
    pub(crate) fn capacity(&self) -> usize {
        self.slots.get().map_or(0, |s| s.len())
    }

    /// Number of samples waiting to be played.
    pub fn len(&self) -> usize {
        let w = self.write.0.load(Ordering::Acquire);
        let r = self
            .read
            .0
            .load(Ordering::Acquire)
            .max(self.discard.0.load(Ordering::Acquire));
        w.saturating_sub(r) as usize
    }

    /// Producer: write as many whole frames as fit, returning samples written
    /// (two contiguous slices avoid per-sample modulo).
    pub(crate) fn push(&self, data: &[f32], channels: usize) -> usize {
        let Some(slots) = self.slots.get() else {
            return 0;
        };
        let cap = slots.len();
        let free = cap.saturating_sub(self.len());
        let n = data.len().min(free);
        let n = n - n % channels.max(1);
        if n == 0 {
            return 0;
        }
        let w = self.write.0.load(Ordering::Relaxed);
        let pos = (w % cap as u64) as usize;
        let first = n.min(cap - pos);
        for (slot, &sample) in slots[pos..pos + first].iter().zip(&data[..first]) {
            slot.store(sample.to_bits(), Ordering::Relaxed);
        }
        if n > first {
            for (slot, &sample) in slots[..n - first].iter().zip(&data[first..n]) {
                slot.store(sample.to_bits(), Ordering::Relaxed);
            }
        }
        self.write.0.store(w + n as u64, Ordering::Release);
        n
    }

    /// Producer: invalidate all unplayed samples.
    pub(crate) fn clear(&self) {
        self.discard
            .0
            .store(self.write.0.load(Ordering::Relaxed), Ordering::Release);
    }

    /// Consumer: pop up to `max` samples into `sink(index, sample)`, returning count popped.
    pub(crate) fn pop(&self, max: usize, mut sink: impl FnMut(usize, f32)) -> usize {
        let Some(slots) = self.slots.get() else {
            return 0;
        };
        let cap = slots.len();
        let w = self.write.0.load(Ordering::Acquire);
        let r = self
            .read
            .0
            .load(Ordering::Relaxed)
            .max(self.discard.0.load(Ordering::Acquire));
        let n = (w.saturating_sub(r) as usize).min(max);
        if n == 0 {
            return 0;
        }
        let pos = (r % cap as u64) as usize;
        let first = n.min(cap - pos);
        for (i, slot) in slots[pos..pos + first].iter().enumerate() {
            sink(i, f32::from_bits(slot.load(Ordering::Relaxed)));
        }
        if n > first {
            for (i, slot) in slots[..n - first].iter().enumerate() {
                sink(first + i, f32::from_bits(slot.load(Ordering::Relaxed)));
            }
        }
        self.read.0.store(r + n as u64, Ordering::Release);
        n
    }
}

impl Default for Ring {
    fn default() -> Ring {
        Ring::new()
    }
}

/// Buffer fill target (samples).
pub(crate) fn ring_target(dev_rate: u32, dev_channels: usize) -> usize {
    dev_rate as usize * RING_TARGET_SECS * dev_channels
}
