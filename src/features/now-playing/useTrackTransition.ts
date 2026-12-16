// Full-screen player (formerly ui-now-playing): blurred cover backdrop with dark overlay; centered left column
// (cover, title + "More", artist/album, tags, thin waveform seekbar & audio info, outline controls, volume);
// centered lyrics on the right. Hides lyrics area when none exist and centers the left column.

import {
  createAnimatedValue,
  computed,
  linkedSignal,
  untracked,
  effect,
  reduceMotion,
  Easing,
} from 'nsh'

import { useApp } from '../../hooks/useApp'

/** Slide distance on track change. */
const SLIDE = 36

export type Animated = ReturnType<typeof createAnimatedValue>

/** Track switch transition: content fades and slides in from switch direction; blurred backdrop cross-fades
 * more slowly once the new cover is ready (new image fades in on top while old image stays underneath). */
export function useSwap() {
  const { artwork, playback, currentPath, queueIndex } = useApp().player
  const content = createAnimatedValue(1)
  const shift = createAnimatedValue(0)
  const lyricsShift = createAnimatedValue(0)
  const backdrop = createAnimatedValue(1)
  const underAlpha = createAnimatedValue(1)
  let lastTop = untracked(artwork) ?? null
  const top = computed<string | null>(() => {
    const p = playback()
    const ready = p.coversReady || (p.error !== null && p.error !== undefined)
    const next = artwork() ?? null
    if (ready) {
      lastTop = next
    }
    return lastTop
  })
  let prevTop = untracked(top)
  const under = linkedSignal<string | null>(() => {
    const next = top()
    const prev = prevTop
    prevTop = next
    return untracked(reduceMotion) ? null : prev
  })
  let initialized = false
  let gen = 0
  effect(() => {
    const next = top()
    if (!initialized) {
      initialized = true
      return
    }
    const my = ++gen
    if (untracked(reduceMotion)) {
      underAlpha.set(0)
      backdrop.set(1)
      return
    }
    if (next !== null && next !== undefined) {
      underAlpha.set(1)
      backdrop.set(0)
      void backdrop.timing(1, { duration: 700, easing: 'easeOut' })
    } else {
      void underAlpha.timing(0, { duration: 700, easing: 'easeOut' })
    }
    setTimeout(() => {
      if (gen === my) {
        under.set(null)
        underAlpha.set(0)
      }
    }, 750)
  })
  let previous: [string | null, number] | null = null
  effect(() => {
    const now: [string | null, number] = [currentPath(), queueIndex()]
    untracked(() => {
      const before = previous
      previous = now
      // Skip animation when opening full-screen; animate only when the track actually changes.
      if (
        before === null ||
        before === undefined ||
        before[0] === now[0] ||
        now[0] === null ||
        now[0] === undefined ||
        reduceMotion()
      ) {
        return
      }
      const dir = now[1] < before[1] ? -1 : 1
      const ease = Easing.bezier(0.22, 1.0, 0.36, 1.0)
      content.set(0)
      shift.set(dir * SLIDE)
      lyricsShift.set(dir * SLIDE * 0.6)
      void content.timing(1, { duration: 320, easing: 'easeOut' })
      void shift.timing(0, { duration: 420, easing: ease })
      void lyricsShift.timing(0, { duration: 480, easing: ease })
    })
  })
  return { content, shift, lyricsShift, backdrop, underAlpha, top, under }
}
