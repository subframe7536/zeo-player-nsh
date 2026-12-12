// In-app drag and drop (formerly ui-view-folders's drag.rs): track rows and tree rows can be dragged onto
// a tree row to move the file/folder on disk. Gesture takes over after `DRAG_SLOP` (smaller moves remain clicks);
// highlights valid target rows on hover and moves on drop.

import { signal, computed, untracked } from 'nsh'
import type { ListRef } from 'nsh'

import { useVisibleLayoutContext } from '../../hooks/useVisibleLayoutContext'
import { dropAllowed } from '../../lib/paths'

import type { FolderWorkspace } from './model'

/** Drag distance threshold (pt) before taking over the gesture. */
export const DRAG_SLOP = 6

/** Tree row height (matches sidebar NavRow at 34pt), row gap, and per-level indent. */
export const TREE_ROW = 34

export const ROW_GAP = 2

export const INDENT = 14

export interface DragState {
  /** Absolute paths of dragged files/folders. */
  sources: Array<string>
  /** Whether a folder is being dragged. */
  dir: boolean
  /** Label shown on the drag ghost. */
  name: string
}

type TreeGeo = { x: number; y: number; w: number }

export type DragPhase =
  | { kind: 'idle' }
  | {
      kind: 'dragging'
      state: DragState
      pointer: { x: number; y: number }
      over: string | null
      treeGeo: TreeGeo | null
    }

export function createFolderDrag({
  moveInto,
  treeRows,
}: Pick<FolderWorkspace, 'moveInto' | 'treeRows'>) {
  const dragPhase = signal<DragPhase>({ kind: 'idle' })
  const fileDragging = signal(false)
  /** Non-null while dragging. */
  const dragActive = computed(() => {
    const p = dragPhase()
    return p.kind === 'dragging' ? p.state : null
  })
  /** Hovered valid target tree row path (used for row highlight). */
  const dragOver = computed(() => {
    const p = dragPhase()
    return p.kind === 'dragging' ? p.over : null
  })
  /** Pointer position (window coordinates) followed by the drag ghost. */
  const dragPointer = computed(() => {
    const p = dragPhase()
    return p.kind === 'dragging' ? p.pointer : null
  })
  /** Tree list scroll offset. */
  const treeScroll = signal(0)

  let treeList: ListRef | null = null
  let gesture = 0

  /** Register the sidebar tree list ref (needed for hit-testing measurements). */
  function setTreeList(ref: ListRef | null): void {
    treeList = ref
  }

  /** Tree row path under the pointer (window coordinates). */
  function targetAt(treeGeo: TreeGeo | null, x: number, y: number): string | null {
    if (!treeGeo || x < treeGeo.x || x > treeGeo.x + treeGeo.w) {
      return null
    }
    const index = Math.floor((y - treeGeo.y + untracked(treeScroll)) / (TREE_ROW + ROW_GAP))
    if (index < 0) {
      return null
    }
    return untracked(treeRows)[index]?.path ?? null
  }

  /** Start drag: measure the tree list bounds and place the ghost at the pointer. */
  function beginDrag(state: DragState, x: number, y: number): void {
    const token = ++gesture
    dragPhase.set({ kind: 'dragging', state, pointer: { x, y }, over: null, treeGeo: null })
    void treeList?.measure().then((m) => {
      if (token !== gesture || !m) {
        return
      }
      const treeGeo = { x: m.pagePosition.x, y: m.pagePosition.y, w: m.bounds.size.width }
      dragPhase.update((p) => (p.kind === 'dragging' ? { ...p, treeGeo } : p))
    })
  }

  /** During drag: move ghost with pointer and recompute valid drop target. */
  function moveDrag(x: number, y: number): void {
    dragPhase.update((p) => {
      if (p.kind !== 'dragging') {
        return p
      }
      const target = targetAt(p.treeGeo, x, y)
      const over =
        target !== null &&
        target !== undefined &&
        p.state.sources.every((s) => dropAllowed(s, p.state.dir, target))
          ? target
          : null
      return { ...p, pointer: { x, y }, over }
    })
  }

  /** Drop: recompute target at release position and move if valid. */
  function finishDrag(x: number, y: number): void {
    moveDrag(x, y)
    const p = untracked(dragPhase)
    cancelDrag()
    if (p.kind === 'dragging' && p.over !== null && p.over !== undefined) {
      moveInto(p.state.sources, p.state.dir, p.state.name, p.over)
    }
  }

  function cancelDrag(): void {
    gesture++
    dragPhase.set({ kind: 'idle' })
  }

  /** Drag gesture handlers attached to a row (`start` returns the drag payload on activation). */
  function dragHandlers(start: () => DragState | null) {
    return {
      onMoveShouldSetResponder: (_e: unknown, g: { dx: number; dy: number }) =>
        Math.hypot(g.dx, g.dy) > DRAG_SLOP,
      onResponderGrant: (e: { pageX: number; pageY: number }) => {
        const s = start()
        if (s) {
          beginDrag(s, e.pageX, e.pageY)
        }
        return true
      },
      onResponderMove: (e: { pageX: number; pageY: number }) => moveDrag(e.pageX, e.pageY),
      onResponderRelease: (e: { pageX: number; pageY: number }) => finishDrag(e.pageX, e.pageY),
      onResponderTerminate: () => cancelDrag(),
    }
  }

  return {
    fileDragging,
    dragActive,
    dragOver,
    dragPointer,
    treeScroll,
    setTreeList,
    beginDrag,
    moveDrag,
    finishDrag,
    cancelDrag,
    dragHandlers,
  }
}

export type FolderDragStore = ReturnType<typeof createFolderDrag>

export function useFolderDrag(): FolderDragStore {
  return useVisibleLayoutContext().folderDrag
}
