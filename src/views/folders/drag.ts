// In-app drag and drop (formerly ui-view-folders's drag.rs): track rows and tree rows can be dragged onto
// a tree row to move the file/folder on disk. Gesture takes over after `DRAG_SLOP` (smaller moves remain clicks);
// highlights valid target rows on hover and moves on drop.
import { signal, untracked, type ListRef } from "nsh";
import { Folders } from "zeo-native";
import { moveInto, treeRows } from "../../store";

/** Drag distance threshold (pt) before taking over the gesture. */
export const DRAG_SLOP = 6;
/** Tree row height (matches sidebar NavRow at 34pt), row gap, and per-level indent. */
export const TREE_ROW = 34;
export const ROW_GAP = 2;
export const INDENT = 14;

export interface DragState {
  /** Absolute paths of dragged files/folders. */
  sources: string[];
  /** Whether a folder is being dragged. */
  dir: boolean;
  /** Label shown on the drag ghost. */
  name: string;
}

/** Non-null while dragging. */
export const dragActive = signal<DragState | null>(null);
/** Hovered valid target tree row path (used for row highlight). */
export const dragOver = signal<string | null>(null);
/** Pointer position (window coordinates) followed by the drag ghost. */
export const dragPointer = signal<{ x: number; y: number } | null>(null);
/** Tree list scroll offset. */
export const treeScroll = signal(0);

let treeList: ListRef | null = null;
let treeGeo: { x: number; y: number; w: number } | null = null;

/** Register the sidebar tree list ref (needed for hit-testing measurements). */
export function setTreeList(ref: ListRef | null): void {
  treeList = ref;
}

/** Tree row path under the pointer (window coordinates). */
function targetAt(x: number, y: number): string | null {
  if (!treeGeo || x < treeGeo.x || x > treeGeo.x + treeGeo.w) return null;
  const index = Math.floor((y - treeGeo.y + untracked(treeScroll)) / (TREE_ROW + ROW_GAP));
  if (index < 0) return null;
  return untracked(treeRows)[index]?.path ?? null;
}

/** Start drag: measure the tree list bounds and place the ghost at the pointer. */
export function beginDrag(state: DragState, x: number, y: number): void {
  dragActive.set(state);
  dragOver.set(null);
  dragPointer.set({ x, y });
  treeGeo = null;
  void treeList?.measure().then((m) => {
    if (m) treeGeo = { x: m.pagePosition.x, y: m.pagePosition.y, w: m.bounds.size.width };
  });
}

/** During drag: move ghost with pointer and recompute valid drop target. */
export function moveDrag(x: number, y: number): void {
  dragPointer.set({ x, y });
  const d = untracked(dragActive);
  const target = targetAt(x, y);
  dragOver.set(d && target != null && d.sources.every((s) => Folders.dropOk(s, d.dir, target)) ? target : null);
}

/** Drop: recompute target at release position and move if valid. */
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

/** Drag gesture handlers attached to a row (`start` returns the drag payload on activation). */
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
