import {
  signal,
  untracked,
  computed,
  View,
  Text,
  Scroll,
  cleanup,
  keymap,
  colorScheme,
  token,
} from 'nsh'
// New/Edit Playlist dialog and smart playlist condition editor (formerly ui-view-playlists's editor.rs).
import type { Signal, ViewRef } from 'nsh'
import { Select as BaseSelect } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Browse, Library } from 'zeo-core'

import { Select, SelectTrigger } from '../../components/forms/Select'
import type { SelectOption } from '../../components/forms/Select'
import { TextButton, IconButton } from '../../components/ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../components/ui/Dialog'
import { TabTrigger } from '../../components/ui/Tabs'
import { TextInput } from '../../components/ui/TextInput'
import { useApp } from '../../hooks/useApp'
import {
  ruleToJson,
  defaultCondition,
  sortLabel,
  ALL_SORTS,
  ALL_FIELDS,
  fieldGroup,
  fieldLabel,
  fieldKind,
  fieldOps,
  fieldUnit,
  isComplete,
  opLabel,
} from '../../lib/playlists'
import type { Rule, Condition } from '../../lib/playlists'
import { RADIUS_LG } from '../../styles/control'
import {
  muted,
  mutedFg,
  primary,
  border,
  destructive,
  faint,
  popover,
  fg,
} from '../../styles/theme'

import { usePlaylistEditor } from './editorState'
import type { Draft } from './editorState'

const MUTED_14 = { fontSize: 14, lineHeight: 14 } as const

/** New/Edit Playlist dialog (shown when `editor` has a draft). */
export function EditorDialog() {
  const { editor, saveDraft } = usePlaylistEditor()
  const draft = signal<Draft>(untracked(editor) ?? { id: null, name: '', rule: null, add: [] })
  const close = () => editor.set(null)
  const save = () => saveDraft(untracked(draft))
  const initial = untracked(draft)
  const smart = initial.rule !== null && initial.rule !== undefined
  const isNew = initial.id === null || initial.id === undefined
  const heading = isNew
    ? smart
      ? t('playlistsView.editor.newSmartTitle')
      : t('playlistsView.editor.newManualTitle')
    : smart
      ? t('playlistsView.editor.editSmartTitle')
      : t('playlistsView.editor.renameTitle')
  return (
    <Modal onClose={close}>
      <DialogContent width={smart ? 640 : 425}>
        <DialogHeader
          title={heading}
          description={smart ? t('playlistsView.editor.smartDesc') : null}
        />
        <TextInput
          accessibilityLabel={t('playlistsView.editor.namePlaceholder')}
          autoFocus
          defaultValue={initial.name}
          placeholder={t('playlistsView.editor.namePlaceholder')}
          style={{ width: '100%' }}
          onChange={(e) => draft.update((d) => ({ ...d, name: e.value }))}
          // Submit only on Enter / "Save": name input auto-focuses, so clicking any rule input blurs it and blur-save would close the dialog.
          onSubmit={() => save()}
        />
        <If when={smart}>
          <RuleEditor draft={draft} />
        </If>
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t('common.cancel')} onPress={close} />
          <TextButton
            variant="default"
            size="default"
            label={isNew ? t('common.create') : t('common.save')}
            onPress={save}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}

