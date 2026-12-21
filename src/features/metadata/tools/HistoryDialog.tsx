import { signal, untracked, computed, View, Scroll, Text } from 'nsh'
import { t } from 'nsh/i18n'
import { Tags } from 'zeo-core'
import type { HistoryBatch } from 'zeo-core'

import { SearchBox } from '../../../components/forms/SearchBox'
import { Icon } from '../../../components/icons/Icon'
import { IconButton, TextButton } from '../../../components/ui/Button'
import { Checkbox } from '../../../components/ui/Checkbox'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../../components/ui/Dialog'
import { formatDateTime } from '../../../lib/format'
import { lastSegment } from '../../../lib/paths'
import { mutedFg, border, fg, muted } from '../../../styles/theme'
import { useMetadataWorkspace } from '../tableState'
import { tagFieldLabel } from '../widgets'

import { briefOf } from './shared'

// --- Tag history ----------------------------------------------------------------
type Scope = 'selected' | 'all'

function contains(hay: string, q: string): boolean {
  return hay.toLowerCase().includes(q)
}

const HISTORY_KIND_KEY: Record<string, string> = {
  edit_meta: 'kindEditMeta',
  add_genre: 'kindAddGenre',
  remove_genre: 'kindRemoveGenre',
  restore: 'kindRestore',
  batch_edit: 'kindBatchEdit',
  fix_encoding: 'kindFixEncoding',
  auto_match: 'kindAutoMatch',
}

function formatHistorySummary(raw: string): string {
  if (!raw.startsWith('zeo:v1:')) {
    return raw
  }
  const rest = raw.slice('zeo:v1:'.length)
  const c1 = rest.indexOf(':')
  if (c1 === -1) {
    return raw
  }
  const kind = rest.slice(0, c1)
  const summaryRest = rest.slice(c1 + 1)
  const kindKey = HISTORY_KIND_KEY[kind]
  const label = kindKey ? t(`meta.historyDialog.${kindKey}` as Parameters<typeof t>[0]) : kind
  if (summaryRest === '') {
    return label
  }
  const c2 = summaryRest.lastIndexOf(':')
  const idsStr = c2 === -1 ? summaryRest : summaryRest.slice(0, c2)
  const cover = c2 !== -1 && summaryRest.slice(c2 + 1) === '1'
  const names = idsStr ? idsStr.split(',').filter(Boolean).map(tagFieldLabel) : []
  if (names.length > 4) {
    const total = names.length
    names.length = 3
    names.push(t('meta.historyDialog.andMore', { count: total }))
  }
  if (cover) {
    names.push(t('meta.historyDialog.cover'))
  }
  const detail = names.join(t('common.enumSep'))
  return detail === '' ? label : `${label}: ${detail}`
}

/** Filter history batches by current scope and search query. */
function filterBatches(
  all: Array<HistoryBatch>,
  scope: Scope,
  selected: Set<string>,
  query: string,
): Array<HistoryBatch> {
  const q = query.trim().toLowerCase()
  return all.filter((b) => {
    if (scope === 'selected' && !b.snapshots.some((s) => selected.has(s.path))) {
      return false
    }
    if (q === '') {
      return true
    }
    if (contains(formatHistorySummary(b.summary), q)) {
      return true
    }
    return b.snapshots.some(
      (s) =>
        contains(s.path, q) ||
        (s.coverTouched && contains(t('meta.fields.pictures'), q)) ||
        s.fields.some((id, i) => contains(tagFieldLabel(id), q) || contains(s.values[i] ?? '', q)),
    )
  })
}

function truncate(s: string, max: number): string {
  const first = s.split('\n')[0] ?? s
  return Array.from(first).length <= max && !s.includes('\n')
    ? first
    : `${Array.from(first).slice(0, max).join('')}…`
}

/** Format old field values and cover state from a single track snapshot into one line. */
function snapshotLine(s: HistoryBatch['snapshots'][number]): string {
  const parts = s.fields.map((id, i) => {
    const old = s.values[i] ?? ''
    return t('meta.historyDialog.fieldLine', {
      field: tagFieldLabel(id),
      value: old === '' ? t('meta.historyDialog.emptyVal') : truncate(old, 32),
    })
  })
  if (s.coverTouched) {
    parts.push(s.hadCover ? t('meta.historyDialog.coverHad') : t('meta.historyDialog.coverNone'))
  }
  return parts.length === 0 ? t('meta.historyDialog.noDetails') : parts.join(' · ')
}

