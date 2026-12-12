// Keystroke text (`nsh/keymap` syntax, `"mod+shift+k"`) parsing, platform-reserved
// keys, display labels, and hardware key-event conversion. Ported from Rust
// `nsh_core::keymap` (`Keystroke::parse_with` / `reserved` / `label`) and
// `zeo-keybinds`'s `stroke_of_key_event`: TS-side `nsh` only exposes `keymap.label`
// with no parser, and both effective-map validation and the capture lookup table
// need per-key checks, so this is implemented as pure functions here.

/** Platform (`platform.os` values). */

// Keystroke text (`nsh/keymap` syntax, `"mod+shift+k"`) parsing, platform-reserved
// keys, display labels, and hardware key-event conversion. Ported from Rust
// `nsh_core::keymap` (`Keystroke::parse_with` / `reserved` / `label`) and
// `zeo-keybinds`'s `stroke_of_key_event`: TS-side `nsh` only exposes `keymap.label`
// with no parser, and both effective-map validation and the capture lookup table
// need per-key checks, so this is implemented as pure functions here.

/** Platform (`platform.os` values). */

// Keystroke text (`nsh/keymap` syntax, `"mod+shift+k"`) parsing, platform-reserved
// keys, display labels, and hardware key-event conversion. Ported from Rust
// `nsh_core::keymap` (`Keystroke::parse_with` / `reserved` / `label`) and
// `zeo-keybinds`'s `stroke_of_key_event`: TS-side `nsh` only exposes `keymap.label`
// with no parser, and both effective-map validation and the capture lookup table
// need per-key checks, so this is implemented as pure functions here.

/** Platform (`platform.os` values). */

// Keystroke text (`nsh/keymap` syntax, `"mod+shift+k"`) parsing, platform-reserved
// keys, display labels, and hardware key-event conversion. Ported from Rust
// `nsh_core::keymap` (`Keystroke::parse_with` / `reserved` / `label`) and
// `zeo-keybinds`'s `stroke_of_key_event`: TS-side `nsh` only exposes `keymap.label`
// with no parser, and both effective-map validation and the capture lookup table
// need per-key checks, so this is implemented as pure functions here.

/** Platform (`platform.os` values). */
export type OS = 'ios' | 'android' | 'macos' | 'windows' | 'linux' | 'web'

/** Keystroke modifiers (Rust `nsh_core::keymap::Modifiers`). */
export interface Modifiers {
  /** Control. */
  ctrl: boolean
  /** Option on Apple platforms, Alt elsewhere. */
  alt: boolean
  /** Shift. */
  shift: boolean
  /** Command on Apple platforms, Win / Super elsewhere. */
  cmd: boolean
  /** AltGr: only present on key events; never written in keystroke text or matched against it. */
  altGraph: boolean
}

/** A key (US layout): single character = visible ASCII character typed without Shift
 * (`"a"`, `"1"`, `"/"`, `" "` for Space); `"f1"`..`"f24"` = function keys; others are
 * named keys (`"enter"`, `"escape"`, `"tab"`, `"backspace"`, `"delete"`, `"insert"`,
 * `"up"`, `"down"`, `"left"`, `"right"`, `"home"`, `"end"`, `"pageup"`, `"pagedown"`).
 * Single-char and multi-char forms never overlap and can be compared by value. */
export type Key = string

/** A key plus modifiers (Rust `nsh_core::keymap::Keystroke`). */
export interface Keystroke {
  modifiers: Modifiers
  key: Key
}

/** No modifiers held. */
export function noModifiers(): Modifiers {
  return { ctrl: false, alt: false, shift: false, cmd: false, altGraph: false }
}

/** Whether this platform follows Apple key conventions (`mod` is Command, label uses ⌘):
 * true for macOS and iOS. In a browser this would depend on whether the host is Apple,
 * which TS cannot detect, so it defaults to false (this app only ships on desktop). */
export function appleKeys(os: OS): boolean {
  return os === 'macos' || os === 'ios'
}

