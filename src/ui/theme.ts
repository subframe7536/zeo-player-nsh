// 颜色与尺寸：全部取自主题（theme.json），全屏播放页固定深色。强调色
// （`primary`）可被「主题色」设置覆盖：预设色或当前曲目封面的主色调；
// 「跟随封面」时界面底色、侧栏、播放条向封面色相轻调。覆盖与染色算好后
// 经 `setTheme` 写进应用自己的 token（`app-*`），组件读 `token()`——只
// 动应用自己画的那几处，nsh/base 组件用到的标准 token 不受影响。
import { setTheme, token, windowSize, type Theme } from "nsh";
import { titleBar } from "nsh/desktop";
import base from "../../theme.json";
import { type Adaptive, adaptiveRgb, css, hsla, parseColor, rgb, toHsla, withAlpha } from "./color";

// --- 尺寸 -----------------------------------------------------------------------

/** 侧栏宽度（固定，不随窗口宽度收缩）。 */
export const SIDEBAR = 232;
/** 自绘标题栏高度（交通灯居中其中）。 */
export const TITLE_BAR = 40;
/** macOS 交通灯按钮（14pt 高）的上 / 左内边距：与窗口上下边视觉等距。 */
export const TRAFFIC_LIGHTS_INSET = (TITLE_BAR - 14) / 2;
/** 底部播放条高度（含外边距），列表据此留出底部空间。 */
export const BAR_SPACE = 104;
/** 各页内容的左右边距（页头、首页、元数据表等共用，内容线对齐）。 */
export const PAGE_X = 32;
/** 页头大标题的字号（与行高相同）。页头不留顶部内边距：标题框顶边与侧栏
 * 搜索框顶边同落在 `topInset()` 上。 */
export const PAGE_TITLE = 28;
/** 页头到正文的间距。 */
export const PAGE_HEADER_PB = 20;
/** 标题与副标题（艺术家 / 说明）之间的竖向间距。 */
export const STACK_GAP = 4;
/** 浮动播放条的最大宽度：窗口更宽时栏体居中、两侧留白。 */
export const BAR_MAX_W = 880;
/** 卡片内边距、圆角、封面圆角与封面到文字的间距（首页卡与分组网格共用）。 */
export const CARD_PAD = 8;
export const CARD_RADIUS = 12;
export const CARD_ART_RADIUS = 8;
export const CARD_ART_GAP = 10;

/** 宽度断点（播放条布局档、曲目表列显隐、网格列数等）统一的取值：实时窗口宽度。 */
export function layoutWidth(): number {
  return windowSize().width;
}

/** 页面顶部留给标题栏的高度：macOS 交通灯居中在 `TITLE_BAR` 里；Windows 的标题栏
 * 按钮在右上角，高度由系统报告。读取即订阅（进出全屏时变化）。 */
export function topInset(): number {
  return Math.max(titleBar().height, TITLE_BAR);
}

/** 右上角被窗口按钮占去的宽度（Windows 约 138 pt；macOS 为 0）。读取即订阅。 */
export function controlsRight(): number {
  return titleBar().right;
}

// --- 颜色（读取即订阅当前外观） ---------------------------------------------------

/** 主体界面底色（跟随封面时轻调）。 */
export const bg = () => token("app-bg");
export const fg = () => token("foreground");
export const muted = () => token("muted");
export const mutedFg = () => token("muted-foreground");
export const border = () => token("border");
/** 凹陷控件的底（滑块轨道）。 */
export const input = () => token("input");
/** 主色：「主题色」为强调色 / 跟随封面时是覆盖色，否则主题默认（黑白）。 */
export const primary = () => token("app-primary");
/** 主色上的文字 / 图标。 */
export const primaryFg = () => token("app-primary-foreground");
/** 主侧边栏与设置弹窗左栏的底色。 */
export const sidebar = () => token("app-sidebar");
export const sidebarFg = () => token("sidebar-foreground");
export const sidebarBorder = () => token("sidebar-border");
/** 浮动播放条的底色：半透明（下面有背景模糊）。 */
export const bar = () => token("app-bar");
/** 最弱一级文字（列头、占位）。 */
export const faint = () => token("faint");
/** 行的悬停底色。 */
export const hover = () => token("hover");
/** 「喜欢」的红色（心形的描边与填充）。 */
export const likeRed = () => token("like-red");
export const card = () => token("card");
export const popover = () => token("popover");
export const accent = () => token("accent");
export const destructive = () => token("destructive");

