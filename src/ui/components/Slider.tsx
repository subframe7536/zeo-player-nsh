// 滑块：nsh/base 的 `Slider`（手势、键盘、无障碍、拖动中本地跟手）套上
// shadcn 外观的三个预设——横向细轨 / 竖向 / EQ 双极推子。
//
// EQ 推子是双极填充（0 dB 居中、向正负两端各长一半）：上游的 range
// 只从起点画到 thumb（两值时是两个 thumb 之间），画不出中心填充，
// 所以 FADER 自己画轨道 / 填充 / thumb，透明 `Slider` 盖在上面接管手势、
// 键盘与无障碍。波形条同理——视觉全由 canvas 画，`Scrub` 盖一个全透明
// `Slider` 作拖动区（比裸 responder 多键盘步进与 Adjustable 语义）。
import { signal, split, View, type JSX, type ViewProps, type ViewStyle } from "nsh";
import { Slider as BaseSlider, type SliderValue } from "nsh/base";

/** thumb 的显示时机：`onHover` 悬停 / 拖动 / 键盘焦点时才显示（细轨滑块）；
 * `always` 常显（推子）。 */
export type Thumb = "onHover" | "always";

/** `Thumb` 的取值（同 Rust 的 `Thumb::OnHover` / `Thumb::Always`）。 */
export const Thumb = { OnHover: "onHover", Always: "always" } as const;

/** `Slider` 的外观件：方向、填充形态与各部位尺寸。 */
export interface SliderStyle {
  /** 竖向（0 在底部）；默认横向（0 在左）。 */
  vertical: boolean;
  /** 填充从中心（0.5）向 thumb 长（双极：正值朝上、负值朝下、0 位
   * 不填色）；默认从起点长。 */
  bipolar: boolean;
  /** thumb 显示时机。 */
  thumb: Thumb;
  /** 轨道粗细（横向是高、竖向是宽）。 */
  track: number;
  /** thumb 直径。 */
  thumbD: number;
  /** 细侧的可点厚度（横向是高、竖向是宽）；`null` 表示两个方向都由
   * 调用方的 `width` / `height` 定（EQ 推子要整块作拖动区）。 */
  hit: number | null;
  /** 上游 `step` 同时管指针吸附与键盘 / 无障碍步进：0 表示指针走任意
   * 位置（thumb 跟手逐点、宽滑条不再按百分比跳格），键盘步进退到上游
   * 的 1% 默认值——本模块的 0..1 滑块键盘步长正好也是 1%，行为不变。
   * 只有语义上真有刻度的（EQ 推子 0.5 dB）才给非零值。 */
  step: number;
}

const HORIZONTAL: SliderStyle = {
  vertical: false,
  bipolar: false,
  thumb: "onHover",
  track: 4,
  thumbD: 12,
  hit: 18,
  step: 0,
};

/** 三个预设（同 Rust 的 `SliderStyle::HORIZONTAL` / `VERTICAL` / `FADER`）。 */
export const SliderStyle = {
  /** 细轨 + 悬停 thumb 的横向滑块（进度条、音量条、偏移条）。 */
  HORIZONTAL,
  /** 竖向滑块，填充从底部长起（音量弹层）。 */
  VERTICAL: { ...HORIZONTAL, vertical: true } as SliderStyle,
  /** 双极竖推子（均衡器 ±12 dB，0.5 dB 一步）；两侧大小都交给调用方。 */
  FADER: { ...HORIZONTAL, vertical: true, bipolar: true, thumb: "always", hit: null, step: 0.5 / 24 } as SliderStyle,
} as const;

const clamp01 = (v: number) => Math.min(1, Math.max(0, v));

/** 百分比长度（Rust 的 `relative(f)`）。 */
const pct = (f: number) => `${f * 100}%` as `${number}%`;

/** nsh/base `Slider` 的单值回调换算（本模块的滑块都是单值）。 */
function onSingle(f: (v: number) => void) {
  return (e: { value: SliderValue }) => {
    if (typeof e.value === "number") f(e.value);
  };
}

const FILL: ViewStyle = { width: "100%", height: "100%" };
const INSET_0: ViewStyle = { position: "absolute", top: 0, right: 0, bottom: 0, left: 0 };

interface OverlayProps {
  vertical: boolean;
  step: number;
  label: string;
  fraction: number;
  onMove: (f: number) => void;
  onRelease: (f: number) => void;
}

/** 全透明的 `Slider`：只接管手势、键盘与无障碍（track 命中区铺满自身、
 * indicator 同样铺满好让位置换算对上；thumb 留 24pt 的隐形命中区，
 * 零尺寸的视图不上屏，无障碍 / `label:` 匹配与 thumb 命中都没了）。
 * 绝对定位铺满父级。 */
function OverlaySlider(props: OverlayProps) {
  return (
    <BaseSlider
      axis={props.vertical ? "vertical" : "horizontal"}
      min={0}
      max={1}
      step={props.step}
      value={clamp01(props.fraction)}
      onChange={onSingle((f) => props.onMove(f))}
      onChangeEnd={onSingle((f) => props.onRelease(f))}
      accessibilityLabel={props.label}
      trackStyle={FILL}
      indicatorStyle={FILL}
      thumbStyle={{ width: 24, height: 24 }}
      style={INSET_0}
    />
  );
}

export interface ScrubProps extends Omit<ViewProps, "children"> {
  /** 竖向（0 在底部）。 */
  vertical: boolean;
  /** 无障碍标签（标在 thumb 上）。 */
  label: string;
  /** 内容的当前位置（0..1）。 */
  fraction: number;
  /** 按下 / 移动 / 键盘步进。 */
  onMove: (f: number) => void;
  /** 手势结束。 */
  onRelease: (f: number) => void;
  /** 负责全部视觉的内容（波形）。 */
  children?: JSX.Element;
}

