// 界面状态与命令（原 crates/ui-store）：视图只从这里取。导入即挂上各模块的
// 轮询镜像与副作用（播放意图、主题色、托盘、全局快捷键……）。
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
