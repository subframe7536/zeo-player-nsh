// Colors and layout metrics: all sourced from theme (`theme.json`); full-screen player
// is always dark. Accent (`primary`) can be overridden by theme-color settings (preset
// or dominant hue of the current cover); in "follow cover" mode, background, sidebar,
// and player bar are subtly tinted toward the cover hue. Overrides and tints are
// written via `setTheme` to app-specific tokens (`app-*`) so only app-painted
// surfaces change while nsh/base standard tokens stay intact.
import { setTheme, token, windowSize } from 'nsh'
import type { Theme } from 'nsh'
import { titleBar } from 'nsh/desktop'

import base from '../../theme.json'

import { adaptiveRgb, css, hsla, parseColor, rgb, toHsla, withAlpha } from './color'
import type { Adaptive } from './color'

// --- Layout metrics ---------------------------------------------------------------

/** Sidebar width (fixed, does not shrink with window width). */
export const SIDEBAR = 232
/** Custom title bar height (traffic lights centered inside). */
export const TITLE_BAR = 40
/** Top/left inset for macOS traffic lights (14pt tall) so they sit visually centered. */
export const TRAFFIC_LIGHTS_INSET = (TITLE_BAR - 14) / 2
/** Bottom player bar height (including margin); lists reserve this bottom space. */
export const BAR_SPACE = 104
/** Horizontal page margin (shared by page header, home, metadata table, etc. for alignment). */
export const PAGE_X = 32
/** Page header title font size (equals lineHeight). Headers have no top padding:
 * title top aligns with the sidebar search box top at `topInset()`. */
export const PAGE_TITLE = 28
/** Spacing between page header and body. */
export const PAGE_HEADER_PB = 20
/** Vertical gap between title and subtitle (artist / description). */
export const STACK_GAP = 4
/** Max width of the floating player bar (centered with side margins on wider windows). */
export const BAR_MAX_W = 880
/** Card padding, border radius, cover radius, and cover-to-text gap (home & browse grids). */
export const CARD_PAD = 8
export const CARD_RADIUS = 12
export const CARD_ART_RADIUS = 8
export const CARD_ART_GAP = 10

/** Unified width for breakpoints (bar layout tiers, track table columns, grid column count): live window width. */
export function layoutWidth(): number {
  return windowSize().width
}

/** Top clearance reserved for title bar: macOS traffic lights sit inside `TITLE_BAR`;
 * Windows caption buttons are top-right with system-reported height. Subscribes on read. */
export function topInset(): number {
  return Math.max(titleBar().height, TITLE_BAR)
}

/** Width occupied by top-right window controls (~138 pt on Windows, 0 on macOS). Subscribes on read. */
export function controlsRight(): number {
  return titleBar().right
}

// --- Colors (reading subscribes to current appearance) --------------------------

/** Main background (tinted when following cover). */
export const bg = () => token('app-bg')
export const fg = () => token('foreground')
export const muted = () => token('muted')
export const mutedFg = () => token('muted-foreground')
export const border = () => token('border')
/** Recessed control background (slider track). */
export const input = () => token('input')
/** Primary color: override color when theme accent / follow-cover is active, else monochrome default. */
export const primary = () => token('app-primary')
/** Text / icon color on primary. */
export const primaryFg = () => token('app-primary-foreground')
/** Main sidebar and settings dialog left-pane background. */
export const sidebar = () => token('app-sidebar')
export const sidebarFg = () => token('sidebar-foreground')
export const sidebarBorder = () => token('sidebar-border')
/** Floating player bar background: translucent (backdrop blur underneath). */
export const bar = () => token('app-bar')
/** Faintest text (column headers, placeholders). */
export const faint = () => token('faint')
/** Row hover background. */
export const hover = () => token('hover')
/** Favorite heart red (stroke and fill). */
export const likeRed = () => token('like-red')
export const card = () => token('card')
export const popover = () => token('popover')
export const accent = () => token('accent')
export const destructive = () => token('destructive')

/** Quality badge color: HQ green, SQ blue, Hi-Res amber, others fall back to muted. */
export function qualityColor(tag: string): string {
  switch (tag) {
    case 'HQ':
      return token('quality-hq')
    case 'SQ':
      return token('quality-sq')
    case 'Hi-Res':
      return token('quality-hires')
    default:
      return mutedFg()
  }
}

