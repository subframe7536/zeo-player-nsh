// Playback: native engine state signals, play intent, seek preview, volume, and playback commands
// (formerly playback parts of ui-store install.rs / commands.rs / format.rs).

import { computed } from 'nsh'
import { Player } from 'zeo-core'

import { nativeSignal } from '../../hooks/native'

import { createSeek } from './seek'
import { createTransport } from './transport'
import { createVolume } from './volume'

export function createPlayerStore() {
  /** Cold player state (playing/paused, loading, duration, volume, loop mode, current track). */
  const playback = nativeSignal(Player.snapshot(), () => Player.state())
  /** Current playback position in seconds (~10 Hz). */
  const playbackTime = nativeSignal(Player.currentTime(), () => Player.time())
  /** Play queue (track IDs). */
  const queue = nativeSignal(Player.queueNow(), () => Player.queue())
  /** Current track's large artwork (`data:` URI). */
  const artwork = nativeSignal(Player.artworkNow(), () => Player.artwork())

  /** Fine-grained cold playback slices so views/effects only wake when their field changes. */
  const isPlaying = computed(() => playback().playing)
  const loopMode = computed(() => playback().loopMode)
  const trackDuration = computed(() => playback().duration)
  const playbackVolume = computed(() => playback().volume)
  const queueIndex = computed(() => playback().index)
  const currentPath = computed(() => playback().path ?? null)
  const currentTitle = computed(() => playback().title)
  const currentArtist = computed(() => playback().artist)
  const currentAlbum = computed(() => playback().album)

  return {
    playback,
    playbackTime,
    queue,
    artwork,
    isPlaying,
    loopMode,
    trackDuration,
    playbackVolume,
    queueIndex,
    currentPath,
    currentTitle,
    currentArtist,
    currentAlbum,
    ...createTransport(isPlaying, loopMode),
    ...createSeek(playbackTime, trackDuration),
    ...createVolume(playbackVolume),
  }
}

export type PlayerStore = ReturnType<typeof createPlayerStore>
