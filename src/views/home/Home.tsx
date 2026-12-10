// Home page (formerly ui-view-home): time-of-day greeting header, random picks, recent plays, hot artists, newly added.
// Play counts are based on actual frames played by the engine (seeking doesn't count); threshold is in Settings -> Playback -> Play Stats.
import { cleanup, computed, effect, Scroll, signal, Text, token, untracked, View } from 'nsh'
import type { Signal } from 'nsh'
import { Button } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Browse, Library } from 'zeo-native'
import type { HomeStats } from 'zeo-native'

import { coverFor, coversOn, libraryVersion, openArtist, playList, queueAdd } from '../../store'
import { IconButton } from '../../ui/components/Button'
import { Cover, CoverInitial, initialLetter } from '../../ui/components/Cover'
import { EmptyState } from '../../ui/components/Page'
import {
  COLUMNS_ALL,
  contentBreak,
  TrackColumns,
  trackRow,
  TrackRowView,
} from '../../ui/components/Tracks'
import { Icon } from '../../ui/icons/Icon'
import {
  alpha,
  bg,
  BAR_SPACE,
  CARD_ART_GAP,
  CARD_ART_RADIUS,
  CARD_PAD,
  CARD_RADIUS,
  faint,
  fg,
  hover,
  mutedFg,
  PAGE_HEADER_PB,
  PAGE_TITLE,
  PAGE_X,
  primary,
  primaryFg,
  STACK_GAP,
} from '../../ui/theme'
import { NoLibrary } from '../base/TrackList'
import { TrackMenu } from '../base/TrackMenu'
import { Avatar, libraryEmpty } from '../browse/Browse'

/** Number of tracks in a random picks batch. */
const FEATURED_N = 5
/** Nominal side length for cover thumbnails. */
const CARD_ART = 160
/** Minimum width per grid column (including card padding). */
const MIN_CARD_W = 184
/** Gap between sections. */
const SECTION_GAP = 40

/** Format integer with thousands separators. */
function grouped(n: number): string {
  return String(Math.trunc(n)).replaceAll(/\B(?=(\d{3})+(?!\d))/g, ',')
}

/** Time-of-day greeting: five buckets by local hour. */
function greeting(hour: number): string {
  if (hour >= 5 && hour <= 10) {
    return t('home.greeting.morning')
  }
  if (hour >= 11 && hour <= 13) {
    return t('home.greeting.noon')
  }
  if (hour >= 14 && hour <= 17) {
    return t('home.greeting.afternoon')
  }
  if (hour >= 18 && hour <= 22) {
    return t('home.greeting.evening')
  }
  return t('home.greeting.night')
}

/** Subtitle under the greeting, changing with time of day. */
function tagline(hour: number): string {
  if (hour >= 5 && hour <= 10) {
    return t('home.subtitle.morning')
  }
  if (hour >= 11 && hour <= 13) {
    return t('home.subtitle.noon')
  }
  if (hour >= 14 && hour <= 17) {
    return t('home.subtitle.afternoon')
  }
  if (hour >= 18 && hour <= 22) {
    return t('home.subtitle.evening')
  }
  return t('home.subtitle.night')
}

const EMPTY_STATS: HomeStats = {
  weekSecs: 0,
  weekLikes: 0,
  streak: 0,
  recent: [],
  newAdded: [],
  hotArtists: [],
}

export function HomePage() {
  // Random picks batch: drawn on page enter and when library membership changes (kept if tracks are still in library);
  // "Reroll" on the card redraws manually.
  const featured = signal<Array<number>>([])
  effect(() => {
    libraryVersion()
    untracked(() => {
      const batch = featured()
      const rows = Library.rows(batch)
      const empty = Library.count() === 0
      if ((batch.length === 0) !== empty || rows.length !== batch.length) {
        featured.set(Browse.pick(FEATURED_N))
      }
    })
  })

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
              <FeaturedCard featured={featured} />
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

/** Header metric: large number + small unit, with a muted label underneath. */
function Metric(props: { value: string; unit: string; label: string }) {
  return (
    <View style={{ gap: 6, alignItems: 'flex-end' }}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 3 }}>
        <Text
          class="tabular-nums"
          style={{ fontSize: 24, lineHeight: 24, fontWeight: '700', color: fg() }}
        >
          {props.value}
        </Text>
        <Text style={{ fontSize: 13, lineHeight: 16, color: mutedFg() }}>{props.unit}</Text>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>{props.label}</Text>
    </View>
  )
}

