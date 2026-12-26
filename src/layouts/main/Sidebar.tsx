import { View, platform, Text, untracked } from 'nsh'
// Sidebar: search box, library navigation, playlists/tags/folders section, settings entry
// (formerly ui-frame's sidebar.rs). Fixed width `SIDEBAR`; clicking search opens the command palette.
import { t } from 'nsh/i18n'

import { SelectWithTrigger } from '../../components/forms/Select'
import type { SelectOption } from '../../components/forms/Select'
import { Icon } from '../../components/icons/Icon'
import type { IconName } from '../../components/icons/Icon'
import { NavRow } from '../../components/layout/NavRow'
import { AddFolderButton, TreeSidebarList } from '../../features/folders/FolderTree'
import { AddPlaylistButton, PlaylistsSidebarList } from '../../features/playlists/PlaylistSidebar'
import { TagsSidebarList } from '../../features/tags/TagsSidebar'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import type { Page } from '../../hooks/useWindowUi'
import { scan } from '../../stores/library'
import type { SidebarSection } from '../../stores/settings'
import {
  SIDEBAR,
  sidebar,
  sidebarBorder,
  sidebarFg,
  blackA,
  topInset,
  border,
  bg,
  alpha,
  primary,
  faint,
} from '../../styles/theme'

const LIBRARY: Array<
  [Page, 'nav.home' | 'nav.library' | 'nav.artists' | 'nav.albums' | 'nav.metadata', IconName]
> = [
  ['home', 'nav.home', 'home'],
  ['library', 'nav.library', 'note'],
  ['artists', 'nav.artists', 'mic'],
  ['albums', 'nav.albums', 'disc'],
  ['metadata', 'nav.metadata', 'edit'],
]

/** Search box height. */
const SEARCH_H = 28

const sectionLabel = (s: SidebarSection) =>
  s === 'playlists' ? t('nav.playlists') : s === 'tags' ? t('nav.tags') : t('nav.folders')

function useSidebarHint() {
  const { backdropActive } = useApp().appearance
  return () => (platform.os === 'windows' && backdropActive() ? alpha(sidebarFg(), 0.68) : faint())
}

export function Sidebar() {
  const { backdropActive, backdropTint, effectiveBackdrop, macBackdrop } = useApp().appearance
  const windows = platform.os === 'windows'
  return (
    <View
      class="transition-colors duration-300"
      macos={macBackdrop().sidebar ? { backdrop: macBackdrop().sidebar } : undefined}
      style={{
        width: SIDEBAR,
        flexShrink: 0,
        overflow: 'hidden',
        backgroundColor: backdropActive() ? alpha(sidebar(), backdropTint().sidebar) : sidebar(),
        borderRightWidth: 1,
        borderRightColor:
          windows && effectiveBackdrop() === 'acrylic' ? 'transparent' : sidebarBorder(),
      }}
    >
      {/* Reserve space for title bar (sidebar background extends to top edge behind traffic lights). */}
      <View style={{ height: topInset(), flexShrink: 0 }} />
      <Body />
    </View>
  )
}

function Body() {
  const { phase } = useApp().update
  const hasUpdate = () => phase() === 'ready' || phase() === 'available' || phase() === 'error'
  const { backdropActive, effectiveBackdrop } = useApp().appearance
  const acrylic = () => platform.os === 'windows' && effectiveBackdrop() === 'acrylic'
  const hint = useSidebarHint()
  const mica = () =>
    platform.os === 'windows' &&
    (effectiveBackdrop() === 'mica' || effectiveBackdrop() === 'mica_alt')
  const searchHint = () => (mica() ? blackA(0.62) : hint())
  const { setSearchOpen, nav, navigate, settingsOpen, setSettingsOpen, openSettings } =
    useWindowUi()
  const shortcutHint = platform.os === 'macos' ? '⌘K' : 'Ctrl K'
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      {/* Search area: input-styled button with placeholder and shortcut hint; opens command palette on click. */}
      <View style={{ paddingHorizontal: 10, height: SEARCH_H, overflow: 'hidden' }}>
        <View
          role="button"
          accessibilityLabel={t('nav.search')}
          onPress={() => setSearchOpen(true)}
          style={{
            width: '100%',
            height: SEARCH_H,
            flexDirection: 'row',
            alignItems: 'center',
            borderRadius: SEARCH_H / 2,
            cursor: 'pointer',
            borderWidth: 1,
            borderColor: acrylic() ? 'transparent' : border(),
            backgroundColor: mica() ? '#ffffff' : backdropActive() ? alpha(bg(), 0.6) : bg(),
          }}
          hoverStyle={{
            backgroundColor: mica() ? '#ffffff' : alpha(primary(), 0.06),
            borderColor: alpha(primary(), 0.3),
          }}
          activeStyle={{ opacity: 0.7 }}
        >
          <View
            style={{ width: 28, height: '100%', alignItems: 'center', justifyContent: 'center' }}
          >
            <Icon name="search" size={14} color={searchHint()} />
          </View>
          <View
            style={{
              flex: 1,
              minWidth: 0,
              height: '100%',
              flexDirection: 'row',
              alignItems: 'center',
              paddingRight: 8,
              gap: 6,
              overflow: 'hidden',
            }}
          >
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                numberOfLines: 1,
                fontSize: 13,
                lineHeight: 13,
                color: searchHint(),
              }}
            >
              {t('nav.searchPlaceholder')}
            </Text>
            <Text
              style={{
                flexShrink: 0,
                fontSize: 10,
                lineHeight: 10,
                fontWeight: '500',
                color: searchHint(),
              }}
            >
              {shortcutHint}
            </Text>
          </View>
        </View>
      </View>
      <View style={{ paddingHorizontal: 10, gap: 2 }}>
        <View style={{ height: 33 }}>
          <Text
            style={{
              fontSize: 11,
              lineHeight: 11,
              fontWeight: '600',
              letterSpacing: 0.6,
              color: hint(),
              paddingHorizontal: 10,
              paddingTop: 16,
              paddingBottom: 6,
            }}
          >
            {t('nav.libraryGroup')}
          </Text>
        </View>
        <Each of={LIBRARY}>
          {(item) => (
            <NavRow
              glyph={item()[2]}
              label={t(item()[1])}
              selected={nav().page === item()[0]}
              onPress={() => {
                setSearchOpen(false)
                navigate(item()[0])
              }}
            />
          )}
        </Each>
      </View>
      <LowerSection />
      {/* Bottom settings entry: separated from the list above by a divider and extra top padding. */}
      <View
        style={{
          paddingHorizontal: 10,
          paddingTop: 12,
          paddingBottom: 12,
          borderTopWidth: 1,
          borderTopColor: acrylic() ? 'transparent' : sidebarBorder(),
        }}
      >
        <NavRow
          glyph="settings"
          label={t('nav.settings')}
          labelLineHeight={18}
          selected={settingsOpen()}
          onPress={() => (hasUpdate() ? openSettings('about') : setSettingsOpen(true))}
        />
        <If when={hasUpdate()}>
          <View
            style={{
              position: 'absolute',
              right: 23,
              top: 25,
              width: 8,
              height: 8,
              borderRadius: 4,
              backgroundColor: primary(),
              pointerEvents: 'none',
            }}
          />
        </If>
      </View>
    </View>
  )
}

