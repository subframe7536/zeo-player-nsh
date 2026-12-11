// Playback: native engine state signals, play intent, seek preview, volume, and playback commands
// (formerly playback parts of ui-store install.rs / commands.rs / format.rs).
import { computed, effect, signal, untracked } from 'nsh'
import { Player } from 'zeo-native'

import { nativeSignal } from './native'

/** Cold player state (playing/paused, loading, duration, volume, loop mode, current track). */
export const playback = nativeSignal(Player.snapshot(), () => Player.state())
/** Current playback position in seconds (~10 Hz). */
export const playbackTime = nativeSignal(Player.currentTime(), () => Player.time())
/** Play queue (track IDs). */
export const queue = nativeSignal(Player.queueNow(), () => Player.queue())
/** Current track's large artwork (`data:` URI). */
export const artwork = nativeSignal(Player.artworkNow(), () => Player.artwork())

/** Fine-grained cold playback slices so views/effects only wake when their field changes. */
export const isPlaying = computed(() => playback().playing)
export const loopMode = computed(() => playback().loopMode)
export const trackDuration = computed(() => playback().duration)
export const playbackVolume = computed(() => playback().volume)
export const queueIndex = computed(() => playback().index)
export const currentPath = computed(() => playback().path ?? null)
export const currentTitle = computed(() => playback().title)
export const currentArtist = computed(() => playback().artist)
export const currentAlbum = computed(() => playback().album)

/** Engine round-trip allowance (ms) for intent: normal commands settle much sooner;
 * if unfulfilled (e.g. no playable track), expires back to actual state. */
const INTENT_TTL_MS = 600

/** User play/pause intent: records target state immediately on click so the play
 * button morphs without waiting for engine poll. Second element is the deadline. */
const intent = signal<[boolean, number] | null>(null)

// Discard intent once fulfilled (engine caught up) or expired, falling back to actual state.
effect(() => {
  const playing = isPlaying()
  untracked(() => {
    const i = intent()
    if (i && (i[0] === playing || Date.now() >= i[1])) {
      intent.set(null)
    }
  })
})

/** Playing state the play button should display: user intent takes priority for instant morphing. */
export const shownPlaying = computed(() => {
  const i = intent()
  return i ? i[0] : isPlaying()
})

/** Play / pause: records intent first (instant button morph), then sends command.
 * Rapid clicks toggle the intent so stale engine state won't revert them. */
export function toggle(): void {
  const now = untracked(shownPlaying)
  const deadline = Date.now() + INTENT_TTL_MS
  intent.set([!now, deadline])
  setTimeout(() => {
    const i = intent()
    if (i && i[1] === deadline) {
      intent.set(null)
    }
  }, INTENT_TTL_MS + 20)
  Player.toggle()
}

/** Preview position (seconds) while scrubbing; kept until actual progress catches up. */
export const seekPreview = signal<number | null>(null)

// Clear seek preview once actual progress catches up (eliminates target -> old -> target jump).
effect(() => {
  const pending = seekPreview()
  if (pending === null || pending === undefined) {
    return
  }
  if (Math.abs(playbackTime() - pending) < 0.35) {
    seekPreview.set(null)
  }
})

/** Commit seek from drag / click. */
export function seekTo(seconds: number): void {
  seekPreview.set(seconds)
  Player.seek(seconds)
}

/** Current playback position (preview while scrubbing). */
export const shownTime = computed(() => seekPreview() ?? playbackTime())

/** Current progress fraction (0..1). */
export const progressFraction = computed(() => {
  const duration = trackDuration()
  return duration > 0 ? Math.min(shownTime() / duration, 1) : 0
})

/** Immediate UI feedback when setting volume (yields once engine reports the same value or times out). */
const pendingVolume = signal<number | null>(null)
effect(() => {
  const v = playbackVolume()
  untracked(() => {
    const p = pendingVolume()
    if (p !== null && p !== undefined && Math.abs(p - v) < 1e-6) {
      pendingVolume.set(null)
    }
  })
})

/** Volume for display. */
export const volume = computed(() => pendingVolume() ?? playbackVolume())

/** Set volume (0..1). */
export function setVolume(v: number): void {
  const clamped = Math.min(1, Math.max(0, v))
  pendingVolume.set(clamped)
  setTimeout(() => {
    if (pendingVolume() === clamped) {
      pendingVolume.set(null)
    }
  }, 600)
  Player.setVolume(clamped)
}

/** Live write while dragging the volume slider: engine only (immediate output); `setVolume` persists on release. */
export function setVolumeLive(v: number): void {
  Player.setVolumeLive(Math.min(1, Math.max(0, v)))
}

/** Volume before muting. */
let lastVolume = 0.8

/** Toggle mute (remembers pre-mute volume). */
export function toggleMute(): void {
  const v = untracked(volume)
  if (v > 0) {
    lastVolume = v
    setVolume(0)
  } else {
    setVolume(lastVolume > 0 ? lastVolume : 0.8)
  }
}

/** Play `ids[index]` with `ids` as the queue. */
export function playList(ids: Array<number>, index: number): void {
  Player.play(ids, index)
}

/** Append tracks to the end of the current queue. */
export function queueAdd(ids: Array<number>): void {
  Player.queueAdd(ids)
}

/** Next loop mode of the "cycle loop" action. */
const LOOP_NEXT: Record<string, string> = { list: 'single', single: 'random', random: 'list' }

/** Set an explicit loop mode (tray loop submenu) and save. */
export function setLoopMode(mode: string): void {
  Player.setLoopMode(mode)
}

/** Cycle to the next loop mode (list -> single -> random) and save. */
export function cycleLoopMode(): void {
  setLoopMode(LOOP_NEXT[untracked(loopMode)] ?? 'list')
}
