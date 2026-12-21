import { View, Text, signal, computed, untracked, windowSize } from 'nsh'
import { Dialog, Command } from 'nsh/base'
import type { CommandEntry, CommandItem } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Browse } from 'zeo-core'

import { Icon } from '../../components/icons/Icon'
import { createDialogMotion } from '../../components/ui/Dialog'
import type { IconName } from '../../components/icons/Icon'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { formatTime } from '../../lib/format'
import type { KeyAction } from '../../lib/keybinds'
import { scan } from '../../stores/library'
import {
  faint,
  alpha,
  border,
  primary,
  STACK_GAP,
  fg,
  mutedFg,
  blackA,
  bg,
  sidebar,
  sidebarFg,
} from '../../styles/theme'
import { useShortcuts } from '../shortcuts/bindings'

/** Match: label or any keyword contains query (case-insensitive). */
function matches(q: string, label: string, keywords: Array<string>): boolean {
  if (q === '') {
    return true
  }
  return label.toLowerCase().includes(q) || keywords.some((k) => k.toLowerCase().includes(q))
}

const NAV: Array<
  [
    string,
    (
      | 'nav.home'
      | 'nav.library'
      | 'nav.artists'
      | 'nav.albums'
      | 'nav.metadata'
      | 'nav.folders'
      | 'nav.genres'
    ),
    Array<string>,
    KeyAction,
  ]
> = [
  ['nav:home', 'nav.home', ['home', 'shouye', '首页'], 'nav_home'],
  [
    'nav:library',
    'nav.library',
    ['library', 'music', 'yinyueku', 'gequ', '歌曲', '音乐库'],
    'nav_library',
  ],
  [
    'nav:artists',
    'nav.artists',
    ['artist', 'singer', 'yishujia', 'geshou', '歌手', '艺术家'],
    'nav_artists',
  ],
  ['nav:albums', 'nav.albums', ['album', 'zhuanji', '专辑'], 'nav_albums'],
  [
    'nav:metadata',
    'nav.metadata',
    ['metadata', 'tag', 'yuanshuju', 'biaoqian', '标签', '元数据'],
    'nav_metadata',
  ],
  ['nav:folders', 'nav.folders', ['folder', 'wenjianjia', 'mulu', '目录', '文件夹'], 'nav_folders'],
  ['nav:genres', 'nav.genres', ['tag', 'genre', 'liupai', '标签', '流派'], 'nav_genres'],
]

const ACTIONS: Array<
  [
    string,
    (
      | 'keybinds.actions.settings_open'
      | 'keybinds.actions.next'
      | 'keybinds.actions.prev'
      | 'keybinds.actions.like'
      | 'keybinds.actions.loop_mode'
      | 'keybinds.actions.mute'
      | 'keybinds.actions.full_screen'
      | 'palette.scanLibrary'
      | 'palette.welcomeGuide'
      | null
    ),
    Array<string>,
    KeyAction | null,
  ]
> = [
  [
    'action:settings',
    'keybinds.actions.settings_open',
    ['settings', 'shezhi', 'preferences', 'config', '设置', '偏好设置'],
    'settings_open',
  ],
  ['action:play_pause', null, ['play', 'pause', 'bofang', 'zanting', '播放', '暂停'], 'toggle'],
  ['action:next', 'keybinds.actions.next', ['next', 'xiayishou', '下一首'], 'next'],
  ['action:prev', 'keybinds.actions.prev', ['prev', 'previous', 'shangyishou', '上一首'], 'prev'],
  [
    'action:like',
    'keybinds.actions.like',
    ['like', 'favorite', 'xihuan', 'shoucang', '喜欢'],
    'like',
  ],
  [
    'action:loop',
    'keybinds.actions.loop_mode',
    ['loop', 'repeat', 'shuffle', 'xunhuan', 'suiji', '循环'],
    'loop_mode',
  ],
  [
    'action:mute',
    'keybinds.actions.mute',
    ['mute', 'volume', 'jingyin', 'yinliang', '静音', '音量'],
    'mute',
  ],
  [
    'action:fullscreen',
    'keybinds.actions.full_screen',
    ['fullscreen', 'nowplaying', 'quanpin', 'bofangye', '全屏'],
    'full_screen',
  ],
  [
    'action:scan',
    'palette.scanLibrary',
    ['scan', 'refresh', 'rescan', 'saomiao', 'gengxin', '扫描', '更新'],
    null,
  ],
  [
    'action:welcome',
    'palette.welcomeGuide',
    ['welcome', 'guide', 'tour', 'huanying', 'zhinan', '引导', '新手', '欢迎'],
    null,
  ],
]