/** Tag history dialog: "Selected" or "All history", searchable by summary / filename /
 * field name / old value; expand a batch to inspect per-track old values and restore
 * a selected subset (restores are also recorded in history). */
export function HistoryDialog(props: { selected: Array<string>; onClose: () => void }) {
  const { metaReload } = useMetadataWorkspace()
  const selectedSet = new Set(props.selected)
  const hasSelected = selectedSet.size > 0
  const scope = signal<Scope>(hasSelected ? 'selected' : 'all')
  const query = signal('')
  const batches = signal<Array<HistoryBatch>>([])
  const restoring = signal(false)
  const note = signal<string | null>(null)
  const reload = () => void Tags.history().then((b) => batches.set(b))
  reload()
  const restore = (id: number, targets: Array<string>) => {
    if (untracked(restoring) || targets.length === 0) {
      return
    }
    restoring.set(true)
    note.set(null)
    void Tags.restore(id, targets).then((saved) => {
      note.set(
        saved.errors.length === 0
          ? t('meta.historyDialog.restored', { count: saved.written.length })
          : t('meta.historyDialog.restoreFailed', {
              brief: briefOf(saved.failed.map((p, i) => `${lastSegment(p)}: ${saved.errors[i]}`)),
            }),
      )
      restoring.set(false)
      reload()
      if (saved.written.length > 0) {
        metaReload.update((r) => r + 1)
      }
    })
  }
  const filtered = computed(() => filterBatches(batches(), scope(), selectedSet, query()))
  const emptyText = () =>
    batches().length === 0
      ? t('meta.historyDialog.empty')
      : query().trim() !== ''
        ? t('meta.historyDialog.emptyFiltered')
        : scope() === 'selected'
          ? t('meta.historyDialog.emptySelected')
          : t('meta.historyDialog.empty')
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <DialogHeader title={t('meta.historyDialog.title')} />
          <IconButton
            name="close"
            size={16}
            label={t('common.close')}
            tint={mutedFg()}
            onPress={props.onClose}
          />
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <If when={hasSelected}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <TextButton
                variant={scope() === 'selected' ? 'secondary' : 'outline'}
                size="xs"
                label={t('meta.historyDialog.selectedTab', { count: selectedSet.size })}
                accessibilityLabel={t('meta.historyDialog.selectedLabel')}
                onPress={() => scope.set('selected')}
              />
              <TextButton
                variant={scope() === 'all' ? 'secondary' : 'outline'}
                size="xs"
                label={t('meta.historyDialog.allTab')}
                accessibilityLabel={t('meta.historyDialog.allTab')}
                onPress={() => scope.set('all')}
              />
            </View>
          </If>
          <SearchBox
            label={t('meta.historyDialog.searchLabel')}
            placeholder={t('meta.historyDialog.searchPlaceholder')}
            onChange={(v) => query.set(v)}
          />
        </View>
        <Scroll style={{ maxHeight: 380 }}>
          <If
            when={filtered().length > 0}
            else={<Text style={{ fontSize: 13, color: mutedFg() }}>{emptyText()}</Text>}
          >
            <View style={{ gap: 4 }}>
              <Each of={filtered()} key={(b) => `${b.id}:${scope()}`}>
                {(b) => (
                  <HistoryRow
                    batch={untracked(b)}
                    scope={untracked(scope)}
                    selected={selectedSet}
                    restoring={restoring}
                    onRestore={restore}
                  />
                )}
              </Each>
            </View>
          </If>
        </Scroll>
        <If when={note() !== null && note() !== undefined}>
          <Text style={{ fontSize: 12, color: mutedFg() }}>{note() ?? ''}</Text>
        </If>
        <DialogFooter>
          <TextButton
            variant="default"
            size="default"
            label={t('meta.exportDialog.done')}
            onPress={props.onClose}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}

