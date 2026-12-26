import { platform, computed, locale, effect, cleanup, untracked } from 'nsh'
import { Tray, Application } from 'nsh/desktop'
import type { MenuItem } from 'nsh/desktop'
import { t } from 'nsh/i18n'
import { Player } from 'zeo-core'

import pauseMacPng from '../../../resources/tray/pause-mac.png'
import pauseWinPng from '../../../resources/tray/pause-win.png'
import pauseSvg from '../../../resources/tray/pause.svg'
import playMacPng from '../../../resources/tray/play-mac.png'
import playWinPng from '../../../resources/tray/play-win.png'
import playSvg from '../../../resources/tray/play.svg'
import type { PlayerStore } from '../../stores/player'
import type { SettingsStore } from '../../stores/settings'

import { createTrayClickHandler } from './trayClick'

/** Shared by the tray and macOS Playback menu. */
export function playbackMenu(player: PlayerStore): Array<MenuItem> {
  const disabled = !player.currentPath()
  const modes = [
    ['list', t('tray.loopList')],
    ['single', t('tray.loopSingle')],
    ['random', t('tray.loopRandom')],
  ] as const
  return [
    {
      label: player.shownPlaying() ? t('tray.pause') : t('tray.play'),
      disabled,
      onSelect: player.toggle,
    },
    { label: t('tray.previous'), disabled, onSelect: () => Player.prev() },
    { label: t('tray.next'), disabled, onSelect: () => Player.next() },
    {
      label: t('tray.loopMode'),
      submenu: modes.map(([mode, label]) => ({
        label,
        checked: player.loopMode() === mode,
        onSelect: () => player.setLoopMode(mode),
      })),
    },
  ]
}

export function setupTray(
  player: PlayerStore,
  { config }: SettingsStore,
  showWindow: () => void,
): void {
  const { currentArtist, currentPath, currentTitle, shownPlaying, toggle } = player
  const mac = platform.os === 'macos'
  const [playPng, pausePng] = mac ? [playMacPng, pauseMacPng] : [playWinPng, pauseWinPng]

  // Tray icon and menu track current track, playback state, and locale
  // (omit progress so we don't rebuild the tray every 100 ms).
  const trayKey = computed(
    () => ({
      title: currentTitle(),
      artist: currentArtist(),
      playing: shownPlaying(),
      hasTrack: currentPath() !== null && currentPath() !== undefined,
      locale: locale(),
    }),
    {
      equals: (a, b) =>
        a.title === b.title &&
        a.artist === b.artist &&
        a.playing === b.playing &&
        a.hasTrack === b.hasTrack &&
        a.locale === b.locale,
    },
  )
  const { onClick, cancel } = createTrayClickHandler({
    enabled: () => untracked(config).tray_double_click,
    onSingle: toggle,
    onDouble: showWindow,
  })
  effect(() => {
    if (!config().tray_double_click) {
      cancel()
    }
  })
  cleanup(cancel)

  effect(() => {
    const track = trayKey()
    const [play, pause] = config().colored_tray_icon ? [playPng, pausePng] : [playSvg, pauseSvg]
    const title = track.playing ? track.title : `[${t('tray.paused')}] ${track.title}`
    const tooltip = track.hasTrack
      ? track.artist
        ? `${title} — ${track.artist}`
        : title
      : 'Zeo Player'
    Tray.set({
      icon: track.playing ? pause : play,
      tooltip,
      title: track.hasTrack && title && config().show_tray_title ? [{ text: title }] : [],
      menu: [
        ...playbackMenu(player),
        { type: 'separator' },
        { label: t('tray.show'), onSelect: showWindow },
        { label: t('tray.quit'), onSelect: () => Application.quit() },
      ],
      onClick,
    })
  })

  cleanup(() => Tray.set(null))
}