const GLYPHS: Record<string, IconName> = {
  'nav:home': 'home',
  'nav:library': 'note',
  'nav:artists': 'mic',
  'nav:albums': 'disc',
  'nav:metadata': 'edit',
  'nav:folders': 'folder',
  'nav:genres': 'tag',
  'action:settings': 'settings',
  'action:play_pause': 'play',
  'action:next': 'nextLine',
  'action:prev': 'prevLine',
  'action:like': 'heart',
  'action:loop': 'repeat',
  'action:mute': 'volume',
  'action:fullscreen': 'expand',
  'action:scan': 'refresh',
  'action:welcome': 'info',
}

function ShortcutPill(props: { k: string; label: string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
      <Text
        style={{
          fontSize: 10,
          lineHeight: 10,
          fontWeight: '500',
          color: faint(),
          paddingHorizontal: 4,
          paddingVertical: 2,
          borderRadius: 3,
          borderWidth: 1,
          borderColor: border(),
        }}
      >
        {props.k}
      </Text>
      <Text style={{ fontSize: 11, lineHeight: 11, color: faint() }}>{props.label}</Text>
    </View>
  )
}

function IconTile(props: { glyph: IconName }) {
  return (
    <View
      style={{
        width: 28,
        height: 28,
        borderRadius: 6,
        backgroundColor: alpha(primary(), 0.08),
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
      }}
    >
      <Icon name={props.glyph} size={14} color={primary()} />
    </View>
  )
}

/** Item row: track (icon + title / artist · album + duration) or page / action / artist (icon + label + shortcut or badge). */
function ItemView(props: { entry: CommandEntry }) {
  const e = props.entry
  if (e.id.startsWith('track:')) {
    const [artist = '', album = '', , dur = ''] = e.keywords
    const sub = artist !== '' && album !== '' ? `${artist} · ${album}` : artist || album
    return (
      <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <IconTile glyph="note" />
        <View style={{ flex: 1, minWidth: 0, gap: STACK_GAP }}>
          <Text
            style={{
              numberOfLines: 1,
              fontSize: 13,
              lineHeight: 13,
              fontWeight: '500',
              color: fg(),
            }}
          >
            {e.label}
          </Text>
          <If when={sub !== ''}>
            <Text style={{ numberOfLines: 1, fontSize: 11, lineHeight: 11, color: mutedFg() }}>
              {sub}
            </Text>
          </If>
        </View>
        <If when={dur !== ''}>
          <Text style={{ fontSize: 11, lineHeight: 11, color: faint(), flexShrink: 0 }}>{dur}</Text>
        </If>
      </View>
    )
  }
  const glyph: IconName = GLYPHS[e.id] ?? (e.id.startsWith('artist:') ? 'mic' : 'search')
  const badge = e.id.startsWith('nav:')
    ? t('palette.groupPage')
    : e.id.startsWith('artist:')
      ? t('palette.groupArtist')
      : t('palette.groupAction')
  return (
    <View
      style={{
        flex: 1,
        minWidth: 0,
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
      }}
    >
      <IconTile glyph={glyph} />
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          numberOfLines: 1,
          fontSize: 13,
          lineHeight: 13,
          fontWeight: '500',
          color: sidebarFg(),
        }}
      >
        {e.label}
      </Text>
      <View style={{ flexShrink: 0 }}>
        <If
          when={e.shortcutLabel}
          else={
            <Text
              style={{
                fontSize: 10,
                lineHeight: 10,
                color: mutedFg(),
                paddingHorizontal: 5,
                paddingVertical: 2,
                borderRadius: 4,
                backgroundColor: alpha(primary(), 0.08),
              }}
            >
              {badge}
            </Text>
          }
        >
          <Text
            style={{
              fontSize: 10,
              lineHeight: 10,
              fontWeight: '500',
              color: faint(),
              paddingHorizontal: 5,
              paddingVertical: 2,
              borderRadius: 4,
              borderWidth: 1,
              borderColor: border(),
            }}
          >
            {e.shortcutLabel}
          </Text>
        </If>
      </View>
    </View>
  )
}

