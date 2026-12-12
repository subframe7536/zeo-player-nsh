// Theme accent color: preset accent or extracted from the current track's cover
// (formerly ui-store settings.rs `apply_accent` / `request_accent` / `drain_dominant`).
// Computed overrides and cover tint are applied to the app theme via `applyPalette`.

import { signal, effect, untracked } from 'nsh'
import { Covers } from 'zeo-core'

import { ownSubscription } from '../../hooks/native'
import type { PlayerStore } from '../../stores/player'
import type { SettingsStore } from '../../stores/settings'
import type { Adaptive } from '../../styles/color'
import { customAccent, accentOf, applyPalette } from '../../styles/theme'

const PRESETS: Record<string, number> = {
  red: 0xe5_26_3f,
  orange: 0xea_58_0c,
  green: 0x16_a3_4a,
  blue: 0x25_63_eb,
  purple: 0x93_33_ea,
}

/** Preset accent color (`null` for `neutral` / `cover`). */
function presetAccent(color: string): Adaptive | null {
  if (color === 'neutral' || color === 'cover') {
    return null
  }
  const value =
    PRESETS[color] ?? (color.startsWith('#') ? Number.parseInt(color.slice(1), 16) : Number.NaN)
  return Number.isFinite(value) ? customAccent(value) : null
}

export function createAppearanceStore(
  { currentPath }: Pick<PlayerStore, 'currentPath'>,
  { themeColor }: Pick<SettingsStore, 'themeColor'>,
) {
  /** Override accent color (`null` = theme default monochrome). */
  const accent = signal<Adaptive | null>(null)
  /** Raw dominant hue & saturation of the cover when following cover; `null` for presets / monochrome. */
  const tint = signal<[number, number] | null>(null)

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

  ownSubscription(
    Covers.onHue((done) => {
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
    }),
  )

  let applied = ''
  effect(() => {
    const color = accent()
    const coverTint = tint()
    const key = JSON.stringify([color, coverTint])
    if (key !== applied) {
      applied = key
      applyPalette(color, coverTint)
    }
  })

  return { accent }
}

export type AppearanceStore = ReturnType<typeof createAppearanceStore>
