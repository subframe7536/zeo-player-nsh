// 按钮：nsh/base 的 `Button`（按压、禁用、选中、无障碍角色）加上 shadcn/ui
// Button 的变体与尺寸（高度、内边距、间距、圆角、字号同 shadcn）。颜色取
// 自主题（`theme.json`），浅色 / 深色自动切换。
//
// 阴影预设、聚焦环（ring）与颜色过渡没有对应的 style 键，用与 Rust 方法
// 同义的 Tailwind 类（`shadow-xs`、`focus-visible:ring-3`、`transition-colors
// duration-150`）：两者落到同一套原生样式部件上。
import { split, Text, token, type ViewStyle } from "nsh";
import { Button as BaseButton, Tooltip, type ButtonProps } from "nsh/base";
import { Icon, type IconName } from "../icons/Icon";
import { alpha, bg, hover, primary, primaryFg, whiteA } from "../theme";

/** shadcn 的 `rounded-md`（`--radius` 0.625rem 减 2 px）。 */
export const RADIUS_MD = 8;

/** shadcn 的 `variant`：
 * - `default`：主色底（`bg-primary`）；
 * - `secondary`：次要底色（`bg-secondary`）；
 * - `outline`：描边（`border bg-background shadow-xs`）；
 * - `ghost`：无底色，悬停才有；
 * - `destructive`：危险操作（`bg-destructive text-white`）。 */
export type Variant = "default" | "secondary" | "outline" | "ghost" | "destructive";

/** shadcn 的 `size`：
 * - `xs`：`h-6 px-2 gap-1 text-xs`；
 * - `sm`：`h-8 px-3 gap-1.5`；
 * - `default`：`h-9 px-4 gap-2`；
 * - `lg`：`h-10 px-6 gap-2`；
 * - `icon-xs`：`size-6`；`icon-sm`：`size-8`；`icon`：`size-9`；`icon-lg`：`size-10`。 */
export type Size = "xs" | "sm" | "default" | "lg" | "icon-xs" | "icon-sm" | "icon" | "icon-lg";

function sizeHeight(size: Size): number {
  switch (size) {
    case "xs":
    case "icon-xs":
      return 24;
    case "sm":
    case "icon-sm":
      return 32;
    case "default":
    case "icon":
      return 36;
    case "lg":
    case "icon-lg":
      return 40;
  }
}

function isIcon(size: Size): boolean {
  return size === "icon-xs" || size === "icon-sm" || size === "icon" || size === "icon-lg";
}

/** 图标边长（shadcn 的 `[&_svg]:size-4`，`xs` 为 `size-3`）。 */
export function glyphSize(size: Size): number {
  return size === "xs" || size === "icon-xs" ? 12 : 16;
}

function textSize(size: Size): number {
  return size === "xs" ? 12 : 14;
}

/** 变体的文字 / 图标颜色（读取即订阅当前外观）。 */
export function foreground(variant: Variant): string {
  switch (variant) {
    case "default":
      return primaryFg();
    case "secondary":
      return token("secondary-foreground");
    case "outline":
    case "ghost":
      return token("foreground");
    case "destructive":
      return "#ffffffff";
  }
}

/** 拼接类名（跳过空值）。 */
function cx(...parts: (string | null | undefined | false)[]): string {
  return parts.filter(Boolean).join(" ");
}

/** 外壳的类：颜色过渡（`default` / `outline` 300 ms，其余 150 ms）、键盘
 * 聚焦环（`ring-3`，`ring` 色 50%），`outline` 另有 `shadow-xs`。 */
function shellClass(variant: Variant): string {
  const slow = variant === "default" || variant === "outline";
  return cx(
    "transition-colors",
    slow ? "duration-300" : "duration-150",
    "focus-visible:ring-3 focus-visible:ring-ring/50",
    variant === "outline" && "shadow-xs",
  );
}

/** 外壳的盒体：尺寸、圆角与变体底色（读取 token，随外观变）。 */
function shellStyle(variant: Variant, size: Size): ViewStyle {
  const h = sizeHeight(size);
  const box: ViewStyle = {
    flexDirection: "row",
    flexShrink: 0,
    alignItems: "center",
    justifyContent: "center",
    height: h,
    borderRadius: RADIUS_MD,
  };
  if (isIcon(size)) {
    box.width = h;
  } else {
    const [pad, gap] = size === "xs" ? [8, 4] : size === "sm" ? [12, 6] : size === "lg" ? [24, 8] : [16, 8];
    box.paddingHorizontal = pad;
    box.gap = gap;
  }
  switch (variant) {
    case "default":
      box.backgroundColor = primary();
      break;
    case "secondary":
      box.backgroundColor = token("secondary");
      break;
    case "outline":
      box.borderWidth = 1;
      box.borderColor = token("border");
      box.backgroundColor = bg();
      break;
    case "ghost":
      break;
    case "destructive":
      box.backgroundColor = token("destructive");
      break;
  }
  return box;
}

/** 变体的悬停底色。 */
function shellHover(variant: Variant): ViewStyle {
  switch (variant) {
    case "default":
      return { backgroundColor: alpha(primary(), 0.9) };
    case "secondary":
      return { backgroundColor: alpha(token("secondary"), 0.8) };
    case "outline":
    case "ghost":
      return { backgroundColor: hover() };
    case "destructive":
      return { backgroundColor: alpha(token("destructive"), 0.9) };
  }
}

const ACTIVE: ViewStyle = { opacity: 0.8 };
const DISABLED: ViewStyle = { opacity: 0.5 };

export interface TipProps {
  /** 提示文字。 */
  text: string;
}

