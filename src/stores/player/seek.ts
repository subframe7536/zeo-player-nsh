import { linkedSignal, computed } from 'nsh'
import type { Accessor } from 'nsh'
import { Player } from 'zeo-core'

export function createSeek(playbackTime: Accessor<number>, trackDuration: Accessor<number>) {
  /** Preview position (seconds) while scrubbing; clears once actual progress catches up. */
  let pending: number | null = null
  const preview = linkedSignal<number | null>(() => {
    const t = playbackTime()
    if (pending !== null && Math.abs(t - pending) < 0.35) {
      pending = null
    }
    return pending
  })
  const seekPreview = Object.assign(() => preview(), {
    set(v: number | null) {
      pending = v
      preview.set(v)
    },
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
