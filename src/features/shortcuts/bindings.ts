// Keybinds: effective map (config overrides + defaults), conflicts, in-window and
// global shortcut bindings, and action dispatch (formerly ui-store keybinds.rs
// and root component `keys()`).

import { computed, untracked, effect, keymap, cleanup, platform } from 'nsh'
import { windowState, GlobalShortcut } from 'nsh/desktop'
import { Player } from 'zeo-core'

import { useWindowContext } from '../../hooks/useWindowContext'
import type { WindowUi } from '../../hooks/useWindowUi'
import {
  effectiveKeybinds,
  effectiveGlobalKeybinds,
  conflictedActions,
  globalConflictedActions,
  keyLabel,
  ALL_ACTIONS,
  inFullPlayer,
  isHold,
} from '../../lib/keybinds'
import type { Keybinds, BindScope, KeyAction } from '../../lib/keybinds'
import type { PlayerStore } from '../../stores/player'
import type { PlaylistsStore } from '../../stores/playlists'
import type { SettingsStore } from '../../stores/settings'
import type { UpdateStore } from '../updater/model'
import type { WindowStore } from '../window'

export function createShortcuts(
  {
    cycleLoopMode,
    playbackVolume,
    setVolume,
    toggle,
    toggleMute,
  }: Pick<PlayerStore, 'cycleLoopMode' | 'playbackVolume' | 'setVolume' | 'toggle' | 'toggleMute'>,
  { config }: Pick<SettingsStore, 'config'>,
  { toggleLikeCurrent }: Pick<PlaylistsStore, 'toggleLikeCurrent'>,
  { hidden, requestClose, showWindow }: Pick<WindowStore, 'hidden' | 'requestClose' | 'showWindow'>,
  {
    fullScreen,
    keysSuspended,
    navigate,
    searchOpen,
    setFullScreen,
    setSearchOpen,
    setSettingsOpen,
    settingsOpen,
    welcome,
  }: Pick<
    WindowUi,
    | 'fullScreen'
    | 'keysSuspended'
    | 'navigate'
    | 'searchOpen'
    | 'setFullScreen'
    | 'setSearchOpen'
    | 'setSettingsOpen'
    | 'settingsOpen'
    | 'welcome'
  >,
  updates: Pick<UpdateStore, 'dialogOpen' | 'close'>,
) {
  function shallowRecordEqual(a: Record<string, string>, b: Record<string, string>): boolean {
    if (a === b) {
      return true
    }
    const ka = Object.keys(a)
    if (ka.length !== Object.keys(b).length) {
      return false
    }
    for (const k of ka) {
      if (a[k] !== b[k]) {
        return false
      }
    }
    return true
  }

  const rawKeybinds = computed(() => config().keybinds ?? {}, { equals: shallowRecordEqual })
  const rawGlobalKeybinds = computed(() => config().global_keybinds ?? {}, {
    equals: shallowRecordEqual,
  })

  /** Effective in-window keybind map (action -> key; empty string = unbound). */
  const keybinds = computed<Keybinds>(() => effectiveKeybinds(rawKeybinds()))
  /** Effective global keybind map. */
  const globalKeybinds = computed<Keybinds>(() => effectiveGlobalKeybinds(rawGlobalKeybinds()))
  /** Conflicted in-window keybind actions. */
  const conflicted = computed(() => conflictedActions(keybinds()))
  /** Conflicted global keybind actions (duplicates within global map or collisions with local). */
  const globalConflicted = computed(() => globalConflictedActions(globalKeybinds(), keybinds()))

  function bindingFor(scope: BindScope, action: KeyAction): string {
    return (scope === 'local' ? keybinds() : globalKeybinds()).get(action) ?? ''
  }

  /** AppKit owns Cmd+, while custom settings bindings stay in the keymap. */
  function settingsMenuShortcut(): string | undefined {
    if (platform.os !== 'macos' || keysSuspended() || conflicted().has('settings_open')) {
      return undefined
    }
    const key = bindingFor('local', 'settings_open')
    return key === 'mod+,' ? key : undefined
  }

  /** Key label for an action (`⌘→` / `Ctrl+→`; empty string if unbound). */
  function keyLabelOf(action: KeyAction): string {
    const key = bindingFor('local', action)
    return key === '' ? '' : keyLabel(key)
  }

  /** Tooltip text: `"Previous ⌘←"`; returns just `title` if unbound. */
  function keyTipOf(title: string, action: KeyAction): string {
    const label = keyLabelOf(action)
    return label === '' ? title : `${title} ${label}`
  }

  /** Main window is visible and focused (not hidden to tray, minimized, or covered);
   * defaults to "not hidden to tray" before platform window state is available. */
  function windowActive(): boolean {
    if (hidden()) {
      return false
    }
    const state = untracked(windowState)
    return state ? state.visible && !state.minimized && state.focused : true
  }

  /** Dispatch `action`. `full_close` is handled by the full-screen player itself. */
  function runKeybind(action: KeyAction): void {
    const volumeStep = (d: number) => setVolume(untracked(playbackVolume) + d)
    switch (action) {
      case 'toggle':
        return toggle()
      case 'prev':
        return Player.prev()
      case 'next':
        return Player.next()
      case 'seek_back':
      case 'full_seek_back':
        return Player.seekBy(-5)
      case 'seek_fwd':
      case 'full_seek_fwd':
        return Player.seekBy(5)
      case 'full_seek_back_big':
        return Player.seekBy(-30)
      case 'full_seek_fwd_big':
        return Player.seekBy(30)
      case 'vol_down':
      case 'full_vol_down':
        return volumeStep(-0.05)
      case 'vol_up':
      case 'full_vol_up':
        return volumeStep(0.05)
      case 'mute':
        return toggleMute()
      case 'like':
        return toggleLikeCurrent()
      case 'loop_mode':
        return cycleLoopMode()
      case 'palette':
        return setSearchOpen(!untracked(searchOpen))
      case 'palette_open':
        return setSearchOpen(true)
      case 'settings_open':
        return setSettingsOpen(true)
      case 'full_screen':
        return setFullScreen(!untracked(fullScreen))
      case 'nav_home':
        return navigate('home')
      case 'nav_library':
        return navigate('library')
      case 'nav_artists':
        return navigate('artists')
      case 'nav_albums':
        return navigate('albums')
      case 'nav_metadata':
        return navigate('metadata')
      case 'nav_folders':
        return navigate('folders')
      case 'nav_genres':
        return navigate('genres')
      case 'open_window':
        return showWindow()
      // Close the topmost overlay first; otherwise follow the window close button.
      case 'close_window':
        if (untracked(updates.dialogOpen)) {
          return updates.close()
        }
        if (untracked(searchOpen)) {
          return setSearchOpen(false)
        }
        if (untracked(settingsOpen)) {
          return setSettingsOpen(false)
        }
        return requestClose()
      // Show and focus if hidden, minimized, or unfocused; otherwise follow window close path.
      case 'toggle_window':
        return windowActive() ? requestClose() : showWindow()
      case 'full_close':
        break
    }
  }

  /** In-window keybinds (called once in main window content): rebinds everything when
   * effective map, conflicts, welcome screen, or capture state changes. On welcome
   * screen only open/close/toggle window are kept; full-player keys live in full player. */
  function bindWindowKeys(): void {
    effect(() => {
      if (keysSuspended()) {
        return
      }
      const map = keybinds()
      const bad = conflicted()
      const onWelcome = welcome()
      const offs: Array<() => void> = []
      for (const action of ALL_ACTIONS) {
        if (inFullPlayer(action)) {
          continue
        }
        if (
          onWelcome &&
          action !== 'open_window' &&
          action !== 'close_window' &&
          action !== 'toggle_window'
        ) {
          continue
        }
        const key = map.get(action) ?? ''
        if (
          key === '' ||
          bad.has(action) ||
          (action === 'settings_open' && settingsMenuShortcut())
        ) {
          continue
        }
        try {
          offs.push(
            keymap.bind(
              key,
              () => runKeybind(action),
              isHold(action) ? { repeat: true } : undefined,
            ),
          )
        } catch {
          // Platform-reserved key (see upstream.md): skip if unbindable.
        }
      }
      cleanup(() => offs.forEach((off) => off()))
    })
  }

  // Global shortcuts (active outside window / hidden to tray): rebind all when
  // effective map or capture state changes — clearing during capture prevents
  // registered global keys from swallowing the pressed candidate key.
  effect(() => {
    if (keysSuspended()) {
      return
    }
    const map = globalKeybinds()
    const bad = globalConflicted()
    const keys: Array<string> = []
    for (const [action, key] of map) {
      if (key === '' || bad.has(action)) {
        continue
      }
      keys.push(key)
      void GlobalShortcut.register(key, () => runKeybind(action)).catch(() => false)
    }
    cleanup(() => keys.forEach((key) => GlobalShortcut.unregister(key)))
  })

  return {
    bindingFor,
    settingsMenuShortcut,
    keybinds,
    globalKeybinds,
    conflicted,
    globalConflicted,
    keyLabelOf,
    keyTipOf,
    runKeybind,
    bindWindowKeys,
  }
}

export type Shortcuts = ReturnType<typeof createShortcuts>

export function useShortcuts(): Shortcuts {
  return useWindowContext().shortcuts
}
