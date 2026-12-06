// 文件夹页的界面状态（原 ui-view-folders 的 state.rs / ops.rs）：选中的文件夹、
// 展开集合、本次会话新建的空文件夹、操作弹窗、提示、拖入遮罩、列头排序。目录树与
// 文件操作在 Rust（`Folders`）。侧栏树、文件夹页、拖动浮层与弹窗共用这一份。
import { computed, signal, untracked } from "nsh";
import { t } from "nsh/i18n";
import { Folders, Library } from "zeo-native";
import type { TrackSort } from "../ui/components/Tracks";
import { config, libraryVersion, scan } from "./library";
import { navigate } from "./ui";

/** 文件夹增删改弹窗。 */
export type FileOp =
  | { kind: "newFolder"; parent: string }
  | { kind: "rename"; path: string; dir: boolean }
  | { kind: "deleteFolder"; path: string };

/** 选中的文件夹（`null`：第一个根）。 */
export const folderSel = signal<string | null>(null);
/** 展开的文件夹。 */
export const folderExpanded = signal<string[]>([]);
/** 本次会话建出来还没曲目的空文件夹（靠它挂进树）。 */
export const folderExtra = signal<string[]>([]);
/** 结果提示（页头副标题短暂显示）。 */
export const folderMessage = signal("");
/** 文件夹增删改弹窗。 */
export const folderOp = signal<FileOp | null>(null);
/** 有外部文件拖在任一文件夹拖放目标上：全窗遮罩据此显示。 */
export const fileDragging = signal(false);
/** 系统文件夹选择器开着：「+」钮去抖。 */
export const picking = signal(false);
/** 曲目列表的列头排序（切换文件夹保留）。 */
export const folderSort = signal<TrackSort | null>(null);

/** 可见的树行。 */
export const treeRows = computed(() => {
  libraryVersion();
  config();
  return Folders.rows(folderExpanded(), folderExtra());
});

/** 右侧显示的位置。 */
export const here = computed(() => {
  libraryVersion();
  config();
  return Folders.place(folderSel(), folderExtra());
});

/** 选中并定位到一个文件夹：它与祖先展开，切到文件夹页。 */
export function selectFolder(path: string): void {
  folderSel.set(path);
  folderExpanded.set(Folders.expandTo(untracked(folderExpanded), path));
  navigate("folders");
}

/** 只选中并展开（操作完成后定位，不切页）。 */
function focusFolder(path: string): void {
  folderSel.set(path);
  folderExpanded.set(Folders.expandTo(untracked(folderExpanded), path));
}

/** 展开 / 收起。 */
export function toggleFolder(path: string, open: boolean): void {
  folderExpanded.update((e) => (open ? e.filter((p) => p !== path) : [...e, path]));
}

let messageTimer: ReturnType<typeof setTimeout> | null = null;
/** 结果提示：副标题显示几秒后自动清掉（期间被新提示顶掉则不动）。 */
export function showMessage(text: string): void {
  folderMessage.set(text);
  if (messageTimer) clearTimeout(messageTimer);
  messageTimer = setTimeout(() => {
    if (untracked(folderMessage) === text) folderMessage.set("");
  }, 5000);
}

/** 移动后会话里的空文件夹记录跟着换前缀。 */
function moveExtra(src: string, dest: string): void {
  folderExtra.update((list) =>
    list.map((d) => (d === src || d.startsWith(src + sepOf(src)) ? dest + d.slice(src.length) : d)),
  );
}

function sepOf(path: string): string {
  return path.includes("\\") && !path.includes("/") ? "\\" : "/";
}

/** 「新建文件夹」/「重命名」的确定：校验名字（不合法 / 已存在时返回错误文案留在
 * 弹窗里），合法就关掉弹窗开工。 */
export function submitName(name: string): string | null {
  const op = untracked(folderOp);
  if (!op) return null;
  if (op.kind === "newFolder") {
    try {
      const path = Folders.createDir(op.parent, name);
      folderExtra.update((e) => [...e, path]);
      folderOp.set(null);
      focusFolder(path);
      showMessage(t("folders.createdFolder", { name: Folders.nameOf(path) }));
      return null;
    } catch (e) {
      return errorText(e);
    }
  }
  if (op.kind === "rename") {
    let dest: string;
    try {
      dest = Folders.renameTarget(op.path, op.dir, name);
    } catch (e) {
      return errorText(e);
    }
    folderOp.set(null);
    if (dest === op.path.replace(/[\\/]+$/, "")) return null;
    void renamePath(op.path, dest, op.dir);
    return null;
  }
  return null;
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** 后台改名；成功后定位（文件夹定位到自己，文件定位到所在文件夹）。 */
async function renamePath(src: string, dest: string, dir: boolean): Promise<void> {
  const name = Folders.nameOf(dest);
  const ok = await Folders.rename(src, dest);
  if (ok) {
    moveExtra(src, dest);
    focusFolder(dir ? dest : (Folders.parent(dest) ?? dest));
    showMessage(t("folders.renamed", { name }));
  } else {
    showMessage(t("folders.renameFailed", { name }));
  }
}

/** 「删除文件夹」确认：后台删，成功后定位到父目录。 */
export async function runDelete(path: string): Promise<void> {
  folderOp.set(null);
  const name = Folders.nameOf(path);
  const ok = await Folders.deleteDir(path);
  if (ok) {
    folderExtra.update((e) => e.filter((d) => !(d === path || d.startsWith(path + sepOf(path)))));
    focusFolder(Folders.parent(path) ?? path);
    showMessage(t("folders.deleted", { name }));
  } else {
    showMessage(t("folders.deleteFailed", { name }));
  }
}

/** 拖动落下：把这些条目移进 `target`；文件夹定位到新位置，文件定位到目标。 */
export function moveInto(sources: string[], dir: boolean, name: string, target: string): void {
  const r = Folders.moveInto(sources, target);
  if (r.moved > 0) {
    if (dir && r.lastDest) {
      moveExtra(sources[0], r.lastDest);
      selectFolder(r.lastDest);
    } else {
      selectFolder(target);
    }
    if (r.error) showMessage(t("folders.movedPartial", { moved: r.moved, error: r.error }));
    else if (sources.length === 1) showMessage(t("folders.movedOne", { name, target }));
    else showMessage(t("folders.movedMany", { moved: r.moved, target }));
  } else if (r.error) {
    showMessage(r.error);
  }
}

/** 外部文件拖进来：进曲库并定位。 */
export function dropFiles(uris: string[]): void {
  const r = Folders.addDropped(uris);
  if (r.added) scan();
  if (r.dir) selectFolder(r.dir);
  showMessage(r.notes.join("；"));
}

/** 「+」：系统选择器选目录加进曲库；结果写副标题提示，选择器一次只开一个。 */
export function pickFolderIntoLibrary(): void {
  if (untracked(picking)) return;
  picking.set(true);
  void Library.pickFolders().then((result) => {
    if (result != null) showMessage(result);
    picking.set(false);
  });
}

/** 根文件夹从曲库移除（只摘配置与记录，文件不动）。 */
export function removeRootFolder(path: string): void {
  // 等菜单关掉再摘：行会随树重建一起拆掉。
  setTimeout(() => {
    Folders.removeRoot(path);
    showMessage(t("folders.removedRoot", { name: Folders.nameOf(path) }));
  }, 16);
}
