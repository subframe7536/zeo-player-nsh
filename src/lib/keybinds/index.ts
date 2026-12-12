// Keybind action list and effective-map calculation (formerly leaf crate `zeo-keybinds`):
// `KeyAction` IDs are persisted in `library.json` under `keybinds` (action ID -> key text
// in `nsh/keymap` syntax; empty string = explicitly unbound). Global keybind overrides live
// in `global_keybinds` with the same format. Pure functions; reactive signals, config I/O,
// and action dispatch live in `src/features/shortcuts/bindings.ts`.

import { platform } from 'nsh'

import { ALL_ACTIONS, defaultKey, GLOBAL_ACTIONS } from './actions'
import type { KeyAction } from './actions'
import {
  parseKeystroke,
  appleKeys,
  reservedReason,
  parseKeystrokeResult,
  keystrokeLabel,
  keystrokeId,
} from './keystroke'
import type { OS, Keystroke } from './keystroke'

export * from './actions'

export * from './keystroke'

/** Keybind map (action -> effective key, empty string = unbound), in `ALL_ACTIONS` order. */
export type Keybinds = Map<KeyAction, string>

/** Persisted override map (`library.json` `keybinds` / `global_keybinds`: action ID ->
 * key text JSON object). */
export type KeybindOverrides = Readonly<Record<string, string>>

/** Current platform (`platform.os`). */
export function currentOs(): OS {
  return platform.os
}

/** Whether key text is bindable on `os`: valid syntax and not platform-reserved. */
function bindable(key: string, os: OS): boolean {
  const k = parseKeystroke(key, appleKeys(os))
  return k !== null && reservedReason(k, os) === null
}

/** Override value for `id` (non-strings are treated as absent). */
function overrideOf(overrides: KeybindOverrides, id: string): string | undefined {
  if (!Object.hasOwn(overrides, id)) {
    return undefined
  }
  const v = overrides[id]
  return typeof v === 'string' ? v : undefined
}

/** Compute effective keybinds from overrides: missing entries fall back to defaults;
 * invalid overrides from manual config edits (bad syntax or platform-reserved) are
 * dropped since `keymap.bind` would throw on them. */
export function effectiveKeybinds(overrides: KeybindOverrides, os: OS = currentOs()): Keybinds {
  const map: Keybinds = new Map()
  for (const a of ALL_ACTIONS) {
    const key = overrideOf(overrides, a)
    map.set(a, key !== undefined && (key === '' || bindable(key, os)) ? key : defaultKey(a))
  }
  return map
}

/** Effective global keybinds: only `GLOBAL_ACTIONS`, all unbound by default (`defaultKey`
 * is ignored); invalid or platform-reserved overrides are dropped as in `effectiveKeybinds`. */
export function effectiveGlobalKeybinds(
  overrides: KeybindOverrides,
  os: OS = currentOs(),
): Keybinds {
  const map: Keybinds = new Map()
  for (const a of GLOBAL_ACTIONS) {
    const key = overrideOf(overrides, a)
    map.set(a, key !== undefined && key !== '' && bindable(key, os) ? key : '')
  }
  return map
}

/** Key label (`"mod+right"` -> `⌘→` on macOS / `Ctrl+→` elsewhere). Throws on invalid
 * keystrokes (matching Rust `key_label` panic); callers handle empty unbound strings. */
export function keyLabel(key: string, os: OS = currentOs()): string {
  const apple = appleKeys(os)
  const r = parseKeystrokeResult(key, apple)
  if (!r.ok) {
    throw new Error(`key_label: ${r.error}`)
  }
  return keystrokeLabel(r.value, os, apple)
}

/** Tooltip text: `"Previous ⌘←"`; returns just `title` when `label` is empty (unbound). */
export function keyTip(title: string, label: string): string {
  return label === '' ? title : `${title} ${label}`
}

const CAPTURE_MODS: ReadonlyArray<string> = [
  '',
  'shift',
  'alt',
  'ctrl',
  'mod',
  'alt+shift',
  'ctrl+shift',
  'mod+shift',
  'ctrl+alt',
  'mod+alt',
  'ctrl+mod',
  'ctrl+alt+shift',
  'mod+alt+shift',
  'ctrl+mod+shift',
  'ctrl+alt+mod',
  'ctrl+alt+shift+mod',
]

