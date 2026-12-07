// Theme accent color: preset accent or extracted from the current track's cover
// (formerly ui-store settings.rs `apply_accent` / `request_accent` / `drain_dominant`).
// Computed overrides and cover tint are applied to the app theme via `applyPalette`.
import { effect, signal, untracked } from "nsh";
import { Covers } from "zeo-native";
import { accentOf, applyPalette, customAccent } from "../ui/theme";
import type { Adaptive } from "../ui/color";
import { currentPath } from "./engine";
import { config } from "./library";

/** Override accent color (`null` = theme default monochrome). */
export const accent = signal<Adaptive | null>(null);
/** Raw dominant hue & saturation of the cover when following cover; `null` for presets / monochrome. */
export const tint = signal<[number, number] | null>(null);

const PRESETS: Record<string, number> = {
  red: 0xe5263f,
  orange: 0xea580c,
  green: 0x16a34a,
  blue: 0x2563eb,
  purple: 0x9333ea,
};

/** Preset accent color (`null` for `neutral` / `cover`). */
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

/** Follow cover: read the current track's dominant hue (written to DB during scan,
 * read synchronously); if missing, ask the cover worker pool to compute it and
 * deliver via `onHue`. Falls back to theme default when no track is playing. */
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
