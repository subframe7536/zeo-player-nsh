// `src/keybinds` 的单元测试：移植自 `crates/keybinds` 的 Rust 测试，另补键位
// 标签、候选表与冲突计算。
import { setLocale } from "nsh/i18n";
import { expect, test } from "nsh/test";

setLocale("zh-CN");
import {
  ALL_ACTIONS,
  GLOBAL_ACTIONS,
  type KeyAction,
  type KeyEventLike,
  type Keystroke,
  actionGroup,
  actionId,
  actionOfId,
  actionTitle,
  captureCandidates,
  captureTable,
  conflictedActions,
  currentOs,
  defaultKey,
  effectiveGlobalKeybinds,
  effectiveKeybinds,
  globalConflictedActions,
  inFullPlayer,
  isHold,
  keyLabel,
  keyTip,
  keystrokeText,
  lookupCapture,
  parseKeystroke,
  strokeOfKeyEvent,
} from "./index";

type Mods = Partial<KeyEventLike["modifiers"]>;

function event(key: string, code: string, mods: Mods = {}): KeyEventLike {
  return {
    key,
    code,
    modifiers: { control: false, alt: false, shift: false, platform: false, altGraph: false, ...mods },
  };
}

function parsed(text: string, apple: boolean): Keystroke {
  const k = parseKeystroke(text, apple);
  if (k === null) throw new Error(text);
  return k;
}

test("physical codes win over the typed character", () => {
  // Option+A 在 macOS 打出 å：按物理键认成 a。
  expect(strokeOfKeyEvent(event("å", "KeyA", { alt: true, platform: true }))).toEqual(
    parsed("mod+alt+a", true),
  );
  expect(strokeOfKeyEvent(event("ArrowLeft", "ArrowLeft"))).toEqual(parsed("left", false));
  expect(strokeOfKeyEvent(event("!", "Digit1"))?.key).toBe("1");
  expect(strokeOfKeyEvent(event(" ", "Space"))).toEqual(parsed("space", false));
  expect(strokeOfKeyEvent(event("F5", "F5"))).toEqual(parsed("f5", false));
});

test("without a code the shifted character is undone", () => {
  expect(strokeOfKeyEvent(event("A", "", { shift: true }))).toEqual(parsed("shift+a", false));
  expect(strokeOfKeyEvent(event("?", "", { shift: true }))).toEqual(parsed("shift+/", false));
  expect(strokeOfKeyEvent(event("Escape", ""))).toEqual(parsed("escape", false));
});

test("modifiers alone and unknown keys are none", () => {
  for (const [key, code] of [
    ["Shift", "ShiftLeft"],
    ["Meta", "MetaLeft"],
    ["Control", "ControlRight"],
    ["Alt", "AltLeft"],
    ["CapsLock", "CapsLock"],
    ["Unidentified", ""],
    ["é", ""],
  ]) {
    expect(strokeOfKeyEvent(event(key, code))).toBe(null);
  }
});

test("window actions are exposed locally and globally", () => {
  const cases: [KeyAction, string, string, string][] = [
    ["open_window", "open_window", "打开窗口", ""],
    ["close_window", "close_window", "关闭窗口", "mod+w"],
    ["toggle_window", "toggle_window", "打开 / 关闭窗口", ""],
  ];
  for (const [action, id, title, key] of cases) {
    expect(ALL_ACTIONS).toContain(action);
    expect(GLOBAL_ACTIONS).toContain(action);
    expect(actionId(action)).toBe(id);
    expect(actionTitle(action)).toBe(title);
    expect(actionGroup(action)).toBe("窗口");
    expect(defaultKey(action)).toBe(key);
    expect(isHold(action)).toBe(false);
    expect(inFullPlayer(action)).toBe(false);
  }

  for (const os of ["macos", "windows"] as const) {
    const local = effectiveKeybinds({ open_window: "mod+o", toggle_window: "mod+shift+w" }, os);
    expect(local.get("open_window")).toBe("mod+o");
    expect(local.get("close_window")).toBe("mod+w");
    expect(local.get("toggle_window")).toBe("mod+shift+w");

    const global = effectiveGlobalKeybinds(
      { open_window: "ctrl+alt+o", toggle_window: "ctrl+alt+w" },
      os,
    );
    expect(global.get("open_window")).toBe("ctrl+alt+o");
    expect(global.get("close_window")).toBe("");
    expect(global.get("toggle_window")).toBe("ctrl+alt+w");
  }
});

