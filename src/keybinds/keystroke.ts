// 键位文本（`nsh/keymap` 写法，`"mod+shift+k"`）的解析、平台保留键、显示
// 标签与硬件按键事件的换算。照搬 Rust `nsh_core::keymap`（`Keystroke::
// parse_with` / `reserved` / `label`）与 `zeo-keybinds` 的
// `stroke_of_key_event`：TS 侧 `nsh` 只给了 `keymap.label`，没有解析器，
// 生效表的合法性过滤、捕获候选表都要逐键判断，所以在这里纯函数实现一份。

/** 平台（`platform.os` 的取值）。 */
export type OS = "ios" | "android" | "macos" | "windows" | "linux" | "web";

/** 键位的修饰键（Rust `nsh_core::keymap::Modifiers`）。 */
export interface Modifiers {
  /** Control。 */
  ctrl: boolean;
  /** Apple 平台的 Option，其余平台的 Alt。 */
  alt: boolean;
  /** Shift。 */
  shift: boolean;
  /** Apple 平台的 Command，其余平台的 Win / Super。 */
  cmd: boolean;
  /** AltGr：只有按键事件会带；键位文本从不写它，也不与它匹配。 */
  altGraph: boolean;
}

/** 一个键（按 US 布局）：单个字符 = 不按 Shift 打出的可见 ASCII 字符
 * （`"a"`、`"1"`、`"/"`、`" "` 为空格）；`"f1"`…`"f24"` = 功能键；其余为
 * 命名键（`"enter"`、`"escape"`、`"tab"`、`"backspace"`、`"delete"`、
 * `"insert"`、`"up"`、`"down"`、`"left"`、`"right"`、`"home"`、`"end"`、
 * `"pageup"`、`"pagedown"`）。单字符与多字符写法互不重叠，可直接按值比较。 */
export type Key = string;

/** 一个键加修饰键（Rust `nsh_core::keymap::Keystroke`）。 */
export interface Keystroke {
  modifiers: Modifiers;
  key: Key;
}

/** 没有修饰键。 */
export function noModifiers(): Modifiers {
  return { ctrl: false, alt: false, shift: false, cmd: false, altGraph: false };
}

/** 该平台的快捷键是否按 Apple 惯例（`mod` 是 Command、标签用 ⌘）：
 * macOS 与 iOS 是。浏览器里本该看是否跑在 Apple 平台上，TS 侧拿不到，
 * 按否处理（本应用只发桌面端）。 */
export function appleKeys(os: OS): boolean {
  return os === "macos" || os === "ios";
}

/** US 布局下 Shift 打出的字符与打出它的键。 */
const SHIFTED: readonly (readonly [string, string])[] = [
  ["~", "`"],
  ["!", "1"],
  ["@", "2"],
  ["#", "3"],
  ["$", "4"],
  ["%", "5"],
  ["^", "6"],
  ["&", "7"],
  ["*", "8"],
  ["(", "9"],
  [")", "0"],
  ["_", "-"],
  ["+", "="],
  ["{", "["],
  ["}", "]"],
  ["|", "\\"],
  [":", ";"],
  ['"', "'"],
  ["<", ","],
  [">", "."],
  ["?", "/"],
];

/** 命名键（小写写法 → 键）；同一个键的第一个名字是规范写法。 */
const NAMED: readonly (readonly [string, Key])[] = [
  ["enter", "enter"],
  ["return", "enter"],
  ["escape", "escape"],
  ["esc", "escape"],
  ["tab", "tab"],
  ["space", " "],
  ["backspace", "backspace"],
  ["delete", "delete"],
  ["del", "delete"],
  ["insert", "insert"],
  ["up", "up"],
  ["arrowup", "up"],
  ["down", "down"],
  ["arrowdown", "down"],
  ["left", "left"],
  ["arrowleft", "left"],
  ["right", "right"],
  ["arrowright", "right"],
  ["home", "home"],
  ["end", "end"],
  ["pageup", "pageup"],
  ["pagedown", "pagedown"],
  // 加号键就是打出 `=` 的那个键（US 布局）。
  ["plus", "="],
  ["minus", "-"],
];

/** 可见 ASCII 字符（`!`…`~`，不含空格；Rust `char::is_ascii_graphic`）。 */
function isAsciiGraphic(c: string): boolean {
  const n = c.length === 1 ? c.charCodeAt(0) : -1;
  return n >= 0x21 && n <= 0x7e;
}

