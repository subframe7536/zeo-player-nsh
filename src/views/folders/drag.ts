// 应用内拖动（原 ui-view-folders 的 drag.rs）：曲目行与树行可以拖到某个树行上，把
// 文件 / 文件夹真正移动过去。拖过 `DRAG_SLOP` 才接管手势（更小的位移仍是点击）；
// 拖动中按指针位置命中树行，合法的目标高亮；落下后移动并提示。
import { signal, untracked, type ListRef } from "nsh";
import { Folders } from "zeo-native";
import { moveInto, treeRows } from "../../store";

/** 拖过这段距离（pt）才接管手势。 */
export const DRAG_SLOP = 6;
/** 目录树行高（与侧栏 NavRow 统一为 34pt）、行距与每层缩进。 */
export const TREE_ROW = 34;
export const ROW_GAP = 2;
export const INDENT = 14;

export interface DragState {
  /** 被拖的文件 / 文件夹的绝对路径。 */
  sources: string[];
  /** 拖的是文件夹。 */
  dir: boolean;
  /** 拖动浮层上的名字。 */
  name: string;
}

/** `Some` 表示正在拖。 */
export const dragActive = signal<DragState | null>(null);
/** 命中且合法的目标树行路径（树行据此高亮）。 */
export const dragOver = signal<string | null>(null);
/** 指针位置（窗口坐标）：拖动浮层跟着它。 */
export const dragPointer = signal<{ x: number; y: number } | null>(null);
/** 树列表的滚动偏移。 */
export const treeScroll = signal(0);

let treeList: ListRef | null = null;
let treeGeo: { x: number; y: number; w: number } | null = null;

/** 侧栏树把自己的列表交过来（命中判定要量它）。 */
export function setTreeList(ref: ListRef | null): void {
  treeList = ref;
}

/** 指针（窗口坐标）下的树行路径。 */
function targetAt(x: number, y: number): string | null {
  if (!treeGeo || x < treeGeo.x || x > treeGeo.x + treeGeo.w) return null;
  const index = Math.floor((y - treeGeo.y + untracked(treeScroll)) / (TREE_ROW + ROW_GAP));
  if (index < 0) return null;
  return untracked(treeRows)[index]?.path ?? null;
}

/** 开始拖：量出树列表的位置，浮层停在指针处。 */
export function beginDrag(state: DragState, x: number, y: number): void {
  dragActive.set(state);
  dragOver.set(null);
  dragPointer.set({ x, y });
  treeGeo = null;
  void treeList?.measure().then((m) => {
    if (m) treeGeo = { x: m.pagePosition.x, y: m.pagePosition.y, w: m.bounds.size.width };
  });
}

/** 拖动中：浮层跟手，按指针位置重算命中的合法目标。 */
export function moveDrag(x: number, y: number): void {
  dragPointer.set({ x, y });
  const d = untracked(dragActive);
  const target = targetAt(x, y);
  dragOver.set(d && target != null && d.sources.every((s) => Folders.dropOk(s, d.dir, target)) ? target : null);
}

/** 落下：按松手位置重算目标，命中就移动。 */
export function finishDrag(x: number, y: number): void {
  moveDrag(x, y);
  const d = untracked(dragActive);
  const target = untracked(dragOver);
  cancelDrag();
  if (d && target != null) moveInto(d.sources, d.dir, d.name, target);
}

export function cancelDrag(): void {
  dragActive.set(null);
  dragOver.set(null);
  dragPointer.set(null);
}

/** 行上挂的拖动手势（`start` 在接管时给出这次拖的内容）。 */
export function dragHandlers(start: () => DragState | null) {
  return {
    onMoveShouldSetResponder: (_e: unknown, g: { dx: number; dy: number }) => Math.hypot(g.dx, g.dy) > DRAG_SLOP,
    onResponderGrant: (e: { pageX: number; pageY: number }) => {
      const s = start();
      if (s) beginDrag(s, e.pageX, e.pageY);
      return true;
    },
    onResponderMove: (e: { pageX: number; pageY: number }) => moveDrag(e.pageX, e.pageY),
    onResponderRelease: (e: { pageX: number; pageY: number }) => finishDrag(e.pageX, e.pageY),
    onResponderTerminate: () => cancelDrag(),
  };
}
