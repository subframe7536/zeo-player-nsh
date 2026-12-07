// UI state and commands (formerly `crates/ui-store`): views read only from here.
// Importing attaches polling mirrors and side effects (play intent, accent color,
// tray, global keybinds, ...).
import "./accent";
import "./i18n";
export * from "./accent";
export * from "./i18n";
export * from "./covers";
export * from "./engine";
export * from "./folders";
export * from "./format";
export * from "./metadata";
export * from "./keys";
export * from "./library";
export * from "./nav";
export * from "./nowPlaying";
export * from "./playlists";
export * from "./ui";
export * from "./update";
export * from "./window";
