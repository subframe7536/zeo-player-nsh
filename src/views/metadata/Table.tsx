// "Metadata" table (formerly columns.rs / table/ in ui-view-metadata): column config for
// nsh/base `DataTable` (fixed filename + 23 tag columns), visible-window cell text,
// row selection interactions, header sorting, and app-side column width dragging
// (`resizableColumns` is disabled; see upstream.md).
import { computed, Scroll, signal, Text, untracked, View } from 'nsh'
import { DataTable, Popover } from 'nsh/base'
import type { DataTableAlign, DataTableColumn, DataTablePress } from 'nsh/base'
import { t } from 'nsh/i18n'
import { MetaTable } from 'zeo-native'

import { libraryVersion, metaAnchor, metaColWidths, metaSelected, metaSort } from '../../store'
import { RADIUS_MD, TextButton } from '../../ui/components/Button'
import { Checkbox } from '../../ui/components/Checkbox'
import { Icon } from '../../ui/icons/Icon'
import {
  border,
  card,
  fg,
  hover,
  input,
  mutedFg,
  PAGE_X,
  popover,
  primary,
  SIDEBAR,
} from '../../ui/theme'

/** Tag columns: key, title, width (pt), alignment. */
export const COLUMNS: Array<[string, string, number, DataTableAlign]> = [
  ['file_name', 'meta.fields.file_name', 200, 'start'],
  ['title', 'meta.fields.title', 180, 'start'],
  ['artist', 'meta.fields.artist', 150, 'start'],
  ['album', 'meta.fields.album', 160, 'start'],
  ['album_artist', 'meta.fields.album_artist', 140, 'start'],
  ['genre', 'meta.fields.genre', 120, 'start'],
  ['year', 'meta.fields.year', 75, 'end'],
  ['track_number', 'meta.fields.track_number', 70, 'end'],
  ['track_total', 'meta.fields.track_total', 70, 'end'],
  ['disc_number', 'meta.fields.disc_number', 65, 'end'],
  ['discs_total', 'meta.fields.discs_total', 65, 'end'],
  ['composer', 'meta.fields.composer', 130, 'start'],
  ['conductor', 'meta.fields.conductor', 120, 'start'],
  ['lyricist', 'meta.fields.lyricist', 120, 'start'],
  ['publisher', 'meta.fields.publisher', 130, 'start'],
  ['comment', 'meta.fields.comment', 150, 'start'],
  ['lyrics', 'meta.fields.lyrics', 160, 'start'],
  ['copyright', 'meta.fields.copyright', 140, 'start'],
  ['rating', 'meta.fields.rating', 85, 'center'],
  ['pictures', 'meta.fields.pictures', 80, 'center'],
  ['track_replay_gain', 'meta.fields.track_replay_gain', 85, 'end'],
  ['track_replay_peak', 'meta.fields.track_replay_peak', 80, 'end'],
  ['album_replay_gain', 'meta.fields.album_replay_gain', 85, 'end'],
  ['album_replay_peak', 'meta.fields.album_replay_peak', 80, 'end'],
]

export const COLUMN_GROUPS: Array<[string, Array<string>]> = [
  [
    'meta.table.groupBasic',
    [
      'file_name',
      'title',
      'artist',
      'album',
      'album_artist',
      'genre',
      'year',
      'track_number',
      'track_total',
      'disc_number',
      'discs_total',
    ],
  ],
  ['meta.table.groupCredits', ['composer', 'conductor', 'lyricist', 'publisher', 'copyright']],
  ['meta.table.groupCoverLyrics', ['rating', 'pictures', 'lyrics', 'comment']],
  [
    'ReplayGain',
    ['track_replay_gain', 'track_replay_peak', 'album_replay_gain', 'album_replay_peak'],
  ],
]

/** Default columns: "Basic Info" and "Cover & Lyrics" (15 columns total). */
export function defaultColumns(): Array<string> {
  return COLUMN_GROUPS.filter(
    ([g]) => g === 'meta.table.groupBasic' || g === 'meta.table.groupCoverLyrics',
  ).flatMap(([, keys]) => keys)
}

const COL_BY_KEY = new Map(COLUMNS.map((c) => [c[0], c]))
const titleOf = (key: string) => {
  const k = COL_BY_KEY.get(key)?.[1]
  return k ? t(k as Parameters<typeof t>[0]) : key
}
const widthOf = (key: string) => COL_BY_KEY.get(key)?.[2] ?? 120
const alignOf = (key: string): DataTableAlign => COL_BY_KEY.get(key)?.[3] ?? 'start'

/** Table row click selection: Shift selects a contiguous range (replacing); Cmd/Ctrl toggles;
 * clicking the sole selected row without modifiers clears selection; otherwise selects only that row. */
