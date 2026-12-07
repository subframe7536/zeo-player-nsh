// Line icon rendering: embeds color into SVG, cached by (icon, size, color); reading
// theme tokens subscribes to appearance changes and swaps icons on light/dark switch.
// SVG width/height match display size directly — rasterizing at natural size and
// scaling blurs edges and makes stroke weights uneven (especially on Windows).
import { Image } from "nsh";
import { GLYPHS, type IconName } from "./glyphs";
import { parseColor } from "../color";

export type { IconName } from "./glyphs";

const cache = new Map<string, string>();
const encoder = new TextEncoder();

function percentEncode(text: string): string {
  let out = "";
  for (const ch of text) {
    if (/[A-Za-z0-9\-._ =/:]/.test(ch)) out += ch === " " ? "%20" : ch;
    else for (const b of encoder.encode(ch)) out += `%${b.toString(16).toUpperCase().padStart(2, "0")}`;
  }
  return out;
}

function rgbaCss(color: string): string {
  const c = parseColor(color);
  const byte = (v: number) => Math.round(Math.min(1, Math.max(0, v)) * 255);
  return `rgba(${byte(c.r)},${byte(c.g)},${byte(c.b)},${c.a.toFixed(3)})`;
}

export function svgDataUri(svg: string): string {
  return `data:image/svg+xml,${percentEncode(svg)}`;
}

/** Data URI of `name` tinted `color` at `size` pt square. */
export function iconUri(name: IconName, size: number, color: string): string {
  const key = `${name}|${size}|${color}`;
  let uri = cache.get(key);
  if (!uri) {
    const stroke = rgbaCss(color);
    const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="${stroke}" color="${stroke}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${GLYPHS[name]}</svg>`;
    uri = svgDataUri(svg);
    cache.set(key, uri);
  }
  return uri;
}

export interface IconProps {
  name: IconName;
  size: number;
  /** Color (`#rrggbbaa` or any CSS color); reading a token inside a binding tracks appearance. */
  color: string;
  testID?: string;
}

/** Line icon at `size` pt (does not intercept pointer events). */
export function Icon(props: IconProps) {
  return (
    <Image
      src={iconUri(props.name, props.size, props.color)}
      testID={props.testID}
      style={{ width: props.size, height: props.size, pointerEvents: "none" }}
    />
  );
}
