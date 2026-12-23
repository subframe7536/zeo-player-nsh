import {
  cleanup,
  createAnimatedValue,
  Easing,
  effect,
  linkedSignal,
  reduceMotion,
  untracked,
  View,
} from 'nsh'
import type { JSX, LayoutAnimationAnimation } from 'nsh'

/** Shared entrance animation: visible fade-in paired with a gentle upward settle.
 * Separate curves keep opacity from snapping full too early under the steep slide bezier. */
export const ENTER_FADE_MS = 280
export const ENTER_SLIDE_MS = 320
export const ENTER_SHIFT = 10
export const ENTER_SLIDE_EASE = Easing.bezier(0.22, 1.0, 0.36, 1.0)

/** Secondary-page drill-in / return timings and easing.
 * Outgoing layer clears quickly (120ms) to avoid ghosted text overlapping incoming content. */
const DRILL_IN_MS = 240
const DRILL_OUT_MS = 120
const GRID_OUT_MS = 120
const GRID_IN_MS = 220
const DRILL_SHIFT = 10
const DRILL_IN_EASE = Easing.bezier(0.22, 1.0, 0.36, 1.0)
const DRILL_OUT_EASE = Easing.bezier(0.4, 0.0, 1.0, 1.0)

/** Shared-element cover flight curves (matching PlayerBar / FullPlayer now-playing cover). */
export const SHARED_IN: LayoutAnimationAnimation = {
  type: 'bezier',
  duration: 320,
  bezier: [0.22, 1, 0.36, 1],
}

export const SHARED_OUT: LayoutAnimationAnimation = {
  type: 'bezier',
  duration: 260,
  bezier: [0.22, 1, 0.36, 1],
}

/** Returns `key` for `sharedElement` unless the user prefers reduced motion. */
export function sharedCoverKey(key: string): string | undefined {
  return untracked(reduceMotion) ? undefined : key
}

/** Fades and gently slides its subtree into place when `animate` is true. */
export function PageTransition(props: { animate: boolean; children: JSX.Element }) {
  const opacity = createAnimatedValue(props.animate ? 0 : 1)
  const shift = createAnimatedValue(props.animate ? ENTER_SHIFT : 0)
  if (props.animate) {
    let active = true
    cleanup(() => {
      active = false
    })
    queueMicrotask(() => {
      if (!active) {
        return
      }
      void opacity.timing(1, { duration: ENTER_FADE_MS, easing: 'easeOut' })
      void shift.timing(0, { duration: ENTER_SLIDE_MS, easing: ENTER_SLIDE_EASE })
    })
  }
  return (
    <View
      style={{
        flex: 1,
        minHeight: 0,
        opacity,
        transform: [{ translateY: shift }],
      }}
    >
      {props.children}
    </View>
  )
}

/** Coordinates a persistent grid and an overlaid detail view so `sharedElement` covers
 * pair in the exact same commit both entering and returning, while preserving grid scroll. */
export function createDrillState(selection: () => string | null | undefined) {
  const initial = untracked(selection) ?? null
  let shownKey: string | null = initial
  let shownActiveKey: string | null = initial
  const renderedKey = linkedSignal<string | null>(() => {
    const next = selection() ?? null
    if (next !== null) {
      shownKey = next
      return next
    }
    if (untracked(reduceMotion)) {
      shownKey = null
      return null
    }
    return shownKey
  })
  const activeKey = linkedSignal<string | null>(() => {
    const next = selection() ?? null
    if (next !== null) {
      shownActiveKey = next
      return next
    }
    if (untracked(reduceMotion)) {
      shownActiveKey = null
      return null
    }
    return shownActiveKey
  })
  let isGridHidden = initial !== null
  const gridHidden = linkedSignal<boolean>(() => {
    const next = selection() ?? null
    if (next === null) {
      isGridHidden = false
      return false
    }
    return isGridHidden
  })
  const gridOpacity = createAnimatedValue(initial !== null ? 0 : 1)
  const detailOpacity = createAnimatedValue(initial !== null ? 1 : 0)
  const detailShift = createAnimatedValue(0)
  let active = true
  let initialized = false
  let gen = 0
  cleanup(() => {
    active = false
  })
  effect(() => {
    const next = selection() ?? null
    if (!initialized) {
      initialized = true
      return
    }
    const my = ++gen
    const reduced = untracked(reduceMotion)
    if (next !== null) {
      if (reduced) {
        gridOpacity.set(0)
        detailOpacity.set(1)
        detailShift.set(0)
        queueMicrotask(() => {
          if (active && gen === my && (untracked(selection) ?? null) !== null) {
            isGridHidden = true
            gridHidden.set(true)
          }
        })
        return
      }
      detailOpacity.set(0)
      detailShift.set(DRILL_SHIFT)
      queueMicrotask(() => {
        if (!active || gen !== my) {
          return
        }
        isGridHidden = false
        gridHidden.set(false)
        void gridOpacity.timing(0, { duration: GRID_OUT_MS, easing: 'easeOut' })
        void detailShift.timing(0, { duration: DRILL_IN_MS, easing: DRILL_IN_EASE })
        void detailOpacity.timing(1, { duration: DRILL_IN_MS, easing: 'easeOut' }).then((done) => {
          if (active && done.finished && gen === my && (untracked(selection) ?? null) !== null) {
            isGridHidden = true
            gridHidden.set(true)
          }
        })
      })
    } else {
      if (reduced) {
        gridOpacity.set(1)
        detailOpacity.set(0)
        detailShift.set(0)
        return
      }
      queueMicrotask(() => {
        if (!active || gen !== my) {
          return
        }
        void gridOpacity.timing(1, { duration: GRID_IN_MS, easing: 'easeOut' }).then((done) => {
          if (active && done.finished && gen === my && (untracked(selection) ?? null) === null) {
            shownActiveKey = null
            activeKey.set(null)
          }
        })
        void detailShift.timing(DRILL_SHIFT, { duration: DRILL_OUT_MS, easing: DRILL_OUT_EASE })
        void detailOpacity
          .timing(0, { duration: DRILL_OUT_MS, easing: DRILL_OUT_EASE })
          .then((done) => {
            if (active && done.finished && gen === my && (untracked(selection) ?? null) === null) {
              shownKey = null
              renderedKey.set(null)
            }
          })
      })
    }
  })
  return { renderedKey, activeKey, gridHidden, gridOpacity, detailOpacity, detailShift }
}