const CAPTURE_CHARS: ReadonlyArray<string> = [
  ...'abcdefghijklmnopqrstuvwxyz0123456789'.split(''),
  ..."-=[]\\;',./`".split(''),
]

const CAPTURE_NAMED: ReadonlyArray<string> = [
  'space',
  'enter',
  'backspace',
  'delete',
  'insert',
  'up',
  'down',
  'left',
  'right',
  'home',
  'end',
  'pageup',
  'pagedown',
  'f1',
  'f2',
  'f3',
  'f4',
  'f5',
  'f6',
  'f7',
  'f8',
  'f9',
  'f10',
  'f11',
  'f12',
]

/** Bindable key candidates for "press a new key" capture mode (modifiers x keys).
 * Excludes Esc (reserved for cancel), Tab (reserved for focus cycling), and
 * platform-reserved keys (macOS ⌘Q / ⌘H / ⌘M / ⌃⌘F, Windows Ctrl+Q / Alt+F4 / F11)
 * that `keymap.bind` would reject. */
export function captureCandidates(os: OS = currentOs()): Array<string> {
  const out: Array<string> = []
  for (const mods of CAPTURE_MODS) {
    for (const key of [...CAPTURE_CHARS, ...CAPTURE_NAMED]) {
      const text = mods === '' ? key : `${mods}+${key}`
      if (bindable(text, os)) {
        out.push(text)
      }
    }
  }
  return out
}

/** Capture lookup table: indexes [`captureCandidates`] by parsed [`keystrokeId`]
 * back to the canonical text so recorded keys use the same representation (`mod` for
 * the platform primary modifier). Keys outside the list (Tab, reserved keys, bare
 * modifiers) are not found. Query with [`lookupCapture`]. */
export function captureTable(os: OS = currentOs()): Map<string, string> {
  const apple = appleKeys(os)
  const table = new Map<string, string>()
  for (const text of captureCandidates(os)) {
    const k = parseKeystroke(text, apple)
    if (k !== null) {
      table.set(keystrokeId(k), text)
    }
  }
  return table
}

/** Look up a pressed keystroke in the capture table; returns `undefined` if not found. */
export function lookupCapture(
  table: ReadonlyMap<string, string>,
  k: Keystroke,
): string | undefined {
  return table.get(keystrokeId(k))
}

// --- Conflicts --------------------------------------------------------------------

/** Actions in `map` sharing a non-empty key with another entry, in `ALL_ACTIONS` order;
 * `extra` provides additional keys counted alongside `map`. */
function conflictedIn(
  map: ReadonlyMap<KeyAction, string>,
  extra: Iterable<string>,
): Set<KeyAction> {
  const counts = new Map<string, number>()
  const count = (k: string) => {
    if (k !== '') {
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
  }
  for (const k of map.values()) {
    count(k)
  }
  for (const k of extra) {
    count(k)
  }
  const out = new Set<KeyAction>()
  for (const a of ALL_ACTIONS) {
    const k = map.get(a)
    if (k !== undefined && k !== '' && (counts.get(k) ?? 0) > 1) {
      out.add(a)
    }
  }
  return out
}

/** Actions in the effective map sharing the same non-empty key (>= 2 = conflict).
 * Conflicted actions are all unregistered from keyboard dispatch and highlighted in
 * red at the top of settings; changing either side restores the remaining binding
 * automatically — conflict is state only, without mutating config. */
export function conflictedActions(map: ReadonlyMap<KeyAction, string>): Set<KeyAction> {
  return conflictedIn(map, [])
}

/** Conflicted actions in the global effective map: duplicates within `globalMap` or
 * collisions with `localMap` (global keys fire first when focused, shadowing local
 * bindings). Excluded from registration with the same semantics as `conflictedActions`. */
export function globalConflictedActions(
  globalMap: ReadonlyMap<KeyAction, string>,
  localMap: ReadonlyMap<KeyAction, string>,
): Set<KeyAction> {
  return conflictedIn(globalMap, localMap.values())
}
