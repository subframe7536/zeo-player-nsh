import { untracked, View, signal, Text } from 'nsh'
import { t } from 'nsh/i18n'
import { Player } from 'zeo-core'

import { IntField, ControlRow, DraftField } from '../../components/forms/Fields'
import { Select } from '../../components/forms/Select'
import { SettingSection, PrefRow } from '../../components/forms/SettingSection'
import { TextButton } from '../../components/ui/Button'
import { RadioGroupCards, RadioCard } from '../../components/ui/Radio'
import { Slider, SliderStyle } from '../../components/ui/Slider'
import { Switch } from '../../components/ui/Switch'
import { useApp } from '../../hooks/useApp'
import { setConfig } from '../../stores/settings'
import type { EqConfig } from '../../stores/settings'
import { input, mutedFg, fg, faint } from '../../styles/theme'

/** Crossfade duration (ms; 0 disables). */
export function FadeSection() {
  const { config } = useApp().settings
  return (
    <SettingSection
      title={t('settings.playback.fadeTitle')}
      body={t('settings.playback.fadeBody')}
      action={
        <IntField
          label={t('settings.playback.fadeLabel')}
          unit={t('settings.playback.fadeUnit')}
          max={5000}
          get={() => config().fade_ms}
          set={(v) => setConfig('fade_ms', v)}
        />
      }
    />
  )
}

/** Play stats: how much of a track counts as one play. */
export function StatsSection() {
  const { config } = useApp().settings
  return (
    <SettingSection
      title={t('settings.playback.statsTitle')}
      body={t('settings.playback.statsBody')}
    >
      <ControlRow
        title={t('settings.playback.minPercentTitle')}
        desc={t('settings.playback.minPercentDesc')}
      >
        <IntField
          label={t('settings.playback.minPercentTitle')}
          unit="%"
          max={100}
          get={() => config().stats_min_percent}
          set={(v) => setConfig('stats', [v, untracked(config).stats_min_secs])}
        />
      </ControlRow>
      <ControlRow
        title={t('settings.playback.minSecsTitle')}
        desc={t('settings.playback.minSecsDesc')}
      >
        <IntField
          label={t('settings.playback.minSecsTitle')}
          unit={t('settings.library.sec', { n: '' }).trim()}
          max={3600}
          get={() => config().stats_min_secs}
          set={(v) => setConfig('stats', [untracked(config).stats_min_percent, v])}
        />
      </ControlRow>
    </SettingSection>
  )
}

/** Pause when audio output device changes. */
export function DeviceSection() {
  const { config } = useApp().settings
  return (
    <SettingSection
      title={t('settings.playback.deviceTitle')}
      body={t('settings.playback.deviceDesc')}
      action={
        <Switch
          checked={config().pause_on_device_change}
          label={t('settings.playback.deviceTitle')}
          onChange={(v) => setConfig('pause_on_device_change', v)}
        />
      }
    />
  )
}

/** Shuffle: lower the weight of tracks skipped in Random mode, with a reset action. */
export function ShuffleSkipSection() {
  const { config } = useApp().settings
  // Snapshot on mount; reset updates it locally.
  const count = signal(Player.skippedCount())
  return (
    <SettingSection
      title={t('settings.playback.skipTitle')}
      body={t('settings.playback.skipBody')}
      action={
        <Switch
          checked={config().shuffle_skip_penalty}
          label={t('settings.playback.skipTitle')}
          onChange={(v) => setConfig('shuffle_skip_penalty', v)}
        />
      }
    >
      <If when={config().shuffle_skip_penalty}>
        <ControlRow
          title={t('settings.playback.skipResetTitle')}
          desc={t('settings.playback.skipResetDesc', { count: count() })}
        >
          <TextButton
            variant="ghost"
            size="sm"
            label={t('settings.playback.skipReset')}
            disabled={count() === 0}
            onPress={() => {
              Player.resetSkips()
              count.set(0)
            }}
          />
        </ControlRow>
      </If>
    </SettingSection>
  )
}

interface ReplayGain {
  mode: 'off' | 'track' | 'album'
  preamp_db: number
  fallback_db: number
  clip_protect: boolean
}

/** dB input (-15..+15, reverts invalid values). */
function DbRow(props: {
  title: string
  desc: string
  label: string
  get: () => number
  set: (v: number) => void
}) {
  return (
    <ControlRow title={props.title} desc={props.desc}>
      <DraftField
        label={props.label}
        unit="dB"
        get={() => String(props.get())}
        commit={(raw) => {
          const v = Number.parseFloat(raw.trim())
          if (!Number.isFinite(v)) {
            return null
          }
          const db = Math.max(-15, Math.min(15, v))
          props.set(db)
          return String(db)
        }}
      />
    </ControlRow>
  )
}

