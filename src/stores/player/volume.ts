import { cleanup, signal, effect, untracked, computed } from 'nsh'
import type { Accessor } from 'nsh'
import { Player } from 'zeo-core'

export function createVolume(playbackVolume: Accessor<number>) {
  let pendingTimeout: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(pendingTimeout))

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
  const volume = computed(() => pendingVolume() ?? playbackVolume())

  /** Set volume (0..1). */
  function setVolume(v: number): void {
    const clamped = Math.min(1, Math.max(0, v))
    pendingVolume.set(clamped)
    clearTimeout(pendingTimeout)
    pendingTimeout = setTimeout(() => {
      if (pendingVolume() === clamped) {
        pendingVolume.set(null)
      }
    }, 600)
    Player.setVolume(clamped)
  }

  /** Live write while dragging the volume slider: engine only (immediate output); `setVolume` persists on release. */
  function setVolumeLive(v: number): void {
    Player.setVolumeLive(Math.min(1, Math.max(0, v)))
  }

  /** Volume before muting. */
  let lastVolume = 0.8

  /** Toggle mute (remembers pre-mute volume). */
  function toggleMute(): void {
    const v = untracked(volume)
    if (v > 0) {
      lastVolume = v
      setVolume(0)
    } else {
      setVolume(lastVolume > 0 ? lastVolume : 0.8)
    }
  }

  return { volume, setVolume, setVolumeLive, toggleMute }
}
