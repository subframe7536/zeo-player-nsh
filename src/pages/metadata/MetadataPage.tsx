import { cleanup, signal, computed, effect, untracked, View, Text } from 'nsh'
import { t } from 'nsh/i18n'
import { MetaTable, Library } from 'zeo-core'

import { SearchBox } from '../../components/forms/SearchBox'
import { PageHeader } from '../../components/layout/Page'
import { contentBreak } from '../../components/tracks/columns'
import { NoLibrary } from '../../components/tracks/NoLibrary'
import { TextButton } from '../../components/ui/Button'
import { Checkbox } from '../../components/ui/Checkbox'
import { ToolButton } from '../../components/ui/ToolButton'
import { BatchMatchDialog } from '../../features/metadata/BatchMatchDialog'
import { SinglePanel } from '../../features/metadata/SinglePanel'
import { useMetadataWorkspace } from '../../features/metadata/tableState'
import { ConvertDialog } from '../../features/metadata/tools/ConvertDialog'
import { EncodingDialog } from '../../features/metadata/tools/EncodingDialog'
import { HistoryDialog } from '../../features/metadata/tools/HistoryDialog'
import { RenameDialog } from '../../features/metadata/tools/RenameDialog'
import { useApp } from '../../hooks/useApp'
import { PAGE_X, mutedFg, BAR_SPACE, border, card, alpha } from '../../styles/theme'

import { BatchPanel } from './BatchPanel'
import { defaultColumns, COLUMNS, ColumnSelector, MetaDataTable } from './Table'

export function MetadataPage() {
  const { savedMetadataColumns, setMetadataColumns } = useMetadataWorkspace()
  /** Visible columns (persisted on change). */
  const visibleCols = signal<Array<string>>(
    (() => {
      const saved = savedMetadataColumns()
      if (saved === null || saved === undefined) {
        return defaultColumns()
      }
      const known = new Set(COLUMNS.map(([k]) => k))
      return saved.filter((k) => known.has(k))
    })(),
  )
  function setVisibleCols(cols: Array<string>): void {
    visibleCols.set(cols)
    setMetadataColumns(cols)
  }

  const app = useApp()
  const { contentTranslucent } = app.appearance
  const { libraryVersion, libraryEmpty } = app.library
  const { metaSort, metaFilter, metaSelected, metaTool, metaAnchor, clearMetaSelection } =
    useMetadataWorkspace()
  // Current display order: filter + sort (sorting runs in Rust).
  const ids = computed(() => {
    libraryVersion()
    const s = metaSort()
    return MetaTable.query(
      metaFilter(),
      s?.key ?? null,
      (s?.direction ?? 'ascending') === 'ascending',
    )
  })
  const paths = computed(() => Library.pathsOf(ids()))
  const count = computed(() => {
    libraryVersion()
    return Library.count()
  })
  // Prune selected paths that are no longer in the library (single batched FFI round-trip).
  let active = true
  cleanup(() => {
    active = false
  })
  effect(() => {
    libraryVersion()
    untracked(() => {
      const sel = metaSelected()
      if (sel.size === 0) {
        return
      }
      const rows = Library.rows(Library.idsOf([...sel]))
      if (rows.length !== sel.size) {
        const next = new Set(rows.map((r) => r.path))
        queueMicrotask(() => {
          if (active) {
            metaSelected.set(next)
          }
        })
      }
    })
  })
  const hasSelection = () => metaSelected().size > 0
  const narrow = () => contentBreak() < 860
  const selState = computed(() => {
    const set = metaSelected()
    const list = paths()
    if (set.size === 0 || list.length === 0) {
      return { all: false, some: false }
    }
    let any = false
    let all = set.size >= list.length
    for (const p of list) {
      if (set.has(p)) {
        any = true
      } else {
        all = false
      }
      if (any && !all) {
        break
      }
    }
    return { all, some: any && !all }
  })
  /** Snapshot of selected paths at dialog open time (in display order). */
  const selectedInOrder = () => {
    const set = untracked(metaSelected)
    return untracked(paths).filter((p) => set.has(p))
  }
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <PageHeader
            title={t('nav.metadata')}
            subtitle={t('meta.subtitle', { count: count(), selected: metaSelected().size })}
          />
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: narrow() ? 5 : 8,
              paddingHorizontal: PAGE_X,
              paddingBottom: 16,
            }}
          >
            <SearchBox
              label={t('meta.filterLabel')}
              placeholder={t('meta.filterPlaceholder')}
              width={narrow() ? 92 : 260}
              initial={untracked(metaFilter)}
              onChange={(v) => metaFilter.set(v)}
            />
            <ColumnSelector visible={visibleCols} setVisible={setVisibleCols} />
            <ToolButton
              glyph="smart"
              label={t('meta.tools.match')}
              disabled={!hasSelection()}
              onPress={() => metaTool.set('match')}
            />
            <ToolButton
              glyph="spellCheck"
              label={t('meta.tools.encoding')}
              disabled={!hasSelection()}
              onPress={() => metaTool.set('encoding')}
            />
            <ToolButton
              glyph="fileRename"
              label={t('meta.tools.rename')}
              disabled={!hasSelection()}
              onPress={() => metaTool.set('rename')}
            />
            <ToolButton
              glyph="convert"
              label={t('meta.tools.convert')}
              disabled={!hasSelection()}
              onPress={() => metaTool.set('convert')}
            />
            <ToolButton
              glyph="history"
              label={t('meta.tools.history')}
              onPress={() => metaTool.set('history')}
            />
            <View
              desktop={{ windowDrag: true }}
              style={{ flex: 1, minWidth: 0, alignSelf: 'stretch' }}
            />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              {/* Keep "Select all" out of the table header: a toolbar checkbox is reliable on both real devices and headless tests. */}
              <Checkbox
                checked={selState().all}
                indeterminate={selState().some}
                label={t('meta.selectAll')}
                onChange={(next) => {
                  const list = untracked(paths)
                  metaSelected.update((set) => {
                    const out = new Set(set)
                    for (const p of list) {
                      next ? out.add(p) : out.delete(p)
                    }
                    return out
                  })
                  if (next) {
                    metaAnchor.set(list[0] ?? null)
                  }
                }}
              />
              {/* On narrow windows, omit the "Select all" label and keep only the checkbox. */}
              <If when={!narrow()}>
                <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
                  {t('meta.selectAll')}
                </Text>
              </If>
            </View>
            <If when={hasSelection()}>
              <TextButton
                variant="ghost"
                size="xs"
                glyph="close"
                label={narrow() ? t('meta.deselectShort') : t('meta.deselectAll')}
                accessibilityLabel={t('meta.deselectAll')}
                onPress={clearMetaSelection}
              />
            </If>
          </View>
          <View
            style={{
              flex: 1,
              minHeight: 0,
              flexDirection: 'row',
              paddingHorizontal: PAGE_X,
              paddingBottom: BAR_SPACE,
              gap: narrow() ? 10 : 16,
            }}
          >
            <View
              class="shadow-xs"
              style={{
                flex: 1,
                minWidth: 0,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: border(),
                backgroundColor: contentTranslucent() ? alpha(card(), 0.82) : card(),
                overflow: 'hidden',
              }}
            >
              <MetaDataTable paths={paths} ids={ids} visible={visibleCols} />
            </View>
            <If when={hasSelection()}>
              <Panel paths={paths} />
            </If>
          </View>
        </View>
      </If>
      <Each
        of={
          metaTool() !== null &&
          metaTool() !== undefined &&
          (metaTool() === 'history' || hasSelection())
            ? [metaTool()!]
            : []
        }
      >
        {(tool) => {
          const order = selectedInOrder()
          const close = () => metaTool.set(null)
          switch (tool()) {
            case 'match':
              return <BatchMatchDialog paths={order} onClose={close} />
            case 'encoding':
              return <EncodingDialog paths={order} onClose={close} />
            case 'rename':
              return <RenameDialog paths={order} onClose={close} />
            case 'convert':
              return <ConvertDialog paths={order} onClose={close} />
            default:
              return <HistoryDialog selected={order} onClose={close} />
          }
        }}
      </Each>
    </View>
  )
}

