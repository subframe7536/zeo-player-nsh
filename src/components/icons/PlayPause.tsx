import { Easing, createAnimatedValue, untracked, effect, reduceMotion, Canvas } from 'nsh'

const MORPH_MS = 320

const MORPH_EASE = Easing.bezier(0.25, 1.0, 0.5, 1.0)

type Quad = Array<[number, number]>

// Inset the play vertices to keep its visible bounds with the rounder stroke.
const PLAY_SHAPES: Array<Quad> = [
  [
    [8.25, 6.19],
    [12.87, 9.32],
    [12.87, 14.68],
    [8.25, 17.81],
  ],
  [
    [12.87, 9.32],
    [16.84, 12.0],
    [16.84, 12.0],
    [12.87, 14.68],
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

/** Stroke widths on the 24×24 grid: the corner radius is half the stroke width. */
const PLAY_STROKE = 4.5
const PAUSE_STROKE = 3.5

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
  const stroke = lerp(PLAY_STROKE, PAUSE_STROKE)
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
        cx.lineWidth = stroke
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
