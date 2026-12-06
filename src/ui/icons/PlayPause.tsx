// 播放 / 暂停图标之间的形变（原 zeo-icons 的 morph.rs）：两块四边形，播放时拼成
// 一个三角形，暂停时各自变成一根竖条；顶点绑定在动画值上，由平台在绘制时读取，
// 形变不重跑界面代码。托盘位图仍用 Rust 版（同一组顶点）。
import { Canvas, createAnimatedValue, Easing, effect, reduceMotion, untracked } from "nsh";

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
/** 描边宽（24 格里）：圆角半径为它的一半。 */
const MORPH_STROKE = 3.5;

export interface PlayPauseProps {
  size: number;
  /** 为真时显示暂停。 */
  playing: boolean;
  /** 颜色。 */
  color: string;
}

/** 播放 / 暂停键的图标：切换时顶点逐个移动过去；「减弱动态效果」时直接切换。 */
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
