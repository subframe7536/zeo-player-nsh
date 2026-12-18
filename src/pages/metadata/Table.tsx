import { cleanup, platform, signal, computed, View, untracked, Text, Scroll } from 'nsh'
import type { MouseEvent, ViewRef, WheelEvent } from 'nsh'
import { DataTable, Popover } from 'nsh/base'
import type {
  DataTableAlign,
  DataTableCell,
  DataTableColumn,
  DataTablePress,
  DataTableRef,
} from 'nsh/base'
import { t } from 'nsh/i18n'
import { MetaTable } from 'zeo-core'

import { Icon } from '../../components/icons/Icon'
import { RADIUS_MD, TextButton } from '../../components/ui/Button'
import { Checkbox } from '../../components/ui/Checkbox'
import { useMetadataWorkspace } from '../../features/metadata/tableState'
import { useApp } from '../../hooks/useApp'
import {
  mutedFg,
  primary,
  SIDEBAR,
  PAGE_X,
  hover,
  input,
  card,
  fg,
  border,
  popover,
} from '../../styles/theme'

/** Tag columns: key, title, width (pt), alignment. */
export const COLUMNS: Array<[string, string, number, DataTableAlign]> = [
  ['file_name', 'meta.fields.file_name', 200, 'start'],
  ['title', 'meta.fields.title', 180, 'start'],
  ['artist', 'meta.fields.artist', 150, 'start'],
  ['album', 'meta.fields.album', 160, 'start'],
  ['album_artist', 'meta.fields.album_artist', 140, 'start'],
  ['genre', 'meta.fields.genre', 120, 'start'],
  ['year', 'meta.fields.year', 75, 'end'],
  ['track_number', 'meta.fields.track_number', 91, 'end'],
  ['track_total', 'meta.fields.track_total', 91, 'end'],
  ['disc_number', 'meta.fields.disc_number', 84.5, 'end'],
  ['discs_total', 'meta.fields.discs_total', 84.5, 'end'],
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
const HEADER_HEIGHT = 36
const ROW_HEIGHT = 36
const WHEEL_STEP = 36

const titleOf = (key: string) => {
  const k = COL_BY_KEY.get(key)?.[1]
  return k ? t(k as Parameters<typeof t>[0]) : key
}

const widthOf = (key: string) => COL_BY_KEY.get(key)?.[2] ?? 120

const alignOf = (key: string): DataTableAlign => COL_BY_KEY.get(key)?.[3] ?? 'start'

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
  const app = useApp()
  const { applyRowPress, metaColWidths, metaSelected, metaSort } = useMetadataWorkspace()
  const { libraryVersion } = app.library
  const visibleWindow = signal<[number, number]>([0, 120])
  const guideX = signal<number | null>(null)
  let table: DataTableRef | undefined
  let firstVisibleColumn = 0
  let wheelDistance = 0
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
      // The fixed filename column keeps an opaque header and marks the pinned boundary in data rows.
      headerClass: key === 'file_name' ? 'bg-card' : null,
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

  // Windows reports modifier changes as mouse moves even with a stationary pointer.
  const shiftBody = signal(false)
  function trackShift(e: MouseEvent) {
    if (platform.os === 'windows' && !e.pressedButton) {
      shiftBody.set(e.modifiers.shift && !e.modifiers.control && e.position.y >= HEADER_HEIGHT)
    }
  }

  // The wheel layer also receives Shift-clicks. Measure one mounted cell to account
  // for a partially scrolled first row. Keep native text rendering outside Shift mode.
  const cells = new Map<ViewRef, number>()
  function shiftCell(cell: DataTableCell) {
    const align = alignOf(cell.key)
    return (
      <Text
        ref={(ref) => {
          cells.set(ref, cell.row)
          cleanup(() => cells.delete(ref))
        }}
        style={{
          width: '100%',
          height: '100%',
          numberOfLines: 1,
          fontSize: 13,
          lineHeight: ROW_HEIGHT,
          textAlign: align === 'end' ? 'right' : align === 'center' ? 'center' : 'left',
        }}
      >
        {cell.text}
      </Text>
    )
  }
  async function shiftPress(pageY: number) {
    const anchor = cells.entries().next().value
    if (!anchor) {
      return
    }
    const [ref, index] = anchor
    const frame = await ref.measure()
    if (frame) {
      const row = index + Math.floor((pageY - frame.pagePosition.y) / ROW_HEIGHT)
      applyRowPress(untracked(props.paths), row, true, false)
    }
  }

  function scrollColumns(e: WheelEvent) {
    if (e.modifiers.control) {
      return
    }
    const delta = e.delta.x || (e.modifiers.shift ? e.delta.y : 0)
    if (!delta) {
      return
    }
    if (Math.sign(wheelDistance) !== Math.sign(delta)) {
      wheelDistance = 0
    }
    // DataTable has no horizontal offset API (see upstream.md).
    wheelDistance += delta * (e.deltaMode === 'lines' ? WHEEL_STEP : 1)
    const steps = Math.trunc(wheelDistance / WHEEL_STEP)
    if (steps === 0) {
      return
    }
    wheelDistance -= steps * WHEEL_STEP
    const list = untracked(columns)
    const first = list[0]?.fixed ? 1 : 0
    const current = Math.max(first, firstVisibleColumn)
    const target = list[Math.max(first, Math.min(current + steps, list.length - 1))]
    if (target) {
      table?.scrollToColumn(target.key)
    }
  }

  return (
    <View
      onWheel={(e) => {
        if (e.position.y >= 0 && e.position.y < HEADER_HEIGHT) {
          scrollColumns(e)
        }
      }}
      onMouseEnter={trackShift}
      onMouseMove={trackShift}
      onMouseLeave={() => {
        wheelDistance = 0
        shiftBody.set(false)
      }}
      style={{ flex: 1, minWidth: 0, overflow: 'hidden' }}
    >
      <DataTable
        ref={(ref) => (table = ref)}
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
        rowHeight={ROW_HEIGHT}
        renderCell={shiftBody() ? shiftCell : undefined}
        headerHeight={HEADER_HEIGHT}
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
        onVisibleColumnsChange={({ range }) => (firstVisibleColumn = range.start)}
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
      <If when={shiftBody()}>
        <View
          style={{ position: 'absolute', top: HEADER_HEIGHT, bottom: 0, left: 0, right: 0 }}
          onWheel={scrollColumns}
          onPress={(e) => void shiftPress(e.pagePosition.y)}
        />
      </If>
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
  const { metaSort, metaColWidths } = useMetadataWorkspace()
  const key = props.colKey
  const align = alignOf(key)
  const fixed = key === 'file_name'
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
    return s?.key === key ? s.direction : null
  }
  return (
    <View
      style={{
        width: '100%',
        height: HEADER_HEIGHT,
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
        <If when={arrow()}>
          {(direction) => (
            <View style={{ marginLeft: 4, pointerEvents: 'none' }}>
              <Icon
                name={direction() === 'ascending' ? 'chevronUp' : 'chevronDown'}
                size={10}
                color={primary()}
                testID={`sort:${key}:${direction()}`}
              />
            </View>
          )}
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
          testID={`header-divider:${key}`}
          style={{
            position: 'absolute',
            top: fixed ? 0 : '25%',
            bottom: fixed ? 0 : '25%',
            right: 0,
            width: hovered() || dragging() ? 2 : 1,
            backgroundColor: hovered() || dragging() ? primary() : border(),
            pointerEvents: 'none',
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
