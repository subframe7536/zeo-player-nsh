/**
 * 「全屏播放」浮层：严格参照 crates/ui-now-playing/src/{lib,column/*,lyrics/*}.rs。
 * - 打开动画：380ms cubic-bezier(0.22, 1, 0.36, 1)，opacity 0→1 + translateY(56px→0)
 * - 收起动画：240ms cubic-bezier(0.4, 0, 1, 1)，opacity 1→0 + translateY(0→56px)
 * - 切歌过渡：左列 36px 方向滑入（420ms），歌词列 21.6px 滑入（480ms）
 * - 波形进度条：64 根圆头竖条、450ms ease-out-cubic 长高补间、支持点击/拖拽 seek
 * - 逐行歌词：锚定在视口 35% 处，远离清晰带渐进模糊（悬停清晰），上下边缘渐变淡出，支持单曲偏移微调
 */

import { formatAudioSpecs, formatTime } from "../data.js";
import { iconSvg } from "../icons.js";
import {
  closeFullPlayer,
  cycleLoopMode,
  finishCloseFullPlayer,
  getTrack,
  nextTrack,
  nudgeLyricsOffset,
  prevTrack,
  seekTo,
  setVolume,
  showToast,
  state,
  toggleLike,
  toggleMute,
  togglePlay,
} from "../state.js";
import { coverPlaceholder } from "../components/cover.js";

const OUT_MS = 240;
let closeTimer = null;
let lastActiveLyricIdx = -1;

function loopIconName() {
  if (state.loopMode === "single") return "repeatOne";
  if (state.loopMode === "random") return "shuffle";
  return "repeat";
}

function fmtOffset(ms) {
  if (ms === 0) return "0s";
  const sign = ms < 0 ? "−" : "+";
  return `${sign}${(Math.abs(ms) / 1000).toFixed(1)}s`;
}

function activeLyricIndex(track) {
  if (!track || !track.lyrics.length) return -1;
  const effectiveTime = state.currentTime + state.lyricsOffsetMs / 1000;
  let idx = 0;
  for (let i = 0; i < track.lyrics.length; i++) {
    if (track.lyrics[i].time <= effectiveTime + 0.15) idx = i;
    else break;
  }
  return idx;
}

function renderTags(track) {
  const pills = [];
  if (track.quality) pills.push({ text: track.quality, strong: true });
  if (track.year) pills.push({ text: track.year, strong: false });
  if (track.genre) {
    track.genre
      .split("/")
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 2)
      .forEach((g) => pills.push({ text: g, strong: false }));
  }
  if (track.codec) pills.push({ text: track.codec, strong: false });

  return pills
    .map((p) => `<span class="z-np-tag${p.strong ? " is-strong" : ""}">${p.text}</span>`)
    .join("");
}

function renderWaveform(track, animateGrow = false) {
  const bars = track.waveform;
  const frac = track.duration > 0 ? Math.min(1, state.currentTime / track.duration) : 0;
  const pct = (frac * 100).toFixed(2);
  const barSpans = bars
    .map((amp, i) => {
      const h = Math.max(15, Math.round(amp * 100));
      const delay = animateGrow ? `animation-delay:${Math.min(120, i * 2)}ms;` : "";
      return `<span class="z-wave-bar${animateGrow ? " is-growing" : ""}" style="height:${h}%;${delay}"></span>`;
    })
    .join("");

  return `
    <div class="z-wave-scrub" data-np-wave role="slider" aria-label="波形播放进度" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(frac * 100)}">
      <div class="z-wave-layer z-wave-dim">${barSpans}</div>
      <div class="z-wave-layer z-wave-lit" data-np-wave-lit style="clip-path:inset(0 ${(100 - frac * 100).toFixed(2)}% 0 0)">${barSpans}</div>
    </div>
  `;
}

