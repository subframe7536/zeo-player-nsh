import { signal, View, Text, untracked, computed, platform } from 'nsh'
import { Progress } from 'nsh/base'
import { Application } from 'nsh/desktop'
import { t } from 'nsh/i18n'
import { Folders, Browse, Library } from 'zeo-core'

import { ControlRow, DraftField } from '../../components/forms/Fields'
import { SettingSection, Note, PrefRow } from '../../components/forms/SettingSection'
import { Icon } from '../../components/icons/Icon'
import { PillButton, IconButton, OutlineButton, TextButton } from '../../components/ui/Button'
import { RadioGroupRow, RadioItem, RadioGroupCards, RadioCard } from '../../components/ui/Radio'
import { Switch } from '../../components/ui/Switch'
import { useApp } from '../../hooks/useApp'
import { formatTotal } from '../../lib/format'
import { scan, pickMusicFolders, rebuild } from '../../stores/library'
import { setConfig } from '../../stores/settings'
import type { CloseAction } from '../../stores/settings'
import {
  primary,
  border,
  hover,
  faint,
  mutedFg,
  alpha,
  bg,
  fg,
  muted,
  destructive,
} from '../../styles/theme'
import { formatDropNote } from '../folders/model'

const lastSeg = (p: string) => p.split(/[\\/]/).findLast((x) => x !== '') ?? p

// --- Library --------------------------------------------------------------------

/** External file drop (folders / audio): add to library and write results to `message`. */
function useDrop(message: { set: (v: string) => void }) {
  const dragging = signal(false)
  const props = {
    onFileDragEnter: () => dragging.set(true),
    onFileDragLeave: () => dragging.set(false),
    onFileDrop: (e: { uris: Array<string> }) => {
      dragging.set(false)
      const r = Folders.addDropped(e.uris)
      if (r.added) {
        scan()
      }
      message.set(r.notes.map(formatDropNote).join('\n'))
    },
  }
  return { dragging, props }
}

/** Dashed empty-list box (highlights in accent color on drag-over). */
export function EmptyFolders(props: { dragging: () => boolean; height: number }) {
  return (
    <View
      style={{
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
        height: props.height,
        borderRadius: 12,
        borderWidth: 2,
        borderStyle: 'dashed',
        borderColor: props.dragging() ? primary() : border(),
        backgroundColor: props.dragging() ? hover() : 'transparent',
      }}
    >
      <Icon name="folder" size={24} color={faint()} />
      <Text
        style={{
          fontSize: 13,
          lineHeight: props.height === 136 ? 13 : undefined,
          color: mutedFg(),
        }}
      >
        {props.dragging() ? t('settings.library.dropActive') : t('settings.library.dropEmpty')}
      </Text>
    </View>
  )
}

/** Pick folder to add to library (reentrancy-guarded). */
export function usePick(message: { set: (v: string) => void }) {
  const picking = signal(false)
  const pick = () => {
    if (untracked(picking)) {
      return
    }
    picking.set(true)
    void pickMusicFolders().then((r) => {
      if (r !== null && r !== undefined) {
        message.set(r)
      }
      picking.set(false)
    })
  }
  return { picking, pick }
}