/** ASCII 小写（Rust `to_ascii_lowercase`：只动 A–Z）。 */
function asciiLower(s: string): string {
  return s.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

/** ASCII 大写（Rust `to_ascii_uppercase`：只动 a–z）。 */
function asciiUpper(s: string): string {
  return s.replace(/[a-z]/g, (c) => c.toUpperCase());
}

/** 恰好一个 Unicode 字符时返回它。 */
function singleChar(s: string): string | undefined {
  const chars = Array.from(s);
  return chars.length === 1 ? chars[0] : undefined;
}

/** Rust `u8::from_str`：可带 `+` 号的十进制，0–255。 */
function parseU8(s: string): number | undefined {
  if (!/^\+?[0-9]+$/.test(s)) return undefined;
  const n = Number(s);
  return n <= 255 ? n : undefined;
}

function error(text: string, reason: string): string {
  return `invalid keystroke ${JSON.stringify(text)}: ${reason}`;
}

type Parsed = { ok: true; value: Keystroke } | { ok: false; error: string };

/** 修饰键名 → 字段；认不出时为错误原因。 */
function modifierField(name: string, apple: boolean): keyof Modifiers | { error: string } {
  switch (name) {
    case "ctrl":
    case "control":
      return "ctrl";
    case "alt":
    case "option":
    case "opt":
      return "alt";
    case "shift":
      return "shift";
    case "cmd":
    case "command":
    case "meta":
    case "super":
    case "win":
      return "cmd";
    case "mod":
    case "cmdorctrl":
    case "commandorcontrol":
      return apple ? "cmd" : "ctrl";
    case "":
      return { error: "an empty modifier" };
    default:
      return { error: `unknown modifier ${JSON.stringify(name)} (ctrl, alt, shift, cmd or mod)` };
  }
}

function parseKey(text: string, key: string): { key: Key } | { error: string } {
  const named = NAMED.find(([name]) => name === key);
  if (named) return { key: named[1] };
  if (key.startsWith("f") && !key.startsWith("f0")) {
    const n = parseU8(key.slice(1));
    if (n !== undefined && n >= 1 && n <= 24) return { key: `f${n}` };
  }
  const c = singleChar(key);
  if (c === undefined) {
    let hint = "";
    const dash = key.indexOf("-");
    if (dash >= 0 && typeof modifierField(key.slice(0, dash), false) === "string") {
      // `mod--` 即 `mod+-`。
      const joined = key.endsWith("--")
        ? `${key.slice(0, -2).replaceAll("-", "+")}+-`
        : key.replaceAll("-", "+");
      hint = ` (join modifiers and the key with "+": ${JSON.stringify(joined)})`;
    }
    return { error: error(text, `unknown key ${JSON.stringify(key)}${hint}`) };
  }
  const shifted = SHIFTED.find(([s]) => s === c);
  if (shifted) {
    return { error: error(text, `'${c}' is typed with Shift: write "shift+${shifted[1]}"`) };
  }
  if (!isAsciiGraphic(c)) {
    return {
      error: error(text, "keys are named by the US layout's characters (they match on any layout)"),
    };
  }
  return { key: c };
}

/** 解析键位文本：修饰键与键以 `+` 相连（`"mod+shift+k"`、`"mod+-"`），大小写
 * 不限（大写字母是同一个键，不是 Shift）。`apple`：`mod` 是否为 Command
 * （[`appleKeys`]），否则为 Control。返回解析结果或错误原因。 */
export function parseKeystrokeResult(text: string, apple: boolean): Parsed {
  if (text === "") return { ok: false, error: error(text, "empty") };
  if (/\p{White_Space}/u.test(text)) {
    return {
      ok: false,
      error: error(
        text,
        'one keystroke per binding (key sequences such as "mod+k mod+s" are not supported)',
      ),
    };
  }
  const lower = asciiLower(text);
  if (lower === "+" || lower.endsWith("++")) {
    const mods = lower.endsWith("++") ? lower.slice(0, -2) : "";
    const plus = mods === "" ? "plus" : `${mods}+plus`;
    return {
      ok: false,
      error: error(text, `write the plus key as "plus": ${JSON.stringify(plus)}`),
    };
  }
  const at = lower.lastIndexOf("+");
  const mods = at >= 0 ? lower.slice(0, at).split("+") : [];
  const keyText = at >= 0 ? lower.slice(at + 1) : lower;
  if (keyText === "") return { ok: false, error: error(text, "no key after the modifiers") };
  const modifiers = noModifiers();
  for (const name of mods) {
    const field = modifierField(name, apple);
    if (typeof field !== "string") return { ok: false, error: error(text, field.error) };
    if (modifiers[field]) {
      return { ok: false, error: error(text, `${JSON.stringify(name)} twice`) };
    }
    modifiers[field] = true;
  }
  const key = parseKey(text, keyText);
  if ("error" in key) return { ok: false, error: key.error };
  return { ok: true, value: { modifiers, key: key.key } };
}

/** 解析键位文本（同 [`parseKeystrokeResult`]）；不合法时为 `null`。 */
export function parseKeystroke(text: string, apple: boolean): Keystroke | null {
  const r = parseKeystrokeResult(text, apple);
  return r.ok ? r.value : null;
}

/** 平台自己留着的键位（退出、隐藏、最小化、全屏）的原因；不是保留键为
 * `null`。这类键位绑不上（`keymap.bind` 会抛错）。 */
export function reservedReason(k: Keystroke, os: OS): string | null {
  const m = k.modifiers;
  const only = (ctrl: boolean, alt: boolean, cmd: boolean) =>
    m.ctrl === ctrl && m.alt === alt && m.cmd === cmd && !m.shift;
  switch (os) {
    case "macos":
    case "ios":
      if (k.key === "q" && only(false, false, true)) return "it quits the app";
      if (k.key === "h" && only(false, false, true)) return "it hides the app";
      if (k.key === "h" && only(false, true, true)) return "it hides the other apps";
      if (k.key === "m" && only(false, false, true)) return "it minimizes the window";
      if (k.key === "f" && only(true, false, true)) return "it toggles full screen";
      return null;
    case "linux":
    case "windows":
    case "android":
      if (k.key === "q" && only(true, false, false)) return "it quits the app";
      if (k.key === "f4" && only(false, true, false)) return "it closes the window";
      if (k.key === "f11" && isPlain(m)) return "it toggles full screen";
      return null;
    // 浏览器自己留着的键页面根本收不到。
    case "web":
      return null;
  }
}

/** 没有任何修饰键（含 AltGr）。 */
export function isPlain(m: Modifiers): boolean {
  return !m.ctrl && !m.alt && !m.shift && !m.cmd && !m.altGraph;
}

/** 两个键位相同（修饰键含 AltGr 逐一相等、键相同）。 */
export function sameKeystroke(a: Keystroke, b: Keystroke): boolean {
  const x = a.modifiers;
  const y = b.modifiers;
  return (
    a.key === b.key &&
    x.ctrl === y.ctrl &&
    x.alt === y.alt &&
    x.shift === y.shift &&
    x.cmd === y.cmd &&
    x.altGraph === y.altGraph
  );
}

/** 规范文本：`ctrl+alt+shift+cmd+<键>`（Rust `Display for Keystroke`）。 */
export function keystrokeText(k: Keystroke): string {
  const m = k.modifiers;
  let s = "";
  if (m.ctrl) s += "ctrl+";
  if (m.alt) s += "alt+";
  if (m.shift) s += "shift+";
  if (m.cmd) s += "cmd+";
  return s + (k.key === " " ? "space" : k.key);
}

/** 用作表键的唯一写法：规范文本，带 AltGr 时加 `altgraph+` 前缀（与 Rust
 * 的 `Hash` / `Eq` 一致：AltGr 不同即不同键位，查不到候选表）。 */
export function keystrokeId(k: Keystroke): string {
  return (k.modifiers.altGraph ? "altgraph+" : "") + keystrokeText(k);
}

/** 菜单与提示里显示的键位：Apple 惯例为 `⌃⌥⇧⌘K`，其余为
 * `Ctrl+Alt+Shift+K`（Command 修饰键在 Windows 上写 `Win`、浏览器里
 * `Meta`、其余 `Super`）。 */
export function keystrokeLabel(k: Keystroke, os: OS, apple: boolean): string {
  const m = k.modifiers;
  let s = "";
  if (apple) {
    if (m.ctrl) s += "⌃";
    if (m.alt) s += "⌥";
    if (m.shift) s += "⇧";
    if (m.cmd) s += "⌘";
  } else {
    const cmd = os === "windows" ? "Win+" : os === "web" ? "Meta+" : "Super+";
    if (m.ctrl) s += "Ctrl+";
    if (m.alt) s += "Alt+";
    if (m.shift) s += "Shift+";
    if (m.cmd) s += cmd;
  }
  const named = (mac: string, other: string) => (apple ? mac : other);
  switch (k.key) {
    case " ":
      return `${s}Space`;
    case "enter":
      return s + named("↩", "Enter");
    case "escape":
      return s + named("⎋", "Esc");
    case "tab":
      return s + named("⇥", "Tab");
    case "backspace":
      return s + named("⌫", "Backspace");
    case "delete":
      return s + named("⌦", "Del");
    case "insert":
      return s + named("Help", "Ins");
    case "up":
      return `${s}↑`;
    case "down":
      return `${s}↓`;
    case "left":
      return `${s}←`;
    case "right":
      return `${s}→`;
    case "home":
      return s + named("↖", "Home");
    case "end":
      return s + named("↘", "End");
    case "pageup":
      return s + named("⇞", "PgUp");
    case "pagedown":
      return s + named("⇟", "PgDn");
  }
  if (k.key.length > 1) return `${s}F${k.key.slice(1)}`;
  return s + asciiUpper(k.key);
}

// --- 硬件按键事件 ---------------------------------------------------------------

/** `onKeyDown` 的事件里用到的字段（NSH `KeyEvent`，结构兼容）。 */
export interface KeyEventLike {
  /** 逻辑键：命名键为 DOM 写法（`"Enter"`、`"ArrowLeft"`），否则为键打出的字符。 */
  key: string;
  /** 物理键，DOM `KeyboardEvent.code` 写法（`"KeyA"`）；没有时为 `""`。 */
  code: string;
  /** 按住的修饰键：`platform` 是 Apple 平台的 Command / 其余平台的 Win。 */
  modifiers: {
    control: boolean;
    alt: boolean;
    shift: boolean;
    platform: boolean;
    altGraph: boolean;
  };
}

/** 硬件按键事件（NSH `onKeyDown` 的 `KeyEvent`）对应的键位：先按物理
 * 键 `code`（DOM 写法，`KeyA` / `Digit1` / `ArrowLeft`——不随键盘布局与
 * Option 组合字符变），没有 `code`（合成输入、无头测试）再按逻辑键
 * `key`，Shift 打出的字符还原成未按 Shift 的那个键（`"A"` → `a`，`"!"` →
 * `1`）。单按修饰键与认不出的键返回 `null`。 */
export function strokeOfKeyEvent(e: KeyEventLike): Keystroke | null {
  const key = keyOfCode(e.code) ?? keyOfName(e.key);
  if (key === undefined) return null;
  const m = e.modifiers;
  return {
    modifiers: {
      ctrl: m.control,
      alt: m.alt,
      shift: m.shift,
      cmd: m.platform,
      altGraph: m.altGraph,
    },
    key,
  };
}

const PUNCT_CODES: Readonly<Record<string, string>> = {
  Minus: "-",
  Equal: "=",
  BracketLeft: "[",
  BracketRight: "]",
  Backslash: "\\",
  Semicolon: ";",
  Quote: "'",
  Comma: ",",
  Period: ".",
  Slash: "/",
  Backquote: "`",
  Space: " ",
};

function keyOfCode(code: string): Key | undefined {
  if (/^Key[A-Z]$/.test(code)) return code.slice(3).toLowerCase();
  if (/^Digit[0-9]$/.test(code)) return code.slice(5);
  if (Object.hasOwn(PUNCT_CODES, code)) return PUNCT_CODES[code];
  if (code === "NumpadEnter") return "enter";
  // 其余命名键的 code 与 key 同名（`Enter` / `ArrowLeft` / `F5`）。
  if (code !== "" && !code.startsWith("Numpad")) return namedKey(code);
  return undefined;
}

function keyOfName(key: string): Key | undefined {
  const c = singleChar(key);
  if (c !== undefined) return isAsciiGraphic(c) || c === " " ? unshifted(c) : undefined;
  return namedKey(key);
}

const DOM_NAMED: Readonly<Record<string, Key>> = {
  Enter: "enter",
  Escape: "escape",
  Tab: "tab",
  Backspace: "backspace",
  Delete: "delete",
  Insert: "insert",
  ArrowUp: "up",
  ArrowDown: "down",
  ArrowLeft: "left",
  ArrowRight: "right",
  Home: "home",
  End: "end",
  PageUp: "pageup",
  PageDown: "pagedown",
};

/** DOM 写法的命名键。 */
function namedKey(name: string): Key | undefined {
  if (Object.hasOwn(DOM_NAMED, name)) return DOM_NAMED[name];
  if (!name.startsWith("F")) return undefined;
  const n = parseU8(name.slice(1));
  return n !== undefined && n >= 1 && n <= 24 ? `f${n}` : undefined;
}

/** US 布局下 Shift 打出 `c` 的那个键（未按 Shift 时的字符）。 */
function unshifted(c: string): string {
  return SHIFTED.find(([s]) => s === c)?.[1] ?? asciiLower(c);
}