/** Characters typed with Shift on US layout paired with their unshifted key. */
const SHIFTED: ReadonlyArray<readonly [string, string]> = [
  ['~', '`'],
  ['!', '1'],
  ['@', '2'],
  ['#', '3'],
  ['$', '4'],
  ['%', '5'],
  ['^', '6'],
  ['&', '7'],
  ['*', '8'],
  ['(', '9'],
  [')', '0'],
  ['_', '-'],
  ['+', '='],
  ['{', '['],
  ['}', ']'],
  ['|', '\\'],
  [':', ';'],
  ['"', "'"],
  ['<', ','],
  ['>', '.'],
  ['?', '/'],
]

/** Named keys (lowercase alias -> key); the first name for each key is canonical. */
const NAMED: ReadonlyArray<readonly [string, Key]> = [
  ['enter', 'enter'],
  ['return', 'enter'],
  ['escape', 'escape'],
  ['esc', 'escape'],
  ['tab', 'tab'],
  ['space', ' '],
  ['backspace', 'backspace'],
  ['delete', 'delete'],
  ['del', 'delete'],
  ['insert', 'insert'],
  ['up', 'up'],
  ['arrowup', 'up'],
  ['down', 'down'],
  ['arrowdown', 'down'],
  ['left', 'left'],
  ['arrowleft', 'left'],
  ['right', 'right'],
  ['arrowright', 'right'],
  ['home', 'home'],
  ['end', 'end'],
  ['pageup', 'pageup'],
  ['pagedown', 'pagedown'],
  // The plus key is the key that types `=` on a US layout.
  ['plus', '='],
  ['minus', '-'],
]

/** Visible ASCII character (`!`..`~`, excluding space; Rust `char::is_ascii_graphic`). */
function isAsciiGraphic(c: string): boolean {
  const n = c.length === 1 ? (c.codePointAt(0) ?? -1) : -1
  return n >= 0x21 && n <= 0x7e
}

/** ASCII lowercase (Rust `to_ascii_lowercase`: only touches A-Z). */
function asciiLower(s: string): string {
  return s.replaceAll(/[A-Z]/g, (c) => c.toLowerCase())
}

/** ASCII uppercase (Rust `to_ascii_uppercase`: only touches a-z). */
function asciiUpper(s: string): string {
  return s.replaceAll(/[a-z]/g, (c) => c.toUpperCase())
}

/** Returns the string if it is a single Unicode code point. */
function singleChar(s: string): string | undefined {
  const chars = Array.from(s)
  return chars.length === 1 ? chars[0] : undefined
}

/** Rust `u8::from_str`: decimal with optional `+`, 0-255. */
function parseU8(s: string): number | undefined {
  if (!/^\+?[0-9]+$/.test(s)) {
    return undefined
  }
  const n = Number(s)
  return n <= 255 ? n : undefined
}

function error(text: string, reason: string): string {
  return `invalid keystroke ${JSON.stringify(text)}: ${reason}`
}

type Parsed = { ok: true; value: Keystroke } | { ok: false; error: string }

/** Modifier name -> field; returns an error reason if unrecognized. */
function modifierField(name: string, apple: boolean): keyof Modifiers | { error: string } {
  switch (name) {
    case 'ctrl':
    case 'control':
      return 'ctrl'
    case 'alt':
    case 'option':
    case 'opt':
      return 'alt'
    case 'shift':
      return 'shift'
    case 'cmd':
    case 'command':
    case 'meta':
    case 'super':
    case 'win':
      return 'cmd'
    case 'mod':
    case 'cmdorctrl':
    case 'commandorcontrol':
      return apple ? 'cmd' : 'ctrl'
    case '':
      return { error: 'an empty modifier' }
    default:
      return { error: `unknown modifier ${JSON.stringify(name)} (ctrl, alt, shift, cmd or mod)` }
  }
}

