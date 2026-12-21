import { signal, untracked, View, Text, cleanup, computed, Scroll, windowSize } from 'nsh'
import { Tab, Collapsible } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Matcher } from 'zeo-matcher'
import type { BatchItemJs, CandidateJs } from 'zeo-matcher'

import {
  MatchSources,
  MatchStrategy,
  MatchWriteFields,
} from '../../components/forms/MatchPreferences'
import { Icon } from '../../components/icons/Icon'
import { Cover } from '../../components/media/Cover'
import { Badge } from '../../components/ui/Badge'
import { RADIUS_MD, TextButton, IconButton } from '../../components/ui/Button'
import { Checkbox } from '../../components/ui/Checkbox'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../components/ui/Dialog'
import { TabList } from '../../components/ui/Tabs'
import { useApp } from '../../hooks/useApp'
import {
  hover,
  alpha,
  primary,
  fg,
  mutedFg,
  faint,
  border,
  muted,
  destructive,
} from '../../styles/theme'

import { SectionTitle } from './widgets'

type Stage = 'idle' | 'matching' | 'preview' | 'applying'

type FilterTab = 'all' | 'matched' | 'review' | 'missed'

interface PreviewRow {
  item: BatchItemJs
  checked: boolean
  selected: number | null
}

/** Candidate thumbnails (session temp dir, cleaned up when dialog unmounts). */
function useThumbs() {
  const { coversOn } = useApp().settings
  const thumbs = signal<Record<string, string>>({})
  const requested = new Set<string>()
  const load = (cands: Array<CandidateJs>) => {
    if (!untracked(coversOn)) {
      return
    }
    for (const c of cands) {
      if (c.thumbUrl === null || c.thumbUrl === undefined || requested.has(c.key)) {
        continue
      }
      requested.add(c.key)
      void Matcher.download(c.thumbUrl, `thumb-${c.key}`).then((d) => {
        if (d) {
          thumbs.update((m) => ({ ...m, [c.key]: d.path }))
        }
      })
    }
  }
  return { thumbs, load }
}

/** Candidate row: thumbnail + title / source / best / duration-match badges + subtitle + duration delta. */
export function CandidateRow(props: {
  c: CandidateJs
  selected?: boolean
  thumb: () => string | null
  onPress?: () => void
}) {
  const c = props.c
  const interactive = Boolean(props.onPress)
  return (
    <View
      role={interactive ? 'button' : undefined}
      accessibilityLabel={interactive ? t('meta.matchDialog.selectCandidate', { title: c.title }) : undefined}
      onPress={props.onPress}
      hoverStyle={interactive ? { backgroundColor: hover() } : undefined}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        padding: 6,
        borderRadius: RADIUS_MD,
        backgroundColor: props.selected ? alpha(primary(), 0.08) : undefined,
        opacity: c.durationFar ? 0.45 : 1,
      }}
    >
      <Cover src={props.thumb()} size={40} radius={6} />
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text
            style={{
              flexShrink: 1,
              minWidth: 0,
              numberOfLines: 1,
              fontSize: 13,
              lineHeight: 15,
              fontWeight: '500',
              color: fg(),
            }}
          >
            {c.title}
          </Text>
          <Badge label={c.source} />
          <If when={c.best}>
            <Badge label={t('meta.matchDialog.best')} accent />
          </If>
          <If when={!c.best && c.durationClose}>
            <Badge label={t('meta.matchDialog.durationClose')} />
          </If>
        </View>
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 14, color: mutedFg() }}>
          {c.sub}
        </Text>
      </View>
      <If when={c.duration !== null && c.duration !== undefined}>
        <Text style={{ fontSize: 11, lineHeight: 13, color: faint() }}>{c.duration}</Text>
      </If>
      <If when={props.selected}>
        <Icon name="check" size={14} color={primary()} />
      </If>
    </View>
  )
}