/** Command palette dialog (dismisses on Esc or backdrop press). */
export function CommandPalette() {
  const app = useApp()
  const { setSearchOpen, openWelcome, openArtist } = useWindowUi()
  const { keybinds, runKeybind } = useShortcuts()
  const { shownPlaying, playList } = app.player
  const query = signal('')
  const close = () => setSearchOpen(false)
  const hits = computed(() => Browse.search(query(), 60))
  const items = computed((): Array<CommandItem> => {
    const q = query().trim().toLowerCase()
    const keys = keybinds()
    const list: Array<CommandItem> = []
    const pageGroup = t('palette.groupPage')
    const actionGroup = t('palette.groupAction')
    const artistGroup = t('palette.groupArtist')
    const trackGroup = t('palette.groupTrack')
    for (const [id, labelKey, kws, action] of NAV) {
      const label =
        labelKey === 'nav.genres'
          ? `${t('nav.tags')} / ${t('keybinds.actions.nav_genres').replace(/^.*[:：]\s*/, '')}`
          : t(labelKey)
      if (!matches(q, label, kws)) {
        continue
      }
      const key = keys.get(action) ?? ''
      list.push({ id, label, group: pageGroup, keywords: kws, shortcut: key !== '' ? key : null })
    }
    const playing = shownPlaying()
    for (const [id, fixedKey, kws, action] of ACTIONS) {
      const label = fixedKey
        ? t(fixedKey)
        : playing
          ? t('palette.pausePlayback')
          : t('palette.startPlayback')
      if (!matches(q, label, kws)) {
        continue
      }
      const key = action ? (keys.get(action) ?? '') : ''
      list.push({ id, label, group: actionGroup, keywords: kws, shortcut: key !== '' ? key : null })
    }
    for (const name of Browse.searchArtists(query(), 5)) {
      list.push({ id: `artist:${name}`, label: name, group: artistGroup })
    }
    for (const tHit of hits()) {
      list.push({
        id: `track:${tHit.id}`,
        label: tHit.title,
        group: trackGroup,
        keywords: [tHit.artist, tHit.album, tHit.fileName, formatTime(tHit.duration)],
      })
    }
    return list
  })
  const select = (id: string) => {
    if (id.startsWith('nav:')) {
      const nav = NAV.find(([k]) => k === id)
      if (nav) {
        runKeybind(nav[3])
      }
    } else if (id.startsWith('action:')) {
      const act = ACTIONS.find(([k]) => k === id)
      if (id === 'action:scan') {
        scan()
      } else if (id === 'action:welcome') {
        openWelcome()
      } else if (id === 'action:fullscreen') {
        runKeybind('full_screen')
      } else if (act?.[3]) {
        runKeybind(act[3])
      }
    } else if (id.startsWith('artist:')) {
      openArtist(id.slice('artist:'.length))
    } else if (id.startsWith('track:')) {
      const tid = Number(id.slice('track:'.length))
      const ids = untracked(hits).map((h) => h.id)
      const pos = ids.indexOf(tid)
      if (pos >= 0) {
        playList(ids, pos)
      }
    }
    close()
  }
  const win = () => windowSize()
  const motion = createDialogMotion()
  const requestClose = () => motion.close(close)
  return (
    <Dialog animation="fade" style={{ flex: 1 }} onCancel={requestClose}>
      <View
        onPress={requestClose}
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          alignItems: 'center',
          paddingTop: 80,
        }}
      >
        <View
          style={[
            {
              position: 'absolute',
              top: 0,
              right: 0,
              bottom: 0,
              left: 0,
              backgroundColor: blackA(0.5),
              pointerEvents: 'none',
            },
            motion.backdropStyle,
          ]}
        />
        <View
          class="shadow-lg transition-colors duration-300"
          onPress={() => {}}
          style={[
            {
              width: 580,
              maxWidth: Math.max(240, win().width - 32),
              maxHeight: Math.max(240, win().height - 120),
              borderRadius: 12,
              borderWidth: 1,
              borderColor: border(),
              backgroundColor: bg(),
              overflow: 'hidden',
            },
            motion.panelStyle,
          ]}
        >
          <Command
            autoFocus
            placeholder={t('palette.placeholder')}
            accessibilityLabel={t('palette.label')}
            searchPrefix={
              <View style={{ flexShrink: 0, marginLeft: 14, marginRight: 2 }}>
                <Icon name="search" size={15} color={faint()} />
              </View>
            }
            searchBarStyle={{
              height: 46,
              flexDirection: 'row',
              alignItems: 'center',
              borderBottomWidth: 1,
              borderBottomColor: border(),
            }}
            searchStyle={{
              flex: 1,
              minWidth: 0,
              height: 44,
              paddingHorizontal: 8,
              fontSize: 14,
              color: fg(),
            }}
            listStyle={{ maxHeight: 360, padding: 6 }}
            itemClass="hover:bg-app-primary/8 focus:bg-app-primary/12 rounded-lg"
            itemStyle={{
              paddingHorizontal: 8,
              paddingVertical: 6,
              borderRadius: 8,
              cursor: 'pointer',
            }}
            groupStyle={{
              paddingHorizontal: 10,
              paddingTop: 10,
              paddingBottom: 4,
              fontSize: 11,
              lineHeight: 11,
              color: faint(),
              fontWeight: '600',
            }}
            separatorStyle={{ height: 1, marginVertical: 4, backgroundColor: border() }}
            filterable={false}
            items={items()}
            onQueryChange={(e) => query.set(e.query)}
            onSelect={(e) => select(e.id)}
            onCancel={close}
            renderItem={(e) => <ItemView entry={e} />}
            empty={
              <View
                style={{
                  paddingVertical: 36,
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 8,
                }}
              >
                <Icon name="search" size={22} color={faint()} />
                <Text style={{ fontSize: 13, lineHeight: 13, fontWeight: '500', color: mutedFg() }}>
                  {t('palette.empty')}
                </Text>
                <Text style={{ fontSize: 11, lineHeight: 11, color: faint() }}>
                  {t('palette.placeholder')}
                </Text>
              </View>
            }
            footer={
              <View
                style={{
                  height: 34,
                  paddingHorizontal: 14,
                  borderTopWidth: 1,
                  borderTopColor: border(),
                  backgroundColor: sidebar(),
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <ShortcutPill k="↑↓" label={t('palette.nav')} />
                  <ShortcutPill k="↵" label={t('palette.select')} />
                  <ShortcutPill k="Esc" label={t('common.close')} />
                </View>
                <If when={items().length > 0} else={<View />}>
                  <Text style={{ fontSize: 11, lineHeight: 11, color: faint() }}>
                    {t('palette.resultsCount', { count: items().length })}
                  </Text>
                </If>
              </View>
            }
          />
        </View>
      </View>
    </Dialog>
  )
}