/** ReplayGain: normalize loudness across tracks / albums from tags. */
export function ReplayGainSection() {
  const { config } = useApp().settings
  const rg = () => config().replaygain as unknown as ReplayGain
  function editReplayGain(patch: Partial<ReplayGain>): void {
    setConfig('replaygain', { ...untracked(rg), ...patch })
  }

  const modes: Array<[ReplayGain['mode'], string, string]> = [
    ['off', t('settings.playback.rgOff'), t('settings.playback.rgOffHint')],
    ['track', t('settings.playback.rgTrack'), t('settings.playback.rgTrackHint')],
    ['album', t('settings.playback.rgAlbum'), t('settings.playback.rgAlbumHint')],
  ]
  return (
    <SettingSection title={t('settings.playback.rgTitle')} body={t('settings.playback.rgBody')}>
      <RadioGroupCards>
        <Each of={modes}>
          {(item) => (
            <RadioCard
              on={rg().mode === item()[0]}
              label={item()[1]}
              hint={item()[2]}
              pick={() => editReplayGain({ mode: item()[0] })}
            />
          )}
        </Each>
      </RadioGroupCards>
      <If when={rg().mode !== 'off'}>
        <View style={{ gap: 16 }}>
          <DbRow
            title={t('settings.playback.rgPreamp')}
            desc={t('settings.playback.rgPreampDesc')}
            label={t('settings.playback.rgPreamp')}
            get={() => rg().preamp_db}
            set={(db) => editReplayGain({ preamp_db: db })}
          />
          <DbRow
            title={t('settings.playback.rgNoTag')}
            desc={t('settings.playback.rgNoTagDesc')}
            label={t('settings.playback.rgNoTag')}
            get={() => rg().fallback_db}
            set={(db) => editReplayGain({ fallback_db: db })}
          />
          <PrefRow
            title={t('settings.playback.rgClip')}
            desc={t('settings.playback.rgClipDesc')}
            checked={rg().clip_protect}
            onChange={(on) => editReplayGain({ clip_protect: on })}
          />
        </View>
      </If>
    </SettingSection>
  )
}

// --- Equalizer ------------------------------------------------------------------
const EQ_LABELS = ['31', '62', '125', '250', '500', '1k', '2k', '4k', '8k', '16k']

const MAX_DB = 12

/** Built-in equalizer presets: locale key and 10-band gains (dB). */
const PRESETS = [
  { name: 'settings.playback.eqFlat', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { name: 'settings.playback.eqPop', bands: [-1, 1, 3, 4, 3, 0, -1, -1, 1, 2] },
  { name: 'settings.playback.eqRock', bands: [4, 3, 2, 0, -1, -1, 1, 2, 3, 4] },
  { name: 'settings.playback.eqJazz', bands: [3, 2, 1, 2, -1, -1, 0, 1, 2, 3] },
  { name: 'settings.playback.eqClassical', bands: [4, 3, 2, 1, -1, -1, 0, 2, 3, 4] },
  { name: 'settings.playback.eqVocal', bands: [-2, -2, -1, 1, 3, 4, 3, 1, 0, -1] },
  { name: 'settings.playback.eqBassBoost', bands: [6, 5, 4, 2, 0, 0, 0, 0, 0, 0] },
  { name: 'settings.playback.eqTrebleBoost', bands: [0, 0, 0, 0, 0, 0, 2, 4, 5, 6] },
] as const

const FADER_H = 148

const FADER_W = 48

/** Snap to 0.5 dB increments. */
const snapDb = (db: number) => Math.round(db * 2) / 2

/** Matching preset name for the current band values, or "Custom" if none match. */
function presetName(bands: Array<number>): string {
  const preset = PRESETS.find((p) =>
    p.bands.every((b, i) => Math.abs(b - (bands[i] ?? Number.NaN)) < 1e-6),
  )
  return preset ? t(preset.name) : t('settings.playback.eqCustom')
}

/** Single fader column: vertical slider + label + current value (`+3.5 dB`). */
function EqFader(props: {
  label: string
  a11y: string
  get: () => number
  onPreview: (db: number) => void
  onCommit: (db: number) => void
}) {
  const toDb = (f: number) => snapDb(f * 24 - 12)
  const liveDb = signal<number | null>(null)
  let last = Number.NaN
  return (
    <View style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 5 }}>
      <Slider
        look={SliderStyle.FADER}
        label={props.a11y}
        fraction={(props.get() + MAX_DB) / (2 * MAX_DB)}
        track={input()}
        fill={mutedFg()}
        thumb={fg()}
        onMove={(f) => {
          const v = toDb(f)
          if (v !== last) {
            last = v
            liveDb.set(v)
            props.onPreview(v)
          }
        }}
        onRelease={(f) => {
          props.onCommit(toDb(f))
          last = Number.NaN
          liveDb.set(null)
        }}
        style={{ width: FADER_W, height: FADER_H }}
      />
      <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{props.label}</Text>
      <Text class="tabular-nums" style={{ fontSize: 10, lineHeight: 10, color: faint() }}>
        {(() => {
          const v = liveDb() ?? props.get()
          return `${v >= 0 ? '+' : ''}${v.toFixed(1)} dB`
        })()}
      </Text>
    </View>
  )
}