function renderLyricsColumn(track) {
  const activeIdx = activeLyricIndex(track);
  const linesHtml = track.lyrics
    .map((line, i) => {
      const dist = Math.abs(i - activeIdx);
      const isActive = i === activeIdx;
      const blur = dist <= 1 ? 0 : Math.min(3.5, (dist - 1) * 1.1);
      return `
        <button type="button"
          class="z-lyric-line${isActive ? " is-active" : ""}"
          data-np-lyric="${line.time}"
          data-lyric-idx="${i}"
          style="--line-blur:${blur.toFixed(1)}px">
          <span class="z-lyric-orig">${line.text}</span>
          ${line.trans ? `<span class="z-lyric-trans">${line.trans}</span>` : ""}
        </button>
      `;
    })
    .join("");

  return `
    <div class="z-np-right" data-np-right>
      <div class="z-lyrics-mask">
        <div class="z-lyrics-scroller" data-np-lyrics-scroll>
          <div class="z-lyrics-pad-top"></div>
          ${linesHtml}
          <div class="z-lyrics-pad-bottom"></div>
        </div>
      </div>
      <div class="z-offset-rail" aria-label="歌词时间偏移">
        <button type="button" class="z-np-dark-btn z-np-dark-sm" data-np-action="offset-plus" title="提前 0.5 秒" aria-label="歌词提前 0.5 秒">
          ${iconSvg("plus", 13)}
        </button>
        <button type="button" class="z-offset-val" data-np-action="offset-reset" title="点击重置偏移">
          ${fmtOffset(state.lyricsOffsetMs)}
        </button>
        <button type="button" class="z-np-dark-btn z-np-dark-sm" data-np-action="offset-minus" title="延后 0.5 秒" aria-label="歌词延后 0.5 秒">
          ${iconSvg("minus", 13)}
        </button>
      </div>
    </div>
  `;
}

export function renderNowPlayingMarkup(animateGrow = false) {
  const track = getTrack();
  if (!track) return "";
  const hasLyrics = track.lyrics.length > 0;
  const volFrac = state.muted ? 0 : state.volume;
  const loopActive = state.loopMode !== "list";

  return `
    <div class="z-np-backdrop" aria-hidden="true">
      <div class="z-np-ambient z-np-ambient-a"></div>
      <div class="z-np-ambient z-np-ambient-b"></div>
      <div class="z-np-scrim"></div>
    </div>

    <button type="button" class="z-np-close-btn" data-np-action="close" title="收起 (Esc)" aria-label="收起全屏播放">
      ${iconSvg("chevronDown", 18)}
    </button>

    <div class="z-np-body${hasLyrics ? "" : " is-centered"}">
      <div class="z-np-left-wrap">
        <div class="z-np-left">
          <div class="z-np-swap-info" data-np-swap-info>
            <div class="z-np-art-wrap">
              ${coverPlaceholder({ size: null, radius: 10, dark: true, className: "z-np-art" })}
            </div>

            <div class="z-np-title-row">
              <div class="z-np-title">${track.title}</div>
              <button type="button" class="z-np-dark-btn z-np-dark-sm" data-np-action="more" title="更多" aria-label="更多操作">
                ${iconSvg("more", 15)}
              </button>
            </div>

            <div class="z-np-meta-lines">
              <div class="z-np-meta-line">
                ${iconSvg("person", 13)}
                <span>${track.artist}</span>
              </div>
              <div class="z-np-meta-line">
                ${iconSvg("disc", 13)}
                <span>${track.album}</span>
              </div>
            </div>

            <div class="z-np-tags">${renderTags(track)}</div>
          </div>

          <div class="z-np-wave-block">
            ${renderWaveform(track, animateGrow)}
            <div class="z-np-time-row">
              <span class="z-np-time" data-np-cur>${formatTime(state.currentTime)}</span>
              <span class="z-np-specs">${formatAudioSpecs(track)}</span>
              <span class="z-np-time z-np-time-end" data-np-dur>${formatTime(track.duration)}</span>
            </div>
          </div>

          <div class="z-np-controls">
            <button type="button"
              class="z-np-dark-btn z-np-dark-side${loopActive ? " is-bright" : ""}"
              data-np-action="loop"
              title="循环模式"
              aria-label="循环模式">
              ${iconSvg(loopIconName(), 16)}
            </button>
            <button type="button" class="z-np-dark-btn z-np-dark-skip" data-np-action="prev" title="上一首" aria-label="上一首">
              ${iconSvg("prevLine", 18)}
            </button>
            <button type="button" class="z-np-dark-btn z-np-dark-play" data-np-action="play" title="播放/暂停" aria-label="播放或暂停">
              ${iconSvg(state.playing ? "pause" : "play", 28)}
            </button>
            <button type="button" class="z-np-dark-btn z-np-dark-skip" data-np-action="next" title="下一首" aria-label="下一首">
              ${iconSvg("nextLine", 18)}
            </button>
            <button type="button"
              class="z-np-dark-btn z-np-dark-side z-np-like${track.liked ? " is-liked" : ""}"
              data-np-action="like"
              title="喜欢"
              aria-label="喜欢">
              ${iconSvg(track.liked ? "heartFilled" : "heart", 16)}
            </button>
          </div>

          <div class="z-np-vol-row">
            <button type="button" class="z-np-dark-btn z-np-dark-sm" data-np-action="mute" title="静音" aria-label="静音">
              ${iconSvg(volFrac <= 0 ? "mute" : "volume", 15)}
            </button>
            <div class="z-slider z-np-slider" data-np-vol role="slider" aria-label="音量" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(volFrac * 100)}">
              <div class="z-slider-track">
                <div class="z-slider-fill" style="width:${(volFrac * 100).toFixed(1)}%"></div>
                <div class="z-slider-thumb" style="left:${(volFrac * 100).toFixed(1)}%"></div>
              </div>
            </div>
            <span class="z-np-vol-pct">${Math.round(volFrac * 100)}</span>
          </div>
        </div>
      </div>

      ${hasLyrics ? renderLyricsColumn(track) : ""}
    </div>
  `;
}