/** 音质徽章的颜色：HQ 绿、SQ 蓝、Hi-Res 黄，其它标签回落 muted。 */
export function qualityColor(tag: string): string {
  switch (tag) {
    case "HQ":
      return token("quality-hq");
    case "SQ":
      return token("quality-sq");
    case "Hi-Res":
      return token("quality-hires");
    default:
      return mutedFg();
  }
}

/** 全屏页上的白色（`alpha` 透明度）。 */
export const whiteA = (alpha: number) => withAlpha("#ffffff", alpha);
/** 全屏页上的黑色（`alpha` 透明度）。 */
export const blackA = (alpha: number) => withAlpha("#000000", alpha);
/** 任意主题色换透明度。 */
export const alpha = (color: string, factor: number) => withAlpha(color, factor);

// --- 主题色覆盖与封面染色 ------------------------------------------------------

/** 封面主色调（色相圈 0..1、饱和度 0..1）→ 浅 / 深色各一份强调色：饱和度与
 * 亮度压进可读范围，避免荧光色或太浅看不清。 */
export function accentOf(hue: number, saturation: number): Adaptive {
  const s = Math.min(0.85, Math.max(0.45, saturation));
  return { light: css(hsla(hue, s, 0.42, 1)), dark: css(hsla(hue, s, 0.62, 1)) };
}

/** 24-bit RGB（0xRRGGBB）→ 浅色 / 深色自适应强调色：预设颜色保持原精准调校
 * 值，其余任意颜色按色相 / 饱和度生成。 */
export function customAccent(value: number): Adaptive {
  switch (value) {
    case 0xe5263f:
      return adaptiveRgb(0xe5263f, 0xff4d63);
    case 0xea580c:
      return adaptiveRgb(0xea580c, 0xfb923c);
    case 0x16a34a:
      return adaptiveRgb(0x16a34a, 0x4ade80);
    case 0x2563eb:
      return adaptiveRgb(0x2563eb, 0x60a5fa);
    case 0x9333ea:
      return adaptiveRgb(0x9333ea, 0xc084fc);
  }
  const hsl = toHsla(rgb(value));
  if (hsl.s < 0.08) return adaptiveRgb(value, value);
  return accentOf(hsl.h, hsl.s);
}

type Vars = Record<string, string | number>;
const LIGHT = base.cssVars.light as Vars;
const DARK = base.cssVars.dark as Vars;

/** 向封面色相轻调：保留各模式的透明，只加封面色的饱和。`satAdd` 是额外饱和度，
 * `light` 是亮度加减（非 0 时夹在 0.04..0.96）。 */
function tinted(color: string, tint: [number, number], satAdd: number, light: number): string {
  const c = toHsla(parseColor(color));
  const l = light === 0 ? c.l : Math.min(0.96, Math.max(0.04, c.l + light));
  return css(hsla(tint[0], Math.min(tint[1] * 0.35 + satAdd, 0.5), l, c.a));
}

function derived(vars: Vars, mode: "light" | "dark", accent: Adaptive | null, tint: [number, number] | null): Vars {
  const v = (name: string) => String(vars[name]);
  const t = (name: string, sat: number, light: number) => (tint ? tinted(v(name), tint, sat, light) : v(name));
  return {
    "app-bg": t("background", 0.05, 0.04),
    "app-sidebar": t("sidebar", 0.05, -0.04),
    "app-bar": t("bar", 0.05, 0),
    "app-primary": accent ? accent[mode] : v("primary"),
    "app-primary-foreground": accent ? "#ffffffff" : v("primary-foreground"),
  };
}

let applied = "";

/** 按强调色覆盖与封面染色重写应用主题（没变时不动）。 */
export function applyPalette(accent: Adaptive | null, tint: [number, number] | null): void {
  const key = JSON.stringify([accent, tint]);
  if (key === applied) return;
  applied = key;
  const theme: Theme = {
    cssVars: {
      theme: base.cssVars.theme as Vars,
      light: { ...LIGHT, ...derived(LIGHT, "light", accent, tint) },
      dark: { ...DARK, ...derived(DARK, "dark", accent, tint) },
    },
  };
  setTheme(theme);
}

/** 字体族 → 字体类（`system-ui` 为 `font-sans`）：视图没有 `fontFamily` 样式，字体走类继承。 */
export function fontClass(family: string): string {
  if (family === "system-ui") return "font-sans";
  return `font-[${family.replace(/_/g, "\\_").replace(/ /g, "_")}]`;
}