/** White at `alpha` opacity (used in full-screen player). */
export const whiteA = (alpha: number) => withAlpha('#ffffff', alpha)
/** Black at `alpha` opacity (used in full-screen player). */
export const blackA = (alpha: number) => withAlpha('#000000', alpha)
/** Scale alpha of any theme color. */
export const alpha = (color: string, factor: number) => withAlpha(color, factor)

// --- Theme accent override & cover tinting --------------------------------------

/** Cover dominant hue (0..1) and saturation (0..1) -> light/dark accent pair:
 * clamps saturation and lightness into a readable range to avoid neon or washed-out colors. */
export function accentOf(hue: number, saturation: number): Adaptive {
  const s = Math.min(0.85, Math.max(0.45, saturation))
  return { light: css(hsla(hue, s, 0.42, 1)), dark: css(hsla(hue, s, 0.62, 1)) }
}

/** 24-bit RGB (0xRRGGBB) -> light/dark adaptive accent: presets keep hand-tuned
 * values; arbitrary colors derive from hue/saturation. */
export function customAccent(value: number): Adaptive {
  switch (value) {
    case 0xe5_26_3f:
      return adaptiveRgb(0xe5_26_3f, 0xff_4d_63)
    case 0xea_58_0c:
      return adaptiveRgb(0xea_58_0c, 0xfb_92_3c)
    case 0x16_a3_4a:
      return adaptiveRgb(0x16_a3_4a, 0x4a_de_80)
    case 0x25_63_eb:
      return adaptiveRgb(0x25_63_eb, 0x60_a5_fa)
    case 0x93_33_ea:
      return adaptiveRgb(0x93_33_ea, 0xc0_84_fc)
  }
  const hsl = toHsla(rgb(value))
  if (hsl.s < 0.08) {
    return adaptiveRgb(value, value)
  }
  return accentOf(hsl.h, hsl.s)
}

type Vars = Record<string, string | number>
const LIGHT = base.cssVars.light as Vars
const DARK = base.cssVars.dark as Vars

/** Subtly tint toward the cover hue: preserves alpha per mode, adds cover saturation.
 * `satAdd` is extra saturation; `light` is lightness delta (clamped to 0.04..0.96 when non-zero). */
function tinted(color: string, tint: [number, number], satAdd: number, light: number): string {
  const c = toHsla(parseColor(color))
  const l = light === 0 ? c.l : Math.min(0.96, Math.max(0.04, c.l + light))
  return css(hsla(tint[0], Math.min(tint[1] * 0.35 + satAdd, 0.5), l, c.a))
}

function derived(
  vars: Vars,
  mode: 'light' | 'dark',
  accent: Adaptive | null,
  tint: [number, number] | null,
): Vars {
  const v = (name: string) => String(vars[name])
  const t = (name: string, sat: number, light: number) =>
    tint ? tinted(v(name), tint, sat, light) : v(name)
  return {
    'app-bg': t('background', 0.05, 0.04),
    'app-sidebar': t('sidebar', 0.05, -0.04),
    'app-bar': t('bar', 0.05, 0),
    'app-primary': accent ? accent[mode] : v('primary'),
    'app-primary-foreground': accent ? '#ffffffff' : v('primary-foreground'),
  }
}

let applied = ''

/** Rewrite app theme tokens from accent override and cover tint (no-op if unchanged). */
export function applyPalette(accent: Adaptive | null, tint: [number, number] | null): void {
  const key = JSON.stringify([accent, tint])
  if (key === applied) {
    return
  }
  applied = key
  const theme: Theme = {
    cssVars: {
      theme: base.cssVars.theme,
      light: { ...LIGHT, ...derived(LIGHT, 'light', accent, tint) },
      dark: { ...DARK, ...derived(DARK, 'dark', accent, tint) },
    },
  }
  setTheme(theme)
}

/** Font family -> Tailwind class (`system-ui` -> `font-sans`): views have no `fontFamily` style, so font inherits via class. */
export function fontClass(family: string): string {
  if (family === 'system-ui') {
    return 'font-sans'
  }
  return `font-[${family.replaceAll('_', String.raw`\_`).replaceAll(' ', '_')}]`
}
