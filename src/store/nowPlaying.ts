// Current track details (formerly current-track part of ui-store install.rs):
// metadata (tag rows, audio info), lyrics presence/timing, per-track lyrics offset,
// and lookahead preloading.
import { computed, effect, signal, untracked } from 'nsh'
import { Library, Meta } from 'zeo-native'
import type { MetaInfoJs } from 'zeo-native'

import { currentPath, queue, queueIndex } from './engine'
import { config, waveformProgress } from './library'

/** Metadata of the current track (`null` while loading or unreadable). */
export const currentMeta = signal<MetaInfoJs | null>(null)
/** Lyrics summary of the current track (`null` while loading). */
export const currentLyrics = signal<{ lines: number; timed: boolean } | null>(null)
/** Per-track manual lyrics offset in ms (positive = earlier). */
export const lyricsOffset = signal(0)

effect(() => {
  const p = currentPath()
  untracked(() => {
    currentMeta.set(null)
    currentLyrics.set(null)
    lyricsOffset.set(0)
  })
  if (p === null || p === undefined) {
    return
  }
  const still = () => untracked(currentPath) === p
  void Meta.info(p).then((m) => still() && currentMeta.set(m))
  void Meta.lyrics(p).then(
    (l) => still() && currentLyrics.set({ lines: l.lines.length, timed: l.timed }),
  )
  void Meta.lyricsOffset(p).then((v) => still() && lyricsOffset.set(v))
})

const globalLyricsOffset = computed(() => config().global_lyrics_offset_ms)

/** Effective lyrics offset (per-track + global). */
export const effectiveLyricsOffset = computed(() => lyricsOffset() + globalLyricsOffset())

/** Set the current track's lyrics offset to `ms` (clamped to +-30000) and persist; no-op if nothing is playing. */
export function setLyricsOffset(ms: number): void {
  const p = untracked(currentPath)
  if (p === null || p === undefined) {
    return
  }
  lyricsOffset.set(Meta.setLyricsOffset(p, ms))
}

/** Adjust lyrics offset by `delta` ms (or reset to 0 if `null`). */
export function nudgeLyricsOffset(delta: number | null): void {
  setLyricsOffset(delta === null || delta === undefined ? 0 : untracked(lyricsOffset) + delta)
}

/** Increments each time full-screen player opens: scrolls existing lyrics back to the active line. */
export const reveal = signal(0)

/** Full-screen player has completely covered the window (fade-in done): underlying shell stops painting. */
export const fullCoveredTs = signal(false)

// Lookahead preload: pre-generate cover sizes, parse lyrics, and compute waveforms
// for the next 3 tracks in the queue. Re-runs on track/queue change; duplicates deduped in caches.
effect(() => {
  currentPath()
  const q = queue()
  const index = queueIndex()
  const wave = waveformProgress()
  if (index < 0) {
    return
  }
  const next = q.slice(index + 1, index + 4)
  if (next.length > 0) {
    Meta.preload(Library.pathsOf(next), wave)
  }
})
