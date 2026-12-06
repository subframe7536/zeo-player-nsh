// 快捷键动作清单与键位计算（原叶子 crate `zeo-keybinds`）：`KeyAction`
// 的 id 落盘进 `library.json` 的 `keybinds` 覆盖表（动作 id → 按键文本，
// `nsh/keymap` 的写法；空串 = 明确解绑），全局快捷键的覆盖表是
// `global_keybinds`，格式相同。纯函数：生效表的信号、配置读写与动作派发
// 在 `src/store/keybinds.ts`。
import { platform } from "nsh";
import { ALL_ACTIONS, GLOBAL_ACTIONS, type KeyAction, defaultKey } from "./actions";
import {
  type Keystroke,
  type OS,
  appleKeys,
  keystrokeId,
  keystrokeLabel,
  parseKeystroke,
  parseKeystrokeResult,
  reservedReason,
} from "./keystroke";

export * from "./actions";
export * from "./keystroke";

/** 键位表（动作 → 生效键位，空串 = 未绑定），按 `ALL_ACTIONS` 的顺序。 */
export type Keybinds = Map<KeyAction, string>;

/** 落盘的覆盖表（`library.json` 的 `keybinds` / `global_keybinds`：动作 id →
 * 按键文本，JSON 对象）。 */
export type KeybindOverrides = Readonly<Record<string, string>>;

/** 当前平台（`platform.os`）。 */
export function currentOs(): OS {
  return platform.os;
}

/** 键位文本在 `os` 上能绑：语法对、不是平台保留键。 */
function bindable(key: string, os: OS): boolean {
  const k = parseKeystroke(key, appleKeys(os));
  return k !== null && reservedReason(k, os) === null;
}

/** 覆盖表里 `id` 的值（不是字符串的当作没有）。 */
function overrideOf(overrides: KeybindOverrides, id: string): string | undefined {
  if (!Object.hasOwn(overrides, id)) return undefined;
  const v = overrides[id];
  return typeof v === "string" ? v : undefined;
}

/** 由覆盖表算出生效键位：缺的回默认；手改过配置文件的非法键位
 * （语法错、平台保留键）直接丢弃——`keymap.bind` 绑它们会抛错。 */
export function effectiveKeybinds(overrides: KeybindOverrides, os: OS = currentOs()): Keybinds {
  const map: Keybinds = new Map();
  for (const a of ALL_ACTIONS) {
    const key = overrideOf(overrides, a);
    map.set(a, key !== undefined && (key === "" || bindable(key, os)) ? key : defaultKey(a));
  }
  return map;
}

/** 全局快捷键的生效键位：只看 `GLOBAL_ACTIONS`，默认全不绑（
 * `defaultKey` 不参与）；非法键位（语法错、平台保留键）同
 * `effectiveKeybinds` 丢弃。 */
export function effectiveGlobalKeybinds(
  overrides: KeybindOverrides,
  os: OS = currentOs(),
): Keybinds {
  const map: Keybinds = new Map();
  for (const a of GLOBAL_ACTIONS) {
    const key = overrideOf(overrides, a);
    map.set(a, key !== undefined && key !== "" && bindable(key, os) ? key : "");
  }
  return map;
}

/** 键位标签（`"mod+right"` → macOS `⌘→` / 其余 `Ctrl+→`）。键位不合法时
 * 抛错（同 Rust `key_label` 的 panic）；未绑定的空串由调用方自己判断。 */
export function keyLabel(key: string, os: OS = currentOs()): string {
  const apple = appleKeys(os);
  const r = parseKeystrokeResult(key, apple);
  if (!r.ok) throw new Error(`key_label: ${r.error}`);
  return keystrokeLabel(r.value, os, apple);
}

/** 提示文本：`"上一首 ⌘←"`；`label` 为空（未绑定）时只有标题。 */
export function keyTip(title: string, label: string): string {
  return label === "" ? title : `${title} ${label}`;
}

const CAPTURE_MODS: readonly string[] = [
  "",
  "shift",
  "alt",
  "ctrl",
  "mod",
  "alt+shift",
  "ctrl+shift",
  "mod+shift",
  "ctrl+alt",
  "mod+alt",
  "ctrl+mod",
  "ctrl+alt+shift",
  "mod+alt+shift",
  "ctrl+mod+shift",
  "ctrl+alt+mod",
  "ctrl+alt+shift+mod",
];

