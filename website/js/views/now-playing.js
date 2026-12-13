/**
 * Full-screen Now Playing overlay:
 * - Open animation: 380ms cubic-bezier(0.22, 1, 0.36, 1), opacity 0->1 + translateY(56px->0)
 * - Close animation: 240ms cubic-bezier(0.4, 0, 1, 1), opacity 1->0 + translateY(0->56px)
 * - Track-change transition: left column 36px directional slide (420ms), lyrics column 21.6px slide (480ms)
 * - Waveform scrubber: 64 rounded bars, 450ms ease-out-cubic height tween, click/drag seek
 * - Line-by-line lyrics: anchored at 35% of viewport, progressive blur away from focus (clears on hover), edge fade, per-track offset
 */

import { coverPlaceholder } from '../components/cover.js'
import { volumeFrac, volumeIcon } from '../components/player-bar.js'
import { patchSlider, renderSlider, startSliderDrag } from '../components/slider.js'
import { formatAudioSpecs, formatTime } from '../data.js'
import { t } from '../i18n.js'
import { iconSvg } from '../icons.js'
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
} from '../state.js'

const OUT_MS = 240
let closeTimer = null
let lastActiveLyricIdx = -1

function loopIconName() {
  if (state.loopMode === 'single') {
    return 'repeatOne'
  }
  if (state.loopMode === 'random') {
    return 'shuffle'
  }
  return 'repeat'
}

function fmtOffset(ms) {
  if (ms === 0) {
    return '0s'
  }
  const sign = ms < 0 ? '−' : '+'
  return `${sign}${(Math.abs(ms) / 1000).toFixed(1)}s`
}

function activeLyricIndex(track) {
  if (!track || !track.lyrics.length) {
    return -1
  }
  const effectiveTime = state.currentTime + state.lyricsOffsetMs / 1000
  let idx = 0
  for (let i = 0; i < track.lyrics.length; i++) {
    if (track.lyrics[i].time <= effectiveTime + 0.15) {
      idx = i
    } else {
      break
    }
  }
  return idx
}

function renderTags(track) {
  const pills = []
  if (track.quality) {
    pills.push({ text: track.quality, strong: true })
  }
  if (track.year) {
    pills.push({ text: track.year, strong: false })
  }
  if (track.genre) {
    track.genre
      .split('/')
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 2)
      .forEach((g) => pills.push({ text: g, strong: false }))
  }
  if (track.codec) {
    pills.push({ text: track.codec, strong: false })
  }

  return pills
    .map((p) => `<span class="z-np-tag${p.strong ? ' is-strong' : ''}">${p.text}</span>`)
    .join('')
}

function renderWaveform(track, animateGrow = false) {
  const bars = track.waveform
  const frac = track.duration > 0 ? Math.min(1, state.currentTime / track.duration) : 0
  const pct = (frac * 100).toFixed(2)
  const barSpans = bars
    .map((amp, i) => {
      const h = Math.max(15, Math.round(amp * 100))
      const delay = animateGrow ? `animation-delay:${Math.min(120, i * 2)}ms;` : ''
      return `<span class="z-wave-bar${animateGrow ? ' is-growing' : ''}" style="height:${h}%;${delay}"></span>`
    })
    .join('')

  return `
    <div class="z-wave-scrub" data-np-wave role="slider" aria-label="${t('demo.nowPlaying.waveAria')}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(frac * 100)}">
      <div class="z-wave-layer z-wave-dim">${barSpans}</div>
      <div class="z-wave-layer z-wave-lit" data-np-wave-lit style="clip-path:inset(0 ${(100 - frac * 100).toFixed(2)}% 0 0)">${barSpans}</div>
    </div>
  `
}

