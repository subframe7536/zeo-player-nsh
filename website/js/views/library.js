/**
 * "Library" view: sticky header + fixed column headers + hover play controls on
 * index cell + quality badges.
 */

import { coverPlaceholder, qualityBadgeHtml } from '../components/cover.js'
import { formatBytes, formatTime, formatTotalDuration } from '../data.js'
import { t } from '../i18n.js'
import { iconSvg } from '../icons.js'
import { playTrack, state, toggleLike, togglePlay } from '../state.js'

export function renderLibraryView() {
  const tracks = state.tracks
  const totalSec = tracks.reduce((acc, t) => acc + t.duration, 0)

  const rowsHtml = tracks
    .map((t, idx) => {
      const current = t.id === state.currentId
      const playing = current && state.playing
      const idleCell = current
        ? `<span class="z-idx-current">${iconSvg(playing ? 'wave' : 'play', 14)}</span>`
        : `<span class="z-idx-num">${idx + 1}</span>`
      const hoverCell = `<span class="z-idx-hover">${iconSvg(playing ? 'pause' : 'play', 14)}</span>`

      return `
        <div class="z-track-row z-lib-track-row${current ? ' is-selected' : ''}" data-lib-row="${t.id}" role="button" tabindex="0">
          <button type="button" class="z-idx-btn" data-lib-play="${t.id}" aria-label="${playing ? t('demo.library.pauseAria') : t('demo.library.playAria')} ${t.title}">
            ${idleCell}
            ${hoverCell}
          </button>
          ${coverPlaceholder({ size: 40, radius: 6 })}
          <div class="z-track-main">
            <div class="z-track-title${current ? ' is-primary' : ''}">${t.title}</div>
            <div class="z-track-sub">
              ${qualityBadgeHtml(t)}
              <span class="z-track-artist">${t.artist}</span>
            </div>
          </div>
          <div class="z-track-album">${t.album}</div>
          <div class="z-track-size">${formatBytes(t.sizeBytes)}</div>
          <div class="z-track-dur">${formatTime(t.duration)}</div>
          <button type="button" class="z-icon-btn z-like-btn${t.liked ? ' is-liked' : ''}" data-lib-like="${t.id}" aria-label="${t('demo.library.likeAria')}">
            ${iconSvg(t.liked ? 'heartFilled' : 'heart', 14)}
          </button>
        </div>
      `
    })
    .join('')

  return `
    <div class="z-page z-library-page">
      <div class="z-page-header">
        <div class="z-page-header-left">
          <h3 class="z-page-title">${t('demo.library.title')}</h3>
          <p class="z-page-subtitle">${t('demo.library.subtitle', { count: tracks.length, duration: formatTotalDuration(totalSec) })}</p>
        </div>
        <div class="z-page-header-actions">
          <button type="button" class="z-pill-btn z-pill-primary" data-lib-action="play-all">
            ${iconSvg('play', 14)}
            <span>${t('demo.library.playAll')}</span>
          </button>
        </div>
      </div>

      <div class="z-track-head z-lib-track-head">
        <div class="z-th-num">#</div>
        <div class="z-th-cover"></div>
        <div class="z-th-title">${t('demo.library.colTitle')}</div>
        <div class="z-th-album">${t('demo.library.colAlbum')}</div>
        <div class="z-th-size">${t('demo.library.colSize')}</div>
        <div class="z-th-dur">${t('demo.library.colDuration')}</div>
        <div class="z-th-like"></div>
      </div>

      <div class="z-scroll-area z-lib-scroll">
        <div class="z-track-list">${rowsHtml}</div>
      </div>
    </div>
  `
}

export function bindLibraryEvents(container) {
  container.addEventListener('click', (e) => {
    const playAll = e.target.closest("[data-lib-action='play-all']")
    if (playAll) {
      const ids = state.tracks.map((t) => t.id)
      if (ids.length) {
        playTrack(ids[0], ids)
      }
      return
    }

    const likeBtn = e.target.closest('[data-lib-like]')
    if (likeBtn) {
      e.stopPropagation()
      toggleLike(likeBtn.dataset.libLike)
      return
    }

    const idxBtn = e.target.closest('[data-lib-play]')
    if (idxBtn) {
      e.stopPropagation()
      const id = idxBtn.dataset.libPlay
      if (id === state.currentId) {
        togglePlay()
      } else {
        playTrack(
          id,
          state.tracks.map((t) => t.id),
        )
      }
    }
  })

  container.addEventListener('dblclick', (e) => {
    const row = e.target.closest('[data-lib-row]')
    if (!row) {
      return
    }
    const id = row.dataset.libRow
    if (id === state.currentId) {
      togglePlay()
    } else {
      playTrack(
        id,
        state.tracks.map((t) => t.id),
      )
    }
  })
}
