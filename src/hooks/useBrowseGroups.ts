// Library / Artists / Albums / Tags pages (formerly ui-view-browse and ui-views/library):
// library tracks grouped by key (grouping runs in Rust), group grid + detail list.

import { computed } from 'nsh'
import { Browse } from 'zeo-core'

import { useApp } from './useApp'

export function useGroups(kind: 'artists' | 'albums' | 'genres') {
  const { libraryVersion } = useApp().library
  return computed(() => {
    libraryVersion()
    return Browse.groups(kind)
  })
}
