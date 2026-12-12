// Page-level state for the Metadata view (formerly ui-view-metadata page signals):
// selection & range anchor, filter, sort, visible columns & widths, tool dialogs,
// reload counter after tag-history restore. State persists across navigation.

import { signal, untracked } from 'nsh'
import type { DataTableSort } from 'nsh/base'

import { useWindowContext } from '../../hooks/useWindowContext'
import type { WindowUi } from '../../hooks/useWindowUi'
import { setConfig } from '../../stores/settings'
import type { SettingsStore } from '../../stores/settings'

/** Tool dialogs. */
export type MetaTool = 'match' | 'encoding' | 'rename' | 'convert' | 'history'

export function createMetadataWorkspace(
  { config }: Pick<SettingsStore, 'config'>,
  { navigate }: Pick<WindowUi, 'navigate'>,
) {
  /** Selected track paths (insertion order irrelevant; display order follows table). */
  const metaSelected = signal<Set<string>>(new Set())
  /** Range-selection anchor. */
  const metaAnchor = signal<string | null>(null)
  /** Filter input. */
  const metaFilter = signal('')
  /** Table sort (`null` = library order). */
  const metaSort = signal<DataTableSort | null>(null)
  /** User-resized column widths. */
  const metaColWidths = signal<Record<string, number>>({})
  const metaTool = signal<MetaTool | null>(null)
  /** Increments after restoring from tag history so the inspector reloads from disk. */
  const metaReload = signal(0)

  /** Clear selection and anchor. */
  function clearMetaSelection(): void {
    metaSelected.set(new Set())
    metaAnchor.set(null)
  }

  /** Table row click selection: Shift selects a contiguous range (replacing); Cmd/Ctrl toggles;
   * clicking the sole selected row without modifiers clears selection; otherwise selects only that row. */
  function applyRowPress(list: Array<string>, row: number, shift: boolean, toggle: boolean): void {
    const path = list[row]
    if (path === null || path === undefined) {
      return
    }
    const selected = new Set(untracked(metaSelected))
    let anchor = untracked(metaAnchor)
    if (shift) {
      const from = anchor !== null && anchor !== undefined ? list.indexOf(anchor) : -1
      const start = from >= 0 ? from : row
      const [lo, hi] = [Math.min(start, row), Math.max(start, row)]
      metaSelected.set(new Set(list.slice(lo, hi + 1)))
      return
    }
    if (toggle) {
      if (!selected.delete(path)) {
        selected.add(path)
      }
      anchor = path
    } else if (selected.size === 1 && selected.has(path)) {
      selected.clear()
      anchor = null
    } else {
      selected.clear()
      selected.add(path)
      anchor = path
    }
    metaSelected.set(selected)
    metaAnchor.set(anchor)
  }

  /** Navigate to Metadata view with `paths` selected and open batch auto-match (context menu entry). */
  function openBatchMatch(paths: Array<string>): void {
    if (paths.length === 0) {
      return
    }
    metaSelected.set(new Set(paths))
    metaAnchor.set(paths[0] ?? null)
    metaTool.set('match')
    navigate('metadata')
  }

  /** Replace old paths with new paths in selection after rename. */
  function moveSelected(moves: Array<Array<string>>): void {
    if (moves.length === 0) {
      return
    }
    const map = new Map(moves.map(([a, b]) => [a, b] as const))
    metaSelected.update((set) => new Set([...set].map((p) => map.get(p) ?? p)))
    const a = untracked(metaAnchor)
    if (a !== null && a !== undefined && map.has(a)) {
      metaAnchor.set(map.get(a)!)
    }
  }

  /** Persist visible columns (`metadata_columns` in settings). */
  function setMetadataColumns(cols: Array<string>): void {
    setConfig('metadata_columns', cols)
  }

  /** Currently persisted visible columns (`null` if unset). */
  function savedMetadataColumns(): Array<string> | null {
    return untracked(config).metadata_columns ?? null
  }

  return {
    metaSelected,
    metaAnchor,
    metaFilter,
    metaSort,
    metaColWidths,
    metaTool,
    metaReload,
    clearMetaSelection,
    applyRowPress,
    openBatchMatch,
    moveSelected,
    setMetadataColumns,
    savedMetadataColumns,
  }
}

export type MetadataWorkspace = ReturnType<typeof createMetadataWorkspace>

export function useMetadataWorkspace(): MetadataWorkspace {
  return useWindowContext().metadata
}