export function FoldersSection() {
  const app = useApp()
  const { libraryRoots } = app.settings
  const { libraryVersion } = app.library
  const message = signal('')
  const { dragging, props: drop } = useDrop(message)
  const { picking, pick } = usePick(message)
  const roots = libraryRoots
  const counts = computed(() => {
    libraryVersion()
    return Browse.rootCounts(roots())
  })
  return (
    <View
      {...drop}
      class="transition-colors duration-300"
      style={{
        borderRadius: 10,
        borderWidth: 1,
        borderColor: dragging() ? primary() : 'transparent',
      }}
    >
      <SettingSection
        title={t('settings.library.foldersTitle')}
        body={t('settings.library.foldersBody')}
        action={
          <View style={{ opacity: picking() ? 0.5 : 1 }}>
            <PillButton glyph="plus" label={t('settings.library.addFolder')} onPress={pick} />
          </View>
        }
      >
        <View style={{ gap: 8 }}>
          <If when={roots().length > 0} else={<EmptyFolders dragging={dragging} height={120} />}>
            <Each of={roots()}>
              {(root, i) => (
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    height: 56,
                    paddingHorizontal: 12,
                    borderRadius: 10,
                    backgroundColor: alpha(primary(), 0.08),
                  }}
                >
                  <View
                    style={{
                      width: 36,
                      height: 36,
                      borderRadius: 9,
                      backgroundColor: bg(),
                      alignItems: 'center',
                      justifyContent: 'center',
                    }}
                  >
                    <Icon name="folder" size={18} color={primary()} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                    <Text
                      style={{
                        numberOfLines: 1,
                        fontSize: 14,
                        lineHeight: 14,
                        fontWeight: '500',
                        color: fg(),
                      }}
                    >
                      {lastSeg(root())}
                    </Text>
                    <Text style={{ numberOfLines: 1, fontSize: 12, color: mutedFg() }}>
                      {root()}
                    </Text>
                  </View>
                  <Text
                    class="tabular-nums"
                    style={{ fontSize: 12, lineHeight: 12, color: faint() }}
                  >
                    {counts()[i()] !== null && counts()[i()] !== undefined
                      ? t('settings.library.tracksCount', { count: counts()[i()]! })
                      : ''}
                  </Text>
                  <IconButton
                    name="close"
                    size={14}
                    label={t('settings.library.remove')}
                    tint={mutedFg()}
                    onPress={() => {
                      const r = untracked(root)
                      void Library.removeRoot(r)
                      message.set(t('settings.library.removed', { path: r }))
                      scan()
                    }}
                  />
                </View>
              )}
            </Each>
          </If>
        </View>
        <Note text={message()} />
      </SettingSection>
    </View>
  )
}

function Stat(props: { value: string; label: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text
        class="tabular-nums"
        style={{ fontSize: 22, lineHeight: 22, fontWeight: '700', color: fg() }}
      >
        {props.value}
      </Text>
      <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{props.label}</Text>
    </View>
  )
}

export function LibrarySection() {
  const { progress, libraryVersion } = useApp().library
  const scanning = () => progress().scanning
  const fraction = () => {
    const p = progress()
    return p.total > 0 ? p.done / p.total : 0
  }
  const stats = computed(() => {
    libraryVersion()
    return Browse.libraryStats()
  })
  return (
    <SettingSection
      title={t('settings.library.libraryTitle')}
      body={t('settings.library.libraryBody')}
      action={
        <View style={{ flexDirection: 'row', gap: 8, opacity: scanning() ? 0.4 : 1 }}>
          <OutlineButton glyph="refresh" label={t('settings.library.scanUpdate')} onPress={scan} />
          <OutlineButton glyph="disc" label={t('settings.library.rebuild')} onPress={rebuild} />
        </View>
      }
    >
      <If
        when={scanning()}
        else={
          <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 24 }}>
            <Stat value={String(stats().tracks)} label={t('settings.library.statTracks')} />
            <Stat value={String(stats().albums)} label={t('settings.library.statAlbums')} />
            <Stat value={String(stats().artists)} label={t('settings.library.statArtists')} />
            <Stat
              value={formatTotal(stats().duration)}
              label={t('settings.library.statDuration')}
            />
          </View>
        }
      >
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <Text
              class="tabular-nums"
              style={{ fontSize: 13, lineHeight: 13, fontWeight: '500', color: fg() }}
            >
              {progress().total === 0
                ? t('settings.library.findingFiles')
                : t('settings.library.readingProgress', {
                    done: progress().done,
                    total: progress().total,
                  })}
            </Text>
            <View style={{ flex: 1 }} />
            <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
              {`${Math.round(fraction() * 100)}%`}
            </Text>
          </View>
          <Progress
            accessibilityLabel={t('settings.library.scanProgressLabel')}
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
          <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: faint() }}>
            {progress().current}
          </Text>
        </View>
      </If>
      <View style={{ height: 1, backgroundColor: border() }} />
      <WatchRow />
    </SettingSection>
  )
}

/** Folder watcher toggle and status. */
function WatchRow() {
  const app = useApp()
  const { config } = app.settings
  const { watcher } = app.library
  const on = () => config().watch
  const status = () => {
    const w = watcher()
    if (!on()) {
      return t('settings.library.watchOff')
    }
    if (w.error) {
      return t('settings.library.watchError', { error: w.error })
    }
    const base = t('settings.library.watchOn', { roots: w.roots })
    if (w.lastRescan !== null && w.lastRescan !== undefined) {
      const ago = Math.max(0, Math.floor(Date.now() / 1000) - w.lastRescan)
      const when =
        ago < 60
          ? t('settings.library.justNow')
          : ago < 3600
            ? t('settings.library.minsAgo', { m: Math.floor(ago / 60) })
            : t('settings.library.hoursAgo', { h: Math.floor(ago / 3600) })
      return t('settings.library.watchLast', { base, when, changes: w.lastChanges })
    }
    return base
  }
  return (
    <ControlRow
      title={t('settings.library.watchTitle')}
      desc={status()}
      descColor={on() && watcher().error ? destructive() : mutedFg()}
    >
      <Switch
        checked={on()}
        label={t('settings.library.watchTitle')}
        onChange={(v) => setConfig('watch', v)}
      />
    </ControlRow>
  )
}

