import { View, Text } from 'nsh'
import { Progress } from 'nsh/base'
import { t } from 'nsh/i18n'

import { fg, mutedFg, muted, primary } from '../../styles/theme'

import type { UpdateState } from './model'

/** Human-readable byte count. */
function bytes(n: number): string {
  return n >= 1 << 20 ? `${(n / 1_048_576).toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`
}

export function statusText(u: UpdateState): string {
  switch (u.kind) {
    case 'idle':
      return t('settings.about.neverChecked')
    case 'checking':
      return t('settings.about.checking')
    case 'current':
      return t('settings.about.upToDate')
    case 'available':
      return t('settings.about.available', { version: u.version })
    case 'downloading':
      return u.total !== null && u.total !== undefined && u.total > 0
        ? t('settings.about.downloadingPct', {
            pct: Math.min(100, (u.received / u.total) * 100).toFixed(0),
            total: bytes(u.total),
          })
        : t('settings.about.downloadingBytes', { received: bytes(u.received) })
    case 'ready':
      return t('settings.about.ready', { version: u.version })
    case 'error':
      return t('settings.about.failed', { msg: u.message })
  }
}

/** Download progress: percentage + progress bar. */
export function ProgressBar(props: { received: number; total: number | null }) {
  const fraction = () =>
    props.total !== null && props.total !== undefined && props.total > 0
      ? props.received / props.total
      : 0
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text
          class="tabular-nums"
          style={{ fontSize: 13, lineHeight: 13, fontWeight: '500', color: fg() }}
        >
          {props.total !== null && props.total !== undefined && props.total > 0
            ? t('settings.about.dlProgress', {
                received: bytes(props.received),
                total: bytes(props.total),
              })
            : t('settings.about.dlProgressBytes', { received: bytes(props.received) })}
        </Text>
        <View style={{ flex: 1 }} />
        <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
          {`${(fraction() * 100).toFixed(0)}%`}
        </Text>
      </View>
      <Progress
        accessibilityLabel={t('settings.about.dlProgressLabel')}
        value={fraction() * 100}
        trackStyle={{
          height: 6,
          width: '100%',
          borderRadius: 9999,
          backgroundColor: muted(),
          overflow: 'hidden',
        }}
        indicatorClass="transition-all duration-150"
        indicatorStyle={{ height: '100%', borderRadius: 9999, backgroundColor: primary() }}
      />
    </View>
  )
}
