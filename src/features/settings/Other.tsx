import { signal, View, Text, untracked } from 'nsh'
import { Combobox } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Library, MetaTools } from 'zeo-core'

import {
  MatchSources,
  MatchStrategy,
  MatchWriteFields,
} from '../../components/forms/MatchPreferences'
import { ComboboxCheckIndicator, TriggerChevron } from '../../components/forms/Select'
import { SettingSection } from '../../components/forms/SettingSection'
import { Icon } from '../../components/icons/Icon'
import { TextButton, RADIUS_MD } from '../../components/ui/Button'
import { TextInput } from '../../components/ui/TextInput'
import { pickFile } from '../../lib/fileDialog'
import { useApp } from '../../hooks/useApp'
import { useDraft } from '../../hooks/useDraft'
import { setConfig } from '../../stores/settings'
import { input, card, border, popover, fg, mutedFg, muted, hover, faint } from '../../styles/theme'

/** Common separator presets. */
const PRESETS: Array<
  [string, 'sepSemicolon' | 'sepSlash' | 'sepComma' | 'sepIdeographicComma' | 'sepPipe' | 'sepAmp']
> = [
  [';', 'sepSemicolon'],
  ['/', 'sepSlash'],
  [',', 'sepComma'],
  ['、', 'sepIdeographicComma'],
  ['|', 'sepPipe'],
  ['&', 'sepAmp'],
]

function separatorLabel(sep: string): string {
  if (sep === ' ') {
    return t('settings.other.sepSpace')
  }
  if (sep.trim() === '') {
    return JSON.stringify(sep)
  }
  return sep
}

const presetName = (sep: string) => {
  const key = PRESETS.find(([p]) => p === sep)?.[1]
  return key ? t(`settings.other.${key}`) : null
}

/** Multi-select separators: selected items shown as chips inside the box; dropdown lists presets + selected custom
 * separators; adds an "Add '...'" item at top when query isn't already known. */
function SeparatorsSection(props: {
  title: string
  desc: string
  label: string
  get: () => Array<string>
  set: (list: Array<string>) => void
  defaults: Array<string>
}) {
  const query = signal('')
  const items = () => {
    const q = query()
    const current = props.get()
    const known = (x: string) => PRESETS.some(([p]) => p === x) || current.includes(x)
    const out: Array<{ value: string; title: string }> = []
    if (q.trim() !== '' && !known(q)) {
      out.push({ value: q, title: t('settings.other.addSep', { label: separatorLabel(q) }) })
    }
    out.push(
      ...PRESETS.map(([sep, key]) => ({
        value: sep,
        title: `${sep} ${t(`settings.other.${key}`)}`,
      })),
      ...current
        .filter((c) => presetName(c) === null || presetName(c) === undefined)
        .map((c) => ({ value: c, title: separatorLabel(c) })),
    )
    return out
  }
  const isDefault = () => {
    const cur = props.get()
    return cur.length === props.defaults.length && cur.every((c, i) => c === props.defaults[i])
  }
  return (
    <SettingSection
      title={props.title}
      body={props.desc}
      action={
        <TextButton
          variant="ghost"
          size="sm"
          label={t('settings.other.restoreDefault')}
          disabled={isDefault()}
          onPress={() => props.set([...props.defaults])}
        />
      }
    >
      <Combobox
        class="shadow-xs focus-within:ring-3 focus-within:ring-ring/50"
        style={{
          width: '100%',
          minHeight: 36,
          flexWrap: 'wrap',
          alignItems: 'center',
          paddingLeft: 6,
          paddingRight: 30,
          paddingVertical: 5,
          gap: 6,
          borderRadius: RADIUS_MD,
          borderWidth: 1,
          borderColor: input(),
          backgroundColor: card(),
        }}
        items={items()}
        multiple
        value={props.get()}
        query={query()}
        onQueryChange={(e) => query.set(e.query)}
        onChange={(e) => {
          const list: Array<string> = []
          for (const x of e.value) {
            if (x.trim() !== '' && !list.includes(x)) {
              list.push(x)
            }
          }
          props.set(list)
          query.set('')
        }}
        placeholder={t('settings.other.sepPlaceholder')}
        accessibilityLabel={props.label}
        placement="bottom"
        align="start"
        offset={4}
        margin={8}
        popupClass="shadow-lg"
        popupStyle={{
          minWidth: 200,
          padding: 4,
          borderRadius: 10,
          overflow: 'hidden',
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: popover(),
        }}
        itemClass="focus:bg-hover"
        itemStyle={{ paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6 }}
        renderItem={(e) => {
          const name = presetName(e.value)
          return (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <ComboboxCheckIndicator checked={() => props.get().includes(e.value)} />
              <Text
                style={{
                  minWidth: 14,
                  fontSize: 13,
                  lineHeight: 13,
                  fontWeight: '600',
                  color: fg(),
                }}
              >
                {name !== null && name !== undefined ? separatorLabel(e.value) : e.title}
              </Text>
              <If when={name !== null && name !== undefined}>
                <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{name}</Text>
              </If>
            </View>
          )
        }}
        inputStyle={{ height: 24, flex: 1, minWidth: 140, fontSize: 13, color: fg() }}
        prefix={
          props.get().length > 0 ? (
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 4 }}>
              <Each of={props.get()}>
                {(sep) => (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 4,
                      height: 24,
                      paddingLeft: 8,
                      paddingRight: 4,
                      borderRadius: 6,
                      backgroundColor: muted(),
                    }}
                  >
                    <Text style={{ fontSize: 12, lineHeight: 12, fontWeight: '600', color: fg() }}>
                      {separatorLabel(sep())}
                    </Text>
                    <If when={presetName(sep()) !== null && presetName(sep()) !== undefined}>
                      <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                        {presetName(sep())!}
                      </Text>
                    </If>
                    <View
                      role="button"
                      accessibilityLabel={t('settings.other.removeSep', {
                        label: separatorLabel(sep()),
                      })}
                      onPress={() => props.set(untracked(props.get).filter((x) => x !== sep()))}
                      hoverStyle={{ backgroundColor: hover() }}
                      style={{
                        width: 16,
                        height: 16,
                        alignItems: 'center',
                        justifyContent: 'center',
                        borderRadius: 4,
                      }}
                    >
                      <Icon name="close" size={10} color={mutedFg()} />
                    </View>
                  </View>
                )}
              </Each>
            </View>
          ) : undefined
        }
        triggerButton={
          <View
            style={{
              position: 'absolute',
              top: 5,
              right: 6,
              height: 24,
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <TriggerChevron />
          </View>
        }
        empty={
          <Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>
            {t('settings.other.noSepMatch')}
          </Text>
        }
      />
    </SettingSection>
  )
}

