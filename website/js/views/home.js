/**
 * "Home" view: greeting + three summary stats, random recommendation card (with
 * 5 numbered tracks on the right), recently played card grid, top artists
 * avatar grid, and newly added tracks table.
 */

import { avatarPlaceholder, coverPlaceholder, qualityBadgeHtml } from '../components/cover.js'
import { HOME_STATS, formatTime } from '../data.js'
import { t } from '../i18n.js'
import { iconSvg } from '../icons.js'
import {
  getTrack,
  playTrack,
  rerollFeatured,
  showToast,
  state,
  toggleLike,
  togglePlay,
} from '../state.js'

function getGreetingInfo() {
  const hour = new Date().getHours()
  if (hour >= 5 && hour <= 10) {
    return { title: t('demo.home.greetMorning'), sub: t('demo.home.greetMorningSub') }
  }
  if (hour >= 11 && hour <= 13) {
    return { title: t('demo.home.greetNoon'), sub: t('demo.home.greetNoonSub') }
  }
  if (hour >= 14 && hour <= 17) {
    return { title: t('demo.home.greetAfternoon'), sub: t('demo.home.greetAfternoonSub') }
  }
  if (hour >= 18 && hour <= 22) {
    return { title: t('demo.home.greetEvening'), sub: t('demo.home.greetEveningSub') }
  }
  return { title: t('demo.home.greetNight'), sub: t('demo.home.greetNightSub') }
}

function getHotArtists() {
  const map = new Map()
  for (const track of state.tracks) {
    const entry = map.get(track.artist) || { name: track.artist, plays: 0, count: 0 }
    entry.plays += track.plays
    entry.count += 1
    map.set(track.artist, entry)
  }
  return [...map.values()].sort((a, b) => b.plays - a.plays).slice(0, 6)
}

export function renderHomeView() {
  const greet = getGreetingInfo()
  const featuredTracks = state.featuredIds.map((id) => getTrack(id)).filter(Boolean)
  const firstFeatured = featuredTracks[0] || state.tracks[0]
  const recentTracks = [...state.tracks].sort((a, b) => b.plays - a.plays).slice(0, 6)
  const artists = getHotArtists()
  const newAdded = state.tracks.slice(0, 5)

  const featuredRows = featuredTracks
    .map((track, idx) => {
      const active = track.id === state.currentId
      return `
        <button type="button" class="z-feat-row${active ? ' is-current' : ''}" data-home-play-featured="${track.id}">
          <span class="z-feat-num">${String(idx + 1).padStart(2, '0')}</span>
          <span class="z-feat-name">${track.title}</span>
          <span class="z-feat-artist">${track.artist}</span>
        </button>
      `
    })
    .join('')

  const recentCards = recentTracks
    .map((track) => {
      const active = track.id === state.currentId
      return `
        <button type="button" class="z-media-card${active ? ' is-current' : ''}" data-home-play-recent="${track.id}">
          ${coverPlaceholder({ size: null, radius: 8 })}
          <div class="z-media-card-meta">
            <div class="z-media-card-title">${track.title}</div>
            <div class="z-media-card-sub">${track.artist}</div>
          </div>
        </button>
      `
    })
    .join('')

  const artistCards = artists
    .map(
      (a) => `
      <button type="button" class="z-media-card z-artist-card" data-home-artist="${a.name}">
        ${avatarPlaceholder()}
        <div class="z-media-card-meta z-center">
          <div class="z-media-card-title">${a.name}</div>
          <div class="z-media-card-sub">${t('demo.home.artistTracks', { count: a.count })}</div>
        </div>
      </button>
    `,
    )
    .join('')

  const newRows = newAdded
    .map((track) => {
      const current = track.id === state.currentId
      return `
        <div class="z-track-row z-home-track-row${current ? ' is-selected' : ''}" data-home-track="${track.id}" role="button" tabindex="0">
          ${coverPlaceholder({ size: 40, radius: 6 })}
          <div class="z-track-main">
            <div class="z-track-title${current ? ' is-primary' : ''}">${track.title}</div>
            <div class="z-track-sub">
              ${qualityBadgeHtml(track)}
              <span class="z-track-artist">${track.artist}</span>
            </div>
          </div>
          <div class="z-track-album">${track.album}</div>
          <div class="z-track-dur">${formatTime(track.duration)}</div>
          <button type="button" class="z-icon-btn z-like-btn${track.liked ? ' is-liked' : ''}" data-home-like="${track.id}" aria-label="${t('demo.home.likeAria')}">
            ${iconSvg(track.liked ? 'heartFilled' : 'heart', 14)}
          </button>
        </div>
      `
    })
    .join('')

  return `
    <div class="z-page z-home-page">
      <div class="z-home-hero">
        <div class="z-home-greeting">
          <h3 class="z-page-title">${greet.title}</h3>
          <p class="z-page-subtitle">${greet.sub}</p>
        </div>
        <div class="z-home-metrics">
          <div class="z-metric">
            <div class="z-metric-val"><strong>${HOME_STATS.weekHours}</strong><span>h</span></div>
            <div class="z-metric-lbl">${t('demo.home.weekHoursLbl')}</div>
          </div>
          <div class="z-metric">
            <div class="z-metric-val"><strong>${HOME_STATS.weekLikes}</strong><span>${t('demo.home.weekLikesUnit')}</span></div>
            <div class="z-metric-lbl">${t('demo.home.weekLikesLbl')}</div>
          </div>
          <div class="z-metric">
            <div class="z-metric-val"><strong>${HOME_STATS.streakDays}</strong><span>${t('demo.home.streakUnit')}</span></div>
            <div class="z-metric-lbl">${t('demo.home.streakLbl')}</div>
          </div>
        </div>
      </div>

      <div class="z-scroll-area z-home-scroll">
        <section class="z-featured-card">
          <div class="z-featured-cover-wrap">
            ${coverPlaceholder({ size: 164, radius: 12, className: 'z-featured-cover' })}
          </div>
          <div class="z-featured-info">
            <div class="z-featured-badge-row">
              <span class="z-featured-pill">${t('demo.home.localLibrary')}</span>
              <button type="button" class="z-icon-btn z-icon-btn-xs" data-home-action="reroll" title="${t('demo.home.reroll')}" aria-label="${t('demo.home.reroll')}">
                ${iconSvg('shuffle', 12)}
              </button>
            </div>
            <h4 class="z-featured-title">${t('demo.home.pickedTitle', { title: firstFeatured.title })}</h4>
            <div class="z-featured-actions">
              <button type="button" class="z-pill-btn z-pill-primary" data-home-action="play-featured">
                ${iconSvg('play', 14)}
                <span>${t('demo.home.playNow')}</span>
              </button>
              <button type="button" class="z-pill-btn z-pill-secondary" data-home-action="queue-featured">
                ${iconSvg('plus', 14)}
                <span>${t('demo.home.addToQueue')}</span>
              </button>
            </div>
          </div>
          <div class="z-featured-rows">${featuredRows}</div>
        </section>

        <section class="z-home-section">
          <h4 class="z-section-heading">${t('demo.home.recentPlayed')}</h4>
          <div class="z-card-grid">${recentCards}</div>
        </section>

        <section class="z-home-section">
          <h4 class="z-section-heading">${t('demo.home.hotArtists')}</h4>
          <div class="z-card-grid">${artistCards}</div>
        </section>

        <section class="z-home-section">
          <h4 class="z-section-heading">${t('demo.home.newAdded')}</h4>
          <div class="z-home-table">
            <div class="z-track-head z-home-track-head">
              <div class="z-th-cover"></div>
              <div class="z-th-title">${t('demo.home.colTitle')}</div>
              <div class="z-th-album">${t('demo.home.colAlbum')}</div>
              <div class="z-th-dur">${t('demo.home.colDuration')}</div>
              <div class="z-th-like"></div>
            </div>
            ${newRows}
          </div>
        </section>
      </div>
    </div>
  `
}

