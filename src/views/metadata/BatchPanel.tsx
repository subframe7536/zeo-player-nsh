// Batch edit panel (formerly panel/batch.rs and batch_ops.rs in ui-view-metadata):
// three-state fields (keep / set to / use existing / clear) + batch cover + export entry;
// "Apply to N tracks" writes everything at once without a separate staging step.
import { cleanup, Scroll, signal, Text, untracked, View } from 'nsh'
import type { Signal } from 'nsh'
import { Select as BaseSelect } from 'nsh/base'
import { t } from 'nsh/i18n'
import { MetaTools } from 'zeo-native'
import type { TriInfo } from 'zeo-native'

import {
  ButtonShell,
  foreground,
  glyphSize,
  IconButton,
  TextButton,
} from '../../ui/components/Button'
import { Select, SelectTrigger } from '../../ui/components/Form'
import { TextInput } from '../../ui/components/TextInput'
import { CueBadge } from '../../ui/components/Tracks'
import { Icon } from '../../ui/icons/Icon'
import { isCuePath } from './rules'
import { border, fg, mutedFg, popover } from '../../ui/theme'

import { ExportDialog } from './ExportDialog'
import type { ExportWhat } from './ExportDialog'
import {
  formatBatchError,
  formatBatchFailure,
  Section,
  SectionTitle,
  tagFieldLabel,
  WrapRow,
} from './widgets'

type Tri = 'keep' | 'set' | 'existing' | 'clear'

const MODES: Array<Tri> = ['keep', 'set', 'existing', 'clear']
const modeLabel = (m: Tri) => t(`meta.batch.mode.${m}`)

const fieldLabel = tagFieldLabel

/** Batch cover: keep / replace with image (path) / remove. */
type CoverMode = { kind: 'keep' } | { kind: 'replace'; src: string } | { kind: 'remove' }

interface BatchDraft {
  modes: Record<string, Tri>
  values: Record<string, string>
  cover: CoverMode
  applying: boolean
  /** Failure list from the last apply (tooltip on the header button). */
  message: string | null
}

function hasChanges(d: BatchDraft): boolean {
  return (
    Object.entries(d.modes).some(([f, m]) =>
      m === 'keep' ? false : m === 'existing' ? (d.values[f] ?? '') !== '' : true,
    ) || d.cover.kind !== 'keep'
  )
}

/** Switch a field to `mode`: for "existing", keep the draft value if it is still a candidate, otherwise pick the first candidate. */
function setMode(d: BatchDraft, field: string, mode: Tri, candidates: Array<string>): BatchDraft {
  const modes = { ...d.modes, [field]: mode }
  const values = { ...d.values }
  if (mode === 'existing' && !candidates.includes(values[field] ?? '\u0000')) {
    if (candidates.length > 0) {
      values[field] = candidates[0] ?? ''
    } else {
      delete values[field]
    }
  }
  return { ...d, modes, values }
}

