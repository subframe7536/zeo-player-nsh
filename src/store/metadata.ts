// 「元数据」页的页面级状态（原 ui-view-metadata 的 page 信号）：选中集与范围锚点、
// 筛选、排序、显示列与列宽、工具弹窗开关、标签历史还原的重建计数、转换选项。
// 放在模块级：离开页面再回来、曲库刷新都不丢（同旧版的 in_root 信号）。
import { signal, untracked } from "nsh";
import type { DataTableSort } from "nsh/base";
import { MetaTools } from "zeo-native";
import { config, setConfig } from "./library";
import { navigate } from "./ui";

/** 选中的路径（插入顺序无关，显示序按表格）。 */
export const metaSelected = signal<Set<string>>(new Set());
/** 范围选择的锚点。 */
export const metaAnchor = signal<string | null>(null);
/** 筛选框。 */
export const metaFilter = signal("");
/** 表格排序（`null` = 曲库序）。 */
export const metaSort = signal<DataTableSort | null>(null);
/** 用户拖过的列宽。 */
export const metaColWidths = signal<Record<string, number>>({});

/** 工具弹窗。 */
export type MetaTool = "match" | "encoding" | "rename" | "convert" | "history";
export const metaTool = signal<MetaTool | null>(null);
/** 标签历史还原写盘后 +1：单选面板按磁盘新值重建。 */
export const metaReload = signal(0);

/** 清空选中集与锚点。 */
export function clearMetaSelection(): void {
  metaSelected.set(new Set());
  metaAnchor.set(null);
}

/** 跳到「元数据」页并选中 `paths` 打开批量自动匹配（右键多选菜单入口）。 */
export function openBatchMatch(paths: string[]): void {
  if (paths.length === 0) return;
  metaSelected.set(new Set(paths));
  metaAnchor.set(paths[0]);
  metaTool.set("match");
  navigate("metadata");
}

/** 改名后把选中集里的旧路径换成新路径。 */
export function moveSelected(moves: string[][]): void {
  if (moves.length === 0) return;
  const map = new Map(moves.map(([a, b]) => [a, b] as const));
  metaSelected.update((set) => new Set([...set].map((p) => map.get(p) ?? p)));
  const a = untracked(metaAnchor);
  if (a != null && map.has(a)) metaAnchor.set(map.get(a)!);
}

/** 显示列的持久化（设置里的 `metadata_columns`）。 */
export function setMetadataColumns(cols: string[]): void {
  setConfig("metadata_columns", cols);
}

/** 当前持久化的显示列（没存过为 `null`）。 */
export function savedMetadataColumns(): string[] | null {
  return untracked(config).metadata_columns ?? null;
}

// --- 转换格式（页面级：关掉弹窗转换照常在后台跑） ----------------------------------

export interface ConvertOpts {
  format: string;
  bitrateKbps: number;
  bitDepth: string;
  toFolder: boolean;
  folder: string;
  overwrite: boolean;
  copyTags: boolean;
}

export const convertOpts = signal<ConvertOpts>({
  format: "Flac",
  bitrateKbps: MetaTools.convertFormats().find((f) => f.id === "Flac")?.defaultBitrate ?? 320,
  bitDepth: "Source",
  toFolder: false,
  folder: "",
  overwrite: false,
  copyTags: true,
});
