// 文本输入的 shadcn/ui 外观：单行 `TextInput`（Input）与多行 `TextArea`
// （Textarea）。行为来自 nsh/base 的 `Input`，尺寸、间距、圆角同 shadcn，
// 颜色取自主题（浅色 / 深色）。
import { platform, signal, split, token, type InputStyle } from "nsh";
import { Input, type InputProps } from "nsh/base";
import { RADIUS_MD } from "./Button";
import { fg } from "../theme";

/** 两个组件共用的盒体：`rounded-md border border-input text-sm
 * shadow-xs`，聚焦时 `border-ring ring-3 ring-ring/50`。底色用 `card`
 * 而不是 shadcn 的 `bg-transparent` / `dark:bg-input/30`：面板底色会随
 * 封面染色，透明或半透明的底会把染色带进输入框。 */
function chrome(): InputStyle {
  return {
    paddingHorizontal: 8,
    borderRadius: RADIUS_MD,
    borderWidth: 1,
    borderColor: token("input"),
    fontSize: 14,
    color: fg(),
    backgroundColor: token("card"),
  };
}

const CHROME_CLASS = "shadow-xs focus:ring-3 focus:ring-ring/50";

function withClass(own: string | null | undefined): string {
  return own ? `${CHROME_CLASS} ${own}` : CHROME_CLASS;
}

export interface TextInputProps extends InputProps {
  /** `h-8`（放在一行条件里）；默认 `h-9`。 */
  small?: boolean;
}

/** shadcn Input：`h-9`（`small` 为 `h-8`，放在一行条件里）。
 * 行内 padding、占位、提交与值由调用方按用途加（其余 `Input` 属性原样传下，
 * `style` 叠在自身之上）。 */
export function TextInput(props: TextInputProps) {
  const [own, rest] = split(props, ["small", "class", "style", "focusStyle"] as const);
  return (
    <Input
      {...rest}
      class={withClass(own.class)}
      style={[
        chrome(),
        { height: own.small ? 32 : 36 },
        // macOS 的单行输入把行盒垂直居在内容盒里，而字形墨水在行盒内偏下：
        // 加 2pt 底边距把内容盒中心抬高约 1pt 抵消（见 upstream.md「单行
        // 输入文字偏下」）。Windows 的 RichEdit 落位已正，同样抬高反而
        // 显得文字偏上，不加。
        platform.os === "macos" && { paddingBottom: 2 },
        own.style,
      ]}
      focusStyle={[{ borderColor: token("ring") }, own.focusStyle]}
    />
  );
}

/** 多行输入的高度策略（`TextArea`）：
 * - `fixed`：固定高度，超出部分内部原生滚动；
 * - `grow`：随文生长，`min` 起，文本超过 `max` 时锁成固定高。 */
export type TextAreaHeight = { kind: "fixed"; height: number } | { kind: "grow"; min: number; max: number };

/** `TextAreaHeight` 的构造（同 Rust 的 `TextAreaHeight::Fixed` / `Grow`）。 */
export const TextAreaHeight = {
  Fixed: (height: number): TextAreaHeight => ({ kind: "fixed", height }),
  Grow: (min: number, max: number): TextAreaHeight => ({ kind: "grow", min, max }),
} as const;

export interface TextAreaProps extends InputProps {
  height: TextAreaHeight;
}

/** shadcn Textarea：与 `TextInput` 同款边框 / 聚焦环，`py-2.5`
 * 多行内边距。`grow` 时输入框 `height: auto` 的 intrinsic 高度随内容长，
 * `maxHeight` 只裁元素框、宿主编辑器仍按内容高开视口——内部永远没有可滚
 * 范围；锁成固定 `max` 后编辑器视口被框住，原生滚动恢复，未超限时仍
 * auto 随文生长。22 = paddingVertical(10)×2 + borderWidth(1)×2。 */
export function TextArea(props: TextAreaProps) {
  const [own, rest] = split(props, ["height", "class", "style", "focusStyle", "onContentSizeChange"] as const);
  const contentH = signal(0);
  const sizing = (): InputStyle => {
    const h = own.height;
    if (h.kind === "fixed") return { height: h.height };
    return { height: contentH() + 22 > h.max ? h.max : "auto", minHeight: h.min, maxHeight: h.max };
  };
  return (
    <Input
      {...rest}
      multiline
      class={withClass(own.class)}
      style={[chrome(), { paddingVertical: 10 }, sizing(), own.style]}
      focusStyle={[{ borderColor: token("ring") }, own.focusStyle]}
      onContentSizeChange={(e) => {
        contentH.set(e.size.height);
        own.onContentSizeChange?.(e);
      }}
    />
  );
}
