// 快捷键：生效表（配置里的覆盖 + 默认键位）、冲突、窗口内键位与全局快捷键的
// 绑定、动作派发（原 ui-store 的 keybinds.rs 与根组件的 `keys()`）。
import { cleanup, computed, effect, keymap, untracked } from "nsh";
import { GlobalShortcut, windowState } from "nsh/desktop";
import { Player, Shell } from "zeo-native";
import {
  ALL_ACTIONS,
  conflictedActions,
  effectiveGlobalKeybinds,
  effectiveKeybinds,
  globalConflictedActions,
  inFullPlayer,
  isHold,
  type KeyAction,
  keyLabel,
  type Keybinds,
} from "../keybinds";
import { cycleLoopMode, playback, setVolume, toggle, toggleMute } from "./engine";
import { config } from "./library";
import { toggleLikeCurrent } from "./playlists";
import {
  fullScreen,
  keysSuspended,
  navigate,
  searchOpen,
  setFullScreen,
  setSearchOpen,
  setSettingsOpen,
  settingsOpen,
  welcome,
} from "./ui";

/** 生效的窗口内键位表（动作 → 键位；空串 = 未绑定）。 */
export const keybinds = computed<Keybinds>(() => effectiveKeybinds(config().keybinds ?? {}));
/** 生效的全局键位表。 */
export const globalKeybinds = computed<Keybinds>(() => effectiveGlobalKeybinds(config().global_keybinds ?? {}));
/** 窗口内键位冲突的动作。 */
export const conflicted = computed(() => conflictedActions(keybinds()));
/** 全局键位冲突的动作（全局表内同键，或与窗口内键位撞键）。 */
export const globalConflicted = computed(() => globalConflictedActions(globalKeybinds(), keybinds()));

/** 一个动作的键位标签（`⌘→` / `Ctrl+→`；未绑定为空串）。 */
export function keyLabelOf(action: KeyAction): string {
  const key = keybinds().get(action) ?? "";
  return key === "" ? "" : keyLabel(key);
}

/** 提示文本：`"上一首 ⌘←"`；未绑定时只有标题。 */
export function keyTipOf(title: string, action: KeyAction): string {
  const label = keyLabelOf(action);
  return label === "" ? title : `${title} ${label}`;
}

/** 主窗口可见且聚焦（未隐藏到托盘、未最小化、未被别的应用盖住）；还没拿到平台
 * 窗口状态时按「没藏到托盘」算。 */
function windowActive(): boolean {
  if (Shell.isHidden()) return false;
  const state = untracked(windowState);
  return state ? state.visible && !state.minimized && state.focused : true;
}

/** 触发 `action` 的效果。`full_close` 由全屏播放页自己处理。 */
export function runKeybind(action: KeyAction): void {
  const volumeStep = (d: number) => setVolume(untracked(playback).volume + d);
  switch (action) {
    case "toggle":
      return toggle();
    case "prev":
      return Player.prev();
    case "next":
      return Player.next();
    case "seek_back":
    case "full_seek_back":
      return Player.seekBy(-5);
    case "seek_fwd":
    case "full_seek_fwd":
      return Player.seekBy(5);
    case "full_seek_back_big":
      return Player.seekBy(-30);
    case "full_seek_fwd_big":
      return Player.seekBy(30);
    case "vol_down":
    case "full_vol_down":
      return volumeStep(-0.05);
    case "vol_up":
    case "full_vol_up":
      return volumeStep(0.05);
    case "mute":
      return toggleMute();
    case "like":
      return toggleLikeCurrent();
    case "loop_mode":
      return cycleLoopMode();
    case "palette":
      return setSearchOpen(!untracked(searchOpen));
    case "palette_open":
      return setSearchOpen(true);
    case "settings_open":
      return setSettingsOpen(true);
    case "full_screen":
      return setFullScreen(!untracked(fullScreen));
    case "nav_home":
      return navigate("home");
    case "nav_library":
      return navigate("library");
    case "nav_artists":
      return navigate("artists");
    case "nav_albums":
      return navigate("albums");
    case "nav_metadata":
      return navigate("metadata");
    case "nav_folders":
      return navigate("folders");
    case "nav_genres":
      return navigate("genres");
    case "open_window":
      return Shell.show();
    // 先关最上层的面板（命令面板、设置）；都没有才与点窗口关闭按钮走同一条路径。
    case "close_window":
      if (untracked(searchOpen)) return setSearchOpen(false);
      if (untracked(settingsOpen)) return setSettingsOpen(false);
      return Shell.closePress();
    // 窗口隐藏、最小化或未聚焦时显示并聚焦；已显示且聚焦时与关窗走同一条路径。
    case "toggle_window":
      return windowActive() ? Shell.closePress() : Shell.show();
    case "full_close":
      return;
  }
}

/** 窗口内快捷键（在主窗口内容里调一次）：生效表、冲突、欢迎页、录键状态一变就
 * 全撤重绑。欢迎页盖着整个窗口时只留开 / 关 / 切换窗口；全屏页的键在全屏页。 */
export function bindWindowKeys(): void {
  effect(() => {
    if (keysSuspended()) return;
    const map = keybinds();
    const bad = conflicted();
    const onWelcome = welcome();
    const offs: (() => void)[] = [];
    for (const action of ALL_ACTIONS) {
      if (inFullPlayer(action)) continue;
      if (onWelcome && action !== "open_window" && action !== "close_window" && action !== "toggle_window") continue;
      const key = map.get(action) ?? "";
      if (key === "" || bad.has(action)) continue;
      try {
        offs.push(keymap.bind(key, () => runKeybind(action), isHold(action) ? { repeat: true } : undefined));
      } catch {
        // 平台保留键（见 upstream.md）：绑不上就不绑。
      }
    }
    cleanup(() => offs.forEach((off) => off()));
  });
}

// 全局快捷键（窗口外 / 隐藏到托盘也生效）：生效表或录键状态变动时全撤重绑——
// 录键中先清空，按下的候选键才不会被自己已注册的全局键吃掉。
effect(() => {
  if (keysSuspended()) return;
  const map = globalKeybinds();
  const bad = globalConflicted();
  const keys: string[] = [];
  for (const [action, key] of map) {
    if (key === "" || bad.has(action)) continue;
    keys.push(key);
    void GlobalShortcut.register(key, () => runKeybind(action)).catch(() => false);
  }
  cleanup(() => keys.forEach((key) => GlobalShortcut.unregister(key)));
});
