// 快捷键动作清单（原 `zeo-keybinds` 的 `KeyAction`）：动作的值就是落盘进
// `library.json` 的 `keybinds` / `global_keybinds` 覆盖表的 id（别改名）。

/** 一个可自定义快捷键的动作（值即配置里的 id，落盘进配置，别改名）。 */
export type KeyAction =
  | "toggle"
  | "prev"
  | "next"
  | "seek_back"
  | "seek_fwd"
  | "vol_down"
  | "vol_up"
  | "mute"
  | "like"
  | "loop_mode"
  | "palette"
  | "palette_open"
  | "settings_open"
  | "full_screen"
  | "nav_home"
  | "nav_library"
  | "nav_artists"
  | "nav_albums"
  | "nav_metadata"
  | "nav_folders"
  | "nav_genres"
  | "open_window"
  | "close_window"
  | "toggle_window"
  | "full_close"
  | "full_seek_back"
  | "full_seek_fwd"
  | "full_seek_back_big"
  | "full_seek_fwd_big"
  | "full_vol_down"
  | "full_vol_up";

/** 全部动作（设置页的展示顺序；也是 Rust 里 `Ord` 的顺序）。 */
export const ALL_ACTIONS: readonly KeyAction[] = [
  "toggle",
  "prev",
  "next",
  "seek_back",
  "seek_fwd",
  "vol_down",
  "vol_up",
  "mute",
  "like",
  "loop_mode",
  "palette",
  "palette_open",
  "settings_open",
  "full_screen",
  "nav_home",
  "nav_library",
  "nav_artists",
  "nav_albums",
  "nav_metadata",
  "nav_folders",
  "nav_genres",
  "open_window",
  "close_window",
  "toggle_window",
  "full_close",
  "full_seek_back",
  "full_seek_fwd",
  "full_seek_back_big",
  "full_seek_fwd_big",
  "full_vol_down",
  "full_vol_up",
];

/** 设置页的分组名。 */
export type ActionGroup = "播放" | "界面" | "窗口" | "全屏播放中";

interface ActionInfo {
  /** 设置页的动作名。 */
  title: string;
  /** 设置页的分组名。 */
  group: ActionGroup;
  /** 默认键位（`nsh/keymap` 写法；空串 = 默认不绑）。 */
  defaultKey: string;
  /** 按住是否连发（快进 / 音量）。 */
  hold: boolean;
  /** 绑定挂在全屏播放页而不是主界面。 */
  inFullPlayer: boolean;
}

const info = (
  title: string,
  group: ActionGroup,
  defaultKey: string,
  hold = false,
  inFullPlayer = false,
): ActionInfo => ({ title, group, defaultKey, hold, inFullPlayer });

// 「喜欢」与「循环模式」默认不绑：`mod+r` 是开发宿主的刷新键、裸 `mod+l`
// 太冷门，需要的用户在设置里自己绑。
const INFO: Readonly<Record<KeyAction, ActionInfo>> = {
  toggle: info("播放 / 暂停", "播放", "space"),
  prev: info("上一首", "播放", "mod+left"),
  next: info("下一首", "播放", "mod+right"),
  seek_back: info("快退 5 秒", "播放", "mod+alt+left", true),
  seek_fwd: info("快进 5 秒", "播放", "mod+alt+right", true),
  vol_down: info("降低音量", "播放", "mod+down", true),
  vol_up: info("增大音量", "播放", "mod+up", true),
  mute: info("静音 / 取消静音", "播放", ""),
  like: info("喜欢当前曲目", "播放", ""),
  loop_mode: info("切换循环模式", "播放", ""),
  palette: info("命令面板（开关）", "界面", "mod+k"),
  palette_open: info("命令面板（打开）", "界面", "mod+f"),
  settings_open: info("偏好设置", "界面", "mod+,"),
  full_screen: info("全屏播放", "界面", "mod+enter"),
  nav_home: info("页面：首页", "界面", "mod+1"),
  nav_library: info("页面：音乐库", "界面", "mod+2"),
  nav_artists: info("页面：艺术家", "界面", "mod+3"),
  nav_albums: info("页面：专辑", "界面", "mod+4"),
  nav_metadata: info("页面：元数据", "界面", "mod+5"),
  nav_folders: info("页面：文件夹", "界面", "mod+6"),
  nav_genres: info("页面：标签 / 流派", "界面", "mod+7"),
  open_window: info("打开窗口", "窗口", ""),
  close_window: info("关闭窗口", "窗口", "mod+w"),
  toggle_window: info("打开 / 关闭窗口", "窗口", ""),
  full_close: info("收起全屏播放", "全屏播放中", "escape", false, true),
  full_seek_back: info("快退 5 秒", "全屏播放中", "left", true, true),
  full_seek_fwd: info("快进 5 秒", "全屏播放中", "right", true, true),
  full_seek_back_big: info("快退 30 秒", "全屏播放中", "shift+left", true, true),
  full_seek_fwd_big: info("快进 30 秒", "全屏播放中", "shift+right", true, true),
  full_vol_down: info("降低音量", "全屏播放中", "down", true, true),
  full_vol_up: info("增大音量", "全屏播放中", "up", true, true),
};

/** 配置里的键（即动作的值本身）。 */
export function actionId(action: KeyAction): string {
  return action;
}

/** 由配置里的键找回动作；认不出的为 `undefined`。 */
export function actionOfId(id: string): KeyAction | undefined {
  return Object.hasOwn(INFO, id) ? (id as KeyAction) : undefined;
}

/** 设置页的动作名。 */
export function actionTitle(action: KeyAction): string {
  return INFO[action].title;
}

/** 设置页的分组名。 */
export function actionGroup(action: KeyAction): ActionGroup {
  return INFO[action].group;
}

/** 默认键位（`nsh/keymap` 写法；空串 = 默认不绑）。「喜欢」与「循环
 * 模式」默认不绑：`mod+r` 是开发宿主的刷新键、裸 `mod+l` 太冷门，
 * 需要的用户在设置里自己绑。 */
export function defaultKey(action: KeyAction): string {
  return INFO[action].defaultKey;
}

/** 按住是否连发（快进 / 音量）。 */
export function isHold(action: KeyAction): boolean {
  return INFO[action].hold;
}

/** 绑定挂在全屏播放页而不是主界面。 */
export function inFullPlayer(action: KeyAction): boolean {
  return INFO[action].inFullPlayer;
}

/** 可全局绑定的动作（窗口外也生效，全局快捷键）：全屏播放页内的动作
 * （`inFullPlayer`）除外——它们只在全屏上下文有意义。媒体控制键
 * （⏯ / ⏮ / ⏭）上游的键位写法表达不了，不在键位候选里。 */
export const GLOBAL_ACTIONS: readonly KeyAction[] = [
  "toggle",
  "prev",
  "next",
  "seek_back",
  "seek_fwd",
  "vol_down",
  "vol_up",
  "mute",
  "like",
  "loop_mode",
  "palette",
  "palette_open",
  "settings_open",
  "full_screen",
  "nav_home",
  "nav_library",
  "nav_artists",
  "nav_albums",
  "nav_metadata",
  "nav_folders",
  "nav_genres",
  "open_window",
  "close_window",
  "toggle_window",
];

/** 键位绑定的作用域：窗口内（`keymap.bind`）还是全局（全局快捷键）。
 * 设置页的捕获态按它分发写库。 */
export type BindScope = "local" | "global";