/** 覆盖在自定义内容上的不可见滑块（波形）：`children` 负责全部视觉，
 * `fraction` 是内容的当前位置（0..1），`onMove` 按下 / 移动 /
 * 键盘步进调，`onRelease` 手势结束调。 */
export function Scrub(props: ScrubProps) {
  const [own, rest] = split(props, ["vertical", "label", "fraction", "onMove", "onRelease", "children"] as const);
  // 标签只标在 thumb 上（`accessibilityLabel`）：外层的 `label:` 选中后，
  // 测试拖动走的是命中视图的「自身 + 祖先」链，盖在上面的滑块是外层视图
  // 的子级、不在链里，收不到手势。
  return (
    <View {...rest}>
      {own.children}
      <OverlaySlider
        vertical={own.vertical}
        step={0}
        label={own.label}
        fraction={own.fraction}
        onMove={(f) => own.onMove(f)}
        onRelease={(f) => own.onRelease(f)}
      />
    </View>
  );
}

export interface SliderProps extends Omit<ViewProps, "children"> {
  /** 方向与外观（`SliderStyle.HORIZONTAL` / `VERTICAL` / `FADER` 或自组）。 */
  look: SliderStyle;
  /** 无障碍标签。 */
  label: string;
  /** 当前位置（0..1）。 */
  fraction: number;
  /** 轨道颜色。 */
  track: string;
  /** 填充颜色。 */
  fill: string;
  /** thumb 颜色。 */
  thumb: string;
  /** 按下 / 移动 / 键盘步进（拖动中实时调）。 */
  onMove: (f: number) => void;
  /** 手势结束（抬起时提交）。 */
  onRelease: (f: number) => void;
}

const SLIDER_KEYS = ["look", "label", "fraction", "track", "fill", "thumb", "onMove", "onRelease", "style"] as const;

/** 通用滑块：`look` 定方向与外观，`fraction` 是当前位置（0..1），
 * `onMove` 按下 / 移动 / 键盘步进调，`onRelease` 手势结束调。长侧大小由
 * 调用方的 `style`（`width` / `height`）定（`look.hit` 只管细侧）。 */
export function Slider(props: SliderProps) {
  if (props.look.bipolar) return <Fader {...props} />;
  const [own, rest] = split(props, SLIDER_KEYS);
  // 轨道是 `group`：悬停 / 按下 / 内部有焦点时才显出 thumb。
  const thumbClass = () =>
    own.look.thumb === "onHover"
      ? "shadow-sm opacity-0 group-hover:opacity-100 group-active:opacity-100 group-focus-within:opacity-100 transition-opacity duration-100"
      : "shadow-sm";
  const hit = (): ViewStyle | null => {
    const { vertical, hit } = own.look;
    if (hit == null) return null;
    return vertical ? { width: hit } : { height: hit };
  };
  return (
    <View {...rest} style={[hit(), own.style]}>
      <BaseSlider
        axis={own.look.vertical ? "vertical" : "horizontal"}
        min={0}
        max={1}
        step={own.look.step}
        value={clamp01(own.fraction)}
        onChange={onSingle((f) => own.onMove(f))}
        onChangeEnd={onSingle((f) => own.onRelease(f))}
        accessibilityLabel={own.label}
        trackStyle={[FILL, own.look.vertical ? { alignItems: "center" } : { justifyContent: "center" }]}
        indicatorStyle={[
          { borderRadius: 9999, backgroundColor: own.track },
          own.look.vertical ? { width: own.look.track, height: "100%" } : { height: own.look.track, width: "100%" },
        ]}
        rangeStyle={{ borderRadius: 9999, backgroundColor: own.fill }}
        thumbClass={thumbClass()}
        thumbStyle={{
          width: own.look.thumbD,
          height: own.look.thumbD,
          borderRadius: 9999,
          backgroundColor: own.thumb,
        }}
        style={FILL}
      />
    </View>
  );
}

/** EQ 双极推子：轨道 / 中心向填充 / 常显 thumb 自己画，透明 `Slider`
 * 盖在上面接管手势、键盘（0.5 dB 一步）与无障碍。 */
function Fader(props: SliderProps) {
  const [own, rest] = split(props, SLIDER_KEYS);
  // 拖动中的实时位置：本地信号即时画；抬起写完回调才交回 fraction。
  const drag = signal<number | null>(null);
  const pos = () => drag() ?? clamp01(own.fraction);
  return (
    <View {...rest} style={[{ alignItems: "center" }, own.style]}>
      <View
        style={{
          width: own.look.track,
          height: "100%",
          borderRadius: 9999,
          backgroundColor: own.track,
          overflow: "hidden",
          pointerEvents: "none",
        }}
      >
        <View
          style={{
            position: "absolute",
            width: "100%",
            borderRadius: 9999,
            backgroundColor: own.fill,
            bottom: pct(Math.min(pos(), 0.5)),
            height: pct(Math.abs(pos() - 0.5)),
          }}
        />
      </View>
      <View
        class="shadow-sm"
        style={{
          position: "absolute",
          width: own.look.thumbD,
          height: own.look.thumbD,
          borderRadius: 9999,
          backgroundColor: own.thumb,
          pointerEvents: "none",
          left: "50%",
          marginLeft: -own.look.thumbD / 2,
          bottom: pct(pos()),
          marginBottom: -own.look.thumbD / 2,
        }}
      />
      <OverlaySlider
        vertical
        step={own.look.step}
        label={own.label}
        fraction={own.fraction}
        onMove={(f) => {
          drag.set(f);
          own.onMove(f);
        }}
        onRelease={(f) => {
          own.onRelease(f);
          drag.set(null);
        }}
      />
    </View>
  );
}
