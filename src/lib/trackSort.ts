// Track table kit (formerly ui-components tracks.rs): column definitions, fixed-width
// cells, column headers, and track rows; shared by folders / browse / playlists / home.
// Row data is fetched per ID from Rust (`Library.row`).

import { computed } from 'nsh'
import { Browse } from 'zeo-core'

// --- Column sorting -----------------------------------------------------------
export type SortKey =
  | 'title'
  | 'albumArtist'
  | 'album'
  | 'codec'
  | 'channels'
  | 'quality'
  | 'format'
  | 'size'
  | 'duration'

/** List sort state: column key and direction; `null` = page's default order. */
export interface TrackSort {
  key: SortKey
  desc: boolean
}

/** Cycle sort state on header click: other/unsorted -> asc -> desc -> unsorted. */
export function cycleSort(current: TrackSort | null, key: SortKey): TrackSort | null {
  if (current && current.key === key) {
    return current.desc ? null : { key, desc: true }
  }
  return { key, desc: false }
}

/** Apply sort to track IDs (sorting runs in Rust, avoiding JS comparisons on large lists). */
export function sortedIds(
  ids: () => Array<number>,
  sort: () => TrackSort | null,
): () => Array<number> {
  return computed(() => {
    const list = ids()
    const s = sort()
    return s ? Browse.sortIds(list, s.key, s.desc) : list
  })
}