/** 将高亮歌词滚动到视口 35% 锚点（对应 crates/ui-now-playing/src/lyrics/rail.rs 的 ANCHOR = 0.35） */
export function scrollActiveLyric(overlayEl, smooth = true) {
  const scroller = overlayEl.querySelector("[data-np-lyrics-scroll]");
  if (!scroller) return;
  const active = scroller.querySelector(".z-lyric-line.is-active");
  if (!active) return;
  const target = active.offsetTop - scroller.clientHeight * 0.35 + active.clientHeight * 0.5;
  scroller.scrollTo({ top: Math.max(0, target), behavior: smooth ? "smooth" : "auto" });
}

/** 打开 / 关闭全屏时的动画控制，确保与真实 Rust 实现（IN 380ms / OUT 240ms + 56px 滑入）一致 */
export function syncNowPlayingOverlay(overlayEl, reason) {
  if (!overlayEl) return;

  if (reason === "full-open") {
    clearTimeout(closeTimer);
    overlayEl.hidden = false;
    overlayEl.classList.remove("is-closing", "is-visible");
    overlayEl.innerHTML = renderNowPlayingMarkup(true);
    lastActiveLyricIdx = activeLyricIndex(getTrack());
    // 强制一次 reflow 让初始状态（opacity:0, translateY(56px)）生效，再切到 is-visible 触发 380ms 缓动
    void overlayEl.offsetHeight;
    overlayEl.classList.add("is-visible");
    requestAnimationFrame(() => scrollActiveLyric(overlayEl, false));
    return;
  }

  if (reason === "full-close") {
    clearTimeout(closeTimer);
    overlayEl.classList.remove("is-visible");
    overlayEl.classList.add("is-closing");
    closeTimer = setTimeout(() => {
      overlayEl.hidden = true;
      overlayEl.classList.remove("is-closing");
      finishCloseFullPlayer();
    }, OUT_MS);
    return;
  }

  if (!state.fullOpen) return;

  if (reason === "time") {
    patchNowPlayingTime(overlayEl);
    return;
  }

  // 切歌时触发与 Swap 一致的左右滑入过渡
  if (reason === "track") {
    overlayEl.innerHTML = renderNowPlayingMarkup(true);
    const dir = state.swapDir || 1;
    const infoEl = overlayEl.querySelector("[data-np-swap-info]");
    const rightEl = overlayEl.querySelector("[data-np-right]");
    if (infoEl) {
      infoEl.style.transition = "none";
      infoEl.style.opacity = "0";
      infoEl.style.transform = `translateX(${dir * 36}px)`;
      void infoEl.offsetHeight;
      infoEl.style.transition =
        "opacity 320ms ease-out, transform 420ms cubic-bezier(0.22, 1, 0.36, 1)";
      infoEl.style.opacity = "1";
      infoEl.style.transform = "translateX(0)";
    }
    if (rightEl) {
      rightEl.style.transition = "none";
      rightEl.style.opacity = "0";
      rightEl.style.transform = `translateX(${dir * 21.6}px)`;
      void rightEl.offsetHeight;
      rightEl.style.transition =
        "opacity 320ms ease-out, transform 480ms cubic-bezier(0.22, 1, 0.36, 1)";
      rightEl.style.opacity = "1";
      rightEl.style.transform = "translateX(0)";
    }
    lastActiveLyricIdx = activeLyricIndex(getTrack());
    requestAnimationFrame(() => scrollActiveLyric(overlayEl, false));
    return;
  }

  // 其余状态更新（播放/暂停、音量、喜欢、偏移）
  overlayEl.innerHTML = renderNowPlayingMarkup(false);
  lastActiveLyricIdx = activeLyricIndex(getTrack());
  requestAnimationFrame(() => scrollActiveLyric(overlayEl, false));
}