/** One row per batch: expandable to view per-track old values, with subset selection for restore. */
function HistoryRow(props: {
  batch: HistoryBatch
  scope: Scope
  selected: Set<string>
  restoring: () => boolean
  onRestore: (id: number, targets: Array<string>) => void
}) {
  const b = props.batch
  const total = b.snapshots.length
  const all = b.snapshots.map((s) => s.path)
  const matched = all.filter((p) => props.selected.has(p))
  const expanded = signal(false)
  const checked = signal<Set<string>>(
    new Set(props.scope === 'selected' && matched.length > 0 ? matched : all),
  )
  const countDesc =
    props.scope === 'selected' && matched.length < total
      ? t('meta.historyDialog.matchedOfTotal', { matched: matched.length, total })
      : t('meta.historyDialog.totalTracks', { total })
  const files = b.snapshots.slice(0, 2).map((s) => lastSegment(s.path))
  const filesStr =
    total > 2 ? t('meta.historyDialog.etc', { files: files.join(', ') }) : files.join(', ')
  const meta = `${formatDateTime(b.createdAt)} · ${countDesc} · ${filesStr}`
  const n = () => checked().size
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: border(), paddingVertical: 8, gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View
          accessible
          accessibilityLabel={t('meta.historyDialog.expandBatch', { id: b.id })}
          onPress={() => expanded.update((e) => !e)}
          style={{
            flex: 1,
            minWidth: 0,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 8,
            cursor: 'pointer',
          }}
        >
          <Icon name={expanded() ? 'chevronDown' : 'chevronRight'} size={14} color={mutedFg()} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text
              style={{
                numberOfLines: 1,
                fontSize: 13,
                lineHeight: 15,
                fontWeight: '500',
                color: fg(),
              }}
            >
              {formatHistorySummary(b.summary)}
            </Text>
            <Text style={{ numberOfLines: 1, fontSize: 11, lineHeight: 13, color: mutedFg() }}>
              {meta}
            </Text>
          </View>
        </View>
        <TextButton
          variant="outline"
          size="xs"
          label={
            n() === 0 || (total === 1 && n() === 1)
              ? t('meta.historyDialog.restore')
              : t('meta.historyDialog.restoreCount', { count: n() })
          }
          disabled={props.restoring() || n() === 0}
          onPress={() => props.onRestore(b.id, [...untracked(checked)])}
        />
      </View>
      <If when={expanded()}>
        <View style={{ paddingLeft: 22, paddingRight: 4, paddingTop: 2, gap: 6 }}>
          <If when={total > 1}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Checkbox
                checked={n() === total}
                indeterminate={n() > 0 && n() < total}
                label={t('meta.historyDialog.selectAllBatch')}
                onChange={(next) => checked.set(new Set(next ? all : []))}
              />
              <Text style={{ fontSize: 11, lineHeight: 13, color: mutedFg() }}>
                {t('meta.historyDialog.selectedOfTotal', { selected: n(), total })}
              </Text>
            </View>
          </If>
          <Each of={b.snapshots}>
            {(s) => (
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'flex-start',
                  gap: 8,
                  paddingVertical: 4,
                  paddingHorizontal: 8,
                  borderRadius: 6,
                  backgroundColor: muted(),
                }}
              >
                <View style={{ paddingTop: 1 }}>
                  <Checkbox
                    checked={checked().has(s().path)}
                    label={t('meta.historyDialog.selectTrack', { name: lastSegment(s().path) })}
                    onChange={(next) =>
                      checked.update((set) => {
                        const out = new Set(set)
                        if (next) {
                          out.add(s().path)
                        } else {
                          out.delete(s().path)
                        }
                        return out
                      })
                    }
                  />
                </View>
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                  <Text
                    style={{
                      numberOfLines: 1,
                      fontSize: 12,
                      lineHeight: 15,
                      fontWeight: '500',
                      color: fg(),
                    }}
                  >
                    {lastSegment(s().path)}
                  </Text>
                  <Text style={{ fontSize: 11, lineHeight: 15, color: mutedFg() }}>
                    {snapshotLine(s())}
                  </Text>
                </View>
              </View>
            )}
          </Each>
        </View>
      </If>
    </View>
  )
}