export function applyRowPress(
  list: Array<string>,
  row: number,
  shift: boolean,
  toggle: boolean,
): void {
  const path = list[row]
  if (path === null || path === undefined) {
    return
  }
  const selected = new Set(untracked(metaSelected))
  let anchor = untracked(metaAnchor)
  if (shift) {
    const from = anchor !== null && anchor !== undefined ? list.indexOf(anchor) : -1
    const start = from >= 0 ? from : row
    const [lo, hi] = [Math.min(start, row), Math.max(start, row)]
    metaSelected.set(new Set(list.slice(lo, hi + 1)))
    return
  }
  if (toggle) {
    if (!selected.delete(path)) {
      selected.add(path)
    }
    anchor = path
  } else if (selected.size === 1 && selected.has(path)) {
    selected.clear()
    anchor = null
  } else {
    selected.clear()
    selected.add(path)
    anchor = path
  }
  metaSelected.set(selected)
  metaAnchor.set(anchor)
}

export interface TableProps {
  /** Paths in current display order. */
  paths: () => Array<string>
  /** IDs aligned with `paths`. */
  ids: () => Array<number>
  /** Visible columns (in `COLUMNS` order). */
  visible: () => Array<string>
}

/** Tag table: selection highlight is driven by `metaSelected`; the table's own `selection` is always empty. */
export function MetaDataTable(props: TableProps) {
  const visibleWindow = signal<[number, number]>([0, 120])
  const guideX = signal<number | null>(null)
  const keys = computed(() => {
    const visible = new Set(props.visible())
    return COLUMNS.map(([k]) => k).filter((k) => visible.has(k))
  })
  const columns = computed((): Array<DataTableColumn> => {
    const widths = metaColWidths()
    return keys().map((key) => ({
      key,
      title: titleOf(key),
      width: widths[key] ?? widthOf(key),
      align: alignOf(key),
      sortable: false,
      resizable: false,
      fixed: key === 'file_name',
      // Fixed filename column: the only vertical divider in the table, marking the pinned boundary on horizontal scroll.
      headerClass: key === 'file_name' ? 'bg-card border-r border-border' : null,
      cellClass: key === 'file_name' ? 'border-r border-border' : null,
    }))
  })
  const range = computed(
    (): readonly [number, number] => {
      const total = props.ids().length
      const [s, e] = visibleWindow()
      const start = Math.min(s, total)
      return [start, Math.max(start, Math.min(e, total))] as const
    },
    { equals: (a, b) => a[0] === b[0] && a[1] === b[1] },
  )
  const data = computed(() => {
    libraryVersion()
    const [start, end] = range()
    const colKeys = keys()
    const rows = MetaTable.cells(props.ids().slice(start, end), colKeys)
    const pic = colKeys.indexOf('pictures')
    if (pic >= 0) {
      for (const row of rows) {
        const v = row[pic]
        if (v === 'file' || v === 'embedded' || v === 'none') {
          row[pic] = t(`meta.pictures.${v}`)
        }
      }
    }
    return rows
  })
  const rowClasses = computed(() => {
    const [start, end] = range()
    const set = metaSelected()
    return props
      .paths()
      .slice(start, end)
      .map((p) => (set.has(p) ? 'bg-primary/10' : 'bg-card'))
  })
  return (
    <View style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}>
      <DataTable
        style={{ flex: 1 }}
        accessibilityLabel={t('meta.table.label')}
        classes={{
          header: 'bg-card border-b border-border',
          headerContent: 'h-full self-stretch',
          headerCell: 'text-muted-foreground font-medium',
          cell: 'px-3',
          row: 'border-b border-border/50',
          rowHover: 'bg-muted/60',
        }}
        columns={columns()}
        rowCount={props.ids().length}
        dataStart={range()[0]}
        data={data()}
        rowHeight={36}
        headerHeight={36}
        fontSize={13}
        stripe={false}
        resizableColumns={false}
        movableColumns={false}
        selectOnModifierPress={false}
        selection={{}}
        rowClasses={rowClasses()}
        sort={metaSort()}
        renderHeaderCell={(cell) => (
          // Derive the current column by index from visible columns (upstream custom header only reruns when the renderer changes).
          <HeadCell column={cell.column} keys={keys} guideX={guideX} />
        )}
        onVisibleRowsChange={(e) => {
          const { start, end } = e.range
          const [s, en] = untracked(visibleWindow)
          if (start < s + 15 || end + 15 > en) {
            visibleWindow.set([Math.max(0, start - 60), end + 60])
          }
        }}
        empty={
          <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
            <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
              {t('meta.table.empty')}
            </Text>
          </View>
        }
        onRowPress={(p: DataTablePress) =>
          applyRowPress(untracked(props.paths), p.row, p.shift, p.platform || p.control)
        }
        onSortChange={(e) => metaSort.set(e.sort)}
      />
      <If when={guideX() !== null && guideX() !== undefined}>
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            left: guideX() ?? 0,
            width: 2,
            backgroundColor: primary(),
            zIndex: 50,
            pointerEvents: 'none',
          }}
        />
      </If>
    </View>
  )
}

