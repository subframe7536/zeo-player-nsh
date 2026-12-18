import {
  signal,
  createAnimatedValue,
  effect,
  untracked,
  reduceMotion,
  Easing,
  Canvas,
} from 'nsh'

import { useApp } from '../../hooks/useApp'

import { waveformFloor, waveformBarCount, loadWaveform } from './useNowPlaying'

const HEIGHT = 26

/** Waveform geometry changes on resize or sample load; progress clips it in native paint. */
export function WaveBars(props: { fraction: number }) {
  const { currentPath } = useApp().player
  const floor = waveformFloor()
  const fallback = new Array<number>(waveformBarCount()).fill(floor)
  const samples = signal(fallback)
  const grow = createAnimatedValue(0)
  const head = createAnimatedValue(0)

  effect(() => {
    const path = currentPath()
    const animate = !untracked(reduceMotion)
    const shrink = animate && untracked(samples) !== fallback
      ? grow.timing(0, { duration: 180, easing: 'easeOut' })
      : grow.set(0)
    let active = true
    // Load in parallel, but keep the previous samples until the bars reach the floor.
    const next = path ? loadWaveform(path).catch(() => null) : null
    void Promise.all([next, shrink]).then(([bars]) => {
      if (!active) {
        return
      }
      if (!bars?.length) {
        samples.set(fallback)
        return
      }
      samples.set(bars)
      if (animate) {
        void grow.timing(1, { duration: 450, easing: Easing.bezier(0.33, 1, 0.68, 1) })
      } else {
        grow.set(1)
      }
    })
    return () => {
      active = false
    }
  })
  effect(() => head.set(Math.max(0, Math.min(1, props.fraction))))

  return (
    <Canvas
      style={{ width: '100%', height: HEIGHT, pointerEvents: 'none' }}
      draw={(cx, { width }) => {
        const bars = samples()
        const step = width / bars.length
        const barWidth = Math.max(1.5, Math.min(3.5, step * 0.45))
        const minHeight = Math.max(barWidth, floor * HEIGHT)
        const lerp = (from: number, to: number) =>
          from === to ? from : grow.interpolate({ inputRange: [0, 1], outputRange: [from, to] })
        const rects = bars.map((amp, index) => {
          const height = Math.max(barWidth, Math.max(0, Math.min(1, amp)) * HEIGHT)
          return {
            x: index * step + (step - barWidth) / 2,
            y: lerp((HEIGHT - minHeight) / 2, (HEIGHT - height) / 2),
            height: lerp(minHeight, height),
          }
        })
        const fill = (color: string) => {
          cx.beginPath()
          for (const rect of rects) {
            cx.roundRect(rect.x, rect.y, barWidth, rect.height, barWidth / 2)
          }
          cx.fillStyle = color
          cx.fill()
        }
        fill('rgba(255, 255, 255, 0.35)')
        cx.save()
        cx.beginPath()
        cx.rect(0, 0, head.interpolate({ inputRange: [0, 1], outputRange: [0, width] }), HEIGHT)
        cx.clip()
        fill('rgba(255, 255, 255, 0.95)')
        cx.restore()
      }}
    />
  )
}