test("action table matches the Rust enum", () => {
  expect(ALL_ACTIONS.length).toBe(31);
  expect(new Set(ALL_ACTIONS).size).toBe(31);
  expect(GLOBAL_ACTIONS).toEqual(ALL_ACTIONS.filter((a) => !inFullPlayer(a)));
  expect(ALL_ACTIONS.filter(inFullPlayer)).toEqual([
    "full_close",
    "full_seek_back",
    "full_seek_fwd",
    "full_seek_back_big",
    "full_seek_fwd_big",
    "full_vol_down",
    "full_vol_up",
  ]);
  expect(ALL_ACTIONS.filter(isHold)).toEqual([
    "seek_back",
    "seek_fwd",
    "vol_down",
    "vol_up",
    "full_seek_back",
    "full_seek_fwd",
    "full_seek_back_big",
    "full_seek_fwd_big",
    "full_vol_down",
    "full_vol_up",
  ]);
  expect(actionGroup("full_close")).toBe("全屏播放中");
  expect(actionGroup("nav_genres")).toBe("界面");
  expect(actionGroup("loop_mode")).toBe("播放");
  expect(actionOfId("seek_back")).toBe("seek_back");
  expect(actionOfId("toString")).toBe(undefined);
  // 默认键位在两个桌面平台上都合法（生效表不丢弃）。
  for (const os of ["macos", "windows"] as const) {
    const map = effectiveKeybinds({}, os);
    expect([...map.keys()]).toEqual([...ALL_ACTIONS]);
    for (const a of ALL_ACTIONS) expect(map.get(a)).toBe(defaultKey(a));
  }
});

test("invalid and reserved overrides fall back", () => {
  const overrides = {
    toggle: "", // 明确解绑
    prev: "mod+q", // 平台保留键：退出
    next: "mod+nope", // 语法错
    mute: "alt+f4", // Windows 保留，macOS 可绑
    like: "shift+?", // Shift 打出的字符要写成 shift+/
  };
  const mac = effectiveKeybinds(overrides, "macos");
  expect(mac.get("toggle")).toBe("");
  expect(mac.get("prev")).toBe("mod+left");
  expect(mac.get("next")).toBe("mod+right");
  expect(mac.get("mute")).toBe("alt+f4");
  expect(mac.get("like")).toBe("");
  const win = effectiveKeybinds(overrides, "windows");
  expect(win.get("prev")).toBe("mod+left");
  expect(win.get("mute")).toBe("");
  // 全局表：空串与非法键位都是未绑定；全屏页动作不在表里。
  const global = effectiveGlobalKeybinds({ toggle: "", prev: "mod+q", full_close: "f9" }, "macos");
  expect(global.get("toggle")).toBe("");
  expect(global.get("prev")).toBe("");
  expect(global.has("full_close")).toBe(false);
  expect(global.size).toBe(GLOBAL_ACTIONS.length);
});

test("key labels follow the platform", () => {
  expect(keyLabel("mod+right", "macos")).toBe("⌘→");
  expect(keyLabel("mod+right", "windows")).toBe("Ctrl+→");
  expect(keyLabel("ctrl+alt+shift+mod+k", "macos")).toBe("⌃⌥⇧⌘K");
  expect(keyLabel("cmd+shift+l", "windows")).toBe("Shift+Win+L");
  expect(keyLabel("space", "macos")).toBe("Space");
  expect(keyLabel("mod+enter", "macos")).toBe("⌘↩");
  expect(keyLabel("mod+enter", "windows")).toBe("Ctrl+Enter");
  expect(keyLabel("escape", "windows")).toBe("Esc");
  expect(keyLabel("shift+f12", "windows")).toBe("Shift+F12");
  expect(keyLabel("mod+,", "macos")).toBe("⌘,");
  expect(keyLabel("pagedown", "macos")).toBe("⇟");
  expect(() => keyLabel("mod+nope", "macos")).toThrow("key_label");
  expect(keyTip("上一首", keyLabel("mod+left", "macos"))).toBe("上一首 ⌘←");
  expect(keyTip("静音 / 取消静音", "")).toBe("静音 / 取消静音");
});