/** Header cell: title (click to sort: asc -> desc -> none) + sort arrow + right-edge resize handle. */
function HeadCell(props: {
  column: number
  keys: () => Array<string>
  guideX: { set: (v: number | null) => void }
}) {
  const key = () => props.keys()[props.column] ?? null
  return (
    <Each of={key() !== null && key() !== undefined ? [key()!] : []}>
      {(k) => <HeadCellFor colKey={k()} guideX={props.guideX} />}
    </Each>
  )
}

function HeadCellFor(props: { colKey: string; guideX: { set: (v: number | null) => void } }) {
  const key = props.colKey
  const align = alignOf(key)
  const hovered = signal(false)
  const dragging = signal(false)
  let origin: [number, number, number] | null = null
  let lastTap = 0
  const toggleSort = () => {
    const s = untracked(metaSort)
    if (s && s.key === key) {
      metaSort.set(s.direction === 'ascending' ? { key, direction: 'descending' } : null)
    } else {
      metaSort.set({ key, direction: 'ascending' })
    }
  }
  const arrow = () => {
    const s = metaSort()
    return s && s.key === key ? (s.direction === 'ascending' ? '▲' : '▼') : null
  }
  return (
    <View
      style={{
        width: '100%',
        height: 36,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: align === 'end' ? 'flex-end' : align === 'center' ? 'center' : 'flex-start',
      }}
    >
      <View
        onPress={toggleSort}
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          paddingHorizontal: 12,
          cursor: 'pointer',
        }}
      >
        <Text style={{ fontSize: 12, lineHeight: 12, fontWeight: '600', color: mutedFg() }}>
          {titleOf(key)}
        </Text>
        <If when={arrow() !== null && arrow() !== undefined} else={<View style={{ width: 0 }} />}>
          <Text style={{ fontSize: 9, lineHeight: 9, color: primary(), marginLeft: 4 }}>
            {arrow() ?? ''}
          </Text>
        </If>
      </View>
      <View
        testID={`resize:${key}`}
        onMouseEnter={() => hovered.set(true)}
        onMouseLeave={() => hovered.set(false)}
        onStartShouldSetResponder={() => true}
        onResponderTerminationRequest={() => false}
        onResponderGrant={(e) => {
          dragging.set(true)
          const cur = untracked(metaColWidths)[key] ?? widthOf(key)
          // 14pt-wide handle flush with the column divider: divider pageX = hit x + distance to handle's right edge.
          const toRight = Math.min(14, Math.max(0, 14 - e.locationX))
          const tableLeft = SIDEBAR + PAGE_X + 1
          const guide = e.pageX + toRight - tableLeft - 2
          origin = [e.pageX, cur, guide]
          props.guideX.set(guide)
          return true
        }}
        onResponderMove={(e) => {
          if (!origin) {
            return
          }
          const [x0, w, g] = origin
          props.guideX.set(g + Math.max(e.pageX - x0, 50 - w))
        }}
        onResponderRelease={(e) => finish(e.pageX)}
        onResponderTerminate={(e) => finish(e.pageX)}
        style={{
          position: 'absolute',
          right: 0,
          top: 0,
          bottom: 0,
          width: 14,
          cursor: 'col-resize',
        }}
      >
        <View
          style={{
            position: 'absolute',
            top: 0,
            bottom: 0,
            right: 0,
            width: 2,
            backgroundColor: primary(),
            pointerEvents: 'none',
            opacity: hovered() || dragging() ? 1 : 0,
          }}
        />
      </View>
    </View>
  )

  function finish(pageX: number) {
    dragging.set(false)
    if (!origin) {
      return
    }
    const [x0, w] = origin
    origin = null
    props.guideX.set(null)
    const delta = pageX - x0
    if (Math.abs(delta) < 2) {
      const now = Date.now()
      // Double-click handle: restore default column width.
      if (now - lastTap < 350) {
        metaColWidths.update((m) => ({ ...m, [key]: widthOf(key) }))
        lastTap = 0
        return
      }
      lastTap = now
    }
    metaColWidths.update((m) => ({ ...m, [key]: Math.max(50, w + delta) }))
  }
}

