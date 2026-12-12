import { signal, computed, View, untracked } from 'nsh'
import { t } from 'nsh/i18n'
import { Library, Browse } from 'zeo-core'

import { PageHeader } from '../../components/layout/Page'
import { COLUMNS_LIBRARY } from '../../components/tracks/columns'
import { NoLibrary } from '../../components/tracks/NoLibrary'
import { TrackColumns } from '../../components/tracks/TrackColumns'
import { PinnedTrackList } from '../../components/tracks/TrackList'
import { PillButton } from '../../components/ui/Button'
import { useApp } from '../../hooks/useApp'
import { formatTotal } from '../../lib/format'
import { sortedIds } from '../../lib/trackSort'
import type { TrackSort } from '../../lib/trackSort'

// --- Library --------------------------------------------------------------------

/** Library: all tracks (page header and column headers pinned at top); includes track number and size columns. */
export function LibraryPage() {
  const { libraryEmpty } = useApp().library
  const app = useApp()
  const { libraryVersion } = app.library
  const { playList } = app.player
  // Column sort (page-local state, resets on leave); playback and locate follow display order.
  const sort = signal<TrackSort | null>(null)
  const allIds = computed(() => {
    libraryVersion()
    return Library.allIds()
  })
  const ids = sortedIds(allIds, sort)
  const totals = computed(() => Browse.totals(allIds()))
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <PinnedTrackList
          ids={ids}
          cols={COLUMNS_LIBRARY}
          header={
            <View>
              <PageHeader
                title={t('nav.library')}
                subtitle={t('browse.librarySubtitle', {
                  count: totals().count,
                  duration: formatTotal(totals().duration),
                })}
                actions={
                  <PillButton
                    glyph="play"
                    label={t('common.playAll')}
                    onPress={() => playList(untracked(ids), 0)}
                  />
                }
              />
              <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} />
            </View>
          }
        />
      </If>
    </View>
  )
}
