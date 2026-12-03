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
  const volFrac = state.muted ? 0 : state.volume;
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
            <div class="z-slider" data-slider="progress" role="slider" aria-label="播放进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(frac * 100)}">
              <div class="z-slider-track">
                <div class="z-slider-fill" data-bar-fill style="width:${(frac * 100).toFixed(2)}%"></div>
                <div class="z-slider-thumb" data-bar-thumb style="left:${(frac * 100).toFixed(2)}%"></div>
              </div>
            </div>
            <span class="z-time z-time-end" data-bar-dur>${formatTime(track?.duration || 0)}</span>
          </div>
        </div>

        <div class="z-bar-right">
          <div class="z-bar-vol-wrap">
            <button type="button" class="z-icon-btn" data-bar-action="mute" title="静音" aria-label="静音">
              ${iconSvg(volFrac <= 0 ? "mute" : "volume", 16)}
            </button>
            <div class="z-slider z-vol-slider" data-slider="volume" role="slider" aria-label="音量" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(volFrac * 100)}">
              <div class="z-slider-track">
                <div class="z-slider-fill z-slider-fill-muted" style="width:${(volFrac * 100).toFixed(1)}%"></div>
                <div class="z-slider-thumb" style="left:${(volFrac * 100).toFixed(1)}%"></div>
              </div>
            </div>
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
  const pct = `${(frac * 100).toFixed(2)}%`;
  const curEl = rootEl.querySelector("[data-bar-cur]");
  const fillEl = rootEl.querySelector("[data-bar-fill]");
  const thumbEl = rootEl.querySelector("[data-bar-thumb]");
  if (curEl) curEl.textContent = formatTime(state.currentTime);
  if (fillEl) fillEl.style.width = pct;
  if (thumbEl) thumbEl.style.left = pct;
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
    const kind = slider.dataset.slider;
    const updateFromClientX = (clientX) => {
      const rect = slider.getBoundingClientRect();
      const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
      if (kind === "progress") {
        const track = getTrack();
        if (track) seekTo(frac * track.duration);
      } else if (kind === "volume") {
        setVolume(frac);
      }
    };
    updateFromClientX(e.clientX);
    const onMove = (ev) => updateFromClientX(ev.clientX);
    const onUp = () => {
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
  });
}
