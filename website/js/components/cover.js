/**
 * 封面占位组件：参照 crates/ui-components/src/cover.rs，
 * 全部封面统一使用柔和底色 + 占位图标替代真实图片。
 */

import { iconSvg } from "../icons.js";

/**
 * 方形封面占位（音符图标）。
 * @param {object} opts
 * @param {number|null} opts.size 边长（px）；null 表示 w-full aspect-square
 * @param {number} opts.radius 圆角（px）
 * @param {boolean} [opts.dark] 是否为全屏深色封面样式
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
 * 圆形艺术家头像占位（人像图标）。
 */
export function avatarPlaceholder({ className = "" } = {}) {
  const cls = ["z-avatar", className].filter(Boolean).join(" ");
  return `<div class="${cls}" aria-hidden="true">${iconSvg("person", 34)}</div>`;
}

/**
 * 音质 / CUE 描边小徽章（参照 crates/ui-components/src/tracks.rs）。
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
