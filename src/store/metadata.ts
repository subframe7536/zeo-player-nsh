// Page-level state for the Metadata view (formerly ui-view-metadata page signals):
// selection & range anchor, filter, sort, visible columns & widths, tool dialogs,
// reload counter after tag-history restore, and conversion options. Kept at module
// level so state persists across navigation and library refreshes (like old `in_root`).
import { signal, untracked } from 'nsh'
import type { DataTableSort } from 'nsh/base'
import { MetaTools } from 'zeo-native'

import { config, setConfig } from './library'
import { navigate } from './ui'

/** Selected track paths (insertion order irrelevant; display order follows table). */
export const metaSelected = signal<Set<string>>(new Set())
/** Range-selection anchor. */
export const metaAnchor = signal<string | null>(null)
/** Filter input. */
export const metaFilter = signal('')
/** Table sort (`null` = library order). */
export const metaSort = signal<DataTableSort | null>(null)
/** User-resized column widths. */
export const metaColWidths = signal<Record<string, number>>({})

/** Tool dialogs. */
export type MetaTool = 'match' | 'encoding' | 'rename' | 'convert' | 'history'
export const metaTool = signal<MetaTool | null>(null)
/** Increments after restoring from tag history so the inspector reloads from disk. */
export const metaReload = signal(0)

/** Clear selection and anchor. */
export function clearMetaSelection(): void {
  metaSelected.set(new Set())
  metaAnchor.set(null)
}

/** Navigate to Metadata view with `paths` selected and open batch auto-match (context menu entry). */
export function openBatchMatch(paths: Array<string>): void {
  if (paths.length === 0) {
    return
  }
  metaSelected.set(new Set(paths))
  metaAnchor.set(paths[0] ?? null)
  metaTool.set('match')
  navigate('metadata')
}

/** Replace old paths with new paths in selection after rename. */
export function moveSelected(moves: Array<Array<string>>): void {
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
export function setMetadataColumns(cols: Array<string>): void {
  setConfig('metadata_columns', cols)
}

/** Currently persisted visible columns (`null` if unset). */
export function savedMetadataColumns(): Array<string> | null {
  return untracked(config).metadata_columns ?? null
}

// --- Format conversion (page-level: keeps running in background after dialog closes) --

export interface ConvertOpts {
  format: string
  bitrateKbps: number
  bitDepth: string
  toFolder: boolean
  folder: string
  overwrite: boolean
  copyTags: boolean
}

export const convertOpts = signal<ConvertOpts>({
  format: 'Flac',
  bitrateKbps: MetaTools.convertFormats().find((f) => f.id === 'Flac')?.defaultBitrate ?? 320,
  bitDepth: 'Source',
  toFolder: false,
  folder: '',
  overwrite: false,
  copyTags: true,
})