/** 提示气泡（nsh/base `Tooltip`，桌面上悬停 500 ms 后出现在上方）。
 * 外观同 shadcn TooltipContent：`rounded-md bg-foreground px-3 py-1.5
 * text-xs text-background`。普通 View 用 `tooltip={<Tip text="…" />}` 挂上。 */
export function Tip(props: TipProps) {
  return (
    <Tooltip
      offset={6}
      style={{
        paddingHorizontal: 12,
        paddingVertical: 6,
        borderRadius: RADIUS_MD,
        backgroundColor: token("foreground"),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 12, color: token("background") }}>{props.text}</Text>
    </Tooltip>
  );
}

/** 按钮共有的附加属性。 */
export interface TipOption {
  /** 提示文字（Rust 的 `tipped(button, text)`）：给按钮挂 [`Tip`] 提示。 */
  tip?: string | null;
}

export interface ButtonShellProps extends ButtonProps, TipOption {
  variant: Variant;
  size: Size;
}

const SHELL_KEYS = [
  "variant",
  "size",
  "tip",
  "tooltip",
  "class",
  "style",
  "hoverStyle",
  "activeStyle",
  "disabledStyle",
] as const;

/** 只有外形的按钮（尺寸、底色、状态样式），内容（children）由调用方给。
 * 其余 `Button` 属性原样传下；`style` / `class` / 状态样式叠在自身之上。 */
export function ButtonShell(props: ButtonShellProps) {
  const [own, rest] = split(props, SHELL_KEYS);
  return (
    <BaseButton
      {...rest}
      class={cx(shellClass(own.variant), own.class)}
      style={[shellStyle(own.variant, own.size), own.style]}
      hoverStyle={[shellHover(own.variant), own.hoverStyle]}
      activeStyle={[ACTIVE, own.activeStyle]}
      disabledStyle={[DISABLED, own.disabledStyle]}
      tooltip={own.tip != null ? <Tip text={own.tip} /> : own.tooltip}
    />
  );
}

export interface TextButtonProps extends Omit<ButtonProps, "children">, TipOption {
  variant: Variant;
  size: Size;
  /** 前置图标（可无）。 */
  glyph?: IconName | null;
  /** 文字，也是无障碍标签。 */
  label: string;
}

/** 文字按钮，可带前置图标（shadcn 的 `<Button><Icon />文字</Button>`）。 */
export function TextButton(props: TextButtonProps) {
  const [own, rest] = split(props, ["glyph", "label"] as const);
  return (
    <ButtonShell accessibilityLabel={own.label} {...rest}>
      {own.glyph ? <Icon name={own.glyph} size={glyphSize(props.size)} color={foreground(props.variant)} /> : null}
      <Text
        style={{
          fontSize: textSize(props.size),
          lineHeight: textSize(props.size),
          fontWeight: "500",
          color: foreground(props.variant),
        }}
      >
        {own.label}
      </Text>
    </ButtonShell>
  );
}

export interface OnDarkButtonProps extends ButtonProps, TipOption {
  /** 边长。 */
  side: number;
}

/** 全屏播放页（深色背景上的白色图标）的 ghost 按钮：悬停为白色 8%，
 * 与其它按钮一样是 [`RADIUS_MD`] 圆角的方形；`side` 为边长。 */
export function OnDarkButton(props: OnDarkButtonProps) {
  const [own, rest] = split(props, ["side", "tip", "tooltip", "class", "style", "hoverStyle", "activeStyle"] as const);
  return (
    <BaseButton
      {...rest}
      class={cx("transition-colors duration-150 focus-visible:ring-3 focus-visible:ring-white/40", own.class)}
      style={[
        {
          width: own.side,
          height: own.side,
          flexShrink: 0,
          alignItems: "center",
          justifyContent: "center",
          borderRadius: RADIUS_MD,
        },
        own.style,
      ]}
      hoverStyle={[{ backgroundColor: whiteA(0.08) }, own.hoverStyle]}
      activeStyle={[{ opacity: 0.6 }, own.activeStyle]}
      tooltip={own.tip != null ? <Tip text={own.tip} /> : own.tooltip}
    />
  );
}

export interface IconButtonProps extends Omit<ButtonProps, "children">, TipOption {
  /** 图标（可随状态变）。 */
  name: IconName;
  /** 图标边长：≤ 12 为 `icon-xs`（24），≤ 16 为 `icon-sm`（32），更大为 `icon`（36）。 */
  size: number;
  /** 无障碍标签。 */
  label: string;
  /** 图标颜色（读 token 即随外观变）。 */
  tint: string;
}

function iconShape(size: number): Size {
  return size <= 12 ? "icon-xs" : size <= 16 ? "icon-sm" : "icon";
}

/** 图标按钮（ghost，悬停才有底色）。`size` 是图标边长，按钮按它选
 * shadcn 的尺寸：≤ 12 为 `icon-xs`（24），≤ 16 为 `icon-sm`（32），更大为
 * `icon`（36）。 */
export function IconButton(props: IconButtonProps) {
  const [own, rest] = split(props, ["name", "size", "label", "tint"] as const);
  return (
    <ButtonShell variant="ghost" size={iconShape(own.size)} accessibilityLabel={own.label} {...rest}>
      <Icon name={own.name} size={own.size} color={own.tint} />
    </ButtonShell>
  );
}

export interface PillButtonProps extends Omit<ButtonProps, "children">, TipOption {
  glyph: IconName;
  label: string;
}

/** 主操作按钮（shadcn `default`）：「播放」。 */
export function PillButton(props: PillButtonProps) {
  return <TextButton variant="default" size="default" {...props} />;
}

/** 次要按钮（shadcn `outline`）。 */
export function OutlineButton(props: PillButtonProps) {
  return <TextButton variant="outline" size="default" {...props} />;
}