function renderLyricsColumn(track) {
  const activeIdx = activeLyricIndex(track)
  const linesHtml = track.lyrics
    .map((line, i) => {
      return `
        <button type="button"
          class="z-lyric-line${i === activeIdx ? ' is-active' : ''}"
          data-np-lyric="${line.time}"
          data-lyric-idx="${i}">
          <span class="z-lyric-orig">${line.text}</span>
          ${line.trans ? `<span class="z-lyric-trans">${line.trans}</span>` : ''}
        </button>
      `
    })
    .join('')

  return `
    <div class="z-np-right" data-np-right>
      <div class="z-lyrics-mask">
        <div class="z-lyrics-scroller" data-np-lyrics-scroll>
          <div class="z-lyrics-pad-top"></div>
          ${linesHtml}
          <div class="z-lyrics-pad-bottom"></div>
        </div>
        <div class="z-lyrics-blur" aria-hidden="true"></div>
      </div>
      <div class="z-offset-rail" aria-label="${t('demo.nowPlaying.offsetAria')}">
        <button type="button" class="z-np-dark-btn z-np-dark-sm" data-np-action="offset-plus" title="${t('demo.nowPlaying.offsetPlusTitle')}" aria-label="${t('demo.nowPlaying.offsetPlusAria')}">
          ${iconSvg('plus', 13)}
        </button>
        <button type="button" class="z-offset-val" data-np-action="offset-reset" title="${t('demo.nowPlaying.offsetResetTitle')}">
          ${fmtOffset(state.lyricsOffsetMs)}
        </button>
        <button type="button" class="z-np-dark-btn z-np-dark-sm" data-np-action="offset-minus" title="${t('demo.nowPlaying.offsetMinusTitle')}" aria-label="${t('demo.nowPlaying.offsetMinusAria')}">
          ${iconSvg('minus', 13)}
        </button>
      </div>
    </div>
  `
}

export function renderNowPlayingMarkup(animateGrow = false) {
  const track = getTrack()
  if (!track) {
    return ''
  }
  const hasLyrics = track.lyrics.length > 0
  const volFrac = volumeFrac()
  const loopActive = state.loopMode !== 'list'

  return `
    <div class="z-np-backdrop" aria-hidden="true">
      <div class="z-np-ambient z-np-ambient-a"></div>
      <div class="z-np-ambient z-np-ambient-b"></div>
      <div class="z-np-scrim"></div>
    </div>

    <button type="button" class="z-np-close-btn" data-np-action="close" title="${t('demo.nowPlaying.closeTitle')}" aria-label="${t('demo.nowPlaying.closeAria')}">
      ${iconSvg('chevronDown', 18)}
    </button>

    <div class="z-np-body${hasLyrics ? '' : ' is-centered'}">
      <div class="z-np-left-wrap">
        <div class="z-np-left">
          <div class="z-np-swap-info" data-np-swap-info>
            <div class="z-np-art-wrap">
              ${coverPlaceholder({ size: null, radius: 10, dark: true, className: 'z-np-art' })}
            </div>

            <div class="z-np-title-row">
              <div class="z-np-title">${track.title}</div>
              <button type="button" class="z-np-dark-btn z-np-dark-sm" data-np-action="more" title="${t('demo.nowPlaying.moreTitle')}" aria-label="${t('demo.nowPlaying.moreAria')}">
                ${iconSvg('more', 15)}
              </button>
            </div>

            <div class="z-np-meta-lines">
              <div class="z-np-meta-line">
                ${iconSvg('person', 13)}
                <span>${track.artist}</span>
              </div>
              <div class="z-np-meta-line">
                ${iconSvg('disc', 13)}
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
              class="z-np-dark-btn z-np-dark-side${loopActive ? ' is-bright' : ''}"
              data-np-action="loop"
              title="${t('demo.nowPlaying.loop')}"
              aria-label="${t('demo.nowPlaying.loop')}">
              ${iconSvg(loopIconName(), 16)}
            </button>
            <button type="button" class="z-np-dark-btn z-np-dark-skip" data-np-action="prev" title="${t('demo.player.prev')}" aria-label="${t('demo.player.prev')}">
              ${iconSvg('prevLine', 18)}
            </button>
            <button type="button" class="z-np-dark-btn z-np-dark-play" data-np-action="play" title="${t('demo.player.playPause')}" aria-label="${t('demo.player.playPauseAria')}">
              ${iconSvg(state.playing ? 'pauseMorph' : 'playMorph', 34)}
            </button>
            <button type="button" class="z-np-dark-btn z-np-dark-skip" data-np-action="next" title="${t('demo.player.next')}" aria-label="${t('demo.player.next')}">
              ${iconSvg('nextLine', 18)}
            </button>
            <button type="button"
              class="z-np-dark-btn z-np-dark-side z-np-like${track.liked ? ' is-liked' : ''}"
              data-np-action="like"
              title="${t('demo.player.like')}"
              aria-label="${t('demo.player.like')}">
              ${iconSvg(track.liked ? 'heartFilled' : 'heart', 16)}
            </button>
          </div>

          <div class="z-np-vol-row">
            <button type="button" class="z-np-dark-btn z-np-dark-sm" data-np-action="mute" title="${t('demo.player.mute')}" aria-label="${t('demo.player.mute')}">
              ${volumeIcon(15)}
            </button>
            ${renderSlider({ frac: volFrac, label: t('demo.player.volumeAria'), attrs: 'data-np-vol', className: 'z-np-slider' })}
            <span class="z-np-vol-pct" data-np-vol-pct>${Math.round(volFrac * 100)}</span>
          </div>
        </div>
      </div>

      ${hasLyrics ? renderLyricsColumn(track) : ''}
    </div>
  `
}

