// Current track details (formerly current-track part of ui-store install.rs):
// metadata (tag rows, audio info), lyrics presence/timing, per-track lyrics offset,
// and lookahead preloading.

import { signal, linkedSignal, effect, untracked, computed } from 'nsh'
import { Meta, Library } from 'zeo-core'
import type { MetaInfoJs, LyricsJs } from 'zeo-core'

import { useVisibleLayoutContext } from '../../hooks/useVisibleLayoutContext'
import type { PlayerStore } from '../../stores/player'
import type { SettingsStore } from '../../stores/settings'

/** Waveform fallback used while samples load or if they cannot be decoded. */
export const waveformFloor = () => Meta.waveformFloor()

export const waveformBarCount = () => Meta.waveformBars()

export const loadWaveform = (path: string) => Meta.waveform(path)

export function createNowPlaying(
  { currentPath, queue, queueIndex }: Pick<PlayerStore, 'currentPath' | 'queue' | 'queueIndex'>,
  { config, waveformProgress }: Pick<SettingsStore, 'config' | 'waveformProgress'>,
) {
  /** Metadata of the current track (`null` while loading or unreadable). */
  const currentMeta = linkedSignal<MetaInfoJs | null>(() => {
    currentPath()
    return null
  })
  /** Lyrics of the current track (`null` while loading). */
  const currentLyrics = linkedSignal<LyricsJs | null>(() => {
    currentPath()
    return null
  })
  /** Per-track manual lyrics offset in ms (positive = earlier). */
  const lyricsOffset = linkedSignal(() => {
    currentPath()
    return 0
  })

  effect(() => {
    const p = currentPath()
    if (p === null || p === undefined) {
      return
    }
    let active = true
    const still = () => active && untracked(currentPath) === p
    void Meta.info(p).then((m) => still() && currentMeta.set(m))
    void Meta.lyrics(p).then((lyrics) => still() && currentLyrics.set(lyrics))
    void Meta.lyricsOffset(p).then((v) => still() && lyricsOffset.set(v))
    return () => {
      active = false
    }
  })

  const globalLyricsOffset = computed(() => config().global_lyrics_offset_ms)

  /** Effective lyrics offset (per-track + global). */
  const effectiveLyricsOffset = computed(() => lyricsOffset() + globalLyricsOffset())

  /** Set the current track's lyrics offset to `ms` (clamped to +-30000) and persist; no-op if nothing is playing. */
  function setLyricsOffset(ms: number): void {
    const p = untracked(currentPath)
    if (p === null || p === undefined) {
      return
    }
    lyricsOffset.set(Meta.setLyricsOffset(p, ms))
  }

  /** Adjust lyrics offset by `delta` ms (or reset to 0 if `null`). */
  function nudgeLyricsOffset(delta: number | null): void {
    setLyricsOffset(delta === null || delta === undefined ? 0 : untracked(lyricsOffset) + delta)
  }

  /** Increments each time full-screen player opens: scrolls existing lyrics back to the active line. */
  const reveal = signal(0)

  /** Full-screen player has completely covered the window (fade-in done): underlying shell stops painting. */
  const fullCovered = signal(false)

  // Lookahead preload: extract original covers, parse lyrics, and compute waveforms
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

  return {
    currentMeta,
    currentLyrics,
    lyricsOffset,
    effectiveLyricsOffset,
    setLyricsOffset,
    nudgeLyricsOffset,
    reveal,
    fullCovered,
  }
}

export type NowPlaying = ReturnType<typeof createNowPlaying>

export function useNowPlaying(): NowPlaying {
  return useVisibleLayoutContext().nowPlaying
}