/** Header: time-of-day greeting + weekly hours / likes / listening streak; also acts as window drag area. */
function HomeHero(props: { stats: () => HomeStats; hour: () => number }) {
  return (
    <View
      desktop={{ windowDrag: true }}
      style={{
        flexDirection: 'row',
        alignItems: 'flex-end',
        paddingHorizontal: PAGE_X,
        paddingBottom: PAGE_HEADER_PB + 8,
      }}
    >
      <View style={{ gap: 8 }}>
        <Text
          style={{ fontSize: PAGE_TITLE, lineHeight: PAGE_TITLE, fontWeight: '700', color: fg() }}
        >
          {greeting(props.hour())}
        </Text>
        <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
          {tagline(props.hour())}
        </Text>
      </View>
      <View style={{ flex: 1 }} />
      <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 32 }}>
        <Metric
          value={(props.stats().weekSecs / 3600).toFixed(1)}
          unit="h"
          label={t('home.weekHours')}
        />
        <Metric
          value={grouped(props.stats().weekLikes)}
          unit={t('home.unitTracks')}
          label={t('home.weekLikes')}
        />
        <Metric
          value={grouped(props.stats().streak)}
          unit={t('home.unitDays')}
          label={t('home.streak')}
        />
      </View>
    </View>
  )
}

function SectionTitle(props: { title: string }) {
  return (
    <Text style={{ fontSize: 20, lineHeight: 20, fontWeight: '700', color: fg() }}>
      {props.title}
    </Text>
  )
}

/** Grid container width: inset by `PAGE_X - CARD_PAD` on both sides. */
const gridWidth = () => contentBreak() - 2 * (PAGE_X - CARD_PAD)
/** Column count: at least `MIN_CARD_W` per column, clamped to 2–8. */
const gridCols = () => Math.min(8, Math.max(2, Math.floor(gridWidth() / MIN_CARD_W)))
/** Card width: floored column width minus 1pt to avoid float accumulation wrapping the last column. */
const cardW = () => Math.floor(gridWidth() / gridCols()) - 1

/** Responsive card grid: equal-width columns, wrapping when needed. */
function CardGrid(props: { id: string; children: unknown }) {
  return (
    <View
      testID={props.id}
      style={{ flexDirection: 'row', flexWrap: 'wrap', marginHorizontal: -CARD_PAD }}
    >
      {props.children as never}
    </View>
  )
}

function CardShell(props: {
  label: string
  center?: boolean
  onPress: () => void
  children: unknown
}) {
  return (
    <Button
      accessibilityLabel={props.label}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ opacity: 0.75 }}
      style={{
        width: cardW(),
        flexShrink: 0,
        gap: CARD_ART_GAP,
        alignItems: props.center ? 'center' : 'flex-start',
        padding: CARD_PAD,
        borderRadius: CARD_RADIUS,
      }}
    >
      {props.children as never}
    </Button>
  )
}

/** Random picks: mini playlist card for a random batch + numbered track list on the right (click row to play). */
function FeaturedCard(props: { featured: Signal<Array<number>> }) {
  const rows = computed(() => {
    libraryVersion()
    return Library.rows(props.featured())
  })
  const reroll = () => props.featured.set(Browse.pick(FEATURED_N))
  return (
    <If when={rows().length > 0}>
      <View
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: 28,
          padding: 24,
          borderRadius: 20,
          backgroundColor: alpha(primary(), 0.08),
        }}
      >
        <If when={coversOn()}>
          <Cover class="shadow-md" src={coverFor(rows()[0]!.path, 400)} size={176} radius={12} />
        </If>
        <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 12 }}>
          <View
            style={{
              paddingHorizontal: 8,
              paddingVertical: 3,
              borderRadius: 6,
              backgroundColor: bg(),
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
              {t('home.localLibrary')}
            </Text>
          </View>
          <Text
            style={{
              numberOfLines: 2,
              fontSize: 24,
              lineHeight: 30,
              fontWeight: '700',
              color: fg(),
            }}
          >
            {t('home.pickedTrack', { title: rows()[0]!.title })}
          </Text>
          <View style={{ height: 4 }} />
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Button
              accessibilityLabel={t('home.playNow')}
              onPress={() => playList(untracked(props.featured), 0)}
              hoverStyle={{ opacity: 0.85 }}
              style={{
                height: 38,
                paddingHorizontal: 18,
                borderRadius: 9999,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: primary(),
              }}
            >
              <Icon name="play" size={14} color={primaryFg()} />
              <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: '600', color: primaryFg() }}>
                {t('home.playNow')}
              </Text>
            </Button>
            <Button
              accessibilityLabel={t('home.addToQueue')}
              onPress={() => queueAdd(untracked(props.featured))}
              hoverStyle={{ opacity: 0.85 }}
              style={{
                height: 38,
                paddingHorizontal: 18,
                borderRadius: 9999,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: token('secondary'),
              }}
            >
              <Icon name="plus" size={14} color={fg()} />
              <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: '600', color: fg() }}>
                {t('home.addToQueue')}
              </Text>
            </Button>
            <IconButton
              name="shuffle"
              size={15}
              label={t('home.reroll')}
              tint={mutedFg()}
              onPress={reroll}
            />
          </View>
        </View>
        {/* Column as a direct flex child of the card: <=40% card width, right-aligned; hidden when narrow (< 880). */}
        <View
          style={{
            flex: 1,
            minWidth: 0,
            maxWidth: '40%',
            marginLeft: 'auto',
            justifyContent: 'center',
            gap: 2,
            display: contentBreak() < 880 ? 'none' : undefined,
          }}
        >
          <Each of={rows().slice(0, FEATURED_N)} key="index">
            {(t, i) => (
              <View
                role="button"
                accessibilityLabel={t().title}
                onPress={() => playList(untracked(props.featured), untracked(i))}
                hoverStyle={{ backgroundColor: hover() }}
                style={{
                  height: 36,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 12,
                  paddingHorizontal: 12,
                  borderRadius: 8,
                }}
              >
                <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: faint() }}>
                  {String(i() + 1).padStart(2, '0')}
                </Text>
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    numberOfLines: 1,
                    fontSize: 14,
                    lineHeight: 14,
                    fontWeight: '500',
                    color: fg(),
                  }}
                >
                  {t().title}
                </Text>
                {/* Ellipsize artist first: capped at 240, shrink weight 2, allowed to shrink to 0. */}
                <Text
                  style={{
                    minWidth: 0,
                    maxWidth: 240,
                    flexShrink: 2,
                    numberOfLines: 1,
                    textAlign: 'right',
                    fontSize: 13,
                    lineHeight: 13,
                    color: mutedFg(),
                  }}
                >
                  {t().artist}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </View>
    </If>
  )
}

