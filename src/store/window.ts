// Window & tray: the "Close window" policy (ask / hide to tray / quit), the close
// prompt, hiding to the tray (UI teardown & memory release), the tray icon and menu,
// remembering the window placement, and hidden startup -> reveal when ready.
// The window itself is NSH's (`nsh/desktop`): this store holds only the app's
// policy on top of it, so no Rust code patches the window.
import { computed, effect, platform, signal, untracked } from 'nsh'
import { Application, Tray } from 'nsh/desktop'
import type { WindowRef } from 'nsh/desktop'
import { t } from 'nsh/i18n'
import { Player, Shell } from 'zeo-native'

import pauseMacPng from '../../resources/tray/pause-mac.png'
import pauseWinPng from '../../resources/tray/pause-win.png'
import pauseSvg from '../../resources/tray/pause.svg'
import playMacPng from '../../resources/tray/play-mac.png'
import playWinPng from '../../resources/tray/play-win.png'
// SVG: monochrome template (both platforms tint it with the menu bar / taskbar text color).
// PNG: colored green tile, rendered from resources/tray/*-{mac,win}.svg. `colored_tray_icon` picks
// the format (Rust default: off on macOS, on elsewhere). The macOS tile keeps a transparent margin
// like the template so the menu bar title doesn't sit against it; Windows has no title, so its
// tile fills the icon.
import playSvg from '../../resources/tray/play.svg'

import { forgetCovers } from './covers'
import {
  currentArtist,
  currentPath,
  currentTitle,
  loopMode,
  setLoopMode,
  shownPlaying,
  toggle,
} from './engine'
import { activeLocale } from './i18n'
import { config, setConfig } from './library'
import type { CloseAction } from './library'

const mac = platform.os === 'macos'
const [playPng, pausePng] = mac ? [playMacPng, pauseMacPng] : [playWinPng, pauseWinPng]

/** The main window (bound on first render): the hide / show / focus target. */
let main: WindowRef | null = null

/** Bind the main window (called by the window content on its first render, before
 * startup finishes, so a close / quit request can already hide it). */
export function bindWindow(win: WindowRef): void {
  main = win
}

/** Close was clicked; waiting for user to choose "Tray / Quit". */
export const closePrompt = signal(false)
/** "Remember my choice" checkbox state in the close prompt. */
export const closeRemember = signal(true)
/** Window is hidden to tray: UI is torn down, only playback remains. */
export const hidden = signal(false)

let trimTimer: ReturnType<typeof setInterval> | null = null

/** Just entered tray: drop caches; after 1s, trim idle heap pages every 30s until shown again. */
function enterTray(): void {
  forgetCovers()
  Shell.releaseMemory()
  setTimeout(() => {
    if (!untracked(hidden) || trimTimer) {
      return
    }
    // The views are gone, so their decoded images can go too.
    Shell.clearImageBudget()
    Shell.trimMemory()
    trimTimer = setInterval(() => {
      if (!untracked(hidden)) {
        if (trimTimer) {
          clearInterval(trimTimer)
        }
        trimTimer = null
        return
      }
      Shell.trimMemory()
    }, 30_000)
  }, 1000)
}

/** Show and focus the window (tray "Show", Dock reopen, second instance). */
export function showWindow(): void {
  hidden.set(false)
  main?.show()
  main?.focus()
}

/** Hide the window to the tray (playback continues): the UI tears down, caches drop. */
export function hideWindow(): void {
  if (untracked(hidden)) {
    return
  }
  hidden.set(true)
  main?.hide()
  enterTray()
}

/** "Close window" setting: ask (prompt), hide to the tray, or quit. */
export function requestClose(): void {
  switch (untracked(config).close_action) {
    case 'tray':
      hideWindow()
      return
    case 'quit':
      Application.quit()
      return
    default:
      closePrompt.set(true)
  }
}

/** ⌘Q / Ctrl+Q / Quit menu: like close, or quits at once when already hidden to the tray. */
export function requestQuit(): void {
  if (untracked(hidden)) {
    Application.quit()
    return
  }
  requestClose()
}

/** Answer the close prompt: persists choice if "Remember" is checked, then executes it. */
export function answerClose(action: CloseAction): void {
  closePrompt.set(false)
  if (untracked(closeRemember)) {
    setConfig('close_action', action)
  }
  if (action === 'tray') {
    hideWindow()
  } else if (action === 'quit') {
    Application.quit()
  }
}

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
    locale: activeLocale(),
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
    onClick: toggle,
  })
})

/** Max wait (ms) before revealing the window on startup even if initial state is still settling. */
const REVEAL_MAX_MS = 1500

/** Called once inside main window content (`win` is the user window): when restoring
 * placement, hides and positions the window during construction (applied sequentially
 * on open so the user sees no jump), then persists placement changes and reveals once
 * the previous track is loaded. `restoring`: a track was restored on startup. */
export function installWindow(win: WindowRef, restoring: boolean): void {
  const cfg = untracked(config)
  const saved = cfg.remember_frame ? cfg.window_placement : undefined
  const hid = saved !== null && saved !== undefined
  if (hid) {
    win.hide()
    win.setPlacement(saved as Parameters<WindowRef['setPlacement']>[0])
  }
  // Persist placement changes (in-memory + debounced flush). While hidden in the
  // tray, a system re-show (Dock click, taskbar / Alt+Tab) only surfaces here as
  // `visible` false -> true: leave the hidden state so the UI mounts again.
  let wasVisible = false
  effect(() => {
    const state = win.state()
    if (!state) {
      return
    }
    untracked(() => {
      const was = wasVisible
      wasVisible = state.visible
      if (state.visible && !was && hidden()) {
        hidden.set(false)
      }
      if (config().remember_frame) {
        setConfig('window_placement', state.placement)
      }
    })
  })
  // Reveal once ready: previous track is loaded (player bar & cover accent ready), plus one frame.
  const deadline = Date.now() + REVEAL_MAX_MS
  const reveal = () => {
    if (
      restoring &&
      (untracked(currentPath) === null || untracked(currentPath) === undefined) &&
      Date.now() < deadline
    ) {
      setTimeout(reveal, 16)
      return
    }
    setTimeout(() => {
      // Already visible (never hidden): don't steal focus.
      if (!hid && win.state()?.visible) {
        return
      }
      showWindow()
    }, 16)
  }
  reveal()
}
