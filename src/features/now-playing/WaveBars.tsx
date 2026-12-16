import {
  linkedSignal,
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
  const samples = linkedSignal(() => {
    currentPath()
    return fallback
  })
  const grow = createAnimatedValue(1)
  const head = createAnimatedValue(0)

  effect(() => {
    const path = currentPath()
    grow.set(1)
    if (!path) {
      return
    }
    let active = true
    void loadWaveform(path).then((bars) => {
      if (!active || !bars?.length) {
        return
      }
      const animate = !untracked(reduceMotion)
      grow.set(animate ? 0 : 1)
      samples.set(bars)
      if (animate) {
        void grow.timing(1, { duration: 450, easing: Easing.bezier(0.33, 1, 0.68, 1) })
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
