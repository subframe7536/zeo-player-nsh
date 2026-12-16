import { signal, cleanup, effect, untracked } from 'nsh'
import type { WindowRef } from 'nsh/desktop'

import type { PlayerStore } from '../../stores/player'
import { setConfig } from '../../stores/settings'
import type { SettingsStore } from '../../stores/settings'

import type { WindowStore } from './index'

/** Cap the wait for the restored track before showing the window. */
const REVEAL_MAX_MS = 1500

/** Install placement tracking under the window owner and return the startup callback. */
export function setupWindowStartup(
  win: WindowRef,
  { config }: SettingsStore,
  { currentPath }: PlayerStore,
  { hidden, markVisible, showWindow }: WindowStore,
): (restoring: boolean) => void {
  const ready = signal(false)
  let revealTimer: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(revealTimer))

  // Persist placement changes (in-memory + debounced flush). While hidden in the
  // tray, a system re-show (Dock click, taskbar / Alt+Tab) only surfaces here as
  // `visible` false -> true: leave the hidden state so the UI mounts again.
  let wasVisible = false
  effect(() => {
    if (!ready()) {
      return
    }
    const state = win.state()
    if (!state) {
      return
    }
    untracked(() => {
      const was = wasVisible
      wasVisible = state.visible
      if (state.visible && !was && hidden()) {
        queueMicrotask(markVisible)
      }
      if (config().remember_frame) {
        setConfig('window_placement', state.placement)
      }
    })
  })

  // Apply saved placement before revealing the window to avoid a visible jump.
  function revealWhenReady(restoring: boolean): void {
    const cfg = untracked(config)
    const saved = cfg.remember_frame ? cfg.window_placement : undefined
    const restoredPlacement = saved !== null && saved !== undefined
    if (restoredPlacement) {
      win.hide()
      win.setPlacement(saved as Parameters<WindowRef['setPlacement']>[0])
    }
    // Reveal once ready: previous track is loaded (player bar & cover accent ready), plus one frame.
    const deadline = Date.now() + REVEAL_MAX_MS
    const reveal = () => {
      if (
        restoring &&
        (untracked(currentPath) === null || untracked(currentPath) === undefined) &&
        Date.now() < deadline
      ) {
        revealTimer = setTimeout(reveal, 16)
        return
      }
      revealTimer = setTimeout(() => {
        // Already visible (never hidden): don't steal focus.
        if (!restoredPlacement && win.state()?.visible) {
          return
        }
        showWindow()
      }, 16)
    }
    ready.set(true)
    reveal()
  }

  return revealWhenReady
}
