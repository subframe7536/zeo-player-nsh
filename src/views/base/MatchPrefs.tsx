// Shared online match preference controls (sources / strategy / write fields), formerly ui-views-base's match_prefs.rs:
// shared by the Metadata page's "Batch Auto-Match" dialog and Settings -> Other -> "Online Matching"; changes persist immediately to `library.json`.
import { computed, Text, untracked, View } from 'nsh'
import { t } from 'nsh/i18n'
import { Matcher } from 'zeo-matcher'

import { config, setConfig } from '../../store'
import { Checkbox } from '../../ui/components/Checkbox'
import { alpha, border, fg } from '../../ui/theme'
import { SwitchRow } from '../metadata/widgets'

export interface MatchFields {
  title: boolean
  artist: boolean
  album: boolean
  album_artist: boolean
  year: boolean
  track: boolean
  disc: boolean
  cover: boolean
  lyrics: boolean
  cover_sidecar: boolean
  lyrics_sidecar: boolean
}

export interface MatchPrefs {
  single_source: string
  batch_smart: boolean
  batch_sources: Array<string>
  strictness: string
  write_policy: string
  fields: MatchFields
}

/** Currently persisted match preferences. */
export const matchPrefs = computed(() => config().match_prefs as unknown as MatchPrefs)

/** Update preferences and persist to disk. */
export function updateMatchPrefs(f: (p: MatchPrefs) => MatchPrefs): void {
  setConfig('match_prefs', f(JSON.parse(JSON.stringify(untracked(matchPrefs))) as MatchPrefs))
}

/** All data sources (including smart aggregation). */
export const SOURCES = Matcher.sources()

/** Localized label for a match source (`"smart"` is localized, provider codes are universal). */
export const sourceLabel = (s: { id: string; label: string }) =>
  s.id === 'smart' ? t('matchPrefs.smart') : s.label

/** Checkbox + label. */
function CheckRow(props: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
  style?: object
}) {
  return (
    <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 6 }, props.style ?? null]}>
      <Checkbox checked={props.checked} label={props.label} onChange={props.onChange} />
      <Text style={{ fontSize: 13, lineHeight: 14, color: fg() }}>{props.label}</Text>
    </View>
  )
}

/** Sources: one checkbox per provider (checked order defines waterfall fallback priority). */
export function MatchSources(props: { style?: object }) {
  return (
    <View style={[{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }, props.style ?? null]}>
      <Each of={SOURCES.filter((s) => s.provider)}>
        {(s) => (
          <CheckRow
            label={s().label}
            checked={matchPrefs().batch_sources.includes(s().id)}
            onChange={(on) =>
              updateMatchPrefs((p) => ({
                ...p,
                batch_sources: on
                  ? p.batch_sources.includes(s().id)
                    ? p.batch_sources
                    : [...p.batch_sources, s().id]
                  : p.batch_sources.filter((x) => x !== s().id),
              }))
            }
          />
        )}
      </Each>
    </View>
  )
}

/** Strategy: smart aggregation and strict matching (standard / relaxed). */
export function MatchStrategy() {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 18 }}>
      <SwitchRow
        label={t('matchPrefs.batchSmart')}
        checked={matchPrefs().batch_smart}
        onChange={(v) => updateMatchPrefs((p) => ({ ...p, batch_smart: v }))}
      />
      <SwitchRow
        label={t('matchPrefs.strictMatch')}
        checked={matchPrefs().strictness === 'standard'}
        onChange={(on) =>
          updateMatchPrefs((p) => ({ ...p, strictness: on ? 'standard' : 'relaxed' }))
        }
      />
    </View>
  )
}

const ROW1: Array<['title' | 'artist' | 'album' | 'album_artist' | 'year', keyof MatchFields]> = [
  ['title', 'title'],
  ['artist', 'artist'],
  ['album', 'album'],
  ['album_artist', 'album_artist'],
  ['year', 'year'],
]
const ROW2: Array<['track' | 'disc' | 'cover' | 'lyrics', keyof MatchFields]> = [
  ['track', 'track'],
  ['disc', 'disc'],
  ['cover', 'cover'],
  ['lyrics', 'lyrics'],
]

/** Write fields: per-field checkboxes + overwrite / sidecar options. */
export function MatchWriteFields() {
  const cell = ([labelKey, key]: [
    'title' | 'artist' | 'album' | 'album_artist' | 'year' | 'track' | 'disc' | 'cover' | 'lyrics',
    keyof MatchFields,
  ]) => (
    <CheckRow
      label={t(`matchPrefs.fields.${labelKey}`)}
      style={{ flex: 1, minWidth: 0 }}
      checked={matchPrefs().fields[key]}
      onChange={(v) => updateMatchPrefs((p) => ({ ...p, fields: { ...p.fields, [key]: v } }))}
    />
  )
  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Each of={ROW1}>{(item) => cell(item())}</Each>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Each of={ROW2}>{(item) => cell(item())}</Each>
          <View style={{ flex: 1, minWidth: 0 }} />
        </View>
      </View>
      <View style={{ height: 1, width: '100%', backgroundColor: alpha(border(), 0.6) }} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 18 }}>
        <SwitchRow
          label={t('matchPrefs.overwrite')}
          checked={matchPrefs().write_policy === 'overwrite'}
          onChange={(on) =>
            updateMatchPrefs((p) => ({ ...p, write_policy: on ? 'overwrite' : 'fill_empty' }))
          }
        />
        <SwitchRow
          label={t('matchPrefs.coverSidecar')}
          checked={matchPrefs().fields.cover_sidecar}
          onChange={(v) =>
            updateMatchPrefs((p) => ({ ...p, fields: { ...p.fields, cover_sidecar: v } }))
          }
        />
        <SwitchRow
          label={t('matchPrefs.lyricsSidecar')}
          checked={matchPrefs().fields.lyrics_sidecar}
          onChange={(v) =>
            updateMatchPrefs((p) => ({ ...p, fields: { ...p.fields, lyrics_sidecar: v } }))
          }
        />
      </View>
    </View>
  )
}
