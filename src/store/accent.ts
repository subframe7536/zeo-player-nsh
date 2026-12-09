// Theme accent color: preset accent or extracted from the current track's cover
// (formerly ui-store settings.rs `apply_accent` / `request_accent` / `drain_dominant`).
// Computed overrides and cover tint are applied to the app theme via `applyPalette`.
import { effect, signal, untracked } from 'nsh'
import { Covers } from 'zeo-native'

import type { Adaptive } from '../ui/color'
import { accentOf, applyPalette, customAccent } from '../ui/theme'

import { currentPath } from './engine'
import { themeColor } from './library'

/** Override accent color (`null` = theme default monochrome). */
export const accent = signal<Adaptive | null>(null)
/** Raw dominant hue & saturation of the cover when following cover; `null` for presets / monochrome. */
export const tint = signal<[number, number] | null>(null)

const PRESETS: Record<string, number> = {
  red: 0xe5_26_3f,
  orange: 0xea_58_0c,
  green: 0x16_a3_4a,
  blue: 0x25_63_eb,
  purple: 0x93_33_ea,
}

/** Preset accent color (`null` for `neutral` / `cover`). */
export function presetAccent(color: string): Adaptive | null {
  if (color === 'neutral' || color === 'cover') {
    return null
  }
  const value =
    PRESETS[color] ?? (color.startsWith('#') ? Number.parseInt(color.slice(1), 16) : Number.NaN)
  return Number.isFinite(value) ? customAccent(value) : null
}

function setHue(hue: { hue: number; saturation: number } | null): void {
  if (hue) {
    accent.set(accentOf(hue.hue, hue.saturation))
    tint.set([hue.hue, hue.saturation])
  } else {
    accent.set(null)
    tint.set(null)
  }
}

/** Follow cover: read the current track's dominant hue (written to DB during scan,
 * read synchronously); if missing, ask the cover worker pool to compute it and
 * deliver via `onHue`. Falls back to theme default when no track is playing. */
function requestAccent(path: string | null): void {
  if (path === null || path === undefined) {
    setHue(null)
    return
  }
  const hue = Covers.artHue(path)
  setHue(hue)
  if (!hue) {
    Covers.requestHue(path)
  }
}

effect(() => {
  const mode = themeColor()
  const path = currentPath()
  untracked(() => {
    if (mode === 'cover') {
      requestAccent(path)
    } else {
      accent.set(presetAccent(mode))
      tint.set(null)
    }
  })
})

void Covers.onHue((done) => {
  if (untracked(themeColor) === 'cover' && untracked(currentPath) === done.path) {
    setHue(
      done.hue !== null &&
        done.hue !== undefined &&
        done.saturation !== null &&
        done.saturation !== undefined
        ? { hue: done.hue, saturation: done.saturation }
        : null,
    )
  }
})

effect(() => applyPalette(accent(), tint()))
