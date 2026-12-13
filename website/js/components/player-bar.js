/**
 * Bottom floating player bar: max width 880px, height 76px, radius 16px;
 * supports cover hover to open full-screen, progress drag, volume control,
 * loop mode toggle, favorite, and play queue popover.
 */

import { formatTime } from '../data.js'
import { t } from '../i18n.js'
import { iconSvg } from '../icons.js'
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
} from '../state.js'

import { coverPlaceholder } from './cover.js'
import { patchSlider, renderSlider, startSliderDrag } from './slider.js'

export function volumeFrac() {
  return state.muted ? 0 : state.volume
}

export function volumeIcon(size) {
  return iconSvg(volumeFrac() <= 0 ? 'mute' : 'volume', size)
}

function loopIconName() {
  if (state.loopMode === 'single') {
    return 'repeatOne'
  }
  if (state.loopMode === 'random') {
    return 'shuffle'
  }
  return 'repeat'
}

function renderQueuePopover() {
  if (!state.queueOpen) {
    return ''
  }
  const items = state.queueIds
    .map((id, idx) => {
      const track = getTrack(id)
      if (!track) {
        return ''
      }
      const active = track.id === state.currentId
      return `
        <button type="button" class="z-queue-item${active ? ' is-active' : ''}" data-queue-play="${track.id}">
          <span class="z-queue-idx">${active && state.playing ? iconSvg('wave', 13) : idx + 1}</span>
          <span class="z-queue-info">
            <span class="z-queue-title">${track.title}</span>
            <span class="z-queue-artist">${track.artist}</span>
          </span>
          <span class="z-queue-dur">${formatTime(track.duration)}</span>
        </button>
      `
    })
    .join('')

  return `
    <div class="z-queue-popover" role="dialog" aria-label="${t('demo.player.queueAria')}">
      <div class="z-queue-head">
        <span>${t('demo.player.queueTitle', { count: state.queueIds.length })}</span>
        <button type="button" class="z-icon-btn z-icon-btn-xs" data-bar-action="toggle-queue" aria-label="${t('demo.player.closeQueue')}">
          ${iconSvg('close', 13)}
        </button>
      </div>
      <div class="z-queue-list">${items}</div>
    </div>
  `
}

export function renderPlayerBar() {
  const track = getTrack()
  const frac = track && track.duration > 0 ? Math.min(1, state.currentTime / track.duration) : 0
  const volFrac = volumeFrac()
  const loopActive = state.loopMode !== 'list'

  return `
    <div class="z-bar-dock">
      <div class="z-bar">
        <div class="z-bar-left">
          <button type="button" class="z-bar-cover-btn" data-bar-action="expand" aria-label="${t('demo.player.expandAria')}" title="${t('demo.player.expandAria')}">
            ${coverPlaceholder({ size: 48, radius: 8, className: 'z-bar-cover' })}
            <span class="z-bar-cover-overlay">${iconSvg('expand', 18)}</span>
          </button>
          <div class="z-bar-meta">
            <div class="z-bar-title">${track ? track.title : t('demo.player.notPlaying')}</div>
            <div class="z-bar-artist">${track ? track.artist : t('demo.player.pickTrack')}</div>
          </div>
        </div>

        <div class="z-bar-center">
          <div class="z-bar-controls">
            <button type="button"
              class="z-icon-btn${loopActive ? ' is-accent' : ''}"
              data-bar-action="loop"
              title="${t('demo.player.loopTitle')}"
              aria-label="${t('demo.player.loopAria')}">
              ${iconSvg(loopIconName(), 14)}
            </button>
            <button type="button" class="z-icon-btn z-icon-btn-fg" data-bar-action="prev" title="${t('demo.player.prev')}" aria-label="${t('demo.player.prev')}">
              ${iconSvg('prevLine', 15)}
            </button>
            <button type="button" class="z-play-btn" data-bar-action="play" title="${t('demo.player.playPause')}" aria-label="${t('demo.player.playPauseAria')}">
              ${iconSvg(state.playing ? 'pauseMorph' : 'playMorph', 28)}
            </button>
            <button type="button" class="z-icon-btn z-icon-btn-fg" data-bar-action="next" title="${t('demo.player.next')}" aria-label="${t('demo.player.next')}">
              ${iconSvg('nextLine', 15)}
            </button>
            <button type="button"
              class="z-icon-btn z-like-btn${track?.liked ? ' is-liked' : ''}"
              data-bar-action="like"
              title="${t('demo.player.like')}"
              aria-label="${t('demo.player.likeAria')}">
              ${iconSvg(track?.liked ? 'heartFilled' : 'heart', 14)}
            </button>
          </div>

          <div class="z-bar-progress">
            <span class="z-time" data-bar-cur>${formatTime(state.currentTime)}</span>
            ${renderSlider({ frac, label: t('demo.player.progressAria'), attrs: 'data-slider="progress"' })}
            <span class="z-time z-time-end" data-bar-dur>${formatTime(track?.duration || 0)}</span>
          </div>
        </div>

        <div class="z-bar-right">
          <div class="z-bar-vol-wrap">
            <button type="button" class="z-icon-btn" data-bar-action="mute" title="${t('demo.player.mute')}" aria-label="${t('demo.player.mute')}">
              ${volumeIcon(16)}
            </button>
            ${renderSlider({ frac: volFrac, label: t('demo.player.volumeAria'), attrs: 'data-slider="volume"', className: 'z-vol-slider' })}
          </div>

          <div class="z-queue-anchor">
            <button type="button"
              class="z-icon-btn${state.queueOpen ? ' is-active' : ''}"
              data-bar-action="toggle-queue"
              title="${t('demo.player.queueAria')}"
              aria-label="${t('demo.player.queueAria')}">
              ${iconSvg('queue', 15)}
            </button>
            ${renderQueuePopover()}
          </div>

          <button type="button" class="z-icon-btn" data-bar-action="expand" title="${t('demo.player.fullScreen')}" aria-label="${t('demo.player.fullScreen')}">
            ${iconSvg('expand', 14)}
          </button>
        </div>
      </div>
    </div>
  `
}

