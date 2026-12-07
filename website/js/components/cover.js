/**
 * Cover placeholder components: all covers use a soft tinted background
 * with a placeholder icon instead of real artwork.
 */

import { iconSvg } from "../icons.js";

/**
 * Square cover placeholder (music note icon).
 * @param {object} opts
 * @param {number|null} opts.size side length (px); null means w-full aspect-square
 * @param {number} opts.radius border radius (px)
 * @param {boolean} [opts.dark] whether to use dark full-screen cover styling
 * @param {string} [opts.className]
 */
export function coverPlaceholder({ size = null, radius = 8, dark = false, className = "" } = {}) {
  const glyphSize = size ? Math.max(14, Math.min(96, Math.round(size * 0.38))) : 38;
  const style = size
    ? `width:${size}px;height:${size}px;border-radius:${radius}px;`
    : `border-radius:${radius}px;`;
  const cls = [
    "z-cover",
    size ? "" : "z-cover-fluid",
    dark ? "z-cover-dark" : "",
    className,
  ]
    .filter(Boolean)
    .join(" ");
  return `<div class="${cls}" style="${style}" aria-hidden="true">${iconSvg("note", dark ? 86 : glyphSize)}</div>`;
}

/**
 * Circular artist avatar placeholder (user icon).
 */
export function avatarPlaceholder({ className = "" } = {}) {
  const cls = ["z-avatar", className].filter(Boolean).join(" ");
  return `<div class="${cls}" aria-hidden="true">${iconSvg("person", 34)}</div>`;
}

/**
 * Outlined quality / CUE badge.
 */
export function qualityBadgeHtml(track) {
  let out = "";
  if (track.isCue) {
    out += '<span class="z-badge z-badge-cue">CUE</span>';
  }
  if (track.quality) {
    const cls =
      track.quality === "HQ"
        ? "z-badge-hq"
        : track.quality === "SQ"
          ? "z-badge-sq"
          : track.quality === "Hi-Res"
            ? "z-badge-hires"
            : "";
    out += `<span class="z-badge ${cls}">${track.quality}</span>`;
  }
  return out;
}
