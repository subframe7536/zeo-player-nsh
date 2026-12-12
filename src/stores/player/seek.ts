import { signal, effect, computed } from 'nsh'
import type { Accessor } from 'nsh'
import { Player } from 'zeo-core'

export function createSeek(playbackTime: Accessor<number>, trackDuration: Accessor<number>) {
  /** Preview position (seconds) while scrubbing; kept until actual progress catches up. */
  const seekPreview = signal<number | null>(null)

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
  function seekTo(seconds: number): void {
    seekPreview.set(seconds)
    Player.seek(seconds)
  }

  /** Current playback position (preview while scrubbing). */
  const shownTime = computed(() => seekPreview() ?? playbackTime())

  /** Current progress fraction (0..1). */
  const progressFraction = computed(() => {
    const duration = trackDuration()
    return duration > 0 ? Math.min(shownTime() / duration, 1) : 0
  })

  return { seekPreview, seekTo, shownTime, progressFraction }
}
