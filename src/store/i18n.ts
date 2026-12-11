// UI language: applies the Language setting (system / English / Simplified Chinese) to `nsh/i18n`.
// Views that must rebuild on a language change read `locale()` from `nsh`, which follows it.
import { computed, effect, platform } from 'nsh'
import { setLocale, t } from 'nsh/i18n'

import { config } from './library'
import type { Language } from './library'

/** Dictionary (`locales/*.json`) each setting pins; "system" pins none. The Chinese one is
 * `zh` so NSH's prefix matching maps system tags like `zh-Hans-CN` to it (see `upstream.md`). */
const PINNED: Record<Language, 'en' | 'zh' | null> = { system: null, en: 'en', 'zh-cn': 'zh' }

const pinned = computed(() => PINNED[config().language] ?? null)

// "system" clears the override instead of pinning a resolved tag: `setLocale` moves its tag
// to the front of `localeSettings().languages`, so the system's own order is lost once pinned.
effect(() => setLocale(pinned()))

/** "Show in Finder" / "Show in Explorer". */
export function revealLabel(): string {
  return platform.os === 'windows' ? t('shell.revealWindows') : t('shell.revealMac')
}