test("parser follows nsh/keymap", () => {
  expect(keystrokeText(parsed("Mod+Shift+K", true))).toBe("shift+cmd+k");
  expect(keystrokeText(parsed("mod+shift+k", false))).toBe("ctrl+shift+k");
  expect(keystrokeText(parsed("mod+plus", false))).toBe("ctrl+=");
  expect(keystrokeText(parsed("mod+-", false))).toBe("ctrl+-");
  expect(keystrokeText(parsed("option+arrowleft", true))).toBe("alt+left");
  expect(keystrokeText(parsed("f24", true))).toBe("f24");
  const bad = ["", "+", "mod++", "mod+", "ctrl+ctrl+a", "mod+k mod+s", "f0", "f25", "f01"];
  for (const text of [...bad, "hyper+a", "é", "mod-k", "shift+?"]) {
    expect(parseKeystroke(text, true)).toBe(null);
  }
  // macOS 上 ctrl 与 mod 是两个键；其余平台 mod 就是 ctrl，写两次不合法。
  expect(parseKeystroke("ctrl+mod+a", true)).not.toBe(null);
  expect(parseKeystroke("ctrl+mod+a", false)).toBe(null);
});

test("capture candidates skip reserved keys and round-trip", () => {
  const mac = captureCandidates("macos");
  expect(mac).toContain("a");
  expect(mac).toContain("mod+shift+/");
  expect(mac).toContain("ctrl+alt+shift+mod+f12");
  expect(mac).not.toContain("mod+q");
  expect(mac).not.toContain("mod+h");
  expect(mac).not.toContain("mod+alt+h");
  expect(mac).not.toContain("ctrl+mod+f");
  expect(mac).toContain("f11");
  expect(mac).not.toContain("escape");
  expect(mac).not.toContain("tab");
  const win = captureCandidates("windows");
  expect(win).not.toContain("mod+q");
  expect(win).not.toContain("alt+f4");
  expect(win).not.toContain("f11");
  expect(win).toContain("mod+h");
  // Windows 上 ctrl+mod 是重复修饰键，整组不出现。
  expect(win.some((k) => k.startsWith("ctrl+mod"))).toBe(false);
  expect(win.length).toBeLessThan(mac.length);

  const table = captureTable("macos");
  expect(table.size).toBe(mac.length);
  const stroke = strokeOfKeyEvent(event("å", "KeyA", { alt: true, platform: true }));
  expect(stroke && lookupCapture(table, stroke)).toBe("mod+alt+a");
  const tab = strokeOfKeyEvent(event("Tab", "Tab"));
  expect(tab && lookupCapture(table, tab)).toBe(undefined);
  // AltGr 打出的字符不是快捷键：查不到。
  const altGr = strokeOfKeyEvent(event("@", "KeyQ", { control: true, alt: true, altGraph: true }));
  expect(altGr && lookupCapture(captureTable("windows"), altGr)).toBe(undefined);
  const winTable = captureTable("windows");
  const ctrlK = strokeOfKeyEvent(event("k", "KeyK", { control: true }));
  expect(ctrlK && lookupCapture(winTable, ctrlK)).toBe("mod+k");
});

test("defaults read platform.os", () => {
  const os = currentOs();
  expect(effectiveKeybinds({})).toEqual(effectiveKeybinds({}, os));
  expect(captureCandidates()).toEqual(captureCandidates(os));
  expect(keyLabel("mod+k")).toBe(os === "macos" || os === "ios" ? "⌘K" : "Ctrl+K");
});

test("conflicts count non-empty duplicate keys", () => {
  const local = new Map<KeyAction, string>([
    ["toggle", "space"],
    ["prev", "mod+left"],
    ["next", "mod+left"],
    ["mute", ""],
    ["like", ""],
  ]);
  expect([...conflictedActions(local)]).toEqual(["prev", "next"]);
  const global = new Map<KeyAction, string>([
    ["toggle", "ctrl+alt+p"],
    ["prev", "space"],
    ["next", ""],
    ["mute", "ctrl+alt+m"],
    ["like", "ctrl+alt+m"],
  ]);
  // 全局表内同键，或与窗口内键位撞键；只报全局表里的动作。
  expect([...globalConflictedActions(global, local)]).toEqual(["prev", "mute", "like"]);
  expect(conflictedActions(effectiveKeybinds({}, "macos")).size).toBe(0);
});
