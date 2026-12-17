import { linkedSignal, computed, untracked, View, Text, List } from 'nsh'
// Folders page (formerly ui-view-folders): sidebar shows a collapsible directory tree of library roots
// (ancestors of selection stay expanded); right side shows all tracks under the selected folder (including subfolders).
// Supports dropping external folders/audio files to add to library, dragging rows onto tree rows to move, and tree context menus.
import { t } from 'nsh/i18n'
import { Folders, Browse, Library } from 'zeo-core'

import { PageHeader, EmptyState } from '../../components/layout/Page'
import { ROW } from '../../components/tracks/columns'
import type { Columns } from '../../components/tracks/columns'
import { NoLibrary } from '../../components/tracks/NoLibrary'
import { TrackColumns } from '../../components/tracks/TrackColumns'
import { TrackMenu } from '../../components/tracks/TrackMenu'
import { trackRow, TrackRowView } from '../../components/tracks/TrackRow'
import { IconButton, PillButton, OutlineButton, TextButton } from '../../components/ui/Button'
import { TabList, TabTrigger } from '../../components/ui/Tabs'
import { useFolderDrag } from '../../features/folders/drag'
import { MUTED_14 } from '../../features/folders/FolderTree'
import { useFolders } from '../../features/folders/model'
import { useFileDropProps } from '../../features/folders/useFileDrop'
import { ConditionEditor } from '../../features/playlists/Editor'
import { useApp } from '../../hooks/useApp'
import { formatBytes } from '../../lib/format'
import { defaultCondition, isComplete } from '../../lib/playlists'
import type { Condition } from '../../lib/playlists'
import { scan } from '../../stores/library'
import { mutedFg, PAGE_X, border, primary, BAR_SPACE } from '../../styles/theme'

/** Folders view: file-oriented, includes format and size columns. */
const FOLDER_COLS: Columns = {
  number: false,
  index: false,
  cover: true,
  albumArtist: false,
  album: true,
  size: true,
  quality: false,
  format: true,
}

