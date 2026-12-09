// Morphing between play and pause icons (formerly zeo-icons morph.rs): two quads
// form a triangle when playing and separate into two vertical bars when paused;
// vertices bind to an animated value read by the platform at paint time without
// re-running UI code. Tray icons are static SVG files in resources/tray (same vertices).
import { Canvas, createAnimatedValue, Easing, effect, reduceMotion, untracked } from 'nsh'

const MORPH_MS = 320
const MORPH_EASE = Easing.bezier(0.25, 1.0, 0.5, 1.0)

type Quad = Array<[number, number]>
const PLAY_SHAPES: Array<Quad> = [
  [
    [7.75, 5.69],
    [12.91, 9.09],
    [12.91, 14.91],
    [7.75, 18.31],
  ],
  [
    [12.91, 9.09],
    [17.34, 12.0],
    [17.34, 12.0],
    [12.91, 14.91],
  ],
]
const PAUSE_SHAPES: Array<Quad> = [
  [
    [6.75, 6.75],
    [8.25, 6.75],
    [8.25, 17.25],
    [6.75, 17.25],
  ],
  [
    [15.75, 6.75],
    [17.25, 6.75],
    [17.25, 17.25],
    [15.75, 17.25],
  ],
]
/** Stroke width (in 24x24 grid): corner radius is half of this. */
const MORPH_STROKE = 3.5

export interface PlayPauseProps {
  size: number
  /** Shows pause icon when true. */
  playing: boolean
  /** Icon color. */
  color: string
}

/** Play/pause morphing icon: animates vertices on toggle; snaps immediately when reduce-motion is on. */
export function PlayPause(props: PlayPauseProps) {
  const morph = createAnimatedValue(untracked(() => (props.playing ? 1 : 0)))
  effect(() => {
    const to = props.playing ? 1 : 0
    if (untracked(reduceMotion)) {
      morph.set(to)
    } else {
      void morph.timing(to, { duration: MORPH_MS, easing: MORPH_EASE })
    }
  })
  const lerp = (a: number, b: number) =>
    morph.interpolate({ inputRange: [0, 1], outputRange: [a, b] })
  const points = PLAY_SHAPES.map((shape, s) =>
    shape.map(([px, py], i) => {
      const [qx, qy] = PAUSE_SHAPES[s]![i]!
      return [lerp(px, qx), lerp(py, qy)] as const
    }),
  )
  const scale = props.size / 24
  return (
    <Canvas
      style={{ width: props.size, height: props.size, pointerEvents: 'none' }}
      draw={(cx) => {
        const c = props.color
        cx.scale(scale, scale)
        cx.fillStyle = c
        cx.strokeStyle = c
        cx.lineWidth = MORPH_STROKE
        cx.lineJoin = 'round'
        cx.beginPath()
        for (const quad of points) {
          quad.forEach(([x, y], k) => (k === 0 ? cx.moveTo(x, y) : cx.lineTo(x, y)))
          cx.closePath()
        }
        cx.fill()
        cx.stroke()
      }}
    />
  )
}
