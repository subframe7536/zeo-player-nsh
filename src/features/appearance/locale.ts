// UI language: applies the Language setting (system / English / Simplified Chinese) to `nsh/i18n`.
// Views that must rebuild on a language change read `locale()` from `nsh`, which follows it.

import { platform, computed, effect, cleanup } from 'nsh'
import { t, setLocale } from 'nsh/i18n'

import type { SettingsStore, Language } from '../../stores/settings'

/** "Show in Finder" / "Show in Explorer". */
export function revealLabel(): string {
  return platform.os === 'windows' ? t('shell.revealWindows') : t('shell.revealMac')
}

export function setupLocale({ config }: Pick<SettingsStore, 'config'>) {
  /** Dictionary (`locales/*.json`) each setting pins; "system" pins none. The Chinese one is
   * `zh` so NSH's prefix matching maps system tags like `zh-Hans-CN` to it (see `upstream.md`). */
  const PINNED: Record<Language, 'en' | 'zh' | null> = { system: null, en: 'en', 'zh-cn': 'zh' }

  const pinned = computed(() => PINNED[config().language] ?? null)

  let active = true
  cleanup(() => {
    active = false
  })

  // "system" clears the override instead of pinning a resolved tag: `setLocale` moves its tag
  // to the front of `localeSettings().languages`, so the system's own order is lost once pinned.
  // Deferred out of the effect run because NSH's `setLocale` updates reactive locale/env state.
  effect(() => {
    const tag = pinned()
    queueMicrotask(() => {
      if (active) {
        setLocale(tag)
      }
    })
  })
}