function parseKey(text: string, key: string): { key: Key } | { error: string } {
  const named = NAMED.find(([name]) => name === key)
  if (named) {
    return { key: named[1] }
  }
  if (key.startsWith('f') && !key.startsWith('f0')) {
    const n = parseU8(key.slice(1))
    if (n !== undefined && n >= 1 && n <= 24) {
      return { key: `f${n}` }
    }
  }
  const c = singleChar(key)
  if (c === undefined) {
    let hint = ''
    const dash = key.indexOf('-')
    if (dash >= 0 && typeof modifierField(key.slice(0, dash), false) === 'string') {
      // `mod--` means `mod+-`.
      const joined = key.endsWith('--')
        ? `${key.slice(0, -2).replaceAll('-', '+')}+-`
        : key.replaceAll('-', '+')
      hint = ` (join modifiers and the key with "+": ${JSON.stringify(joined)})`
    }
    return { error: error(text, `unknown key ${JSON.stringify(key)}${hint}`) }
  }
  const shifted = SHIFTED.find(([s]) => s === c)
  if (shifted) {
    return { error: error(text, `'${c}' is typed with Shift: write "shift+${shifted[1]}"`) }
  }
  if (!isAsciiGraphic(c)) {
    return {
      error: error(text, "keys are named by the US layout's characters (they match on any layout)"),
    }
  }
  return { key: c }
}

/** Parse keystroke text: modifiers and key joined with `+` (`"mod+shift+k"`, `"mod+-"`),
 * case-insensitive (uppercase letters denote the same key, not Shift). `apple`: whether
 * `mod` means Command ([`appleKeys`]), otherwise Control. Returns parsed result or error. */
export function parseKeystrokeResult(text: string, apple: boolean): Parsed {
  if (text === '') {
    return { ok: false, error: error(text, 'empty') }
  }
  if (/\p{White_Space}/u.test(text)) {
    return {
      ok: false,
      error: error(
        text,
        'one keystroke per binding (key sequences such as "mod+k mod+s" are not supported)',
      ),
    }
  }
  const lower = asciiLower(text)
  if (lower === '+' || lower.endsWith('++')) {
    const mods = lower.endsWith('++') ? lower.slice(0, -2) : ''
    const plus = mods === '' ? 'plus' : `${mods}+plus`
    return {
      ok: false,
      error: error(text, `write the plus key as "plus": ${JSON.stringify(plus)}`),
    }
  }
  const at = lower.lastIndexOf('+')
  const mods = at >= 0 ? lower.slice(0, at).split('+') : []
  const keyText = at >= 0 ? lower.slice(at + 1) : lower
  if (keyText === '') {
    return { ok: false, error: error(text, 'no key after the modifiers') }
  }
  const modifiers = noModifiers()
  for (const name of mods) {
    const field = modifierField(name, apple)
    if (typeof field !== 'string') {
      return { ok: false, error: error(text, field.error) }
    }
    if (modifiers[field]) {
      return { ok: false, error: error(text, `${JSON.stringify(name)} twice`) }
    }
    modifiers[field] = true
  }
  const key = parseKey(text, keyText)
  if ('error' in key) {
    return { ok: false, error: key.error }
  }
  return { ok: true, value: { modifiers, key: key.key } }
}

/** Parse keystroke text (same as [`parseKeystrokeResult`]); returns `null` if invalid. */
export function parseKeystroke(text: string, apple: boolean): Keystroke | null {
  const r = parseKeystrokeResult(text, apple)
  return r.ok ? r.value : null
}

/** Reason a keystroke is reserved by the platform (quit, hide, minimize, fullscreen),
 * or `null` if not reserved. Reserved keystrokes cannot be bound (`keymap.bind` throws). */