/** Scroll the active lyric line to the 35% viewport anchor */
export function scrollActiveLyric(overlayEl, smooth = true) {
  const scroller = overlayEl.querySelector('[data-np-lyrics-scroll]')
  if (!scroller) {
    return
  }
  const active = scroller.querySelector('.z-lyric-line.is-active')
  if (!active) {
    return
  }
  const target = active.offsetTop - scroller.clientHeight * 0.35 + active.clientHeight * 0.5
  scroller.scrollTo({ top: Math.max(0, target), behavior: smooth ? 'smooth' : 'auto' })
}

/** Open/close animation control (IN 380ms / OUT 240ms + 56px slide) */
export function syncNowPlayingOverlay(overlayEl, reason) {
  if (!overlayEl) {
    return
  }

  if (reason === 'full-open') {
    clearTimeout(closeTimer)
    overlayEl.hidden = false
    overlayEl.classList.remove('is-closing', 'is-visible')
    overlayEl.innerHTML = renderNowPlayingMarkup(true)
    lastActiveLyricIdx = activeLyricIndex(getTrack())
    // Force a reflow so the initial state (opacity:0, translateY(56px)) applies before toggling `is-visible` for the 380ms ease
    overlayEl.offsetHeight
    overlayEl.classList.add('is-visible')
    requestAnimationFrame(() => scrollActiveLyric(overlayEl, false))
    return
  }

  if (reason === 'full-close') {
    clearTimeout(closeTimer)
    overlayEl.classList.remove('is-visible')
    overlayEl.classList.add('is-closing')
    closeTimer = setTimeout(() => {
      overlayEl.hidden = true
      overlayEl.classList.remove('is-closing')
      finishCloseFullPlayer()
    }, OUT_MS)
    return
  }

  if (!state.fullOpen) {
    return
  }

  if (reason === 'time') {
    patchNowPlayingTime(overlayEl)
    return
  }

  if (reason === 'volume') {
    const frac = volumeFrac()
    patchSlider(overlayEl.querySelector('[data-np-vol]'), frac)
    const pctEl = overlayEl.querySelector('[data-np-vol-pct]')
    if (pctEl) {
      pctEl.textContent = String(Math.round(frac * 100))
    }
    const muteBtn = overlayEl.querySelector('[data-np-action="mute"]')
    if (muteBtn) {
      muteBtn.innerHTML = volumeIcon(15)
    }
    return
  }

  // Trigger directional slide-in transition on track change
  if (reason === 'track') {
    overlayEl.innerHTML = renderNowPlayingMarkup(true)
    const dir = state.swapDir || 1
    const infoEl = overlayEl.querySelector('[data-np-swap-info]')
    const rightEl = overlayEl.querySelector('[data-np-right]')
    if (infoEl) {
      infoEl.style.transition = 'none'
      infoEl.style.opacity = '0'
      infoEl.style.transform = `translateX(${dir * 36}px)`
      infoEl.offsetHeight
      infoEl.style.transition =
        'opacity 320ms ease-out, transform 420ms cubic-bezier(0.22, 1, 0.36, 1)'
      infoEl.style.opacity = '1'
      infoEl.style.transform = 'translateX(0)'
    }
    if (rightEl) {
      rightEl.style.transition = 'none'
      rightEl.style.opacity = '0'
      rightEl.style.transform = `translateX(${dir * 21.6}px)`
      rightEl.offsetHeight
      rightEl.style.transition =
        'opacity 320ms ease-out, transform 480ms cubic-bezier(0.22, 1, 0.36, 1)'
      rightEl.style.opacity = '1'
      rightEl.style.transform = 'translateX(0)'
    }
    lastActiveLyricIdx = activeLyricIndex(getTrack())
    requestAnimationFrame(() => scrollActiveLyric(overlayEl, false))
    return
  }

  // Remaining state updates (play/pause, volume, like, offset)
  overlayEl.innerHTML = renderNowPlayingMarkup(false)
  lastActiveLyricIdx = activeLyricIndex(getTrack())
  requestAnimationFrame(() => scrollActiveLyric(overlayEl, false))
}