/** Batch auto-match dialog. `paths` are the selected paths in display order. */
export function BatchMatchDialog(props: { paths: Array<string>; onClose: () => void }) {
  const { matchPrefs } = useApp().settings
  const total = props.paths.length
  const stage = signal<Stage>('idle')
  const tab = signal<FilterTab>('all')
  const progressText = signal(t('meta.matchDialog.idleHint', { count: total }))
  const ratio = signal(0)
  const rows = signal<Array<PreviewRow>>([])
  const expanded = signal<Set<number>>(new Set())
  const note = signal<string | null>(null)
  const { thumbs, load } = useThumbs()
  let stopMatch: (() => void) | null = null
  let stopApply: (() => void) | null = null
  let alive = true
  cleanup(() => {
    alive = false
    stopMatch?.()
    stopApply?.()
    Matcher.cleanup()
  })
  const close = () => {
    stopMatch?.()
    props.onClose()
  }

  const start = async () => {
    if (untracked(matchPrefs).batch_sources.length === 0) {
      note.set(t('meta.matchDialog.noSource'))
      return
    }
    stopMatch?.()
    rows.set([])
    expanded.set(new Set())
    ratio.set(0)
    progressText.set(t('meta.matchDialog.preparing', { total }))
    note.set(null)
    stage.set('matching')
    stopMatch = await Matcher.batch(props.paths, (e) => {
      if (!alive) {
        return
      }
      if (e.finished) {
        ratio.set(1)
        stage.set('preview')
        return
      }
      ratio.set(e.total === 0 ? 1 : e.done / e.total)
      progressText.set(
        t('meta.matchDialog.progress', {
          done: e.done,
          total: e.total,
          matched: e.matched,
          review: e.review,
          missed: e.missed,
        }),
      )
      const item = e.item
      if (item) {
        rows.update((l) => [
          ...l,
          { item, checked: item.status === 'matched', selected: item.selected ?? null },
        ])
      }
    })
  }

  const apply = async () => {
    const plans = untracked(rows)
      .filter((r) => r.checked && r.selected !== null && r.selected !== undefined)
      .map((r) => [r.item.path, r.item.candidates[r.selected!]!.raw])
    if (plans.length === 0) {
      note.set(t('meta.matchDialog.noneChecked'))
      return
    }
    stage.set('applying')
    note.set(null)
    ratio.set(0)
    progressText.set(t('meta.matchDialog.downloading', { total: plans.length }))
    stopApply = await Matcher.apply(plans, (e) => {
      if (!alive) {
        return
      }
      if (!e.finished) {
        ratio.set(e.total === 0 ? 1 : e.done / e.total)
        progressText.set(t('meta.matchDialog.preparingWrite', { done: e.done, total: e.total }))
        return
      }
      if (e.failures.length === 0) {
        props.onClose()
      } else {
        const detail = e.failures
          .slice(0, 3)
          .map((f) => `${f.name}: ${f.error}`)
          .join(t('common.listSep'))
        stage.set('preview')
        note.set(
          t('meta.matchDialog.applyFailed', {
            written: e.written,
            failed: e.failures.length,
            detail,
          }),
        )
      }
    })
  }

  const writeCount = computed(
    () => rows().filter((r) => r.checked && r.selected !== null && r.selected !== undefined).length,
  )
  const counts = computed(() => {
    const l = rows()
    return {
      all: l.length,
      matched: l.filter((r) => r.item.status === 'matched').length,
      review: l.filter((r) => r.item.status === 'review').length,
      missed: l.filter((r) => r.item.status === 'missed').length,
    }
  })
  const selectable = computed(() => {
    const withCands = rows().filter((r) => r.item.candidates.length > 0)
    return { total: withCands.length, checked: withCands.filter((r) => r.checked).length }
  })
  const toggleAll = () => {
    const { total: t, checked } = untracked(selectable)
    if (t === 0) {
      return
    }
    const next = checked < t
    rows.update((l) =>
      l.map((r) =>
        r.item.candidates.length === 0
          ? r
          : {
              ...r,
              checked: next,
              selected: next && (r.selected === null || r.selected === undefined) ? 0 : r.selected,
            },
      ),
    )
  }
  const busy = () => stage() === 'matching' || stage() === 'applying'
  const tabItem = (id: FilterTab, name: string) => (
    <Tab
      selected={tab() === id}
      accessibilityLabel={name}
      onPress={() => tab.set(id)}
      class="transition-colors duration-150"
      style={{
        height: '100%',
        paddingHorizontal: 10,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: RADIUS_MD,
      }}
    >
      <Text
        style={{
          fontSize: 13,
          lineHeight: 14,
          fontWeight: '500',
          color: tab() === id ? fg() : mutedFg(),
        }}
      >
        {`${name} (${counts()[id]})`}
      </Text>
    </Tab>
  )
  const shown = computed(() =>
    rows()
      .map((r, i) => [r, i] as const)
      .filter(([r]) => tab() === 'all' || r.item.status === tab()),
  )
  const card = (children: unknown) => (
    <View
      style={{
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: alpha(muted(), 0.3),
      }}
    >
      {children as never}
    </View>
  )
  return (
    <Modal onClose={close}>
      <DialogContent width={680}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <DialogHeader title={t('meta.matchDialog.title')} />
          <IconButton
            name="close"
            size={16}
            label={t('meta.matchDialog.close')}
            tint={mutedFg()}
            onPress={close}
          />
        </View>
        <View style={{ gap: 10, flexShrink: 1, minHeight: 0 }}>
          {card(
            <>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <SectionTitle title={t('meta.matchDialog.sources')} style={{ width: 48 }} />
                <MatchSources style={{ flex: 1, minWidth: 0 }} />
              </View>
              <View style={{ height: 1, width: '100%', backgroundColor: alpha(border(), 0.5) }} />
              <View
                style={{
                  flexDirection: 'row',
                  alignItems: 'center',
                  justifyContent: 'space-between',
                  gap: 12,
                }}
              >
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                  <SectionTitle title={t('meta.matchDialog.strategy')} style={{ width: 48 }} />
                  <MatchStrategy />
                </View>
                <Each of={[stage()]}>
                  {(s) =>
                    s() === 'matching' ? (
                      <TextButton
                        variant="outline"
                        size="sm"
                        label={t('meta.matchDialog.stop')}
                        onPress={() => stopMatch?.()}
                      />
                    ) : s() === 'idle' ? (
                      <TextButton
                        variant="default"
                        size="sm"
                        glyph="smart"
                        label={t('meta.matchDialog.start', { count: total })}
                        onPress={() => void start()}
                      />
                    ) : (
                      <TextButton
                        variant="outline"
                        size="sm"
                        glyph="refresh"
                        label={t('meta.matchDialog.rematch')}
                        disabled={stage() === 'applying'}
                        onPress={() => void start()}
                      />
                    )
                  }
                </Each>
              </View>
            </>,
          )}
          <If when={busy()}>
            <View
              style={{
                height: 4,
                width: '100%',
                borderRadius: 9999,
                backgroundColor: muted(),
                overflow: 'hidden',
              }}
            >
              <View
                style={{
                  height: '100%',
                  width: `${Math.min(1, Math.max(0, ratio())) * 100}%`,
                  backgroundColor: primary(),
                }}
              />
            </View>
          </If>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 12,
            }}
          >
            <TabList>
              {tabItem('all', t('meta.matchDialog.tabAll'))}
              {tabItem('matched', t('meta.matchDialog.tabMatched'))}
              {tabItem('review', t('meta.matchDialog.tabReview'))}
              {tabItem('missed', t('meta.matchDialog.tabMissed'))}
            </TabList>
            <If
              when={busy()}
              else={
                <If when={selectable().total > 0}>
                  <TextButton
                    variant="ghost"
                    size="xs"
                    label={
                      selectable().checked < selectable().total
                        ? t('meta.matchDialog.selectAllWritable')
                        : t('meta.matchDialog.deselectAll')
                    }
                    onPress={toggleAll}
                  />
                </If>
              }
            >
              <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 14, color: mutedFg() }}>
                {progressText()}
              </Text>
            </If>
          </View>
          <If
            when={shown().length > 0}
            else={
              <View
                style={{
                  height: Math.max(80, Math.min(windowSize().height - 380, 560)),
                  minHeight: 80,
                  flexShrink: 1,
                  width: '100%',
                  borderRadius: 8,
                  borderWidth: 1,
                  borderColor: border(),
                  alignItems: 'center',
                  justifyContent: 'center',
                  gap: 6,
                }}
              >
                <Icon name="smart" size={22} color={faint()} />
                <Text style={{ fontSize: 13, lineHeight: 15, fontWeight: '500', color: fg() }}>
                  {stage() === 'idle'
                    ? t('meta.matchDialog.emptyIdle', { count: total })
                    : stage() === 'matching'
                      ? t('meta.matchDialog.emptyMatching')
                      : t('meta.matchDialog.emptyFiltered')}
                </Text>
                <Text style={{ fontSize: 12, lineHeight: 14, color: mutedFg() }}>
                  {stage() === 'idle'
                    ? t('meta.matchDialog.emptyIdleDesc')
                    : stage() === 'matching'
                      ? t('meta.matchDialog.emptyMatchingDesc')
                      : t('meta.matchDialog.emptyFilteredDesc')}
                </Text>
              </View>
            }
          >
            <Scroll
              style={{
                height: Math.max(80, Math.min(windowSize().height - 380, 560)),
                minHeight: 80,
                flexShrink: 1,
                borderRadius: 8,
                borderWidth: 1,
                borderColor: border(),
              }}
            >
              <View>
                <Each of={shown()} key={([r, i]) => `${i}:${r.checked}:${r.selected}`}>
                  {(entry) => {
                    const [row, idx] = untracked(entry)
                    const has = row.item.candidates.length > 0
                    const active = row.selected ?? (has ? 0 : null)
                    const summary =
                      active !== null && active !== undefined
                        ? row.item.candidates[active]?.summary
                        : (row.item.error ?? t('meta.matchDialog.noMatch'))
                    const isOpen = () => has && expanded().has(idx)
                    const toggle = () => {
                      if (!has) {
                        return
                      }
                      const open = !untracked(expanded).has(idx)
                      expanded.update((s) => {
                        const n = new Set(s)
                        if (open) {
                          n.add(idx)
                        } else {
                          n.delete(idx)
                        }
                        return n
                      })
                      if (open) {
                        load(row.item.candidates)
                      }
                    }
                    return (
                      <View style={{ borderBottomWidth: 1, borderColor: alpha(border(), 0.5) }}>
                        <Collapsible
                          open={isOpen()}
                          reveal
                          content={
                            <View
                              style={{
                                paddingLeft: 34,
                                paddingRight: 10,
                                paddingBottom: 8,
                                paddingTop: 2,
                              }}
                            >
                              <View
                                style={{
                                  padding: 4,
                                  gap: 2,
                                  borderRadius: 8,
                                  backgroundColor: alpha(muted(), 0.35),
                                }}
                              >
                                <Each of={row.item.candidates}>
                                  {(c, ci) => (
                                    <CandidateRow
                                      c={c()}
                                      selected={active === ci()}
                                      thumb={() => thumbs()[c().key] ?? null}
                                      onPress={() => {
                                        rows.update((l) =>
                                          l.map((r, j) =>
                                            j === idx ? { ...r, selected: ci(), checked: true } : r,
                                          ),
                                        )
                                        expanded.update((s) => {
                                          const n = new Set(s)
                                          n.delete(idx)
                                          return n
                                        })
                                      }}
                                    />
                                  )}
                                </Each>
                              </View>
                            </View>
                          }
                        >
                          <View
                            style={{
                              flexDirection: 'row',
                              alignItems: 'center',
                              gap: 8,
                              paddingHorizontal: 10,
                              paddingVertical: 7,
                            }}
                          >
                            <Checkbox
                              checked={row.checked}
                              label={t('meta.matchDialog.selectWrite')}
                              onChange={(next) => {
                                if (!has) {
                                  return
                                }
                                rows.update((l) =>
                                  l.map((r, j) =>
                                    j === idx
                                      ? {
                                          ...r,
                                          checked: next,
                                          selected:
                                            next &&
                                            (r.selected === null || r.selected === undefined)
                                              ? 0
                                              : r.selected,
                                        }
                                      : r,
                                  ),
                                )
                              }}
                            />
                            <View onPress={toggle} style={{ flex: 1, minWidth: 0, gap: 2 }}>
                              <Text
                                style={{
                                  numberOfLines: 1,
                                  fontSize: 13,
                                  lineHeight: 15,
                                  fontWeight: '500',
                                  color: fg(),
                                }}
                              >
                                {row.item.name}
                              </Text>
                              <Text
                                style={{
                                  numberOfLines: 1,
                                  fontSize: 12,
                                  lineHeight: 14,
                                  color: mutedFg(),
                                }}
                              >
                                {summary ?? ''}
                              </Text>
                            </View>
                            <Text style={{ fontSize: 11, lineHeight: 13, color: mutedFg() }}>
                              {t(
                                (row.item.statusKey === 'matched'
                                  ? 'meta.matchDialog.statusMatched'
                                  : row.item.statusKey === 'review'
                                    ? 'meta.matchDialog.statusReview'
                                    : row.item.statusKey === 'failed'
                                      ? 'meta.matchDialog.statusFailed'
                                      : 'meta.matchDialog.statusNotFound') as Parameters<
                                  typeof t
                                >[0],
                              )}
                            </Text>
                            <If when={has}>
                              <IconButton
                                name={isOpen() ? 'chevronUp' : 'chevronDown'}
                                size={12}
                                label={t('meta.matchDialog.toggleCandidates')}
                                tint={mutedFg()}
                                tip={
                                  isOpen()
                                    ? t('meta.matchDialog.collapseCandidates')
                                    : t('meta.matchDialog.expandCandidates')
                                }
                                onPress={toggle}
                              />
                            </If>
                          </View>
                        </Collapsible>
                      </View>
                    )
                  }}
                </Each>
              </View>
            </Scroll>
          </If>
          {card(
            <>
              <SectionTitle title={t('meta.matchDialog.writeFields')} />
              <MatchWriteFields />
            </>,
          )}
        </View>
        <If when={note() !== null && note() !== undefined}>
          <Text style={{ numberOfLines: 2, fontSize: 12, color: destructive() }}>
            {note() ?? ''}
          </Text>
        </If>
        <DialogFooter>
          <TextButton
            variant="outline"
            size="default"
            label={t('common.cancel')}
            disabled={stage() === 'applying'}
            onPress={close}
          />
          <TextButton
            variant="default"
            size="default"
            label={
              stage() === 'applying'
                ? t('meta.matchDialog.writing')
                : t('meta.matchDialog.writeSelected', { count: writeCount() })
            }
            disabled={busy() || writeCount() === 0}
            onPress={() => void apply()}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}
