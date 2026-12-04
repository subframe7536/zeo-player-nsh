/**
 * 底部浮动播放条：参照 crates/ui-frame/src/bar.rs。
 * 最大宽 880px，高 76px，圆角 16px，支持封面悬停展开全屏、进度拖拽、音量调节、
 * 循环模式切换、喜欢与播放队列弹层。
 */

import { formatTime } from "../data.js";
import { iconSvg } from "../icons.js";
import {
  cycleLoopMode,
  emit,
  getTrack,
  nextTrack,
  openFullPlayer,
  playTrack,
  prevTrack,
  seekTo,
  setVolume,
  state,
  toggleLike,
  toggleMute,
  togglePlay,
} from "../state.js";
import { coverPlaceholder } from "./cover.js";
import { patchSlider, renderSlider, startSliderDrag } from "./slider.js";

export function volumeFrac() {
  return state.muted ? 0 : state.volume;
}

export function volumeIcon(size) {
  return iconSvg(volumeFrac() <= 0 ? "mute" : "volume", size);
}

function loopIconName() {
  if (state.loopMode === "single") return "repeatOne";
  if (state.loopMode === "random") return "shuffle";
  return "repeat";
}

function renderQueuePopover() {
  if (!state.queueOpen) return "";
  const items = state.queueIds
    .map((id, idx) => {
      const t = getTrack(id);
      if (!t) return "";
      const active = t.id === state.currentId;
      return `
        <button type="button" class="z-queue-item${active ? " is-active" : ""}" data-queue-play="${t.id}">
          <span class="z-queue-idx">${active && state.playing ? iconSvg("wave", 13) : idx + 1}</span>
          <span class="z-queue-info">
            <span class="z-queue-title">${t.title}</span>
            <span class="z-queue-artist">${t.artist}</span>
          </span>
          <span class="z-queue-dur">${formatTime(t.duration)}</span>
        </button>
      `;
    })
    .join("");

  return `
    <div class="z-queue-popover" role="dialog" aria-label="播放队列">
      <div class="z-queue-head">
        <span>播放队列 (${state.queueIds.length})</span>
        <button type="button" class="z-icon-btn z-icon-btn-xs" data-bar-action="toggle-queue" aria-label="关闭队列">
          ${iconSvg("close", 13)}
        </button>
      </div>
      <div class="z-queue-list">${items}</div>
    </div>
  `;
}