/** Smart rule editor: match all/any, condition rows, add condition, sort, limit, live match count. */
function RuleEditor(props: { draft: Signal<Draft> }) {
  const { libraryVersion } = useApp().library
  const draft = props.draft
  const rule = () => draft().rule!
  const change = (f: (r: Rule) => Rule) =>
    draft.update((d) => (d.rule ? { ...d, rule: f(d.rule) } : d))
  const count = computed(() => rule().conditions.length)
  const matched = computed(() => {
    libraryVersion()
    return Browse.ruleCount(JSON.stringify(ruleToJson(rule())))
  })
  // Keep the two tabs independent: native Tabs writes group signals on mount (see upstream.md).
  const tabs: Array<ViewRef> = []
  const select = (all: boolean) => change((r) => ({ ...r, match_all: all }))
  const focus = (all: boolean) => {
    select(all)
    tabs[all ? 0 : 1]?.focus()
  }
  const toggle = () => focus(!rule().match_all)
  let unbind: (() => void) | undefined
  const blur = () => {
    unbind?.()
    unbind = undefined
  }
  cleanup(blur)
  const chip = (label: string, all: boolean) => (
    <TabTrigger
      ref={(ref) => (tabs[all ? 0 : 1] = ref)}
      focusable={rule().match_all === all}
      class="selected:shadow-sm"
      selectedStyle={{
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: colorScheme() === 'dark' ? token('input') : token('card'),
      }}
      on={rule().match_all === all}
      label={label}
      press={() => select(all)}
    />
  )
  return (
    <View style={{ gap: 12, flexShrink: 1, minHeight: 0 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ ...MUTED_14, color: mutedFg() }}>{t('folders.matchPrefix')}</Text>
        <View
          role="tablist"
          style={{
            flexDirection: 'row',
            height: 36,
            padding: 3,
            borderRadius: RADIUS_LG,
            backgroundColor: muted(),
          }}
          onFocusIn={() => {
            unbind = keymap.bind(
              {
                left: toggle,
                right: toggle,
                up: toggle,
                down: toggle,
                home: () => focus(true),
                end: () => focus(false),
              },
              { forFocus: true, repeat: true },
            )
          }}
          onFocusOut={blur}
        >
          {chip(t('folders.matchAll'), true)}
          {chip(t('folders.matchAny'), false)}
        </View>
        <Text style={{ ...MUTED_14, color: mutedFg() }}>{t('folders.matchSuffix')}</Text>
        <TextButton
          variant="ghost"
          size="sm"
          glyph="plus"
          label={t('folders.addCondition')}
          onPress={() =>
            change((r) => ({ ...r, conditions: [...r.conditions, defaultCondition()] }))
          }
        />
        <View style={{ flex: 1 }} />
        <Text
          class="tabular-nums transition-colors duration-300"
          style={{ ...MUTED_14, fontWeight: '500', color: primary() }}
        >
          {t('folders.matchedCount', { count: matched() })}
        </Text>
      </View>
      <Scroll style={{ flexShrink: 1, maxHeight: 300 }}>
        <View style={{ gap: 8 }}>
          {/* Rebuild list when row count changes (add/remove); editing field/op/value updates only that row. */}
          <Each of={Array.from({ length: count() }, (_, i) => i)}>
            {(i) => <ConditionRow draft={draft} index={i()} />}
          </Each>
        </View>
      </Scroll>
      <View style={{ height: 1, backgroundColor: border() }} />
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ ...MUTED_14, color: mutedFg() }}>{t('playlistsView.editor.sort')}</Text>
        <Select
          current={sortLabel(rule().sort)}
          label={t('playlistsView.editor.sort')}
          width={170}
          options={ALL_SORTS.map((o) => ({
            label: sortLabel(o),
            pick: () => change((r) => ({ ...r, sort: o })),
          }))}
        />
        <View style={{ width: 12 }} />
        <Text style={{ ...MUTED_14, color: mutedFg() }}>{t('playlistsView.editor.limit')}</Text>
        <TextInput
          small
          accessibilityLabel={t('playlistsView.editor.limit')}
          keyboardType="number-pad"
          defaultValue={
            untracked(rule).limit !== null && untracked(rule).limit !== undefined
              ? String(untracked(rule).limit)
              : ''
          }
          placeholder={t('playlistsView.editor.limitPlaceholder')}
          style={{ width: 80 }}
          onChange={(e) => {
            const n = Number.parseInt(e.value.trim(), 10)
            const limit = Number.isFinite(n) && n > 0 && /^\d+$/.test(e.value.trim()) ? n : null
            change((r) => ({ ...r, limit }))
          }}
        />
        <Text style={{ ...MUTED_14, color: mutedFg() }}>
          {t('playlistsView.editor.tracksUnit')}
        </Text>
      </View>
    </View>
  )
}

/** Single condition row: field, operator, value, unit, remove. */
function ConditionRow(props: { draft: Signal<Draft>; index: number }) {
  const get = () => props.draft().rule?.conditions[props.index] ?? defaultCondition()
  const change = (f: (c: Condition) => Condition) =>
    props.draft.update((d) => {
      if (!d.rule || props.index >= d.rule.conditions.length) {
        return d
      }
      const conditions = d.rule.conditions.slice()
      conditions[props.index] = f(conditions[props.index]!)
      return { ...d, rule: { ...d.rule, conditions } }
    })
  const remove = () =>
    props.draft.update((d) => {
      if (!d.rule) {
        return d
      }
      const conditions =
        d.rule.conditions.length > 1
          ? d.rule.conditions.filter((_, i) => i !== props.index)
          : [defaultCondition()]
      return { ...d, rule: { ...d.rule, conditions } }
    })
  return <ConditionEditor get={get} change={change} remove={remove} />
}

export interface ConditionEditorProps {
  get: () => Condition
  change: (f: (c: Condition) => Condition) => void
  remove?: (() => void) | null
}

