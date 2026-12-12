import { computed, effect, untracked, View, signal } from 'nsh'
import { t } from 'nsh/i18n'
import { Browse } from 'zeo-core'
import type { GroupJs } from 'zeo-core'

import { EmptyState, PageHeader } from '../../components/layout/Page'
import { COLUMNS_LIBRARY } from '../../components/tracks/columns'
import { NoLibrary } from '../../components/tracks/NoLibrary'
import { TrackColumns } from '../../components/tracks/TrackColumns'
import { PinnedTrackList } from '../../components/tracks/TrackList'
import { PillButton } from '../../components/ui/Button'
import { useApp } from '../../hooks/useApp'
import { useGroups } from '../../hooks/useBrowseGroups'
import { useWindowUi } from '../../hooks/useWindowUi'
import { formatTotal } from '../../lib/format'
import { sortedIds } from '../../lib/trackSort'
import type { TrackSort } from '../../lib/trackSort'

// --- Tags -----------------------------------------------------------------------

/** Tags page: tracks for the selected tag (defaults to first), with pinned page and column headers. */
export function GenresPage() {
  const { libraryEmpty } = useApp().library
  const { genreSel, setGenreSel } = useWindowUi()
  const groups = useGroups('genres')
  const current = computed(() => {
    const list = groups()
    if (list.length === 0) {
      return null
    }
    const sel = genreSel()
    return list.find((g) => g.key === sel) ?? null
  })
  // Select the first tag if none is selected or the selected tag no longer exists.
  effect(() => {
    const list = groups()
    if (list.length > 0 && (current() === null || current() === undefined)) {
      untracked(() => setGenreSel(list[0]!.key))
    }
  })
  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <If
          when={groups().length > 0}
          else={
            <EmptyState icon="tag" title={t('browse.noTagsTitle')} body={t('browse.noTagsBody')} />
          }
        >
          <Each of={current() !== null && current() !== undefined ? [current()!.key] : []}>
            {(key) => <GenreDetail groupKey={key()} group={() => current()} />}
          </Each>
        </If>
      </If>
    </View>
  )
}

function GenreDetail(props: { groupKey: string; group: () => GroupJs | null }) {
  const app = useApp()
  const { libraryVersion } = app.library
  const { playList } = app.player
  const sort = signal<TrackSort | null>(null)
  const base = computed(() => {
    libraryVersion()
    return Browse.groupIds('genres', props.groupKey)
  })
  const g = () => props.group() ?? { title: props.groupKey, count: 0, duration: 0 }
  const ids = sortedIds(base, sort)
  return (
    <PinnedTrackList
      ids={ids}
      cols={COLUMNS_LIBRARY}
      header={
        <View>
          <PageHeader
            title={`# ${g().title}`}
            subtitle={t('browse.librarySubtitle', {
              count: g().count,
              duration: formatTotal(g().duration),
            })}
            actions={
              <PillButton
                glyph="play"
                label={t('common.play')}
                onPress={() => playList(untracked(ids), 0)}
              />
            }
          />
          <TrackColumns cols={COLUMNS_LIBRARY} sort={sort} />
        </View>
      }
    />
  )
}