const CAPTURE_CHARS: readonly string[] = [
  ..."abcdefghijklmnopqrstuvwxyz0123456789",
  ..."-=[]\\;',./`",
];

const CAPTURE_NAMED: readonly string[] = [
  "space",
  "enter",
  "backspace",
  "delete",
  "insert",
  "up",
  "down",
  "left",
  "right",
  "home",
  "end",
  "pageup",
  "pagedown",
  "f1",
  "f2",
  "f3",
  "f4",
  "f5",
  "f6",
  "f7",
  "f8",
  "f9",
  "f10",
  "f11",
  "f12",
];

/** 「按下新键」捕获态能绑的键位清单（修饰组合 × 键）。Esc 留给「取消」、
 * Tab 留给焦点循环（绑了会断 Tab 导航）；平台保留键（macOS 的 ⌘Q /
 * ⌘H / ⌘M / ⌃⌘F，Windows 的 Ctrl+Q / Alt+F4 / F11）`keymap.bind` 绑了会
 * 抛错，也排除。 */
export function captureCandidates(os: OS = currentOs()): string[] {
  const out: string[] = [];
  for (const mods of CAPTURE_MODS) {
    for (const key of [...CAPTURE_CHARS, ...CAPTURE_NAMED]) {
      const text = mods === "" ? key : `${mods}+${key}`;
      if (bindable(text, os)) out.push(text);
    }
  }
  return out;
}

/** 捕获态的查表：候选键位（[`captureCandidates`]）按解析出的键位
 * （[`keystrokeId`]）索引回原写法——录下的键位与候选清单同一套文本
 * （`mod` 对应平台主修饰键），清单外的键（Tab、平台保留键、单按修饰键）
 * 查不到。用 [`lookupCapture`] 查。 */
export function captureTable(os: OS = currentOs()): Map<string, string> {
  const apple = appleKeys(os);
  const table = new Map<string, string>();
  for (const text of captureCandidates(os)) {
    const k = parseKeystroke(text, apple);
    if (k !== null) table.set(keystrokeId(k), text);
  }
  return table;
}

/** 在捕获表里查按下的键位；查不到为 `undefined`。 */
export function lookupCapture(table: ReadonlyMap<string, string>, k: Keystroke): string | undefined {
  return table.get(keystrokeId(k));
}

// --- 冲突 -------------------------------------------------------------------------

/** 键位表 `map` 里与别处同键（非空）的动作，按 `ALL_ACTIONS` 顺序；
 * `extra` 是一起计数的其他键位。 */
function conflictedIn(map: ReadonlyMap<KeyAction, string>, extra: Iterable<string>): Set<KeyAction> {
  const counts = new Map<string, number>();
  const count = (k: string) => {
    if (k !== "") counts.set(k, (counts.get(k) ?? 0) + 1);
  };
  for (const k of map.values()) count(k);
  for (const k of extra) count(k);
  const out = new Set<KeyAction>();
  for (const a of ALL_ACTIONS) {
    const k = map.get(a);
    if (k !== undefined && k !== "" && (counts.get(k) ?? 0) > 1) out.add(a);
  }
  return out;
}

/** 生效表里握着同一个键（非空）的动作集合：≥2 即冲突。冲突双方键盘
 * 触发全部取消（不注册绑定）、设置页红字置顶；改掉任一方后剩余动作的
 * 绑定自动恢复——冲突只是状态，不动配置。 */
export function conflictedActions(map: ReadonlyMap<KeyAction, string>): Set<KeyAction> {
  return conflictedIn(map, []);
}

/** 全局生效表里的冲突动作：全局表内同键，或与窗口内键位（`localMap`）
 * 撞键（窗口聚焦时全局键先响，会压住局部绑定）。冲突中不注册，语义同
 * `conflictedActions`。 */
export function globalConflictedActions(
  globalMap: ReadonlyMap<KeyAction, string>,
  localMap: ReadonlyMap<KeyAction, string>,
): Set<KeyAction> {
  return conflictedIn(globalMap, localMap.values());
}