export function patchNowPlayingTime(overlayEl) {
  const track = getTrack()
  if (!track) {
    return
  }
  const frac = track.duration > 0 ? Math.min(1, state.currentTime / track.duration) : 0
  const curEl = overlayEl.querySelector('[data-np-cur]')
  const litEl = overlayEl.querySelector('[data-np-wave-lit]')
  if (curEl) {
    curEl.textContent = formatTime(state.currentTime)
  }
  if (litEl) {
    litEl.style.clipPath = `inset(0 ${(100 - frac * 100).toFixed(2)}% 0 0)`
  }

  if (track.lyrics.length) {
    const idx = activeLyricIndex(track)
    if (idx !== lastActiveLyricIdx) {
      lastActiveLyricIdx = idx
      const lines = overlayEl.querySelectorAll('[data-lyric-idx]')
      lines.forEach((el) => {
        el.classList.toggle('is-active', Number(el.dataset.lyricIdx) === idx)
      })
      scrollActiveLyric(overlayEl, true)
    }
  }
}

export function bindNowPlayingEvents(overlayEl) {
  overlayEl.addEventListener('click', (e) => {
    const lyricBtn = e.target.closest('[data-np-lyric]')
    if (lyricBtn) {
      const time = Number.parseFloat(lyricBtn.dataset.npLyric)
      if (!Number.isNaN(time)) {
        seekTo(Math.max(0, time - state.lyricsOffsetMs / 1000))
        if (!state.playing) {
          togglePlay()
        }
      }
      return
    }

    const actBtn = e.target.closest('[data-np-action]')
    if (!actBtn) {
      return
    }
    const act = actBtn.dataset.npAction
    if (act === 'close') {
      closeFullPlayer()
    } else if (act === 'play') {
      togglePlay()
    } else if (act === 'prev') {
      prevTrack()
    } else if (act === 'next') {
      nextTrack()
    } else if (act === 'loop') {
      cycleLoopMode()
    } else if (act === 'like') {
      toggleLike()
    } else if (act === 'mute') {
      toggleMute()
    } else if (act === 'offset-plus') {
      nudgeLyricsOffset(500)
    } else if (act === 'offset-minus') {
      nudgeLyricsOffset(-500)
    } else if (act === 'offset-reset') {
      state.lyricsOffsetMs = 0
      nudgeLyricsOffset(0)
    } else if (act === 'more') {
      showToast(t('demo.nowPlaying.moreToast'))
    }
  })

  // Waveform scrubber and volume slider drag
  overlayEl.addEventListener('pointerdown', (e) => {
    const wave = e.target.closest('[data-np-wave]')
    if (wave) {
      startSliderDrag(e, wave, (frac) => {
        const track = getTrack()
        if (track) {
          seekTo(frac * track.duration)
        }
      })
      return
    }

    const vol = e.target.closest('[data-np-vol]')
    if (vol) {
      startSliderDrag(e, vol, setVolume)
    }
  })
}