const ARTIST_DEFAULTS = Library.defaultArtistSeparators()

const GENRE_DEFAULTS = Library.defaultGenreSeparators()

export function ArtistSeparatorsSection() {
  const { artistSeparators } = useApp().settings
  return (
    <SeparatorsSection
      title={t('settings.other.artistSepTitle')}
      desc={t('settings.other.artistSepDesc')}
      label={t('settings.other.artistSepTitle')}
      get={artistSeparators}
      set={(v) => setConfig('artist_separators', v)}
      defaults={ARTIST_DEFAULTS}
    />
  )
}

export function GenreSeparatorsSection() {
  const { genreSeparators } = useApp().settings
  return (
    <SeparatorsSection
      title={t('settings.other.genreSepTitle')}
      desc={t('settings.other.genreSepDesc')}
      label={t('settings.other.genreSepTitle')}
      get={genreSeparators}
      set={(v) => setConfig('genre_separators', v)}
      defaults={GENRE_DEFAULTS}
    />
  )
}

/** Online matching: sources, strategy, and write fields for Metadata "Batch Auto-Match" (shares config with the dialog). */
export function MatchPrefsSection() {
  const row = (label: string, control: unknown) => (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
      <Text style={{ width: 64, flexShrink: 0, fontSize: 13, lineHeight: 16, color: mutedFg() }}>
        {label}
      </Text>
      <View style={{ flex: 1, minWidth: 0 }}>{control as never}</View>
    </View>
  )
  return (
    <SettingSection title={t('settings.other.matchTitle')} body={t('settings.other.matchBody')}>
      {row(t('settings.other.matchSources'), <MatchSources />)}
      {row(t('settings.other.matchStrategy'), <MatchStrategy />)}
      {row(t('settings.other.matchFields'), <MatchWriteFields />)}
    </SettingSection>
  )
}

/** FFmpeg: leave empty for auto-detect, or specify executable path manually; detection result shown below. */
export function FfmpegSection() {
  const { config } = useApp().settings
  const current = () => config().ffmpeg_path ?? ''
  const draft = useDraft(current)
  // Detection result: null = checking.
  const status = signal<string | null>(null)
  const detect = (path: string) => {
    status.set(null)
    MetaTools.locateFfmpeg(path).then(
      (info) =>
        status.set(
          t(info.overridden ? 'settings.other.ffmpegUsing' : 'settings.other.ffmpegFound', {
            version: info.version,
            path: info.path,
          }),
        ),
      (error) => {
        const raw = String(error instanceof Error ? error.message : error)
        const msg = raw === 'detect_failed' ? t('settings.other.ffmpegDetectFailed') : raw
        status.set(t('settings.other.ffmpegUnavailable', { msg }))
      },
    )
  }
  detect(untracked(current))
  const commit = () => {
    const value = untracked(draft).trim()
    if (value !== untracked(current)) {
      setConfig('ffmpeg_path', value === '' ? null : value)
      detect(value)
    }
  }
  const pick = async () => {
    const file = await pickFile(t('settings.other.ffmpegPickTitle'))
    if (file !== null && file !== undefined) {
      draft.set(file)
      setConfig('ffmpeg_path', file)
      detect(file)
    }
  }
  return (
    <SettingSection title={t('settings.other.ffmpegTitle')} body={t('settings.other.ffmpegBody')}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TextInput
          small
          accessibilityLabel={t('settings.other.ffmpegPathLabel')}
          placeholder={t('settings.other.ffmpegPlaceholder')}
          value={draft()}
          style={{ flex: 1, minWidth: 200 }}
          onChange={(e) => draft.set(e.value)}
          onSubmit={commit}
          onBlur={commit}
        />
        <TextButton
          variant="outline"
          size="sm"
          label={t('settings.other.ffmpegBrowse')}
          onPress={() => void pick()}
        />
        <TextButton
          variant="outline"
          size="sm"
          label={t('settings.about.proxyRedetect')}
          onPress={() => detect(untracked(draft))}
        />
      </View>
      <Text style={{ fontSize: 12, color: mutedFg() }}>
        {status() ?? t('meta.convertDialog.checkingFfmpeg')}
      </Text>
    </SettingSection>
  )
}