const DURATIONS: Array<[number, () => string]> = [
  [0, () => t('settings.library.noFilter')],
  [5, () => t('settings.library.sec', { n: 5 })],
  [10, () => t('settings.library.sec', { n: 10 })],
  [30, () => t('settings.library.sec', { n: 30 })],
  [60, () => t('settings.library.min1')],
]

const SIZES: Array<[number, () => string]> = [
  [0, () => t('settings.library.noFilter')],
  [50, () => '50 KB'],
  [100, () => '100 KB'],
  [500, () => '500 KB'],
  [1024, () => '1 MB'],
]

/** Filter: exclude audio below duration / size thresholds from library (auto-rescans on change). */
export function FilterSection() {
  const { config } = useApp().settings
  const row = (
    label: string,
    options: Array<[number, () => string]>,
    key: 'min_duration_secs' | 'min_size_kb',
  ) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 10 }}>
      <Text
        style={{
          width: 80,
          flexShrink: 0,
          fontSize: 14,
          lineHeight: 14,
          fontWeight: '500',
          color: fg(),
        }}
      >
        {label}
      </Text>
      <RadioGroupRow>
        <Each of={options}>
          {(item) => (
            <RadioItem
              on={config()[key] === item()[0]}
              label={item()[1]()}
              pick={() => setConfig(key, item()[0])}
            />
          )}
        </Each>
      </RadioGroupRow>
    </View>
  )
  return (
    <SettingSection
      title={t('settings.library.filterTitle')}
      body={t('settings.library.filterBody')}
    >
      {row(t('settings.library.minDuration'), DURATIONS, 'min_duration_secs')}
      {row(t('settings.library.minSize'), SIZES, 'min_size_kb')}
    </SettingSection>
  )
}

/** "Delete files": whether track context menu "Delete files..." uses the trash or deletes permanently. */
export function DeleteSection() {
  const { config } = useApp().settings
  return (
    <SettingSection
      title={t('settings.library.deleteTitle')}
      body={t('settings.library.deleteBody')}
      action={
        <Switch
          checked={config().delete_permanently}
          label={t('settings.library.deleteTitle')}
          onChange={(v) => setConfig('delete_permanently', v)}
        />
      }
    />
  )
}

// --- Covers ---------------------------------------------------------------------
export function LocalCoversSection() {
  const { config } = useApp().settings
  return (
    <SettingSection
      title={t('settings.covers.localTitle')}
      body={t('settings.covers.localBody')}
      action={
        <Switch
          checked={config().prefer_local_covers}
          label={t('settings.covers.localTitle')}
          onChange={(v) => setConfig('prefer_local_covers', v)}
        />
      }
    />
  )
}

/** Whether "Show covers in lists" was enabled during this run: turning it off requires restart to fully free memory. */
export function ListCoversSection() {
  const { config, coversOn, coversEverOn } = useApp().settings
  return (
    <SettingSection
      title={t('settings.covers.listTitle')}
      body={t('settings.covers.listBody')}
      action={
        <Switch
          checked={config().show_covers}
          label={t('settings.covers.listTitle')}
          onChange={(v) => {
            if (v) {
              coversEverOn.set(true)
            }
            setConfig('show_covers', v)
          }}
        />
      }
    >
      <If when={coversEverOn() && !coversOn()}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 8,
            backgroundColor: muted(),
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: mutedFg() }}>
            {t('settings.covers.restartHint')}
          </Text>
          <TextButton
            variant="default"
            size="sm"
            label={t('settings.covers.restartNow')}
            onPress={() => Application.restart()}
          />
        </View>
      </If>
    </SettingSection>
  )
}

// --- Lyrics ---------------------------------------------------------------------
export function LyricsAlignSection() {
  const { config } = useApp().settings
  const options: Array<[string, () => string]> = [
    ['left', () => t('settings.lyrics.left')],
    ['center', () => t('settings.lyrics.center')],
    ['right', () => t('settings.lyrics.right')],
  ]
  return (
    <SettingSection title={t('settings.lyrics.alignTitle')} body={t('settings.lyrics.alignBody')}>
      <RadioGroupCards>
        <Each of={options}>
          {(item) => (
            <RadioCard
              on={config().lyrics_align === item()[0]}
              label={item()[1]()}
              hint=""
              pick={() => setConfig('lyrics_align', item()[0])}
            />
          )}
        </Each>
      </RadioGroupCards>
    </SettingSection>
  )
}

