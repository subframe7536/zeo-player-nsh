import { platform, computed, locale, effect, cleanup, untracked } from 'nsh'
import { Tray, Application } from 'nsh/desktop'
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

export function setupTray(
  player: PlayerStore,
  { config }: SettingsStore,
  showWindow: () => void,
): void {
  const { currentArtist, currentPath, currentTitle, loopMode, setLoopMode, shownPlaying, toggle } =
    player
  const mac = platform.os === 'macos'
  const [playPng, pausePng] = mac ? [playMacPng, pauseMacPng] : [playWinPng, pauseWinPng]

  // Tray icon and menu track current track, playback state, and locale
  // (omit progress so we don't rebuild the tray every 100 ms).
  /** Tray loop submenu: one item per mode, the active one checked (a radio group). */
  const LOOP_MODES = ['list', 'single', 'random'] as const
  const LOOP_LABEL: Record<
    (typeof LOOP_MODES)[number],
    'tray.loopList' | 'tray.loopSingle' | 'tray.loopRandom'
  > = {
    list: 'tray.loopList',
    single: 'tray.loopSingle',
    random: 'tray.loopRandom',
  }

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
    const { title, artist, playing, hasTrack } = trayKey()
    const [play, pause] = config().colored_tray_icon ? [playPng, pausePng] : [playSvg, pauseSvg]
    const off = !hasTrack
    const tooltip = hasTrack ? (artist ? `${title} — ${artist}` : title) : 'Zeo Player'
    Tray.set({
      icon: playing ? pause : play,
      tooltip,
      title: hasTrack && config().show_tray_title ? [{ text: title }] : [],
      menu: [
        { label: playing ? t('tray.pause') : t('tray.play'), disabled: off, onSelect: toggle },
        { label: t('tray.previous'), disabled: off, onSelect: () => Player.prev() },
        { label: t('tray.next'), disabled: off, onSelect: () => Player.next() },
        {
          label: t('tray.loopMode'),
          submenu: LOOP_MODES.map((mode) => ({
            label: t(LOOP_LABEL[mode]),
            checked: loopMode() === mode,
            onSelect: () => setLoopMode(mode),
          })),
        },
        { type: 'separator' },
        { label: t('tray.show'), onSelect: showWindow },
        { label: t('tray.quit'), onSelect: () => Application.quit() },
      ],
      onClick,
    })
  })

  cleanup(() => Tray.set(null))
}