/** Side panel (fixed width by breakpoint: 280 / 320 / 380): single-edit form or
 * batch editor, keyed by "single path / batch set" so drafts survive when the selection
 * set hasn't changed. */
function Panel(props: { paths: () => Array<string> }) {
  const { contentTranslucent } = useApp().appearance
  const { metaSelected, metaReload, clearMetaSelection } = useMetadataWorkspace()
  const single = computed(() => {
    const set = metaSelected()
    return set.size === 1 ? [...set][0] : null
  })
  const batch = computed(() => {
    const set = metaSelected()
    return set.size >= 2 ? [...set].sort().join('\n') : null
  })
  let seenReload = untracked(metaReload)
  const w = () => (contentBreak() < 760 ? 280 : contentBreak() < 960 ? 320 : 380)
  return (
    <View
      style={{
        width: w(),
        flexShrink: 0,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: contentTranslucent() ? alpha(card(), 0.82) : card(),
        overflow: 'hidden',
      }}
    >
      <Each
        of={single() !== null && single() !== undefined ? [`${single()}\n${metaReload()}`] : []}
      >
        {() => {
          // Whether this rebuild was triggered by tag-history restore (only then should stale caches be bypassed).
          const gen = untracked(metaReload)
          const fresh = gen !== seenReload
          seenReload = gen
          return (
            <SinglePanel path={untracked(single)!} fresh={fresh} onClose={clearMetaSelection} />
          )
        }}
      </Each>
      <Each of={batch() !== null && batch() !== undefined ? [batch()!] : []}>
        {() => {
          // Numbering follows current display order (not selection-set lexicographic order).
          const set = untracked(metaSelected)
          const ordered = untracked(props.paths).filter((p) => set.has(p))
          if (ordered.length < set.size) {
            const seen = new Set(ordered)
            for (const p of set) {
              if (!seen.has(p)) {
                ordered.push(p)
              }
            }
          }
          return <BatchPanel paths={ordered} onClose={clearMetaSelection} />
        }}
      </Each>
    </View>
  )
}
