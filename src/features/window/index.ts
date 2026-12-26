// Window & tray: the "Close window" policy (ask / hide to tray / quit), the close
// prompt, hiding to the tray (UI teardown & memory release), the tray icon and menu,
// remembering the window placement, and hidden startup -> reveal when ready.
// The window itself is NSH's (`nsh/desktop`): this store holds only the app's
// policy on top of it, so no Rust code patches the window.

import { signal, cleanup, platform, untracked } from 'nsh'
import { Application, Menu } from 'nsh/desktop'
import type { WindowRef } from 'nsh/desktop'
import { Shell } from 'zeo-desktop'

import type { CoversStore } from '../../services/covers'
import { setConfig } from '../../stores/settings'
import type { SettingsStore, CloseAction } from '../../stores/settings'

export function createWindowStore({ forgetCovers }: CoversStore, { config }: SettingsStore) {
  /** The main window (bound on first render): the hide / show / focus target. */
  let main: WindowRef | null = null

  /** Bind the main window (called by the window content on its first render, before
   * startup finishes, so a close / quit request can already hide it). */
  function bindWindow(win: WindowRef): () => void {
    main = win
    return () => {
      if (main === win) {
        main = null
      }
    }
  }

  /** Close was clicked; waiting for user to choose "Tray / Quit". */
  const closePrompt = signal(false)
  /** "Remember my choice" checkbox state in the close prompt. */
  const closeRemember = signal(true)
  /** Window is hidden to tray: UI is torn down, only playback remains. */
  const hidden = signal(false)

  let trimDelay: ReturnType<typeof setTimeout> | undefined
  let trimTimer: ReturnType<typeof setInterval> | undefined
  function stopTrimming(): void {
    clearTimeout(trimDelay)
    clearInterval(trimTimer)
  }
  cleanup(stopTrimming)

  /** Drop caches now; trim idle heap pages after the views have unmounted. */
  function enterTray(): void {
    forgetCovers()
    Shell.releaseMemory()
    trimDelay = setTimeout(() => {
      Shell.clearImageBudget()
      Shell.trimMemory()
      trimTimer = setInterval(() => Shell.trimMemory(), 30_000)
    }, 1000)
  }

  function markVisible(): void {
    hidden.set(false)
    stopTrimming()
  }

  /** Show and focus the window (tray "Show", Dock reopen, second instance). */
  function showWindow(): void {
    markVisible()
    main?.show()
    main?.focus()
  }

  /** Hide the window to the tray (playback continues): the UI tears down, caches drop. */
  function hideWindow(): void {
    if (untracked(hidden)) {
      return
    }
    hidden.set(true)
    // AppKit restores an app-hidden window before Dock reopen. Hiding just the
    // window makes NSH show its blank host as well (see upstream.md).
    if (platform.os === 'macos') {
      Menu.perform('hide')
    } else {
      main?.hide()
    }
    enterTray()
  }

  /** "Close window" setting: ask (prompt), hide to the tray, or quit. */
  function requestClose(): void {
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
  function requestQuit(): void {
    if (untracked(hidden)) {
      Application.quit()
      return
    }
    requestClose()
  }

  /** Answer the close prompt: persists choice if "Remember" is checked, then executes it. */
  function answerClose(action: CloseAction): void {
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

  return {
    bindWindow,
    closePrompt,
    closeRemember,
    hidden,
    markVisible,
    showWindow,
    hideWindow,
    requestClose,
    requestQuit,
    answerClose,
  }
}

export type WindowStore = ReturnType<typeof createWindowStore>
