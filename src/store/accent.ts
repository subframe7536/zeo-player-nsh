// 主题色：预设强调色或跟随当前曲目封面的主色调（原 ui-store 的 settings.rs
// apply_accent / request_accent / drain_dominant）。算好的覆盖色与封面染色经
// `applyPalette` 写进应用主题。
import { effect, signal, untracked } from "nsh";
import { Covers } from "zeo-native";
import { accentOf, applyPalette, customAccent } from "../ui/theme";
import type { Adaptive } from "../ui/color";
import { currentPath } from "./engine";
import { config } from "./library";

/** 覆盖的强调色（`null`：主题默认黑白）。 */
export const accent = signal<Adaptive | null>(null);
/** 「跟随封面」时封面的原始主色调（色相、饱和度）；预设色 / 黑白时 `null`。 */
export const tint = signal<[number, number] | null>(null);

const PRESETS: Record<string, number> = {
  red: 0xe5263f,
  orange: 0xea580c,
  green: 0x16a34a,
  blue: 0x2563eb,
  purple: 0x9333ea,
};

/** 预设强调色（`neutral` / `cover` 为 `null`）。 */
export function presetAccent(color: string): Adaptive | null {
  if (color === "neutral" || color === "cover") return null;
  const value = PRESETS[color] ?? (color.startsWith("#") ? parseInt(color.slice(1), 16) : NaN);
  return Number.isFinite(value) ? customAccent(value) : null;
}

function setHue(hue: { hue: number; saturation: number } | null): void {
  if (hue) {
    accent.set(accentOf(hue.hue, hue.saturation));
    tint.set([hue.hue, hue.saturation]);
  } else {
    accent.set(null);
    tint.set(null);
  }
}

/** 跟随封面：取当前曲目的主色调（扫描时已写进数据库，同步读）；库里没有就让
 * 封面工作线程补算，结果经 `onHue` 回来。没有曲目时回主题色。 */
function requestAccent(path: string | null): void {
  if (path == null) {
    setHue(null);
    return;
  }
  const hue = Covers.artHue(path);
  setHue(hue);
  if (!hue) Covers.requestHue(path);
}

effect(() => {
  const mode = config().theme_color;
  const path = currentPath();
  untracked(() => {
    if (mode === "cover") {
      requestAccent(path);
    } else {
      accent.set(presetAccent(mode));
      tint.set(null);
    }
  });
});

Covers.onHue((done) => {
  if (untracked(() => config().theme_color) === "cover" && untracked(currentPath) === done.path) {
    setHue(done.hue != null && done.saturation != null ? { hue: done.hue, saturation: done.saturation } : null);
  }
});

effect(() => applyPalette(accent(), tint()));