/** "Columns" dropdown: multi-select column visibility grouped by category. */
export function ColumnSelector(props: {
  visible: () => Array<string>
  setVisible: (cols: Array<string>) => void
}) {
  const open = signal(false)
  const close = () => open.set(false)
  const toggle = (key: string) => {
    const cur = untracked(props.visible)
    if (cur.includes(key)) {
      if (cur.length > 1) {
        props.setVisible(cur.filter((k) => k !== key))
      }
    } else {
      props.setVisible(COLUMNS.map(([k]) => k).filter((k) => k === key || cur.includes(k)))
    }
  }
  const trigger = (
    <View
      role="button"
      accessibilityLabel={t('meta.table.columnsButton')}
      desktop={{ windowDrag: false }}
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ opacity: 0.8 }}
      style={{
        height: 32,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 6,
        paddingHorizontal: 10,
        borderRadius: RADIUS_MD,
        borderWidth: 1,
        borderColor: input(),
        cursor: 'pointer',
        backgroundColor: open() ? hover() : card(),
      }}
    >
      <Icon name="columns" size={14} color={mutedFg()} />
      <Text style={{ fontSize: 13, lineHeight: 13, color: fg() }}>
        {t('meta.table.columnsShown', { shown: props.visible().length, total: COLUMNS.length })}
      </Text>
      <Icon name="chevronDown" size={12} color={mutedFg()} />
    </View>
  )
  return (
    <View>
      <If when={open()}>
        <View
          testID="column_selector_overlay"
          onPress={close}
          onContextMenu={close}
          style={{ position: 'absolute', top: -2000, left: -2000, width: 8000, height: 8000 }}
        />
      </If>
      <Popover
        open={open()}
        onOpenChange={(e) => open.set(e.open)}
        placement="bottom"
        align="start"
        offset={6}
        margin={8}
        trigger={trigger}
      >
        <View
          class="shadow-md"
          desktop={{ windowDrag: false }}
          style={{
            width: 230,
            height: 356,
            borderRadius: RADIUS_MD,
            borderWidth: 1,
            borderColor: border(),
            backgroundColor: popover(),
            overflow: 'hidden',
          }}
        >
          <View
            style={{
              height: 36,
              paddingHorizontal: 12,
              borderBottomWidth: 1,
              borderBottomColor: border(),
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
            }}
          >
            <Text style={{ fontSize: 12, lineHeight: 12, fontWeight: '600', color: mutedFg() }}>
              {t('meta.table.columnsTitle')}
            </Text>
            <View style={{ flexDirection: 'row', gap: 4 }}>
              <TextButton
                variant="ghost"
                size="xs"
                label={t('meta.table.default')}
                onPress={() => props.setVisible(defaultColumns())}
              />
              <TextButton
                variant="ghost"
                size="xs"
                label={t('meta.selectAll')}
                onPress={() => props.setVisible(COLUMNS.map(([k]) => k))}
              />
            </View>
          </View>
          <ColumnList visible={props.visible} toggle={toggle} />
        </View>
      </Popover>
    </View>
  )
}

function ColumnList(props: { visible: () => Array<string>; toggle: (key: string) => void }) {
  const visibleSet = computed(() => new Set(props.visible()))
  return (
    <ScrollList>
      <View style={{ padding: 6, gap: 2 }}>
        <Each of={COLUMN_GROUPS}>
          {(item) => (
            <>
              <View style={{ paddingHorizontal: 8, paddingTop: 8, paddingBottom: 4 }}>
                <Text style={{ fontSize: 11, lineHeight: 11, fontWeight: '600', color: mutedFg() }}>
                  {item()[0].startsWith('meta.')
                    ? t(item()[0] as Parameters<typeof t>[0])
                    : item()[0]}
                </Text>
              </View>
              <Each of={item()[1]}>
                {(key) => (
                  <View
                    onPress={() => props.toggle(key())}
                    hoverStyle={{ backgroundColor: hover() }}
                    activeStyle={{ opacity: 0.85 }}
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 8,
                      paddingHorizontal: 8,
                      paddingVertical: 5,
                      borderRadius: 4,
                      cursor: 'pointer',
                    }}
                  >
                    <Checkbox
                      checked={visibleSet().has(key())}
                      label={titleOf(key())}
                      onChange={() => props.toggle(key())}
                    />
                    <Text style={{ flex: 1, fontSize: 13, lineHeight: 13, color: fg() }}>
                      {titleOf(key())}
                    </Text>
                  </View>
                )}
              </Each>
            </>
          )}
        </Each>
      </View>
    </ScrollList>
  )
}

function ScrollList(props: { children: unknown }) {
  return <Scroll style={{ flex: 1, minHeight: 0 }}>{props.children as never}</Scroll>
}
