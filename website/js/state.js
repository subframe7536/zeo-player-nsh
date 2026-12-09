/**
 * Reactive demo state store: mirrors playback state, queue, navigation,
 * metadata selection/editing, and full-screen Now Playing animation state.
 */

import { DEFAULT_VISIBLE_COLUMNS, INITIAL_TRACKS, METADATA_COLUMNS } from './data.js'

const listeners = new Set()

function cloneTracks() {
  return INITIAL_TRACKS.map((t) => ({
    ...t,
    waveform: [...t.waveform],
    lyrics: t.lyrics.map((l) => ({ ...l })),
  }))
}

export const state = {
  tracks: cloneTracks(),
  nav: 'home', // "home" | "library" | "metadata"
  sidebarSection: 'playlists', // "playlists" | "tags" | "folders"

  // Playback state
  currentId: 't1',
  queueIds: INITIAL_TRACKS.map((t) => t.id),
  playing: false,
  currentTime: 39.2,
  volume: 0.78,
  muted: false,
  prevVolume: 0.78,
  loopMode: 'list', // "list" | "single" | "random"
  queueOpen: false,

  // Home random recommendations (5 tracks)
  featuredIds: ['t1', 't2', 't3', 't5', 't9'],

  // Metadata page state
  metaFilter: '',
  metaSort: null, // { key, asc } | null
  metaSelected: new Set(['t1']),
  metaAnchor: 't1',
  metaVisibleCols: new Set(DEFAULT_VISIBLE_COLUMNS),
  metaColWidths: Object.fromEntries(METADATA_COLUMNS.map((c) => [c.key, c.width])),
  metaColSelectorOpen: false,
  metaToast: null,

  // Full-screen Now Playing state
  fullOpen: false,
  fullClosing: false,
  swapDir: 0, // -1 previous | 1 next | 0 no track-change animation
  swapSeq: 0,
  lyricsOffsetMs: 0,
}

let tickTimer = null
let toastTimer = null

export function subscribe(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

export function emit(reason = 'all') {
  listeners.forEach((fn) => fn(reason))
}

export function getTrack(id = state.currentId) {
  return state.tracks.find((t) => t.id === id) || state.tracks[0]
}

export function showToast(msg) {
  state.metaToast = msg
  clearTimeout(toastTimer)
  emit('toast')
  toastTimer = setTimeout(() => {
    state.metaToast = null
    emit('toast')
  }, 2200)
}

export function navigate(target) {
  if (state.nav === target) {
    return
  }
  state.nav = target
  state.queueOpen = false
  state.metaColSelectorOpen = false
  emit('nav')
}

function startTicker() {
  if (tickTimer) {
    return
  }
  tickTimer = setInterval(() => {
    if (!state.playing) {
      return
    }
    const track = getTrack()
    if (!track) {
      return
    }
    state.currentTime += 0.25
    if (state.currentTime >= track.duration) {
      if (state.loopMode === 'single') {
        state.currentTime = 0
        emit('time')
      } else {
        nextTrack()
      }
    } else {
      emit('time')
    }
  }, 250)
}

function stopTicker() {
  if (tickTimer) {
    clearInterval(tickTimer)
    tickTimer = null
  }
}

export function togglePlay() {
  state.playing = !state.playing
  if (state.playing) {
    startTicker()
  } else {
    stopTicker()
  }
  emit('playback')
}

export function playTrack(id, customQueueIds = null, dir = 0) {
  const prevIdx = state.queueIds.indexOf(state.currentId)
  if (customQueueIds && customQueueIds.length) {
    state.queueIds = [...customQueueIds]
  }
  const nextIdx = state.queueIds.indexOf(id)
  const changed = state.currentId !== id
  state.currentId = id
  if (changed) {
    state.currentTime = 0
    state.lyricsOffsetMs = 0
    state.swapDir = dir || (nextIdx < prevIdx ? -1 : 1)
    state.swapSeq += 1
  }
  state.playing = true
  startTicker()
  emit(changed ? 'track' : 'playback')
}

export function nextTrack() {
  const list = state.queueIds.length ? state.queueIds : state.tracks.map((t) => t.id)
  const idx = list.indexOf(state.currentId)
  let nextIdx
  if (state.loopMode === 'random' && list.length > 1) {
    do {
      nextIdx = Math.floor(Math.random() * list.length)
    } while (nextIdx === idx)
  } else {
    nextIdx = (idx + 1) % list.length
  }
  playTrack(list[nextIdx], null, 1)
}

export function prevTrack() {
  if (state.currentTime > 5) {
    state.currentTime = 0
    emit('time')
    return
  }
  const list = state.queueIds.length ? state.queueIds : state.tracks.map((t) => t.id)
  const idx = list.indexOf(state.currentId)
  const prevIdx = (idx - 1 + list.length) % list.length
  playTrack(list[prevIdx], null, -1)
}

export function seekTo(seconds) {
  const track = getTrack()
  if (!track) {
    return
  }
  state.currentTime = Math.max(0, Math.min(track.duration, seconds))
  emit('time')
}

export function setVolume(v) {
  const clamped = Math.max(0, Math.min(1, v))
  state.volume = clamped
  state.muted = clamped <= 0
  if (clamped > 0) {
    state.prevVolume = clamped
  }
  emit('volume')
}

export function toggleMute() {
  if (state.muted || state.volume <= 0) {
    state.muted = false
    state.volume = state.prevVolume > 0 ? state.prevVolume : 0.78
  } else {
    state.prevVolume = state.volume
    state.muted = true
    state.volume = 0
  }
  emit('volume')
}

export function cycleLoopMode() {
  const order = ['list', 'single', 'random']
  state.loopMode = order[(order.indexOf(state.loopMode) + 1) % order.length]
  emit('playback')
}

export function toggleLike(id = state.currentId) {
  const t = getTrack(id)
  if (!t) {
    return
  }
  t.liked = !t.liked
  emit('like')
}

export function rerollFeatured() {
  const pool = [...state.tracks]
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1))
    ;[pool[i], pool[j]] = [pool[j], pool[i]]
  }
  state.featuredIds = pool.slice(0, 5).map((t) => t.id)
  emit('featured')
}

export function openFullPlayer() {
  if (state.fullOpen && !state.fullClosing) {
    return
  }
  state.queueOpen = false
  state.fullClosing = false
  state.fullOpen = true
  emit('full-open')
}

export function closeFullPlayer() {
  if (!state.fullOpen || state.fullClosing) {
    return
  }
  state.fullClosing = true
  emit('full-close')
}

export function finishCloseFullPlayer() {
  state.fullClosing = false
  state.fullOpen = false
  emit('full-closed')
}

export function nudgeLyricsOffset(deltaMs) {
  state.lyricsOffsetMs = Math.max(-30_000, Math.min(30_000, state.lyricsOffsetMs + deltaMs))
  emit('lyrics-offset')
}

export function updateTrackFields(ids, patch) {
  ids.forEach((id) => {
    const t = getTrack(id)
    if (!t) {
      return
    }
    Object.entries(patch).forEach(([k, v]) => {
      if (v !== undefined) {
        t[k] = v
      }
    })
  })
  emit('meta-saved')
}