/** Single condition editor row (field, operator, value, unit, remove): shared by smart playlists and folder filter. */
export function ConditionEditor(props: ConditionEditorProps) {
  const field = computed(() => props.get().field)
  const fieldOptions: Array<SelectOption> = ALL_FIELDS.map((f, i) => ({
    heading: i === 0 || fieldGroup(ALL_FIELDS[i - 1]!) !== fieldGroup(f) ? fieldGroup(f) : null,
    label: fieldLabel(f),
    pick: () =>
      props.change((c) => {
        // Genre must be picked from the list, so clear free-text value when switching to/from it.
        const value = fieldKind(c.field) !== fieldKind(f) || f === 'genre' ? '' : c.value
        const ops = fieldOps(f)
        const op = ops.includes(c.op) ? c.op : ops[0]!
        return { field: f, op, value }
      }),
  }))
  const unit = () => {
    const c = props.get()
    return fieldKind(c.field) === 'date' ? t('playlistsView.editor.inLastDays') : fieldUnit(c.field)
  }
  const invalid = () => {
    const c = props.get()
    return c.value.trim() !== '' && !isComplete(c)
  }
  const placeholder = (): string => {
    const f = field()
    switch (fieldKind(f)) {
      case 'text':
        return f === 'format' ? 'mp3 / flac / wav' : ''
      case 'number':
        return f === 'duration' ? '3:30' : t('playlistsView.editor.numberPlaceholder')
      case 'date':
        return t('playlistsView.editor.daysPlaceholder')
    }
  }
  return (
    // Row is 8pt taller than inputs so the 3pt focus ring isn't clipped by the scroll area.
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, padding: 4 }}>
      <If when={props.remove}>
        <IconButton
          name="close"
          size={16}
          label={t('playlistsView.editor.removeCondition')}
          tint={mutedFg()}
          onPress={() => props.remove!()}
        />
      </If>
      <Select
        current={fieldLabel(props.get().field)}
        label={t('playlistsView.editor.field')}
        width={120}
        options={fieldOptions}
      />
      {/* Operator depends on field: rebuild select when field changes. */}
      <Each of={[field()]}>
        {(f) => (
          <Select
            current={opLabel(props.get().op)}
            label={t('playlistsView.editor.operator')}
            width={110}
            options={fieldOps(f()).map((o) => ({
              label: opLabel(o),
              pick: () => props.change((c) => ({ ...c, op: o })),
            }))}
          />
        )}
      </Each>
      <View style={{ flex: 1, maxWidth: 320, flexDirection: 'row', alignItems: 'center' }}>
        {/* Value: genre uses existing library tags picker, others use text input; rebuild on field change, not while typing. */}
        <Each of={[field()]}>
          {(f) =>
            f() === 'genre' ? (
              <TagSelect
                current={() => props.get().value}
                pick={(v) => props.change((c) => ({ ...c, value: v }))}
              />
            ) : (
              <TextInput
                small
                accessibilityLabel={t('playlistsView.editor.value')}
                value={props.get().value}
                placeholder={placeholder()}
                style={{ flex: 1, minWidth: 80 }}
                onChange={(e) => props.change((c) => ({ ...c, value: e.value }))}
              />
            )
          }
        </Each>
      </View>
      <Text
        style={{
          width: 70,
          numberOfLines: 1,
          fontSize: 12,
          lineHeight: 12,
          color: invalid() ? destructive() : faint(),
        }}
      >
        {invalid() ? t('playlistsView.editor.invalid') : unit()}
      </Text>
    </View>
  )
}

/** Genre condition value: searchable picker of existing library tags (case-insensitively deduplicated, sorted lowercase). */
function TagSelect(props: { current: () => string; pick: (v: string) => void }) {
  const { libraryVersion } = useApp().library
  const tags = computed(() => {
    libraryVersion()
    const map = new Map<string, string>()
    for (const t of Library.knownTags()) {
      if (!map.has(t.toLowerCase())) {
        map.set(t.toLowerCase(), t)
      }
    }
    return [...map.entries()]
      .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .map((e) => e[1])
  })
  return (
    <BaseSelect
      style={{ flex: 1, minWidth: 0 }}
      items={tags().map((t) => ({ value: t, title: t }))}
      value={props.current() !== '' ? props.current() : null}
      searchable
      searchPlaceholder={t('playlistsView.editor.searchTag')}
      searchAccessibilityLabel={t('playlistsView.editor.searchTag')}
      accessibilityLabel={t('playlistsView.editor.value')}
      placement="bottom"
      align="start"
      offset={4}
      margin={8}
      onChange={(e) => {
        if (e.value !== null && e.value !== undefined) {
          props.pick(e.value)
        }
      }}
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
      itemStyle={{
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        fontSize: 13,
        lineHeight: 13,
        color: fg(),
      }}
      searchStyle={{ height: 32, paddingHorizontal: 10, fontSize: 13, color: fg() }}
      empty={
        <View style={{ height: 48, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
            {tags().length === 0
              ? t('playlistsView.editor.noTags')
              : t('playlistsView.editor.noMatchingTags')}
          </Text>
        </View>
      }
      trigger={
        <SelectTrigger
          current={props.current()}
          label={t('playlistsView.editor.value')}
          width={0}
          placeholder={t('playlistsView.editor.pickTag')}
        />
      }
    />
  )
}
