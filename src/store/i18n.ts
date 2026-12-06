// 界面语言：解析「跟随系统 / English / 简体中文」，驱动 `nsh/i18n` 与 Rust 层语言镜像。
import { computed, effect, localeSettings } from "nsh";
import { setLocale, t } from "nsh/i18n";
import { Shell } from "zeo-native";
import { config, type Language } from "./library";

export type ResolvedLocale = "en" | "zh-CN";

/** 按配置与系统首选语言解析出实际界面语言（仅支持 `en` 与 `zh-CN`）。 */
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

/** 当前生效的界面语言。 */
export const activeLocale = computed<ResolvedLocale>(() =>
  resolveLocale(config().language, localeSettings().languages),
);

/** 当前界面是否为简体中文。 */
export const isZh = computed<boolean>(() => activeLocale() === "zh-CN");

// 配置或系统语言变化时，同步 nsh/i18n 与 Rust 层。
effect(() => {
  const loc = activeLocale();
  setLocale(loc);
  Shell.syncLocale(loc);
});

export { t };
