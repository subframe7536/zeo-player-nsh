// Window & tray (formerly window part of ui-store install.rs): close prompt,
// hide to tray (UI teardown & memory release), tray icon & actions, remember
// window placement, and hidden startup -> reveal when ready. The close/hide state
// machine lives in Rust `zeo-shell` (needed by platform code); this subscribes to its events.
import { computed, effect, platform, signal, untracked } from 'nsh'
import { Tray } from 'nsh/desktop'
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
  cycleLoopMode,
  loopMode,
  shownPlaying,
  toggle,
} from './engine'
import { activeLocale } from './i18n'
import { config, setConfig } from './library'
import type { CloseAction } from './library'

const mac = platform.os === 'macos'
const [playPng, pausePng] = mac ? [playMacPng, pauseMacPng] : [playWinPng, pauseWinPng]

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
    if (!Shell.isHidden() || trimTimer) {
      return
    }
    Shell.trimMemory()
    trimTimer = setInterval(() => {
      if (!Shell.isHidden()) {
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

void Shell.on((event) => {
  if (event.closePrompt) {
    closePrompt.set(true)
  }
  if (event.hidden && !untracked(hidden)) {
    enterTray()
  }
  hidden.set(event.hidden)
})

/** Answer the close prompt: persists choice if "Remember" is checked, then executes it. */
export function answerClose(action: CloseAction): void {
  closePrompt.set(false)
  if (untracked(closeRemember)) {
    setConfig('close_action', action)
  }
  if (action === 'tray') {
    Shell.hide()
  } else if (action === 'quit') {
    Shell.quit()
  }
}

// Tray icon and menu track current track, playback state, and locale
// (omit progress so we don't rebuild the tray every 100 ms).
/** Tray menu label per loop mode; clicking the item cycles to the next mode. */
const LOOP_LABEL: Record<string, 'tray.loopList' | 'tray.loopSingle' | 'tray.loopRandom'> = {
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
      { label: t(LOOP_LABEL[loopMode()] ?? 'tray.loopList'), onSelect: cycleLoopMode },
      { type: 'separator' },
      { label: t('tray.show'), onSelect: () => Shell.show() },
      { label: t('tray.quit'), onSelect: () => Shell.quit() },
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
  // Persist placement changes (in-memory + debounced flush). When hidden in tray,
  // system re-show (Dock / taskbar) only surfaces as `visible` false -> true;
  // notify the shell on that transition so the UI is remounted.
  let wasVisible = false
  effect(() => {
    const state = win.state()
    if (!state) {
      return
    }
    untracked(() => {
      const was = wasVisible
      wasVisible = state.visible
      if (state.visible && !was) {
        Shell.shownBySystem()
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
      Shell.show()
    }, 16)
  }
  reveal()
}
