import { View, Text } from 'nsh'
import { t } from 'nsh/i18n'
import type { HomeStats } from 'zeo-core'

import { fg, mutedFg, faint, PAGE_X, PAGE_HEADER_PB, PAGE_TITLE } from '../../styles/theme'

const SUBTITLE_LINE_HEIGHT = 18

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
      <Text style={{ fontSize: 12, lineHeight: SUBTITLE_LINE_HEIGHT, color: faint() }}>
        {props.label}
      </Text>
    </View>
  )
}

/** Header: time-of-day greeting + weekly hours / likes / listening streak; also acts as window drag area. */
export function HomeHero(props: { stats: () => HomeStats; hour: () => number }) {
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
        <Text style={{ fontSize: 13, lineHeight: SUBTITLE_LINE_HEIGHT, color: mutedFg() }}>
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
