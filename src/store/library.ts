// 曲库：配置（读 / 逐键写）、扫描进度、监视器、曲库版本。配置写入经 Rust 的
// `Library.set`：保存、即时副作用（播放器、窗口、重扫）都在那里。
import { computed } from "nsh";
import { Library, type ScanProgressJs, type WatchStatusJs } from "zeo-native";
import { mirror } from "./mirror";

export type Appearance = "system" | "light" | "dark";
export type Language = "system" | "en" | "zh-cn";
export type CloseAction = "ask" | "tray" | "quit";
export type LyricsAlign = "left" | "center" | "right";
export type SidebarSection = "playlists" | "tags" | "folders";
/** `"neutral"` / `"cover"` / 预设名（`"red"` …）/ `"#rrggbb"`。 */
export type ThemeColorValue = string;

export interface EqConfig {
  enabled: boolean;
  preset: string;
  preamp_db: number;
  bands: number[];
  [key: string]: unknown;
}

export interface ProxyConfig {
  mode: string;
  url: string;
  [key: string]: unknown;
}

/** `library.json` 的形态（serde 字段名）。 */
export interface LibraryConfig {
  roots: string[];
  genre_separators: string[];
  artist_separators: string[];
  watch: boolean;
  font: string | null;
  close_action: CloseAction;
  fade_ms: number;
  loop_mode: "list" | "single" | "random";
  lyrics_align: LyricsAlign;
  appearance: Appearance;
  language: Language;
  theme_color: ThemeColorValue;
  sidebar_section: SidebarSection;
  min_duration_secs: number;
  min_size_kb: number;
  prefer_local_lyrics: boolean;
  global_lyrics_offset_ms: number;
  lyrics_timestamps: boolean;
  lyrics_blur: boolean;
  waveform_progress: boolean;
  prefer_local_covers: boolean;
  show_covers: boolean;
  delete_permanently: boolean;
  pause_on_device_change: boolean;
  auto_check_updates: boolean;
  update_mirror?: string | null;
  proxy: ProxyConfig;
  stats_min_percent: number;
  stats_min_secs: number;
  replaygain: Record<string, unknown>;
  eq: EqConfig;
  remember_frame: boolean;
  window_placement?: unknown;
  keybinds?: Record<string, string>;
  global_keybinds?: Record<string, string>;
  welcome_done: boolean;
  metadata_columns?: string[] | null;
  match_prefs: Record<string, unknown>;
  ffmpeg_path?: string | null;
}

const configJson = mirror(Library.configNow(), Library.config());

/** 曲库配置（变化才通知）。 */
export const config = computed<LibraryConfig>(() => JSON.parse(configJson()) as LibraryConfig);

/** 扫描进度。 */
export const progress = mirror<ScanProgressJs>(Library.progressNow(), Library.progress());
/** 文件夹监视器状态。 */
export const watcher = mirror<WatchStatusJs>(Library.watcherNow(), Library.watcher());
/** 曲库版本：曲目或目录快照换新时 +1。 */
export const libraryVersion = mirror(0, Library.version());

/** 改一项配置并保存（键是 `library.json` 的字段名；副作用在 Rust 端）。 */
export function setConfig(key: string, value: unknown): void {
  Library.set(key, JSON.stringify(value === undefined ? null : value));
}

/** 「元数据」表格的显示列。 */
export const metadataColumns = computed(() => config().metadata_columns ?? null);
/** 艺术家分隔符（拆艺术家名的各处读它）。 */
export const artistSeparators = computed(() => config().artist_separators, undefined);
/** 「列表中显示封面」。 */
export const coversOn = computed(() => config().show_covers);

/** 扫描所有根目录（后台）。 */
export function scan(): void {
  Library.scan();
}

/** 重建曲库（后台）。 */
export function rebuild(): void {
  Library.rebuild();
}

/** 界面字体（`null`：系统字体）。 */
export function fontFamily(): string {
  return config().font ?? "system-ui";
}
