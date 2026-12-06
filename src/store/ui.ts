// 界面状态：导航、侧栏视图、弹窗开合、全屏播放、欢迎页、详情页选中项（原
// `zeo-ui-store` 的界面信号）。视图只从这里读写。
import { computed, signal, untracked } from "nsh";
import { Library } from "zeo-native";
import { config, setConfig } from "./library";
import type { SidebarSection } from "./library";
import type { BindScope, KeyAction } from "../keybinds";

/** 侧栏的去处。 */
export type Page = "home" | "library" | "metadata" | "folders" | "artists" | "albums" | "genres" | "playlist";

export interface Nav {
  page: Page;
  /** `page` 为 `"playlist"` 时的歌单 id。 */
  playlistId: number | null;
}

const navState = signal<Nav>({ page: "home", playlistId: null });

/** 当前导航。 */
export const nav = computed<Nav>(() => navState(), {
  equals: (a, b) => a.page === b.page && a.playlistId === b.playlistId,
});

/** 切到 `page`（已在该页不写：同页重复切换不整页重建）。 */
export function navigate(page: Page, playlistId: number | null = null): void {
  const now = untracked(nav);
  if (now.page === page && now.playlistId === playlistId) return;
  navState.set({ page, playlistId });
}

/** 侧栏下半部当前显示的视图（持久化在配置里）。 */
export const sidebarSection = computed(() => config().sidebar_section as SidebarSection);
/** 切换侧栏下半部的视图（保存）。 */
export function setSidebarSection(section: SidebarSection): void {
  if (untracked(sidebarSection) !== section) setConfig("sidebar_section", section);
}

/** 设置弹窗开着。 */
export const settingsOpen = signal(false);
export function setSettingsOpen(open: boolean): void {
  settingsOpen.set(open);
}

/** 命令面板开着。 */
export const searchOpen = signal(false);
export function setSearchOpen(open: boolean): void {
  searchOpen.set(open);
}

/** 期望的全屏播放状态。 */
export const fullScreen = signal(false);
export function setFullScreen(on: boolean): void {
  fullScreen.set(on);
}

/** 全屏播放完全盖住窗口（淡入结束）：底下的主界面不再绘制。 */
export { fullCoveredTs as fullCovered } from "./nowPlaying";

/** 欢迎页开着（整个窗口被盖住：窗口内快捷键停用）。首次启动（没看过、曲库还没有
 * 文件夹）时打开。 */
export const welcome = signal(
  (() => {
    const c = JSON.parse(Library.configNow()) as { welcome_done: boolean; roots: string[] };
    return !c.welcome_done && c.roots.length === 0;
  })(),
);

/** 设置弹窗的分类。 */
export type Pane = "appearance" | "library" | "playback" | "shortcuts" | "window" | "lyrics" | "covers" | "other" | "about";

/** 设置弹窗当前选中的分类（关掉再开保留上次的）。 */
export const settingsPane = signal<Pane>("appearance");

/** 「快捷键」正在捕获新键位：`[作用域, 动作]`。 */
export const keyCapture = signal<[BindScope, KeyAction] | null>(null);
/** 「快捷键」正在录制「按键搜索」。 */
export const keyRecording = signal(false);

/** 设置页正在捕获新键位或录制按键：快捷键全部停用。 */
export const keysSuspended = computed(() => keyCapture() != null || keyRecording());

/** 打开设置弹窗并选中一个分类。 */
export function openSettings(pane: string): void {
  settingsPane.set(pane as Pane);
  settingsOpen.set(true);
}

/** 「艺术家」页选中的艺术家（`null`：网格）。 */
export const artistSel = signal<string | null>(null);
export function setArtistSel(key: string | null): void {
  artistSel.set(key);
}

/** 「专辑」页选中的专辑键（`null`：网格）。 */
export const albumSel = signal<string | null>(null);
export function setAlbumSel(key: string | null): void {
  albumSel.set(key);
}

/** 「标签」页选中的标签。 */
export const genreSel = signal<string | null>(null);
export function setGenreSel(key: string | null): void {
  genreSel.set(key);
}

/** 打开「专辑」页并选中曲目所属专辑（曲目行的专辑名链接）；先退出全屏。 */
export function openAlbum(key: string): void {
  albumSel.set(key);
  fullScreen.set(false);
  navigate("albums");
}

/** 「编辑元数据」弹窗的曲目。 */
export const editInfoPath = signal<string | null>(null);

/** 打开「编辑元数据」弹窗。 */
export function openEditInfo(path: string): void {
  editInfoPath.set(path);
}

/** 关掉「编辑元数据」弹窗。 */
export function closeEditInfo(): void {
  editInfoPath.set(null);
}

/** 打开「艺术家」页并选中 `name`；先退出全屏。 */
export function openArtistIn(name: string): void {
  artistSel.set(name);
  fullScreen.set(false);
  navigate("artists");
}

/** 「新建标签」弹窗的曲目（有曲目时显示）。 */
export const newTagPaths = signal<string[] | null>(null);

/** 「删除文件」确认弹窗：路径与删除方式（回收站 / 直接删）。 */
export const deleteAsk = signal<{ paths: string[]; permanent: boolean } | null>(null);

/** 结束欢迎页（走完、跳过、Esc 都算）：关掉并记下已看过。 */
export function finishWelcome(): void {
  welcome.set(false);
  setConfig("welcome_done", true);
}

/** 打开欢迎指南。 */
export function openWelcome(): void {
  welcome.set(true);
}