/** Update only progress numbers and bar position to avoid rebuilding the player bar on playback ticks */
export function patchPlayerBarTime(rootEl) {
  const track = getTrack()
  if (!track) {
    return
  }
  const frac = track.duration > 0 ? Math.min(1, state.currentTime / track.duration) : 0
  const curEl = rootEl.querySelector('[data-bar-cur]')
  if (curEl) {
    curEl.textContent = formatTime(state.currentTime)
  }
  patchSlider(rootEl.querySelector('[data-slider="progress"]'), frac)
}

/** On volume change, patch only the slider and mute icon; keep an actively dragged slider intact */
export function patchPlayerBarVolume(rootEl) {
  patchSlider(rootEl.querySelector('[data-slider="volume"]'), volumeFrac())
  const muteBtn = rootEl.querySelector('[data-bar-action="mute"]')
  if (muteBtn) {
    muteBtn.innerHTML = volumeIcon(16)
  }
}

export function bindPlayerBarEvents(rootEl) {
  rootEl.addEventListener('click', (e) => {
    const qBtn = e.target.closest('[data-queue-play]')
    if (qBtn) {
      playTrack(qBtn.dataset.queuePlay)
      return
    }

    const btn = e.target.closest('[data-bar-action]')
    if (!btn) {
      return
    }
    const action = btn.dataset.barAction
    if (action === 'play') {
      togglePlay()
    } else if (action === 'prev') {
      prevTrack()
    } else if (action === 'next') {
      nextTrack()
    } else if (action === 'loop') {
      cycleLoopMode()
    } else if (action === 'like') {
      toggleLike()
    } else if (action === 'mute') {
      toggleMute()
    } else if (action === 'expand') {
      openFullPlayer()
    } else if (action === 'toggle-queue') {
      state.queueOpen = !state.queueOpen
      emit('queue')
    }
  })

  // Progress and volume bar pointer drag
  rootEl.addEventListener('pointerdown', (e) => {
    const slider = e.target.closest('[data-slider]')
    if (!slider) {
      return
    }
    if (slider.dataset.slider === 'volume') {
      startSliderDrag(e, slider, setVolume)
      return
    }
    startSliderDrag(e, slider, (frac) => {
      const track = getTrack()
      if (track) {
        seekTo(frac * track.duration)
      }
    })
  })
}