export function reservedReason(k: Keystroke, os: OS): string | null {
  const m = k.modifiers
  const only = (ctrl: boolean, alt: boolean, cmd: boolean) =>
    m.ctrl === ctrl && m.alt === alt && m.cmd === cmd && !m.shift
  switch (os) {
    case 'macos':
    case 'ios':
      if (k.key === 'q' && only(false, false, true)) {
        return 'it quits the app'
      }
      if (k.key === 'h' && only(false, false, true)) {
        return 'it hides the app'
      }
      if (k.key === 'h' && only(false, true, true)) {
        return 'it hides the other apps'
      }
      if (k.key === 'm' && only(false, false, true)) {
        return 'it minimizes the window'
      }
      if (k.key === 'f' && only(true, false, true)) {
        return 'it toggles full screen'
      }
      return null
    case 'linux':
    case 'windows':
    case 'android':
      if (k.key === 'q' && only(true, false, false)) {
        return 'it quits the app'
      }
      if (k.key === 'f4' && only(false, true, false)) {
        return 'it closes the window'
      }
      if (k.key === 'f11' && isPlain(m)) {
        return 'it toggles full screen'
      }
      return null
    // Browser-reserved keys never reach the page at all.
    case 'web':
      return null
  }
}

/** No modifiers held (including AltGr). */
export function isPlain(m: Modifiers): boolean {
  return !m.ctrl && !m.alt && !m.shift && !m.cmd && !m.altGraph
}

/** Two keystrokes are equal (all modifiers including AltGr and the key match). */
export function sameKeystroke(a: Keystroke, b: Keystroke): boolean {
  const x = a.modifiers
  const y = b.modifiers
  return (
    a.key === b.key &&
    x.ctrl === y.ctrl &&
    x.alt === y.alt &&
    x.shift === y.shift &&
    x.cmd === y.cmd &&
    x.altGraph === y.altGraph
  )
}

/** Canonical text: `ctrl+alt+shift+cmd+<key>` (Rust `Display for Keystroke`). */
export function keystrokeText(k: Keystroke): string {
  const m = k.modifiers
  let s = ''
  if (m.ctrl) {
    s += 'ctrl+'
  }
  if (m.alt) {
    s += 'alt+'
  }
  if (m.shift) {
    s += 'shift+'
  }
  if (m.cmd) {
    s += 'cmd+'
  }
  return s + (k.key === ' ' ? 'space' : k.key)
}

/** Unique map key: canonical text prefixed with `altgraph+` when AltGr is held
 * (matches Rust `Hash` / `Eq`: differing AltGr means a different keystroke and misses
 * the candidate table). */
export function keystrokeId(k: Keystroke): string {
  return (k.modifiers.altGraph ? 'altgraph+' : '') + keystrokeText(k)
}

/** Keystroke label shown in menus and tooltips: `⌃⌥⇧⌘K` on Apple, `Ctrl+Alt+Shift+K`
 * elsewhere (Command renders as `Win` on Windows, `Meta` in browsers, `Super` elsewhere). */
export function keystrokeLabel(k: Keystroke, os: OS, apple: boolean): string {
  const m = k.modifiers
  let s = ''
  if (apple) {
    if (m.ctrl) {
      s += '⌃'
    }
    if (m.alt) {
      s += '⌥'
    }
    if (m.shift) {
      s += '⇧'
    }
    if (m.cmd) {
      s += '⌘'
    }
  } else {
    const cmd = os === 'windows' ? 'Win+' : os === 'web' ? 'Meta+' : 'Super+'
    if (m.ctrl) {
      s += 'Ctrl+'
    }
    if (m.alt) {
      s += 'Alt+'
    }
    if (m.shift) {
      s += 'Shift+'
    }
    if (m.cmd) {
      s += cmd
    }
  }
  const named = (mac: string, other: string) => (apple ? mac : other)
  switch (k.key) {
    case ' ':
      return `${s}Space`
    case 'enter':
      return s + named('↩', 'Enter')
    case 'escape':
      return s + named('⎋', 'Esc')
    case 'tab':
      return s + named('⇥', 'Tab')
    case 'backspace':
      return s + named('⌫', 'Backspace')
    case 'delete':
      return s + named('⌦', 'Del')
    case 'insert':
      return s + named('Help', 'Ins')
    case 'up':
      return `${s}↑`
    case 'down':
      return `${s}↓`
    case 'left':
      return `${s}←`
    case 'right':
      return `${s}→`
    case 'home':
      return s + named('↖', 'Home')
    case 'end':
      return s + named('↘', 'End')
    case 'pageup':
      return s + named('⇞', 'PgUp')
    case 'pagedown':
      return s + named('⇟', 'PgDn')
  }
  if (k.key.length > 1) {
    return `${s}F${k.key.slice(1)}`
  }
  return s + asciiUpper(k.key)
}

