// Theme accent color: preset accent or extracted from the current track's cover
// (formerly ui-store settings.rs `apply_accent` / `request_accent` / `drain_dominant`).
// Computed overrides and cover tint are applied to the app theme via `applyPalette`.

import { linkedSignal, computed, effect, untracked, cleanup, platform } from 'nsh'
import type { MacOsBackdrop } from 'nsh'
import type { Backdrop } from 'nsh/desktop'
import { Covers } from 'zeo-core'
import { Shell } from 'zeo-desktop'

import { ownSubscription } from '../../hooks/native'
import type { PlayerStore } from '../../stores/player'
import type { SettingsStore, WindowBackdrop } from '../../stores/settings'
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

/** Map app backdrop setting to NSH `<Window backdrop>` (Windows only; macOS uses `<Window transparent>` + per-view `macos={{ backdrop }}`). */
export function nshBackdrop(mode: WindowBackdrop): Backdrop {
  if (platform.os === 'macos') {
    return 'none'
  }
  switch (mode) {
    case 'mica':
      return 'window'
    case 'mica_alt':
      return 'sidebar'
    case 'acrylic':
      return 'popover'
    default:
      return 'none'
  }
}

export function createAppearanceStore(
  { currentPath }: Pick<PlayerStore, 'currentPath'>,
  { themeColor, windowBackdrop }: Pick<SettingsStore, 'themeColor' | 'windowBackdrop'>,
) {
  const backdropSupported = Shell.supportsBackdrop()
  const initialBackdrop = untracked(windowBackdrop)
  /** Active backdrop after accounting for OS support and Windows initial-open composition. */
  const effectiveBackdrop = computed<WindowBackdrop>(() => {
    if (!backdropSupported) {
      return 'none'
    }
    if (platform.os === 'windows' && initialBackdrop === 'none') {
      return 'none'
    }
    return windowBackdrop()
  })
  const backdropActive = computed(() => effectiveBackdrop() !== 'none')
  // macOS uses per-view `NSVisualEffectView` (`behindWindow`), which requires a transparent window.
  const windowTransparent = computed(() => platform.os === 'macos' && backdropActive())
  const macBackdrop = computed<{ sidebar?: MacOsBackdrop; content?: MacOsBackdrop }>(
    (): { sidebar?: MacOsBackdrop; content?: MacOsBackdrop } => {
    if (platform.os !== 'macos') {
      return {}
    }
    switch (effectiveBackdrop()) {
      case 'none':
        return {}
      case 'mica':
        return {
          sidebar: {
            material: 'sidebar',
            blending: 'behindWindow',
            state: 'followsWindowActiveState',
          },
        }
      case 'mica_alt':
        return {
          sidebar: {
            material: 'sidebar',
            blending: 'behindWindow',
            state: 'followsWindowActiveState',
          },
          content: {
            material: 'underWindowBackground',
            blending: 'behindWindow',
            state: 'followsWindowActiveState',
          },
        }
      case 'acrylic':
        return {
          sidebar: { material: 'hudWindow', blending: 'behindWindow', state: 'active' },
          content: { material: 'hudWindow', blending: 'behindWindow', state: 'active' },
        }
    }
  })
  // Mica already has a subtle wallpaper tint; acrylic needs more contrast over other windows.
  // On macOS, "Sidebar" keeps the main content opaque (HIG standard); "Soft" & "Frosted" use distinct view materials with high content opacity.
  const backdropTint = computed(() => {
    if (platform.os === 'windows') {
      switch (effectiveBackdrop()) {
        case 'none':
          return { sidebar: 1, content: 1 }
        case 'mica':
          return { sidebar: 0.2, content: 0.9 }
        case 'mica_alt':
          return { sidebar: 0.4, content: 0.8 }
        case 'acrylic':
          return { sidebar: 0.62, content: 0.75 }
      }
    }
    switch (effectiveBackdrop()) {
      case 'none':
        return { sidebar: 1, content: 1 }
      case 'mica':
        return { sidebar: 0.08, content: 1 }
      case 'mica_alt':
        return { sidebar: 0.1, content: 0.35 }
      case 'acrylic':
        return { sidebar: 0.1, content: 0.58 }
    }
  })
  const contentTranslucent = computed(() => backdropTint().content < 1)
  const needsBackdropRestart = computed(
    () =>
      platform.os === 'windows' &&
      backdropSupported &&
      initialBackdrop === 'none' &&
      windowBackdrop() !== 'none',
  )
  /** Dominant hue & saturation extracted for the current track when following cover. */
  const coverHue = linkedSignal<{ hue: number; saturation: number } | null>(() => {
    if (themeColor() !== 'cover') {
      return null
    }
    const path = currentPath()
    return path !== null && path !== undefined ? Covers.artHue(path) : null
  })

  /** Override accent color (`null` = theme default monochrome; updated directly during custom color drag). */
  const accent = linkedSignal<Adaptive | null>(() => {
    const mode = themeColor()
    if (mode === 'cover') {
      const hue = coverHue()
      return hue ? accentOf(hue.hue, hue.saturation) : null
    }
    return presetAccent(mode)
  })

  /** Raw dominant hue & saturation of the cover when following cover; `null` for presets / monochrome. */
  const tint = computed<[number, number] | null>(() => {
    if (themeColor() !== 'cover') {
      return null
    }
    const hue = coverHue()
    return hue ? ([hue.hue, hue.saturation] as [number, number]) : null
  })

  // Trigger background dominant-hue extraction when cover-following is active and DB cache misses.
  effect(() => {
    const mode = themeColor()
    const path = currentPath()
    if (mode === 'cover' && path !== null && path !== undefined && !untracked(coverHue)) {
      Covers.requestHue(path)
    }
  })

  ownSubscription(
    Covers.onHue((done) => {
      if (untracked(themeColor) === 'cover' && untracked(currentPath) === done.path) {
        coverHue.set(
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

  let active = true
  cleanup(() => {
    active = false
  })
  let applied = ''
  effect(() => {
    const color = accent()
    const coverTint = tint()
    const key = JSON.stringify([color, coverTint])
    if (key !== applied) {
      applied = key
      // `setTheme` inside `applyPalette` writes NSH's ambient token signal; run outside the effect frame.
      queueMicrotask(() => {
        if (active) {
          applyPalette(color, coverTint)
        }
      })
    }
  })

  return {
    accent,
    backdropSupported,
    effectiveBackdrop,
    backdropActive,
    windowTransparent,
    macBackdrop,
    backdropTint,
    contentTranslucent,
    needsBackdropRestart,
  }
}

export type AppearanceStore = ReturnType<typeof createAppearanceStore>