/** Batch edit panel. `paths` are the selected paths in display order. */
export function BatchPanel(props: { paths: Array<string>; onClose: () => void }) {
  const paths = props.paths
  const m = paths.length
  const draft = signal<BatchDraft>({
    modes: {},
    values: {},
    cover: { kind: 'keep' },
    applying: false,
    message: null,
  })
  // Feedback counter for successful apply: shows a checkmark on the button for 3s when non-zero.
  const applied = signal(0)
  let alive = true
  cleanup(() => (alive = false))
  const cueCount = paths.filter((p) => isCuePath(p)).length
  const allCue = cueCount === m
  const fields = MetaTools.triFields(allCue)
  // One crossing for every row: values/placeholders of all fields at once.
  const infos = MetaTools.triInfos(paths, fields)
  const infoOf = (field: string) =>
    infos[fields.indexOf(field)] ?? { placeholder: null, existing: [] as Array<string> }
  const exportOpen = signal<ExportWhat | null>(null)
  const apply = () => {
    const d = untracked(draft)
    draft.update((x) => ({ ...x, applying: true, message: null }))
    const cover =
      d.cover.kind === 'keep' ? 'keep' : d.cover.kind === 'remove' ? 'remove' : d.cover.src
    MetaTools.batchApply(paths, JSON.stringify({ modes: d.modes, values: d.values, cover })).then(
      (note) => {
        if (!alive) {
          return
        }
        draft.update((x) => ({
          ...x,
          applying: false,
          message: note !== null && note !== undefined ? formatBatchFailure(note) : null,
        }))
        if (note === null || note === undefined) {
          const seq = untracked(applied) + 1
          applied.set(seq)
          setTimeout(() => {
            if (alive && untracked(applied) === seq) {
              applied.set(0)
            }
          }, 3000)
        }
      },
      (error) =>
        alive &&
        draft.update((x) => ({
          ...x,
          applying: false,
          message: formatBatchError(String(error instanceof Error ? error.message : error)),
        })),
    )
  }
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        style={{
          height: 36,
          paddingHorizontal: 16,
          borderBottomWidth: 1,
          borderBottomColor: border(),
          flexDirection: 'row',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <Text style={{ fontSize: 15, lineHeight: 15, fontWeight: '600', color: fg() }}>
          {t('meta.batch.title')}
        </Text>
        <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
            {cueCount > 0 && !allCue
              ? t('meta.batch.selectedCue', { count: m, cue: cueCount })
              : t('meta.batch.selected', { count: m })}
          </Text>
          <If when={cueCount > 0}>
            <CueBadge />
          </If>
        </View>
        <Each
          of={[
            applied() !== 0
              ? 'ok'
              : draft().applying
                ? 'applying'
                : draft().message
                  ? 'failed'
                  : 'idle',
          ]}
        >
          {(look) =>
            look() === 'ok' ? (
              <ButtonShell
                variant="default"
                size="xs"
                accessibilityLabel={t('meta.batch.applied')}
                disabled
              >
                <Icon name="check" size={glyphSize('xs')} color={foreground('default')} />
              </ButtonShell>
            ) : (
              <TextButton
                variant={look() === 'failed' ? 'destructive' : 'default'}
                size="xs"
                label={
                  look() === 'applying'
                    ? t('meta.batch.applying')
                    : look() === 'failed'
                      ? t('meta.batch.retry')
                      : t('meta.batch.applyTo', { count: m })
                }
                accessibilityLabel={t('meta.batch.applyLabel')}
                tip={look() === 'failed' ? draft().message : null}
                disabled={draft().applying || !hasChanges(draft())}
                onPress={apply}
              />
            )
          }
        </Each>
        <IconButton
          name="close"
          size={12}
          label={t('common.close')}
          tint={mutedFg()}
          onPress={props.onClose}
        />
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            paddingHorizontal: 16,
            paddingTop: 16,
            paddingBottom: 16,
            gap: 18,
            overflow: 'hidden',
          }}
        >
          <If when={cueCount > 0}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: mutedFg() }}>
              {allCue
                ? t('meta.batch.cueAllNote')
                : t('meta.batch.cueMixedNote', { cue: cueCount })}
            </Text>
          </If>
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <SectionTitle title={t('meta.batch.fieldsSection')} style={{ flex: 1 }} />
              <Select
                current={t('meta.batch.setAll')}
                label={t('meta.batch.setAll')}
                width={112}
                options={MODES.map((mode) => ({
                  label: modeLabel(mode),
                  pick: () =>
                    draft.update((d) =>
                      fields.reduce(
                        (acc, f) =>
                          setMode(
                            acc,
                            f,
                            mode,
                            mode === 'existing' ? infoOf(f).existing : [],
                          ),
                        d,
                      ),
                    ),
                }))}
              />
            </View>
            <View style={{ gap: 10 }}>
              <Each of={fields}>{(f) => <TriRow field={f()} info={infoOf(f())} draft={draft} />}</Each>
            </View>
          </View>
          <CoverModeRow draft={draft} />
          <Section title={t('meta.batch.fileSection')}>
            <WrapRow label={t('meta.batch.exportLabel')}>
              <TextButton
                variant="outline"
                size="sm"
                label={t('meta.batch.exportLyrics')}
                onPress={() => exportOpen.set('lyrics')}
              />
              <TextButton
                variant="outline"
                size="sm"
                label={t('meta.batch.exportCover')}
                onPress={() => exportOpen.set('cover')}
              />
            </WrapRow>
          </Section>
        </View>
      </Scroll>
      <If when={exportOpen()}>
        {(what) => (
          <ExportDialog what={what()} paths={paths} onClose={() => exportOpen.set(null)} />
        )}
      </If>
    </View>
  )
}

/** Field row: label + mode dropdown + right-side control (an existing-values dropdown
 * when "use existing" is selected, otherwise an input — writable only for "set to",
 * with a placeholder showing the shared value or "Multiple values"). */