/** Left dB scale: labels aligned to fader travel. */
function DbScale() {
  const LABEL_H = 10
  return (
    <View style={{ width: 36, height: FADER_H, flexShrink: 0 }}>
      <Each of={[12, 6, 0, -6, -12]}>
        {(db) => (
          <View
            style={{
              position: 'absolute',
              top: (1 - (db() + 12) / 24) * (FADER_H - LABEL_H),
              right: 0,
            }}
          >
            <Text style={{ fontSize: LABEL_H, lineHeight: LABEL_H, color: faint() }}>
              {db() === 0 ? '0 dB' : `${db() > 0 ? '+' : ''}${db()} dB`}
            </Text>
          </View>
        )}
      </Each>
    </View>
  )
}

/** Equalizer: preamp + 10 vertical faders (31–16k, ±12 dB, live on drag). */
export function EqSection() {
  const { config } = useApp().settings
  const eq = () => config().eq
  let live: EqConfig | null = null
  const copyEq = () => {
    const saved = untracked(eq)
    return { ...saved, bands: [...saved.bands] }
  }
  function editEq(f: (c: EqConfig) => EqConfig): void {
    live = null
    setConfig('eq', f(copyEq()))
  }
  function bindFader(update: (c: EqConfig, db: number) => EqConfig) {
    return {
      onPreview(db: number) {
        live = update(live ?? copyEq(), db)
        Player.setEqLive(JSON.stringify(live))
      },
      onCommit: (db: number) => editEq((c) => update(c, db)),
    }
  }

  return (
    <SettingSection
      title={t('settings.playback.eqTitle')}
      body={t('settings.playback.eqBody')}
      action={
        <Switch
          checked={eq().enabled}
          label={t('settings.playback.eqTitle')}
          onChange={(on) => editEq((c) => ({ ...c, enabled: on }))}
        />
      }
    >
      <If when={eq().enabled}>
        <View style={{ gap: 16 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
            <Select
              current={presetName(eq().bands)}
              label={t('settings.playback.eqPreset')}
              width={160}
              options={PRESETS.map((p) => ({
                label: t(p.name),
                pick: () => editEq((c) => ({ ...c, bands: [...p.bands] })),
              }))}
            />
            <View style={{ flex: 1 }} />
            <TextButton
              variant="ghost"
              size="sm"
              label={t('settings.playback.eqReset')}
              onPress={() => editEq((c) => ({ ...c, preamp_db: 0, bands: new Array(10).fill(0) }))}
            />
          </View>
          <View style={{ flexDirection: 'row', width: '100%', gap: 10 }}>
            <DbScale />
            <View style={{ flex: 1, flexDirection: 'row' }}>
              <EqFader
                label={t('settings.playback.eqPreamp')}
                a11y={t('settings.playback.eqBandA11y', { band: t('settings.playback.eqPreamp') })}
                get={() => eq().preamp_db}
                {...bindFader((c, db) => ({ ...c, preamp_db: db }))}
              />
              <Each of={EQ_LABELS}>
                {(label, i) => (
                  <EqFader
                    label={label()}
                    a11y={t('settings.playback.eqBandA11y', { band: label() })}
                    get={() => eq().bands[i()] ?? 0}
                    {...bindFader((c, db) => {
                      const bands = [...c.bands]
                      bands[i()] = db
                      return { ...c, bands }
                    })}
                  />
                )}
              </Each>
            </View>
          </View>
        </View>
      </If>
    </SettingSection>
  )
}
