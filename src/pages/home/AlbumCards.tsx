import { View, computed, Text, untracked, token } from 'nsh'
import type { Signal } from 'nsh'
import { Button } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Library, Browse } from 'zeo-core'
import type { HomeStats } from 'zeo-core'

import { Icon } from '../../components/icons/Icon'
import { EmptyState } from '../../components/layout/Page'
import { Avatar } from '../../components/media/Avatar'
import { Cover, CoverInitial, initialLetter } from '../../components/media/Cover'
import { contentBreak } from '../../components/tracks/columns'
import { IconButton, RADIUS_MD } from '../../components/ui/Button'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import {
  PAGE_X,
  CARD_PAD,
  hover,
  CARD_ART_GAP,
  CARD_RADIUS,
  alpha,
  primary,
  bg,
  mutedFg,
  fg,
  primaryFg,
  faint,
  CARD_ART_RADIUS,
  STACK_GAP,
} from '../../styles/theme'

import { SectionTitle } from './SectionTitle'

/** Number of tracks in a random picks batch. */
export const FEATURED_N = 5

/** Nominal side length for cover thumbnails. */
const CARD_ART = 160

/** Minimum width per grid column (including card padding). */
const MIN_CARD_W = 184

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
export function FeaturedCard(props: { featured: Signal<Array<number>> }) {
  const app = useApp()
  const { libraryVersion } = app.library
  const { coverForAlways } = app.covers
  const { playList, queueAdd } = app.player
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
        <Cover
          class="shadow-md"
          src={coverForAlways(rows()[0]!.path, 400)}
          size={176}
          radius={12}
        />
        <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start', gap: 12 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View
              style={{
                height: 24,
                paddingHorizontal: 10,
                justifyContent: 'center',
                borderRadius: RADIUS_MD,
                backgroundColor: bg(),
              }}
            >
              <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                {t('home.localLibrary')}
              </Text>
            </View>
            <IconButton
              name="shuffle"
              size={12}
              label={t('home.reroll')}
              tint={mutedFg()}
              onPress={reroll}
            />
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
export function Recent(props: { stats: () => HomeStats }) {
  const app = useApp()
  const { libraryVersion } = app.library
  const { playList } = app.player
  const { coverForAlways } = app.covers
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
                <CoverInitial
                  src={coverForAlways(t().path, CARD_ART)}
                  letter={initialLetter(t().title, t().path)}
                  radius={CARD_ART_RADIUS}
                />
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
export function HotArtists(props: { stats: () => HomeStats }) {
  const { openArtist } = useWindowUi()
  return (
    <If when={props.stats().hotArtists.length > 0}>
      <View style={{ gap: 16 }}>
        <SectionTitle title={t('home.hotArtists')} />
        <CardGrid id="home-artists-grid">
          <Each of={props.stats().hotArtists} key={(a) => a.name}>
            {(a) => (
              <CardShell label={a().name} center onPress={() => openArtist(untracked(a).name)}>
                <Avatar cover={a().cover ?? null} name={a().name} />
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