export function bindHomeEvents(container) {
  container.addEventListener('click', (e) => {
    const likeBtn = e.target.closest('[data-home-like]')
    if (likeBtn) {
      e.stopPropagation()
      toggleLike(likeBtn.dataset.homeLike)
      return
    }

    const featRow = e.target.closest('[data-home-play-featured]')
    if (featRow) {
      playTrack(featRow.dataset.homePlayFeatured, state.featuredIds)
      return
    }

    const recCard = e.target.closest('[data-home-play-recent]')
    if (recCard) {
      const ids = [...state.tracks]
        .sort((a, b) => b.plays - a.plays)
        .slice(0, 6)
        .map((track) => track.id)
      playTrack(recCard.dataset.homePlayRecent, ids)
      return
    }

    const artistCard = e.target.closest('[data-home-artist]')
    if (artistCard) {
      const name = artistCard.dataset.homeArtist
      const list = state.tracks.filter((track) => track.artist === name).map((track) => track.id)
      if (list.length) {
        playTrack(list[0], list)
        showToast(t('demo.home.toastPlayingArtist', { name }))
      }
      return
    }

    const actionBtn = e.target.closest('[data-home-action]')
    if (actionBtn) {
      const act = actionBtn.dataset.homeAction
      if (act === 'play-featured') {
        playTrack(state.featuredIds[0], state.featuredIds)
      } else if (act === 'queue-featured') {
        const merged = [...state.queueIds]
        state.featuredIds.forEach((id) => {
          if (!merged.includes(id)) {
            merged.push(id)
          }
        })
        state.queueIds = merged
        showToast(t('demo.home.toastQueuedFeatured', { count: state.featuredIds.length }))
      } else if (act === 'reroll') {
        rerollFeatured()
      }
      return
    }
  })

  container.addEventListener('dblclick', (e) => {
    const row = e.target.closest('[data-home-track]')
    if (!row) {
      return
    }
    const id = row.dataset.homeTrack
    if (id === state.currentId) {
      togglePlay()
    } else {
      playTrack(
        id,
        state.tracks.slice(0, 5).map((track) => track.id),
      )
    }
  })
}