function SwitchSection(props: { title: string; body: string; field: string }) {
  const { config } = useApp().settings
  return (
    <SettingSection
      title={props.title}
      body={props.body}
      action={
        <Switch
          checked={(config() as unknown as Record<string, boolean>)[props.field] === true}
          label={props.title}
          onChange={(v) => setConfig(props.field, v)}
        />
      }
    />
  )
}

export const LyricsSourceSection = () => (
  <SwitchSection
    title={t('settings.lyrics.localTitle')}
    body={t('settings.lyrics.localBody')}
    field="prefer_local_lyrics"
  />
)

export const LyricsTimestampsSection = () => (
  <SwitchSection
    title={t('settings.lyrics.timestampsTitle')}
    body={t('settings.lyrics.timestampsBody')}
    field="lyrics_timestamps"
  />
)

export const LyricsBlurSection = () => (
  <SwitchSection
    title={t('settings.lyrics.blurTitle')}
    body={t('settings.lyrics.blurBody')}
    field="lyrics_blur"
  />
)

export const WaveformSection = () => (
  <SwitchSection
    title={t('settings.lyrics.waveformTitle')}
    body={t('settings.lyrics.waveformBody')}
    field="waveform_progress"
  />
)

/** Global lyrics offset: shift all tracks earlier / later uniformly (stacks with per-track offset). */
export function LyricsOffsetSection() {
  const { config } = useApp().settings
  return (
    <SettingSection
      title={t('settings.lyrics.offsetTitle')}
      body={t('settings.lyrics.offsetBody')}
      action={
        <DraftField
          label={t('settings.lyrics.offsetTitle')}
          unit={t('settings.lyrics.offsetUnit')}
          get={() => String(config().global_lyrics_offset_ms)}
          commit={(raw) => {
            const t = raw.trim().replace(/^\+/, '')
            if (!/^-?\d+$/.test(t)) {
              return null
            }
            const ms = Math.max(-30_000, Math.min(30_000, Number.parseInt(t, 10)))
            setConfig('global_lyrics_offset_ms', ms)
            return String(ms)
          }}
        />
      }
    />
  )
}

// --- Window ---------------------------------------------------------------------
export function WindowSection() {
  const { config } = useApp().settings
  const supported = platform.os === 'macos' || platform.os === 'windows'
  const option = (action: CloseAction, label: string, hint: string) => (
    <RadioCard
      on={config().close_action === action}
      label={label}
      hint={hint}
      pick={() => setConfig('close_action', action)}
    />
  )
  return (
    <SettingSection
      title={t('settings.window.closeTitle')}
      body={supported ? t('settings.window.closeTrayBody') : t('settings.window.closeQuitBody')}
    >
      <If when={supported}>
        <RadioGroupCards>
          {option('ask', t('settings.window.ask'), t('settings.window.askHint'))}
          {option('tray', t('settings.window.tray'), t('settings.window.trayHint'))}
          {option('quit', t('settings.window.quit'), t('settings.window.quitHint'))}
        </RadioGroupCards>
      </If>
      <PrefRow
        title={t('settings.window.rememberTitle')}
        desc={t('settings.window.rememberDesc')}
        checked={config().remember_frame}
        onChange={(v) => setConfig('remember_frame', v)}
      />
      <If when={supported}>
        <PrefRow
          title={t('settings.window.coloredTrayTitle')}
          desc={t('settings.window.coloredTrayDesc')}
          checked={config().colored_tray_icon}
          onChange={(v) => setConfig('colored_tray_icon', v)}
        />
        <PrefRow
          title={t('settings.window.trayDoubleClickTitle')}
          desc={t('settings.window.trayDoubleClickDesc')}
          checked={config().tray_double_click}
          onChange={(v) => setConfig('tray_double_click', v)}
        />
      </If>
      <If when={platform.os === 'macos'}>
        <PrefRow
          title={t('settings.window.trayTitleTitle')}
          desc={t('settings.window.trayTitleDesc')}
          checked={config().show_tray_title}
          onChange={(v) => setConfig('show_tray_title', v)}
        />
      </If>
    </SettingSection>
  )
}
