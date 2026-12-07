// UI language: resolves system / English / Simplified Chinese and drives `nsh/i18n`.
import { computed, effect, localeSettings, platform } from "nsh";
import { setLocale, t } from "nsh/i18n";
import { config, type Language } from "./library";

export type ResolvedLocale = "en" | "zh-CN";

/** Resolve the active UI locale from config and system preferred languages (`en` or `zh-CN`). */
export function resolveLocale(
  pref: Language | undefined,
  systemLanguages: readonly string[] | null | undefined,
  fallbackLocale = "en",
): ResolvedLocale {
  if (pref === "en") return "en";
  if (pref === "zh-cn") return "zh-CN";
  const first = systemLanguages?.find((l) => l.trim().length > 0) ?? fallbackLocale;
  return first.toLowerCase().startsWith("zh") ? "zh-CN" : "en";
}

/** Currently active UI locale. */
export const activeLocale = computed<ResolvedLocale>(() =>
  resolveLocale(config().language, localeSettings().languages),
);

/** Whether the current UI locale is Simplified Chinese. */
export const isZh = computed<boolean>(() => activeLocale() === "zh-CN");

// Sync nsh/i18n when config or system languages change.
effect(() => {
  setLocale(activeLocale());
});

export function revealLabel(): string {
  return platform.os === "windows" ? t("shell.revealWindows") : t("shell.revealMac");
}

export { t };
