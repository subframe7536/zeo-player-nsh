// 线条图标的出图：颜色写进 SVG，按（图标, 尺寸, 颜色）缓存；颜色读当前外观
// （token 读取即订阅），切换深浅色时换图。SVG 声明的宽高就是显示尺寸：
// 光栅化按自然尺寸出图再缩放会糊边、粗细不匀（Windows 上尤其明显）。
import { Image } from "nsh";
import { GLYPHS, type IconName } from "./glyphs";
import { parseColor } from "../color";

export type { IconName } from "./glyphs";

const cache = new Map<string, string>();

function percentEncode(text: string): string {
  let out = "";
  for (const ch of text) {
    if (/[A-Za-z0-9\-._ =/:]/.test(ch)) out += ch === " " ? "%20" : ch;
    else for (const b of new TextEncoder().encode(ch)) out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

function rgbaCss(color: string): string {
  const c = parseColor(color);
  const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return `rgba(${byte(c.r)},${byte(c.g)},${byte(c.b)},${c.a.toFixed(3)})`;
}

/** `name` 着 `color` 色、`size` 点见方的 SVG 图片地址。 */
export function iconUri(name: IconName, size: number, color: string): string {
  const key = `${name}|${size}|${color}`;
  let uri = cache.get(key);
  if (!uri) {
    const stroke = rgbaCss(color);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${stroke}" color="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[name]}</svg>`;
    uri = `data:image/svg+xml,${percentEncode(svg)}`;
    cache.set(key, uri);
  }
  return uri;
}

export interface IconProps {
  name: IconName;
  size: number;
  /** 颜色（`#rrggbbaa` 或任意 CSS 颜色）；在绑定里读 token 就随外观变。 */
  color: string;
  testID?: string;
}

/** 一个 `size` 点的线条图标（不吃指针事件）。 */
export function Icon(props: IconProps) {
  return (
    <Image
      src={iconUri(props.name, props.size, props.color)}
      testID={props.testID}
      style={{ width: props.size, height: props.size, pointerEvents: "none" }}
    />
  );
}