function RescanButton() {
  const hint = useSidebarHint()
  const { progress } = useApp().library
  const scanning = () => progress().scanning
  return (
    <View
      role="button"
      accessibilityLabel={t('settings.library.scanUpdate')}
      tooltip={t('settings.library.scanUpdate')}
      desktop={{ windowDrag: false }}
      onPress={() => {
        if (!scanning()) {
          scan()
        }
      }}
      style={{
        width: 22,
        height: 22,
        borderRadius: 6,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: scanning() ? 0.4 : 1,
      }}
      hoverStyle={scanning() ? undefined : { backgroundColor: alpha(primary(), 0.08) }}
      activeStyle={scanning() ? undefined : { opacity: 0.6 }}
    >
      <Icon name="refresh" size={14} color={hint()} />
    </View>
  )
}

function LowerSection() {
  const hint = useSidebarHint()
  const app = useApp()
  const { nav, setSidebarSection, navigate, sidebarSection } = useWindowUi()
  const { playlists } = app.playlists

  const options = (): Array<SelectOption> => [
    {
      label: t('nav.playlists'),
      pick: () => {
        setSidebarSection('playlists')
        const page = untracked(nav).page
        if (page === 'folders' || page === 'genres') {
          const first = untracked(playlists)[0]
          if (first) {
            navigate('playlist', first.id)
          }
        }
      },
    },
    {
      label: t('nav.tags'),
      pick: () => {
        setSidebarSection('tags')
        navigate('genres')
      },
    },
    {
      label: t('nav.folders'),
      pick: () => {
        setSidebarSection('folders')
        navigate('folders')
      },
    },
  ]

  const trigger = (
    <View
      role="button"
      accessibilityLabel={t('nav.switchView')}
      style={{
        width: 116,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingHorizontal: 10,
        paddingTop: 16,
        paddingBottom: 6,
        cursor: 'pointer',
      }}
    >
      <Text
        style={{
          fontSize: 11,
          lineHeight: 11,
          fontWeight: '600',
          letterSpacing: 0.6,
          color: hint(),
        }}
      >
        {sectionLabel(sidebarSection())}
      </Text>
      <Icon name="chevronDown" size={10} color={hint()} />
    </View>
  )

  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      {/* Subheader row: view switcher on the left, section quick actions (new playlist / rescan + add folder) on the right. */}
      <View
        style={{ height: 33, flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10 }}
      >
        <View style={{ flex: 1 }}>
          <SelectWithTrigger
            current={sectionLabel(sidebarSection())}
            label={t('nav.switchView')}
            options={options()}
            width={116}
            trigger={trigger}
          />
        </View>
        <View style={{ paddingTop: 10 }}>
          <If when={sidebarSection() === 'playlists'}>
            <AddPlaylistButton />
          </If>
          <If when={sidebarSection() === 'folders'}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <RescanButton />
              <AddFolderButton />
            </View>
          </If>
        </View>
      </View>
      <If when={sidebarSection() === 'tags'}>
        <TagsSidebarList />
      </If>
      <If when={sidebarSection() === 'playlists'}>
        <PlaylistsSidebarList />
      </If>
      <If when={sidebarSection() === 'folders'}>
        <TreeSidebarList />
      </If>
    </View>
  )
}
