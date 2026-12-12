import { computed, View, untracked } from 'nsh'
import { t } from 'nsh/i18n'
import { Library } from 'zeo-core'
import type { HomeStats } from 'zeo-core'

import { COLUMNS_ALL } from '../../components/tracks/columns'
import { TrackColumns } from '../../components/tracks/TrackColumns'
import { TrackMenu } from '../../components/tracks/TrackMenu'
import { trackRow, TrackRowView } from '../../components/tracks/TrackRow'
import { useApp } from '../../hooks/useApp'

import { SectionTitle } from './SectionTitle'

/** Newly added: recently imported tracks using the same track rows as Library (double-click to play, context menu).
 * `marginHorizontal: -12` aligns rows with the Library content edge. */
export function NewAdded(props: { stats: () => HomeStats }) {
  const app = useApp()
  const { libraryVersion } = app.library
  const { playList } = app.player
  const ids = computed(() => {
    libraryVersion()
    return Library.rows(props.stats().newAdded).map((r) => r.id)
  })
  return (
    <If when={ids().length > 0}>
      <View style={{ gap: 16 }}>
        <SectionTitle title={t('home.newAdded')} />
        <View>
          <TrackColumns cols={COLUMNS_ALL} style={{ marginHorizontal: -12 }} />
          <Each of={ids()}>
            {(id, i) => {
              const track = trackRow(id)
              const play = () => playList(untracked(ids), untracked(i))
              return (
                <TrackMenu path={() => track()?.path ?? null} play={play}>
                  <TrackRowView
                    track={track}
                    number={() => String(i() + 1)}
                    cols={COLUMNS_ALL}
                    onPlay={play}
                    style={{ marginHorizontal: -12 }}
                  />
                </TrackMenu>
              )
            }}
          </Each>
        </View>
      </View>
    </If>
  )
}