// --- Folders Page ---------------------------------------------------------------
export function FoldersPage() {
  const fileDropProps = useFileDropProps()
  const app = useApp()
  const { here, folderSort, folderMessage, picking, pickFolderIntoLibrary, folderOp } = useFolders()
  const { hasRoots } = app.settings
  const { progress } = app.library
  const { playList } = app.player
  const { dragHandlers } = useFolderDrag()
  const herePath = computed(() => here().path)
  // Reset filter conditions, collapse filter panel, and clear selection when switching to a different folder.
  const filterConditions = linkedSignal<Array<Condition>>(() => {
    herePath()
    return [defaultCondition()]
  })
  const matchAll = linkedSignal(() => {
    herePath()
    return true
  })
  const filterOpen = linkedSignal(() => {
    herePath()
    return false
  })
  const rawSelected = linkedSignal<Set<string>>(() => {
    herePath()
    return new Set()
  })
  const rawAnchor = linkedSignal<string | null>(() => {
    herePath()
    return null
  })

  const files = computed(() => here().ids)
  const hasActive = () => filterOpen() && filterConditions().some(isComplete)
  const filtered = computed(() =>
    filterOpen()
      ? Folders.filter(files(), JSON.stringify(filterConditions()), matchAll())
      : files(),
  )
  // Column sort: follows display order (selection range and playback use display order).
  const shown = computed(() => {
    const s = folderSort()
    return s ? Browse.sortIds(filtered(), s.key, s.desc) : filtered()
  })
  const shownPaths = computed(() => Library.pathsOf(shown()))

  const visibleSet = computed(() => new Set(shownPaths()))
  // Prune hidden tracks from selection and anchor when filter changes.
  const selectedPaths = computed(() => {
    const sel = rawSelected()
    if (sel.size === 0) {
      return sel
    }
    const visible = visibleSet()
    return [...sel].every((p) => visible.has(p))
      ? sel
      : new Set([...sel].filter((p) => visible.has(p)))
  })
  const anchorPath = computed(() => {
    const a = rawAnchor()
    return a !== null && a !== undefined && visibleSet().has(a) ? a : null
  })

  const subtitle = () => {
    const note = folderMessage()
    if (note !== '') {
      return note
    }
    const sel = selectedPaths().size
    const total = files().length
    const count = shown().length
    if (sel > 0) {
      return hasActive()
        ? t('folders.selFiltered', { sel, count, total })
        : t('folders.selTotal', { sel, total })
    }
    if (hasActive()) {
      return t('folders.filteredTotal', { count, total })
    }
    const p = here()
    const parts: Array<string> = []
    const title = p.path === null || p.path === undefined ? t('folders.rootTitle') : p.title
    if (p.trail !== '' && p.trail !== title) {
      parts.push(p.trail)
    }
    if (p.folders > 0) {
      parts.push(t('folders.foldersCount', { count: p.folders }))
    }
    parts.push(t('folders.tracksCount', { count: p.tracks }), formatBytes(p.bytes))
    return parts.join(' · ')
  }

  const onRowPress = (path: string, m: { control: boolean; platform: boolean; shift: boolean }) => {
    // Support both Cmd on macOS and Ctrl on other platforms.
    const toggle = m.platform || m.control
    if (m.shift) {
      const list = untracked(shownPaths)
      const cur = list.indexOf(path)
      const a = untracked(anchorPath)
      const ai = a !== null && a !== undefined ? list.indexOf(a) : -1
      if (cur >= 0 && ai >= 0) {
        const range = list.slice(Math.min(cur, ai), Math.max(cur, ai) + 1)
        const curSet = untracked(selectedPaths)
        rawSelected.set(toggle ? new Set([...curSet, ...range]) : new Set(range))
      } else {
        rawSelected.set(new Set([path]))
        rawAnchor.set(path)
      }
    } else if (toggle) {
      const next = new Set(untracked(selectedPaths))
      if (!next.delete(path)) {
        next.add(path)
      }
      rawSelected.set(next)
      rawAnchor.set(path)
    } else {
      rawSelected.set(new Set([path]))
      rawAnchor.set(path)
    }
  }

  /** Selected paths in display order. */
  const selectedInOrder = () => {
    const set = selectedPaths()
    return untracked(shownPaths).filter((p) => set.has(p))
  }

  return (
    <View style={{ flex: 1 }} {...fileDropProps}>
      <If when={hasRoots()} else={<NoLibrary />}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <PageHeader
            title={here().title}
            subtitle={subtitle()}
            actions={
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <IconButton
                  name="refresh"
                  size={16}
                  label={t('settings.library.scanUpdate')}
                  tint={mutedFg()}
                  disabled={progress().scanning}
                  onPress={scan}
                />
                <IconButton
                  name="plus"
                  size={16}
                  label={t('folders.addFolder')}
                  tint={mutedFg()}
                  disabled={picking()}
                  onPress={pickFolderIntoLibrary}
                />
                <If when={here().ids.length > 0}>
                  <PillButton
                    glyph="play"
                    label={t('common.playAll')}
                    onPress={() => {
                      const cur = untracked(shown)
                      playList(cur.length > 0 ? cur : untracked(here).ids, 0)
                    }}
                  />
                </If>
                <If when={here().ids.length > 0}>
                  <If
                    when={filterOpen()}
                    else={
                      <OutlineButton
                        glyph="search"
                        label={t('folders.filter')}
                        onPress={() => filterOpen.set(true)}
                      />
                    }
                  >
                    <OutlineButton
                      glyph="close"
                      label={t('folders.clearFilter')}
                      onPress={() => {
                        filterConditions.set([defaultCondition()])
                        matchAll.set(true)
                        filterOpen.set(false)
                      }}
                    />
                  </If>
                </If>
              </View>
            }
          />
          <If when={filterOpen()}>
            <View
              style={{
                paddingHorizontal: PAGE_X,
                paddingVertical: 12,
                gap: 12,
                borderBottomWidth: 1,
                borderBottomColor: border(),
              }}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                <Text style={{ ...MUTED_14, color: mutedFg() }}>{t('folders.matchPrefix')}</Text>
                <TabList>
                  <TabTrigger
                    on={matchAll()}
                    label={t('folders.matchAll')}
                    press={() => matchAll.set(true)}
                  />
                  <TabTrigger
                    on={!matchAll()}
                    label={t('folders.matchAny')}
                    press={() => matchAll.set(false)}
                  />
                </TabList>
                <Text style={{ ...MUTED_14, color: mutedFg() }}>{t('folders.matchSuffix')}</Text>
                <TextButton
                  variant="ghost"
                  size="sm"
                  glyph="plus"
                  label={t('folders.addCondition')}
                  onPress={() => filterConditions.update((cs) => [...cs, defaultCondition()])}
                />
                <View style={{ flex: 1 }} />
                <Text
                  class="tabular-nums transition-colors duration-300"
                  style={{ ...MUTED_14, fontWeight: '500', color: primary() }}
                >
                  {t('folders.matchedCount', { count: shown().length })}
                </Text>
              </View>
              <View style={{ gap: 8 }}>
                <Each of={Array.from({ length: filterConditions().length }, (_, i) => i)}>
                  {(i) => (
                    <ConditionEditor
                      get={() => filterConditions()[i()] ?? defaultCondition()}
                      change={(f) =>
                        filterConditions.update((cs) =>
                          cs.map((c, j) => (j === untracked(i) ? f(c) : c)),
                        )
                      }
                      remove={() =>
                        filterConditions.update((cs) =>
                          cs.length > 1
                            ? cs.filter((_, j) => j !== untracked(i))
                            : [defaultCondition()],
                        )
                      }
                    />
                  )}
                </Each>
              </View>
            </View>
          </If>
          <TrackColumns cols={FOLDER_COLS} sort={folderSort} />
          <List
            each={shown()}
            keyExtractor={String}
            estimatedItemSize={ROW}
            contentStyle={{ paddingBottom: BAR_SPACE, paddingHorizontal: 20 }}
            style={{ flex: 1 }}
            empty={
              hasActive() ? (
                <EmptyState
                  icon="search"
                  title={t('folders.noMatchTitle')}
                  body={t('folders.noMatchBody')}
                />
              ) : (
                <EmptyState
                  icon="folder"
                  title={t('folders.emptyFolderTitle')}
                  body={t('folders.emptyFolderBody')}
                />
              )
            }
          >
            {(id, index) => {
              const track = trackRow(id)
              const path = () => track()?.path ?? null
              const isSelected = () => {
                const p = path()
                return p !== null && p !== undefined && selectedPaths().has(p)
              }
              const play = () => playList(untracked(shown), untracked(index))
              const playAction = () => {
                // Context menu "Play": if multiple tracks are selected including this row, play the selection as the queue.
                const p = untracked(path)
                const sel = selectedInOrder()
                if (p !== null && p !== undefined && sel.includes(p) && sel.length > 1) {
                  playList(Library.idsOf(sel), Math.max(0, sel.indexOf(p)))
                } else {
                  play()
                }
              }
              return (
                <TrackMenu
                  path={path}
                  play={playAction}
                  rename={(p) => folderOp.set({ kind: 'rename', path: p, dir: false })}
                  selectedPaths={selectedInOrder}
                >
                  <TrackRowView
                    track={track}
                    number={() => String(index() + 1)}
                    cols={FOLDER_COLS}
                    selected={isSelected}
                    onRowPress={(e) => {
                      const p = untracked(path)
                      if (p !== null && p !== undefined) {
                        onRowPress(p, e.modifiers)
                      }
                    }}
                    onPlay={play}
                    extra={{
                      ...dragHandlers(() => {
                        const row = untracked(track)
                        if (!row) {
                          return null
                        }
                        const sel = selectedInOrder()
                        if (!sel.includes(row.path) || !(sel.length > 1)) {
                          rawSelected.set(new Set([row.path]))
                          rawAnchor.set(row.path)
                          return { sources: [row.path], dir: false, name: row.title }
                        }
                        return {
                          sources: sel,
                          dir: false,
                          name: t('folders.dragMany', { title: row.title, count: sel.length }),
                        }
                      }),
                      onContextMenu: () => {
                        const p = untracked(path)
                        if (p !== null && p !== undefined && !untracked(selectedPaths).has(p)) {
                          rawSelected.set(new Set([p]))
                          rawAnchor.set(p)
                        }
                      },
                    }}
                  />
                </TrackMenu>
              )
            }}
          </List>
        </View>
      </If>
    </View>
  )
}