export function patchNowPlayingTime(overlayEl) {
  const track = getTrack();
  if (!track) return;
  const frac = track.duration > 0 ? Math.min(1, state.currentTime / track.duration) : 0;
  const curEl = overlayEl.querySelector("[data-np-cur]");
  const litEl = overlayEl.querySelector("[data-np-wave-lit]");
  if (curEl) curEl.textContent = formatTime(state.currentTime);
  if (litEl) litEl.style.clipPath = `inset(0 ${(100 - frac * 100).toFixed(2)}% 0 0)`;

  if (track.lyrics.length) {
    const idx = activeLyricIndex(track);
    if (idx !== lastActiveLyricIdx) {
      lastActiveLyricIdx = idx;
      const lines = overlayEl.querySelectorAll("[data-lyric-idx]");
      lines.forEach((el) => {
        const i = Number(el.dataset.lyricIdx);
        const dist = Math.abs(i - idx);
        const blur = dist <= 1 ? 0 : Math.min(3.5, (dist - 1) * 1.1);
        el.classList.toggle("is-active", i === idx);
        el.style.setProperty("--line-blur", `${blur.toFixed(1)}px`);
      });
      scrollActiveLyric(overlayEl, true);
    }
  }
}

export function bindNowPlayingEvents(overlayEl) {
  overlayEl.addEventListener("click", (e) => {
    const lyricBtn = e.target.closest("[data-np-lyric]");
    if (lyricBtn) {
      const t = parseFloat(lyricBtn.dataset.npLyric);
      if (!Number.isNaN(t)) {
        seekTo(Math.max(0, t - state.lyricsOffsetMs / 1000));
        if (!state.playing) togglePlay();
      }
      return;
    }

    const actBtn = e.target.closest("[data-np-action]");
    if (!actBtn) return;
    const act = actBtn.dataset.npAction;
    if (act === "close") closeFullPlayer();
    else if (act === "play") togglePlay();
    else if (act === "prev") prevTrack();
    else if (act === "next") nextTrack();
    else if (act === "loop") cycleLoopMode();
    else if (act === "like") toggleLike();
    else if (act === "mute") toggleMute();
    else if (act === "offset-plus") nudgeLyricsOffset(500);
    else if (act === "offset-minus") nudgeLyricsOffset(-500);
    else if (act === "offset-reset") {
      state.lyricsOffsetMs = 0;
      nudgeLyricsOffset(0);
    } else if (act === "more") {
      showToast("支持查看文件位置、编辑曲目信息与切换波形/普通进度条");
    }
  });

  // 波形进度条与音量滑条拖拽
  overlayEl.addEventListener("pointerdown", (e) => {
    const wave = e.target.closest("[data-np-wave]");
    if (wave) {
      const update = (clientX) => {
        const rect = wave.getBoundingClientRect();
        const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
        const track = getTrack();
        if (track) seekTo(frac * track.duration);
      };
      update(e.clientX);
      const onMove = (ev) => update(ev.clientX);
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
      return;
    }

    const vol = e.target.closest("[data-np-vol]");
    if (vol) {
      const update = (clientX) => {
        const rect = vol.getBoundingClientRect();
        const frac = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
        setVolume(frac);
      };
      update(e.clientX);
      const onMove = (ev) => update(ev.clientX);
      const onUp = () => {
        window.removeEventListener("pointermove", onMove);
        window.removeEventListener("pointerup", onUp);
      };
      window.addEventListener("pointermove", onMove);
      window.addEventListener("pointerup", onUp);
    }
  });
}
