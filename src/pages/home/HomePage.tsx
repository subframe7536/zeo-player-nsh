// Home page (formerly ui-view-home): time-of-day greeting header, random picks, recent plays, hot artists, newly added.
// Play counts are based on actual frames played by the engine (seeking doesn't count); threshold is in Settings -> Playback -> Play Stats.

import { signal, linkedSignal, cleanup, View, Scroll } from 'nsh'
import { Library, Browse } from 'zeo-core'
import type { HomeStats } from 'zeo-core'

import { NoLibrary } from '../../components/tracks/NoLibrary'
import { useApp } from '../../hooks/useApp'
import { PAGE_X, BAR_SPACE } from '../../styles/theme'

import { FEATURED_N, FeaturedCard, Recent, HotArtists } from './AlbumCards'
import { HomeHero } from './HomeHero'
import { NewAdded } from './NewTracks'

/** Gap between sections. */
const SECTION_GAP = 40

const EMPTY_STATS: HomeStats = {
  weekSecs: 0,
  weekLikes: 0,
  streak: 0,
  recent: [],
  newAdded: [],
  hotArtists: [],
}

export function HomePage() {
  const { libraryVersion, libraryEmpty } = useApp().library
  // Random picks batch: drawn on page enter and when library membership changes (kept if tracks are still in library);
  // "Reroll" on the card redraws manually.
  let lastFeatured: Array<number> = []
  const featured = linkedSignal<Array<number>>(() => {
    libraryVersion()
    const rows = Library.rows(lastFeatured)
    const empty = Library.count() === 0
    if ((lastFeatured.length === 0) !== empty || rows.length !== lastFeatured.length) {
      lastFeatured = Browse.pick(FEATURED_N)
    }
    return lastFeatured
  })
  const rerollFeatured = () => {
    lastFeatured = Browse.pick(FEATURED_N)
    featured.set(lastFeatured)
  }

  // Play stats: read on enter; reload whenever engine logs a play or library reconciles.
  // Poll generation every 2s, also refreshing hour so the greeting updates across hour boundaries.
  const stats = signal<HomeStats>(EMPTY_STATS)
  const hour = signal(new Date().getHours())
  const reload = () => void Browse.homeStats().then((v) => stats.set(v))
  reload()
  let seen = Browse.statsGeneration()
  const timer = setInterval(() => {
    hour.set(new Date().getHours())
    const g = Browse.statsGeneration()
    if (g !== seen) {
      seen = g
      reload()
    }
  }, 2000)
  cleanup(() => clearInterval(timer))

  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <View style={{ flex: 1 }}>
          <HomeHero stats={stats} hour={hour} />
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: PAGE_X, paddingBottom: BAR_SPACE, gap: SECTION_GAP }}>
              <FeaturedCard featured={featured} onReroll={rerollFeatured} />
              <Recent stats={stats} />
              <HotArtists stats={stats} />
              <NewAdded stats={stats} />
            </View>
          </Scroll>
        </View>
      </If>
    </View>
  )
}