// --- Hardware key events --------------------------------------------------------

/** Fields used from `onKeyDown` events (structurally compatible with NSH `KeyEvent`). */
export interface KeyEventLike {
  /** Logical key: DOM spelling for named keys (`"Enter"`, `"ArrowLeft"`), otherwise the typed char. */
  key: string
  /** Physical key in DOM `KeyboardEvent.code` form (`"KeyA"`), or `""` if absent. */
  code: string
  /** Held modifiers: `platform` is Command on Apple / Win elsewhere. */
  modifiers: {
    control: boolean
    alt: boolean
    shift: boolean
    platform: boolean
    altGraph: boolean
  }
}

/** Convert a hardware key event (NSH `onKeyDown` `KeyEvent`) to a keystroke: prefers
 * physical `code` (DOM `KeyA` / `Digit1` / `ArrowLeft`, invariant across keyboard layouts
 * and Option-composed chars); falls back to logical `key` when `code` is absent (synthetic
 * input, headless tests), unshifting shifted chars (`"A"` -> `a`, `"!"` -> `1`).
 * Returns `null` for bare modifiers and unrecognized keys. */
export function strokeOfKeyEvent(e: KeyEventLike): Keystroke | null {
  const key = keyOfCode(e.code) ?? keyOfName(e.key)
  if (key === undefined) {
    return null
  }
  const m = e.modifiers
  return {
    modifiers: {
      ctrl: m.control,
      alt: m.alt,
      shift: m.shift,
      cmd: m.platform,
      altGraph: m.altGraph,
    },
    key,
  }
}

const PUNCT_CODES: Readonly<Record<string, string>> = {
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  Space: ' ',
}

function keyOfCode(code: string): Key | undefined {
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3).toLowerCase()
  }
  if (/^Digit[0-9]$/.test(code)) {
    return code.slice(5)
  }
  if (Object.hasOwn(PUNCT_CODES, code)) {
    return PUNCT_CODES[code]
  }
  if (code === 'NumpadEnter') {
    return 'enter'
  }
  // Other named keys have matching code and key (`Enter` / `ArrowLeft` / `F5`).
  if (code !== '' && !code.startsWith('Numpad')) {
    return namedKey(code)
  }
  return undefined
}

function keyOfName(key: string): Key | undefined {
  const c = singleChar(key)
  if (c !== undefined) {
    return isAsciiGraphic(c) || c === ' ' ? unshifted(c) : undefined
  }
  return namedKey(key)
}

const DOM_NAMED: Readonly<Record<string, Key>> = {
  Enter: 'enter',
  Escape: 'escape',
  Tab: 'tab',
  Backspace: 'backspace',
  Delete: 'delete',
  Insert: 'insert',
  ArrowUp: 'up',
  ArrowDown: 'down',
  ArrowLeft: 'left',
  ArrowRight: 'right',
  Home: 'home',
  End: 'end',
  PageUp: 'pageup',
  PageDown: 'pagedown',
}

/** Named key in DOM spelling. */
function namedKey(name: string): Key | undefined {
  if (Object.hasOwn(DOM_NAMED, name)) {
    return DOM_NAMED[name]
  }
  if (!name.startsWith('F')) {
    return undefined
  }
  const n = parseU8(name.slice(1))
  return n !== undefined && n >= 1 && n <= 24 ? `f${n}` : undefined
}

/** Key that types `c` with Shift on US layout (the unshifted character). */
function unshifted(c: string): string {
  return SHIFTED.find(([s]) => s === c)?.[1] ?? asciiLower(c)
}
