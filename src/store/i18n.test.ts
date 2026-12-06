// `src/store/i18n` 与 `locales/*.json` 的单元测试：校验语言解析逻辑以及
// `en.json` / `zh-CN.json` 的键与占位符完全一致。
import { expect, test } from "nsh/test";
import en from "../../locales/en.json";
import zhCn from "../../locales/zh-CN.json";
import { resolveLocale } from "./i18n";

function flatten(obj: Record<string, unknown>, prefix = ""): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (typeof v === "string") {
      out[key] = v;
    } else if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      Object.assign(out, flatten(v as Record<string, unknown>, key));
    } else {
      throw new Error(`Unexpected locale value at ${key}`);
    }
  }
  return out;
}

function placeholders(s: string): string[] {
  return [...s.matchAll(/%\{([^}]+)\}/g)].map((m) => m[1]).sort();
}

test("en.json 与 zh-CN.json 键和占位符完全一致", () => {
  const enFlat = flatten(en as unknown as Record<string, unknown>);
  const zhFlat = flatten(zhCn as unknown as Record<string, unknown>);

  const enKeys = Object.keys(enFlat).sort();
  const zhKeys = Object.keys(zhFlat).sort();
  expect(enKeys).toEqual(zhKeys);

  for (const k of enKeys) {
    if (k !== "home.unitTracks") expect(enFlat[k].trim().length).toBeGreaterThan(0);
    expect(zhFlat[k].trim().length).toBeGreaterThan(0);
    expect(placeholders(enFlat[k])).toEqual(placeholders(zhFlat[k]));
  }
});

test("resolveLocale 按配置与系统语言解析", () => {
  expect(resolveLocale("en", ["zh-Hans-CN"])).toBe("en");
  expect(resolveLocale("zh-cn", ["en-US"])).toBe("zh-CN");
  expect(resolveLocale("system", ["zh-Hans-CN", "en-US"])).toBe("zh-CN");
  expect(resolveLocale("system", ["zh-CN"])).toBe("zh-CN");
  expect(resolveLocale("system", ["en-US", "zh-CN"])).toBe("en");
  expect(resolveLocale("system", ["ja-JP"])).toBe("en");
  expect(resolveLocale("system", [], "zh-CN")).toBe("zh-CN");
  expect(resolveLocale(undefined, null)).toBe("en");
});