/** Recent plays: card grid; clicking plays from that track with this section as the queue. Empty state when no history. */
function Recent(props: { stats: () => HomeStats }) {
  const rows = computed(() => {
    libraryVersion()
    return Library.rows(props.stats().recent)
  })
  return (
    <If
      when={rows().length > 0}
      else={
        <View style={{ height: 240 }}>
          <EmptyState icon="wave" title={t('home.noHistoryTitle')} body={t('home.noHistoryBody')} />
        </View>
      }
    >
      <View style={{ gap: 16 }}>
        <SectionTitle title={t('home.recentPlayed')} />
        <CardGrid id="home-recent-grid">
          <Each of={rows()} key={(t) => t.id}>
            {(t, i) => (
              <CardShell
                label={t().title}
                onPress={() =>
                  playList(
                    untracked(rows).map((r) => r.id),
                    untracked(i),
                  )
                }
              >
                <If when={coversOn()}>
                  <CoverInitial
                    src={coverFor(t().path, CARD_ART)}
                    letter={initialLetter(t().title, t().path)}
                    radius={CARD_ART_RADIUS}
                  />
                </If>
                <View style={{ width: '100%', paddingHorizontal: 2, gap: STACK_GAP }}>
                  <Text
                    style={{
                      numberOfLines: 1,
                      fontSize: 14,
                      lineHeight: 14,
                      fontWeight: '600',
                      color: fg(),
                    }}
                  >
                    {t().title}
                  </Text>
                  <Text
                    style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}
                  >
                    {t().artist}
                  </Text>
                </View>
              </CardShell>
            )}
          </Each>
        </CardGrid>
      </View>
    </If>
  )
}

/** Hot artists: centered avatar + name + track count; clicking opens the artist detail view. */
function HotArtists(props: { stats: () => HomeStats }) {
  return (
    <If when={props.stats().hotArtists.length > 0}>
      <View style={{ gap: 16 }}>
        <SectionTitle title={t('home.hotArtists')} />
        <CardGrid id="home-artists-grid">
          <Each of={props.stats().hotArtists} key={(a) => a.name}>
            {(a) => (
              <CardShell label={a().name} center onPress={() => openArtist(untracked(a).name)}>
                <If when={coversOn()}>
                  <Avatar cover={a().cover ?? null} name={a().name} />
                </If>
                <View style={{ width: '100%', alignItems: 'center', gap: STACK_GAP }}>
                  <Text
                    style={{
                      numberOfLines: 1,
                      fontSize: 14,
                      lineHeight: 14,
                      fontWeight: '600',
                      color: fg(),
                    }}
                  >
                    {a().name}
                  </Text>
                  <Text
                    style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}
                  >
                    {t('home.artistTracks', { count: a().count })}
                  </Text>
                </View>
              </CardShell>
            )}
          </Each>
        </CardGrid>
      </View>
    </If>
  )
}

/** Newly added: recently imported tracks using the same track rows as Library (double-click to play, context menu).
 * `marginHorizontal: -12` aligns rows with the Library content edge. */
function NewAdded(props: { stats: () => HomeStats }) {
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
