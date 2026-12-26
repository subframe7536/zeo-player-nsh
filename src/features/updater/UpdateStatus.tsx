import { View, Text } from 'nsh'
import { Progress } from 'nsh/base'
import { t } from 'nsh/i18n'

import { fg, mutedFg, muted, primary } from '../../styles/theme'

import type { UpdateStore } from './model'
import type { UpdatePhase } from './workflow'

/** Human-readable byte count. */
function bytes(n: number): string {
  return n >= 1 << 20 ? `${(n / 1_048_576).toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`
}

export function actionLabel(phase: UpdatePhase): string {
  switch (phase) {
    case 'idle':
    case 'current':
      return t('settings.about.checkUpdate')
    case 'checking':
    case 'downloading':
    case 'scheduling':
    case 'installing':
      return t('settings.about.viewProgress')
    case 'error':
      return t('settings.about.viewDetails')
    default:
      return t('settings.about.viewUpdate')
  }
}

export function statusText(u: UpdateStore): string {
  const version = u.info()?.version ?? ''
  switch (u.phase()) {
    case 'idle':
      return t('settings.about.neverChecked')
    case 'checking':
      return t('settings.about.checking')
    case 'current':
      return t('settings.about.upToDate')
    case 'available':
      return t('settings.about.available', { version })
    case 'downloading': {
      const { received, total } = u.progress()
      return total && total > 0
        ? t('settings.about.downloadingPct', {
            pct: Math.min(100, (received / total) * 100).toFixed(0),
            total: bytes(total),
          })
        : t('settings.about.downloadingBytes', { received: bytes(received) })
    }
    case 'ready':
      return t('settings.about.ready', { version })
    case 'scheduling':
      return t('settings.about.scheduling')
    case 'scheduled':
      return t('settings.about.scheduled', { version })
    case 'installing':
      return t('settings.about.installing')
    case 'error':
      switch (u.error()?.operation) {
        case 'checking':
          return t('settings.about.checkFailed')
        case 'downloading':
          return t('settings.about.downloadFailed')
        case 'scheduling':
          return t('settings.about.scheduleFailed')
        default:
          return t('settings.about.installFailed')
      }
  }
}

/** Download progress: percentage + progress bar. */
export function ProgressBar(props: { received: number; total?: number | null }) {
  const known = () => (props.total ?? 0) > 0
  const percent = () => (known() ? Math.min(100, (props.received / props.total!) * 100) : 0)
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
        <If when={known()}>
          <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
            {`${percent().toFixed(0)}%`}
          </Text>
        </If>
      </View>
      <Progress
        accessibilityLabel={t('settings.about.dlProgressLabel')}
        indeterminate={!known()}
        value={percent()}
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