export function renderPlayerBar() {
  const track = getTrack();
  const frac = track && track.duration > 0 ? Math.min(1, state.currentTime / track.duration) : 0;
  const volFrac = volumeFrac();
  const loopActive = state.loopMode !== "list";

  return `
    <div class="z-bar-dock">
      <div class="z-bar">
        <div class="z-bar-left">
          <button type="button" class="z-bar-cover-btn" data-bar-action="expand" aria-label="展开全屏播放" title="展开全屏播放">
            ${coverPlaceholder({ size: 48, radius: 8, className: "z-bar-cover" })}
            <span class="z-bar-cover-overlay">${iconSvg("expand", 18)}</span>
          </button>
          <div class="z-bar-meta">
            <div class="z-bar-title">${track ? track.title : "未在播放"}</div>
            <div class="z-bar-artist">${track ? track.artist : "从曲库选一首开始"}</div>
          </div>
        </div>

        <div class="z-bar-center">
          <div class="z-bar-controls">
            <button type="button"
              class="z-icon-btn${loopActive ? " is-accent" : ""}"
              data-bar-action="loop"
              title="循环模式（顺序 / 单曲 / 随机）"
              aria-label="切换循环模式">
              ${iconSvg(loopIconName(), 14)}
            </button>
            <button type="button" class="z-icon-btn z-icon-btn-fg" data-bar-action="prev" title="上一首" aria-label="上一首">
              ${iconSvg("prevLine", 15)}
            </button>
            <button type="button" class="z-play-btn" data-bar-action="play" title="播放/暂停" aria-label="播放或暂停">
              ${iconSvg(state.playing ? "pause" : "play", 22)}
            </button>
            <button type="button" class="z-icon-btn z-icon-btn-fg" data-bar-action="next" title="下一首" aria-label="下一首">
              ${iconSvg("nextLine", 15)}
            </button>
            <button type="button"
              class="z-icon-btn z-like-btn${track?.liked ? " is-liked" : ""}"
              data-bar-action="like"
              title="喜欢"
              aria-label="喜欢当前曲目">
              ${iconSvg(track?.liked ? "heartFilled" : "heart", 14)}
            </button>
          </div>

          <div class="z-bar-progress">
            <span class="z-time" data-bar-cur>${formatTime(state.currentTime)}</span>
            ${renderSlider({ frac, label: "播放进度", attrs: 'data-slider="progress"' })}
            <span class="z-time z-time-end" data-bar-dur>${formatTime(track?.duration || 0)}</span>
          </div>
        </div>

        <div class="z-bar-right">
          <div class="z-bar-vol-wrap">
            <button type="button" class="z-icon-btn" data-bar-action="mute" title="静音" aria-label="静音">
              ${volumeIcon(16)}
            </button>
            ${renderSlider({ frac: volFrac, label: "音量", attrs: 'data-slider="volume"', className: "z-vol-slider" })}
          </div>

          <div class="z-queue-anchor">
            <button type="button"
              class="z-icon-btn${state.queueOpen ? " is-active" : ""}"
              data-bar-action="toggle-queue"
              title="播放队列"
              aria-label="播放队列">
              ${iconSvg("queue", 15)}
            </button>
            ${renderQueuePopover()}
          </div>

          <button type="button" class="z-icon-btn" data-bar-action="expand" title="全屏播放" aria-label="全屏播放">
            ${iconSvg("expand", 14)}
          </button>
        </div>
      </div>
    </div>
  `;
}

/** 仅更新进度数字与进度条位置，避免播放 tick 时重建整个播放条 DOM */
export function patchPlayerBarTime(rootEl) {
  const track = getTrack();
  if (!track) return;
  const frac = track.duration > 0 ? Math.min(1, state.currentTime / track.duration) : 0;
  const curEl = rootEl.querySelector("[data-bar-cur]");
  if (curEl) curEl.textContent = formatTime(state.currentTime);
  patchSlider(rootEl.querySelector('[data-slider="progress"]'), frac);
}

/** 音量变化只 patch 滑条与静音图标，拖动中的滑条节点保持不变 */
export function patchPlayerBarVolume(rootEl) {
  patchSlider(rootEl.querySelector('[data-slider="volume"]'), volumeFrac());
  const muteBtn = rootEl.querySelector('[data-bar-action="mute"]');
  if (muteBtn) muteBtn.innerHTML = volumeIcon(16);
}

export function bindPlayerBarEvents(rootEl) {
  rootEl.addEventListener("click", (e) => {
    const qBtn = e.target.closest("[data-queue-play]");
    if (qBtn) {
      playTrack(qBtn.dataset.queuePlay);
      return;
    }

    const btn = e.target.closest("[data-bar-action]");
    if (!btn) return;
    const action = btn.dataset.barAction;
    if (action === "play") togglePlay();
    else if (action === "prev") prevTrack();
    else if (action === "next") nextTrack();
    else if (action === "loop") cycleLoopMode();
    else if (action === "like") toggleLike();
    else if (action === "mute") toggleMute();
    else if (action === "expand") openFullPlayer();
    else if (action === "toggle-queue") {
      state.queueOpen = !state.queueOpen;
      emit("queue");
    }
  });

  // 进度条与音量条指针拖拽
  rootEl.addEventListener("pointerdown", (e) => {
    const slider = e.target.closest("[data-slider]");
    if (!slider) return;
    if (slider.dataset.slider === "volume") {
      startSliderDrag(e, slider, setVolume);
      return;
    }
    startSliderDrag(e, slider, (frac) => {
      const track = getTrack();
      if (track) seekTo(frac * track.duration);
    });
  });
}
