// Color math: CSS color parsing, HSL conversion, `#rrggbbaa` formatting. Matches
// nsh-core's `Rgba` / `Hsla` (hue 0..1, components clamped to 0..1, rounded per byte)
// so accent and cover-tint colors computed in TS match the old Rust UI byte-for-byte.

// Color math: CSS color parsing, HSL conversion, `#rrggbbaa` formatting. Matches
// nsh-core's `Rgba` / `Hsla` (hue 0..1, components clamped to 0..1, rounded per byte)
// so accent and cover-tint colors computed in TS match the old Rust UI byte-for-byte.

// Color math: CSS color parsing, HSL conversion, `#rrggbbaa` formatting. Matches
// nsh-core's `Rgba` / `Hsla` (hue 0..1, components clamped to 0..1, rounded per byte)
// so accent and cover-tint colors computed in TS match the old Rust UI byte-for-byte.

// Color math: CSS color parsing, HSL conversion, `#rrggbbaa` formatting. Matches
// nsh-core's `Rgba` / `Hsla` (hue 0..1, components clamped to 0..1, rounded per byte)
// so accent and cover-tint colors computed in TS match the old Rust UI byte-for-byte.
export interface Rgba {
  r: number
  g: number
  b: number
  a: number
}

export interface Hsla {
  /** Hue 0..1. */
  h: number
  s: number
  l: number
  a: number
}

const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

/** `0xRRGGBB` -> opaque `Rgba`. */
export function rgb(hex: number): Rgba {
  return {
    r: ((hex >> 16) & 0xff) / 255,
    g: ((hex >> 8) & 0xff) / 255,
    b: (hex & 0xff) / 255,
    a: 1,
  }
}

/** Parse CSS colors used in theme tokens: `#rgb`, `#rrggbb`, `#rrggbbaa`, `rgb(r g b / a)`, `rgba(r,g,b,a)`. */
export function parseColor(css: string): Rgba {
  const s = css.trim()
  if (s.startsWith('#')) {
    let hex = s.slice(1)
    if (hex.length === 3 || hex.length === 4) {
      hex = hex
        .split('')
        .map((c) => c + c)
        .join('')
    }
    const n = (i: number) => Number.parseInt(hex.slice(i, i + 2), 16) / 255
    return { r: n(0), g: n(2), b: n(4), a: hex.length >= 8 ? n(6) : 1 }
  }
  const m = /^rgba?\(([^)]*)\)$/i.exec(s)
  if (m) {
    const parts = m[1]!.split(/[\s,/]+/).filter(Boolean)
    const ch = (v: string) =>
      v.endsWith('%') ? Number.parseFloat(v) / 100 : Number.parseFloat(v) / 255
    const alpha =
      parts[3] === undefined
        ? 1
        : parts[3].endsWith('%')
          ? Number.parseFloat(parts[3]) / 100
          : Number.parseFloat(parts[3])
    return { r: ch(parts[0]!), g: ch(parts[1]!), b: ch(parts[2]!), a: alpha }
  }
  throw new TypeError(`unsupported color: ${css}`)
}

export function toHsla(c: Rgba): Hsla {
  const max = Math.max(c.r, c.g, c.b)
  const min = Math.min(c.r, c.g, c.b)
  const delta = max - min
  const l = (max + min) / 2
  const s = l === 0 || l === 1 ? 0 : l < 0.5 ? delta / (2 * l) : delta / (2 - 2 * l)
  let h = 0
  if (delta !== 0) {
    if (max === c.r) {
      const x = (c.g - c.b) / delta
      h = (x < 0 ? x + 6 : x) / 6
    } else if (max === c.g) {
      h = ((c.b - c.r) / delta + 2) / 6
    } else {
      h = ((c.r - c.g) / delta + 4) / 6
    }
  }
  return { h, s, l, a: c.a }
}

/** nsh-core `hsla()`: clamps each component to 0..1. */
export function hsla(h: number, s: number, l: number, a: number): Hsla {
  return { h: clamp01(h), s: clamp01(s), l: clamp01(l), a: clamp01(a) }
}

export function toRgba(c: Hsla): Rgba {
  const h = (((c.h % 1) + 1) % 1) * 360
  const k = (n: number) => (n + h / 30) % 12
  const q = c.s * Math.min(c.l, 1 - c.l)
  const f = (n: number) => c.l - q * Math.min(Math.max(Math.min(k(n) - 3, 9 - k(n)), -1), 1)
  return { r: clamp01(f(0)), g: clamp01(f(8)), b: clamp01(f(4)), a: c.a }
}

const byte = (v: number) => Math.round(clamp01(v) * 255)

const hex2 = (v: number) => byte(v).toString(16).padStart(2, '0')

/** `#rrggbbaa` (matching `token()`). */
export function css(c: Rgba | Hsla): string {
  const rgba = 'h' in c ? toRgba(c) : c
  return `#${hex2(rgba.r)}${hex2(rgba.g)}${hex2(rgba.b)}${hex2(rgba.a)}`
}

const alphaCache = new Map<string, string>()

/** Scale the alpha of a color by `factor` (memoized). */
export function withAlpha(color: string, factor: number): string {
  const f = clamp01(factor)
  const key = `${color}\0${f}`
  const hit = alphaCache.get(key)
  if (hit !== undefined) {
    return hit
  }
  if (alphaCache.size >= 256) {
    alphaCache.clear()
  }
  const c = parseColor(color)
  const out = css({ ...c, a: c.a * f })
  alphaCache.set(key, out)
  return out
}

/** Light/dark adaptive color (formerly Rust `AdaptiveColor`). */
export interface Adaptive {
  light: string
  dark: string
}

export const adaptiveRgb = (light: number, dark: number): Adaptive => ({
  light: css(rgb(light)),
  dark: css(rgb(dark)),
})
