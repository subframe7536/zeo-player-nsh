// UI language: resolves system / English / Simplified Chinese and drives `nsh/i18n`.
import { computed, effect, localeSettings, platform } from 'nsh'
import { setLocale, t } from 'nsh/i18n'

import { config } from './library'
import type { Language } from './library'

export type ResolvedLocale = 'en' | 'zh-CN'

/** Resolve the active UI locale from config and system preferred languages (`en` or `zh-CN`). */
export function resolveLocale(
  pref: Language | undefined,
  systemLanguages: ReadonlyArray<string> | null | undefined,
  fallbackLocale = 'en',
): ResolvedLocale {
  if (pref === 'en') {
    return 'en'
  }
  if (pref === 'zh-cn') {
    return 'zh-CN'
  }
  const first = systemLanguages?.find((l) => l.trim().length > 0) ?? fallbackLocale
  return first.toLowerCase().startsWith('zh') ? 'zh-CN' : 'en'
}

/** UI language preference from config. */
const languagePref = computed(() => config().language)

// Sync nsh/i18n with the preference. "system" must clear the override (`null`)
// rather than pin a resolved tag: an override is moved to the front of
// `localeSettings().languages`, so resolving "system" from that list would keep
// returning the previously chosen language. The Chinese dictionary is `zh` so that
// NSH's own prefix matching maps system tags like `zh-Hans-CN` to it.
effect(() => {
  const pref = languagePref()
  setLocale(pref === 'en' ? 'en' : pref === 'zh-cn' ? 'zh' : null)
})

/** Currently active UI locale (with no override active in "system" mode, `languages` is the system list). */
export const activeLocale = computed<ResolvedLocale>(() => {
  const pref = languagePref()
  return pref === 'en' || pref === 'zh-cn'
    ? resolveLocale(pref, null)
    : resolveLocale(pref, localeSettings().languages)
})

export function revealLabel(): string {
  return platform.os === 'windows' ? t('shell.revealWindows') : t('shell.revealMac')
}

export { t }