function TriRow(props: { field: string; info: TriInfo; draft: Signal<BatchDraft> }) {
  const label = fieldLabel(props.field)
  const info = props.info
  const mode = () => props.draft().modes[props.field] ?? 'keep'
  return (
    <WrapRow label={label}>
      <Select
        current={modeLabel(mode())}
        label={label}
        width={112}
        options={MODES.map((m) => ({
          label: modeLabel(m),
          pick: () => props.draft.update((d) => setMode(d, props.field, m, info.existing)),
        }))}
      />
      <View style={{ flex: 1, minWidth: 120, flexDirection: 'row' }}>
        <If
          when={mode() === 'existing'}
          else={
            <TextInput
              small
              accessibilityLabel={t('meta.batch.inputLabel', { label })}
              placeholder={info.placeholder ?? t('meta.batch.multiValues')}
              defaultValue={untracked(props.draft).values[props.field] ?? ''}
              readonly={mode() !== 'set' || props.draft().applying}
              style={{ flex: 1, minWidth: 0 }}
              onChange={(e) =>
                props.draft.update((d) => ({
                  ...d,
                  values: { ...d.values, [props.field]: e.value },
                }))
              }
            />
          }
        >
          <ExistingSelect
            label={label}
            field={props.field}
            existing={info.existing}
            draft={props.draft}
          />
        </If>
      </View>
    </WrapRow>
  )
}

/** Existing-values dropdown: deduplicated non-empty values for this field across the selected tracks. */
function ExistingSelect(props: {
  label: string
  field: string
  existing: Array<string>
  draft: Signal<BatchDraft>
}) {
  const current = () => props.draft().values[props.field] ?? ''
  return (
    <BaseSelect
      style={{ flex: 1, minWidth: 0 }}
      items={props.existing.map((v) => ({ value: v, title: v }))}
      value={current() !== '' ? current() : null}
      accessibilityLabel={t('meta.batch.existingLabel', { label: props.label })}
      placement="bottom"
      align="start"
      offset={4}
      margin={8}
      onChange={(e) => {
        if (e.value !== null && e.value !== undefined) {
          props.draft.update((d) => ({
            ...d,
            values: { ...d.values, [props.field]: e.value! },
          }))
        }
      }}
      popupClass="shadow-lg"
      popupStyle={{
        minWidth: 160,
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
      empty={
        <View style={{ height: 48, alignItems: 'center', justifyContent: 'center' }}>
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
            {t('meta.batch.noExisting')}
          </Text>
        </View>
      }
      trigger={
        <SelectTrigger
          current={current()}
          label={t('meta.batch.existingLabel', { label: props.label })}
          width={0}
          placeholder={
            props.existing.length > 0 ? t('meta.batch.pickExisting') : t('meta.batch.noExisting')
          }
        />
      }
    />
  )
}

/** Batch cover row: keep / replace... (staged via file picker) / remove; shows description and "Undo" once staged. */
function CoverModeRow(props: { draft: Signal<BatchDraft> }) {
  const pick = async () => {
    const file = await MetaTools.pickFile(
      t('meta.single.pickCoverTitle'),
      t('meta.single.pickCoverFilter'),
      ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
    )
    if (file !== null && file !== undefined && MetaTools.coverOk(file)) {
      props.draft.update((d) => ({ ...d, cover: { kind: 'replace', src: file } }))
    }
  }
  const cover = () => props.draft().cover
  return (
    <WrapRow label={t('meta.fields.pictures')}>
      <If
        when={cover().kind === 'keep'}
        else={
          <View
            style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 8 }}
          >
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                numberOfLines: 1,
                fontSize: 12,
                lineHeight: 12,
                color: fg(),
              }}
            >
              {(() => {
                const c = cover()
                return c.kind === 'replace'
                  ? t('meta.batch.replaceWith', { name: c.src.split(/[\\/]/).pop() ?? c.src })
                  : t('meta.single.removeCover')
              })()}
            </Text>
            <TextButton
              variant="ghost"
              size="sm"
              label={t('meta.batch.undo')}
              onPress={() => props.draft.update((d) => ({ ...d, cover: { kind: 'keep' } }))}
            />
          </View>
        }
      >
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <TextButton
            variant="outline"
            size="sm"
            label={t('meta.batch.replaceEllipsis')}
            onPress={() => void pick()}
          />
          <TextButton
            variant="outline"
            size="sm"
            label={t('meta.batch.remove')}
            onPress={() => props.draft.update((d) => ({ ...d, cover: { kind: 'remove' } }))}
          />
        </View>
      </If>
    </WrapRow>
  )
}
