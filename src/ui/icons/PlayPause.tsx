// Morphing between play and pause icons (formerly zeo-icons morph.rs): two quads
// form a triangle when playing and separate into two vertical bars when paused;
// vertices bind to an animated value read by the platform at paint time without
// re-running UI code. Tray bitmaps still use the Rust version (same vertices).
import { Canvas, createAnimatedValue, Easing, effect, reduceMotion, untracked } from "nsh";
import { svgDataUri } from "./Icon";

const MORPH_MS = 320;
const MORPH_EASE = Easing.bezier(0.25, 1.0, 0.5, 1.0);

type Quad = [number, number][];
const PLAY_SHAPES: Quad[] = [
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
];
const PAUSE_SHAPES: Quad[] = [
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
];
/** Stroke width (in 24x24 grid): corner radius is half of this. */
const MORPH_STROKE = 3.5;

/** Static SVG data URI for the tray icon, using the exact same vertices and stroke as `<PlayPause>`. */
export function playPauseSvgUri(pause: boolean, tile: boolean, dy: number, scale: number): string {
  const shapes = pause ? PAUSE_SHAPES : PLAY_SHAPES;
  const d = shapes.map(([a, b, c, e]) => `M${a[0]} ${a[1]}L${b[0]} ${b[1]}L${c[0]} ${c[1]}L${e[0]} ${e[1]}Z`).join("");
  const bg = tile
    ? '<defs><linearGradient id="g" x1="0" y1="0" x2="24" y2="24" gradientUnits="userSpaceOnUse"><stop stop-color="#f0ffd1"/><stop offset=".5" stop-color="#deffe5"/><stop offset="1" stop-color="#dafff6"/></linearGradient></defs><rect width="24" height="24" rx="5.3" fill="url(#g)"/>'
    : "";
  const tx = 12 * (1 - scale);
  const ty = tx + dy;
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24">${bg}<g transform="translate(${tx},${ty}) scale(${scale})"><path d="${d}" fill="#246449" stroke="#246449" stroke-width="${MORPH_STROKE}" stroke-linejoin="round"/></g></svg>`;
  return svgDataUri(svg);
}

export interface PlayPauseProps {
  size: number;
  /** Shows pause icon when true. */
  playing: boolean;
  /** Icon color. */
  color: string;
}

/** Play/pause morphing icon: animates vertices on toggle; snaps immediately when reduce-motion is on. */
export function PlayPause(props: PlayPauseProps) {
  const morph = createAnimatedValue(untracked(() => (props.playing ? 1 : 0)));
  effect(() => {
    const to = props.playing ? 1 : 0;
    if (untracked(reduceMotion)) morph.set(to);
    else void morph.timing(to, { duration: MORPH_MS, easing: MORPH_EASE });
  });
  const lerp = (a: number, b: number) => morph.interpolate({ inputRange: [0, 1], outputRange: [a, b] });
  const points = PLAY_SHAPES.map((shape, s) =>
    shape.map(([px, py], i) => [lerp(px, PAUSE_SHAPES[s][i][0]), lerp(py, PAUSE_SHAPES[s][i][1])] as const),
  );
  const scale = props.size / 24;
  return (
    <Canvas
      style={{ width: props.size, height: props.size, pointerEvents: "none" }}
      draw={(cx) => {
        const c = props.color;
        cx.scale(scale, scale);
        cx.fillStyle = c;
        cx.strokeStyle = c;
        cx.lineWidth = MORPH_STROKE;
        cx.lineJoin = "round";
        cx.beginPath();
        for (const [a, b, c2, d] of points) {
          cx.moveTo(a[0], a[1]);
          cx.lineTo(b[0], b[1]);
          cx.lineTo(c2[0], c2[1]);
          cx.lineTo(d[0], d[1]);
          cx.closePath();
        }
        cx.fill();
        cx.stroke();
      }}
    />
  );
}
