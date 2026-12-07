// Keybind action list (formerly `KeyAction` in `zeo-keybinds`): action values are
// persisted as IDs in `library.json` under `keybinds` / `global_keybinds` overrides
// (do not rename).
import { t } from "nsh/i18n";

/** A customizable keybind action (its value is the config ID persisted to disk; do not rename). */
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

/** All actions (display order in settings; also the `Ord` order in Rust). */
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

/** Group name in settings (i18n key). */
export type ActionGroupKey = "playback" | "ui" | "window" | "fullPlayer";
export type ActionGroup = string;

interface ActionInfo {
  /** Group key in settings. */
  group: ActionGroupKey;
  /** Default key (`nsh/keymap` syntax; empty string = unbound by default). */
  defaultKey: string;
  /** Whether holding repeats the action (seek / volume). */
  hold: boolean;
  /** Bound in the full-screen player rather than the main window. */
  inFullPlayer: boolean;
}

const info = (
  group: ActionGroupKey,
  defaultKey: string,
  hold = false,
  inFullPlayer = false,
): ActionInfo => ({ group, defaultKey, hold, inFullPlayer });

// "Like" and "Loop mode" are unbound by default: `mod+r` is the dev host's
// reload key and bare `mod+l` is too obscure; users who want them can bind them in settings.
const INFO: Readonly<Record<KeyAction, ActionInfo>> = {
  toggle: info("playback", "space"),
  prev: info("playback", "mod+left"),
  next: info("playback", "mod+right"),
  seek_back: info("playback", "mod+alt+left", true),
  seek_fwd: info("playback", "mod+alt+right", true),
  vol_down: info("playback", "mod+down", true),
  vol_up: info("playback", "mod+up", true),
  mute: info("playback", ""),
  like: info("playback", ""),
  loop_mode: info("playback", ""),
  palette: info("ui", "mod+k"),
  palette_open: info("ui", "mod+f"),
  settings_open: info("ui", "mod+,"),
  full_screen: info("ui", "mod+enter"),
  nav_home: info("ui", "mod+1"),
  nav_library: info("ui", "mod+2"),
  nav_artists: info("ui", "mod+3"),
  nav_albums: info("ui", "mod+4"),
  nav_metadata: info("ui", "mod+5"),
  nav_folders: info("ui", "mod+6"),
  nav_genres: info("ui", "mod+7"),
  open_window: info("window", ""),
  close_window: info("window", "mod+w"),
  toggle_window: info("window", ""),
  full_close: info("fullPlayer", "escape", false, true),
  full_seek_back: info("fullPlayer", "left", true, true),
  full_seek_fwd: info("fullPlayer", "right", true, true),
  full_seek_back_big: info("fullPlayer", "shift+left", true, true),
  full_seek_fwd_big: info("fullPlayer", "shift+right", true, true),
  full_vol_down: info("fullPlayer", "down", true, true),
  full_vol_up: info("fullPlayer", "up", true, true),
};

/** Config key (the action value itself). */
export function actionId(action: KeyAction): string {
  return action;
}

/** Look up an action by its config key; `undefined` if unrecognized. */
export function actionOfId(id: string): KeyAction | undefined {
  return Object.hasOwn(INFO, id) ? (id as KeyAction) : undefined;
}

/** Action display title in settings. */
export function actionTitle(action: KeyAction): string {
  return t(`keybinds.actions.${action}`);
}

/** Group display name in settings. */
export function actionGroup(action: KeyAction): ActionGroup {
  return t(`keybinds.groups.${INFO[action].group}`);
}

/** Default key (`nsh/keymap` syntax; empty string = unbound by default).
 * "Like" and "Loop mode" are unbound by default: `mod+r` is the dev host's
 * reload key and bare `mod+l` is too obscure; users can bind them in settings. */
export function defaultKey(action: KeyAction): string {
  return INFO[action].defaultKey;
}

/** Whether holding repeats the action (seek / volume). */
export function isHold(action: KeyAction): boolean {
  return INFO[action].hold;
}

/** Bound in the full-screen player rather than the main window. */
export function inFullPlayer(action: KeyAction): boolean {
  return INFO[action].inFullPlayer;
}

/** Actions that can be bound globally (active outside the window): excludes
 * `inFullPlayer` actions, which only make sense in full-screen context. Media
 * keys (play/pause, prev, next) cannot be expressed in upstream keymap syntax
 * and are omitted from candidates. */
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

/** Keybind scope: in-window (`keymap.bind`) or global (global shortcut).
 * Capture state in settings dispatches config writes based on this. */
export type BindScope = "local" | "global";
