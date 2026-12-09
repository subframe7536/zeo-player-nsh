// Single-track edit panel (formerly panel/single.rs, rows.rs, tech.rs, and edits.rs in
// ui-view-metadata): full-field editing + inline rename in header + always-open
// "Audio Properties" section. Inputs are uncontrolled (`defaultValue` only applies on mount);
// field values are seeded from the library index for instant frame-0 display, then
// filled in once full tags are read from disk in the background.
import { cleanup, Clipboard, computed, Scroll, signal, Text, untracked, View } from 'nsh'
import type { Signal } from 'nsh'
import { t } from 'nsh/i18n'
import { MetaTable, MetaTools, Tags } from 'zeo-native'
import type { FullRow } from 'zeo-native'

import { coverForAlways, moveSelected } from '../../store'
import {
  ButtonShell,
  foreground,
  glyphSize,
  IconButton,
  RADIUS_MD,
  TextButton,
  Tip,
} from '../../ui/components/Button'
import { Cover } from '../../ui/components/Cover'
import { TextArea, TextAreaHeight, TextInput } from '../../ui/components/TextInput'
import { CueBadge } from '../../ui/components/Tracks'
import { Icon } from '../../ui/icons/Icon'
import {
  border,
  card,
  destructive,
  faint,
  fg,
  hover,
  input,
  mutedFg,
  primary,
} from '../../ui/theme'

import { GenreInput } from './GenreInput'
import {
  formatBatchError,
  formatRenameError,
  LabelCell,
  LoadingInput,
  Section,
  WrapRow,
} from './widgets'

/** Field IDs (same order as Rust `TagField::ALL`). */
export const FIELD_IDS = [
  'Title',
  'Artist',
  'Album',
  'AlbumArtist',
  'Genre',
  'Year',
  'Track',
  'TrackTotal',
  'Disc',
  'DiscTotal',
  'Composer',
  'Comment',
  'Lyrics',
  'Conductor',
  'Lyricist',
  'Publisher',
  'Copyright',
  'Rating',
  'TrackGain',
  'TrackPeak',
  'AlbumGain',
  'AlbumPeak',
] as const

export type Fields = Record<string, string>

/** Cover change: replace with local image / remove. */
export type CoverChange = { kind: 'replace'; src: string } | { kind: 'remove' }

export type SaveStatus =
  | { kind: 'idle' }
  | { kind: 'saving' }
  | { kind: 'saved' }
  | { kind: 'error'; message: string }

interface SingleDraft {
  path: string
  original: Fields
  values: Fields
  cover: CoverChange | null
  status: SaveStatus
}

export function coverEditJson(cover: CoverChange | null) {
  return cover === null || cover === undefined
    ? null
    : cover.kind === 'remove'
      ? { kind: 'remove' }
      : { kind: 'replace', src: cover.src }
}

export function diffFieldEdits(
  original: Fields,
  values: Fields,
  skip?: (id: string) => boolean,
  requirePresent = false,
): Array<[string, unknown]> {
  const fields: Array<[string, unknown]> = []
  for (const id of FIELD_IDS) {
    if (skip?.(id)) {
      continue
    }
    if (requirePresent && !(id in values)) {
      continue
    }
    const old = original[id] ?? ''
    const next = (values[id] ?? '').trim()
    if (next === old) {
      continue
    }
    fields.push([id, next === '' ? 'clear' : { set: next }])
  }
  return fields
}

export async function pickLyricsText(): Promise<
  { ok: true; text: string } | { ok: false; error: string } | null
> {
  const file = await MetaTools.pickFile(
    t('meta.single.pickLyricsTitle'),
    t('meta.single.pickLyricsFilter'),
    ['lrc', 'txt'],
  )
  if (file === null || file === undefined) {
    return null
  }
  try {
    const text = MetaTools.readTextFile(file)
    if (text.trim() === '') {
      return { ok: false, error: t('meta.single.lyricsEmptyErr') }
    }
    return { ok: true, text }
  } catch (error) {
    return {
      ok: false,
      error: formatBatchError(String(error instanceof Error ? error.message : error)),
    }
  }
}

/** Draft -> write-back edits JSON (unchanged fields omitted; cleared fields become "clear"). */
export function editsJson(
  path: string,
  original: Fields,
  values: Fields,
  cover: CoverChange | null,
): string | null {
  const cue = Tags.isCue(path)
  const fields = diffFieldEdits(original, values, (id) => cue && !Tags.cueEditable(id), true)
  const c = coverEditJson(cover)
  if (fields.length === 0 && (c === null || c === undefined)) {
    return null
  }
  return JSON.stringify(cue ? { fields, coverFile: c } : { fields, cover: c })
}

/** All field values are valid (year, track/disc numbers, rating, ReplayGain / peak). */
export function allValid(values: Fields): boolean {
  return Object.entries(values).every(([id, v]) => Tags.valid(id, v))
}

function stemOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(0, dot) : name
}

function extOf(path: string): string | null {
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  return dot > 0 ? name.slice(dot + 1).replace(/#.*/s, '') : null
}

function fieldsOf(row: FullRow): Fields {
  const out: Fields = {}
  row.ids.forEach((id, i) => (out[id] = row.values[i] ?? ''))
  return out
}

/** Single-track edit panel. `fresh`: rebuilt after tag-history restore where index and cache may be stale; read directly from disk. */
export function SinglePanel(props: { path: string; fresh: boolean; onClose: () => void }) {
  const path = props.path
  const cue = Tags.isCue(path)
  const seed: Fields = {}
  if (!props.fresh) {
    MetaTable.entryFields(path).forEach((v, i) => {
      const id = FIELD_IDS[i]
      if (id !== undefined) {
        seed[id] = v
      }
    })
  }
  const draft = signal<SingleDraft>({
    path,
    original: seed,
    values: { ...seed },
    cover: null,
    status: { kind: 'idle' },
  })
  const full = signal<FullRow | null>(null)
  let alive = true
  cleanup(() => (alive = false))
  void Tags.readRow(path).then((row) => {
    if (!alive) {
      return
    }
    const fields = fieldsOf(row)
    draft.update((d) => {
      const values = { ...d.values }
      for (const [id, v] of Object.entries(fields)) {
        if (values[id] === d.original[id] || !(id in values)) {
          values[id] = v
        }
      }
      return { ...d, values, original: fields }
    })
    full.set(row)
  })
  const ready = () =>
    Object.keys(draft().values).length > 0 || (full() !== null && full() !== undefined)
  const lyricsRemount = signal(0)
  const name = path.split(/[\\/]/).pop() ?? path
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <SingleHeader
        path={path}
        fileLabel={name}
        draft={draft}
        ready={ready}
        onClose={props.onClose}
      />
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View
          style={{
            paddingHorizontal: 16,
            paddingTop: 14,
            paddingBottom: 16,
            gap: 12,
            overflow: 'hidden',
          }}
        >
          <If when={cue}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: mutedFg() }}>
              {t('meta.single.cueNote')}
            </Text>
          </If>
          <View style={{ gap: 18 }}>
            <Section title={t('meta.table.groupBasic')}>
              <FieldRow label={t('meta.fields.title')} id="Title" draft={draft} ready={ready} />
              <FieldRow label={t('meta.fields.artist')} id="Artist" draft={draft} ready={ready} />
              <FieldRow label={t('meta.fields.album')} id="Album" draft={draft} ready={ready} />
              <FieldRow
                label={t('meta.fields.album_artist')}
                id="AlbumArtist"
                draft={draft}
                ready={ready}
              />
              <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
                <View style={{ width: 72, paddingTop: 8 }}>
                  <LabelCell label={t('meta.fields.genre')} />
                </View>
                <If when={ready()} else={<LoadingInput small />}>
                  <GenreInput
                    value={() => draft().values.Genre ?? ''}
                    onChange={(raw) => edit(draft, 'Genre', raw)}
                    disabled={() => draft().status.kind === 'saving'}
                  />
                </If>
              </View>
              <NumberRow
                label={t('meta.fields.year')}
                ids={['Year']}
                width={64}
                draft={draft}
                ready={ready}
              />
              <NumberRow
                label={t('meta.fields.trackPair')}
                ids={['Track', 'TrackTotal']}
                labels={[t('meta.fields.track_number'), t('meta.fields.track_total')]}
                width={56}
                draft={draft}
                ready={ready}
              />
              <NumberRow
                label={t('meta.fields.discPair')}
                ids={['Disc', 'DiscTotal']}
                labels={[t('meta.fields.disc_number'), t('meta.fields.discs_total')]}
                width={56}
                draft={draft}
                ready={ready}
              />
              <CoverRow draft={draft} ready={ready} />
              <MultiRow
                label={t('meta.fields.lyrics')}
                id="Lyrics"
                min={140}
                max={260}
                draft={draft}
                ready={ready}
                remount={lyricsRemount}
              />
              <ImportLyricsRow draft={draft} remount={lyricsRemount} />
              <MultiRow
                label={t('meta.fields.comment')}
                id="Comment"
                min={64}
                max={120}
                draft={draft}
                ready={ready}
              />
            </Section>
            <Section title={t('meta.table.groupCredits')}>
              <FieldRow
                label={t('meta.fields.composer')}
                id="Composer"
                draft={draft}
                ready={ready}
              />
              <FieldRow
                label={t('meta.fields.conductor')}
                id="Conductor"
                draft={draft}
                ready={ready}
              />
              <FieldRow
                label={t('meta.fields.lyricist')}
                id="Lyricist"
                draft={draft}
                ready={ready}
              />
              <FieldRow
                label={t('meta.fields.publisher')}
                id="Publisher"
                draft={draft}
                ready={ready}
              />
              <FieldRow
                label={t('meta.fields.copyright')}
                id="Copyright"
                draft={draft}
                ready={ready}
              />
              <RatingRow draft={draft} ready={ready} />
            </Section>
            <Section title="ReplayGain">
              <NumberRow
                label={t('meta.fields.track_replay_gain')}
                ids={['TrackGain']}
                width={88}
                draft={draft}
                ready={ready}
              />
              <NumberRow
                label={t('meta.fields.track_replay_peak')}
                ids={['TrackPeak']}
                width={88}
                draft={draft}
                ready={ready}
              />
              <NumberRow
                label={t('meta.fields.album_replay_gain')}
                ids={['AlbumGain']}
                width={88}
                draft={draft}
                ready={ready}
              />
              <NumberRow
                label={t('meta.fields.album_replay_peak')}
                ids={['AlbumPeak']}
                width={88}
                draft={draft}
                ready={ready}
              />
            </Section>
            <TechSection path={path} full={full} />
          </View>
        </View>
      </Scroll>
    </View>
  )
}

const isSaving = (d: SingleDraft) => d.status.kind === 'saving'

function edit(draft: Signal<SingleDraft>, id: string, value: string) {
  draft.update((d) => ({
    ...d,
    values: { ...d.values, [id]: value },
    status: d.status.kind === 'saved' ? { kind: 'idle' } : d.status,
  }))
}

/** Fields that cannot be edited for CUE tracks: dimmed and read-only. */
const cueReadonly = (path: string, id: string) => Tags.isCue(path) && !Tags.cueEditable(id)

/** Row of `label + input`. */
function FieldRow(props: {
  label: string
  id: string
  draft: Signal<SingleDraft>
  ready: () => boolean
}) {
  const ro = cueReadonly(untracked(props.draft).path, props.id)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <LabelCell label={props.label} />
      <If when={props.ready()} else={<LoadingInput small />}>
        <TextInput
          small
          accessibilityLabel={props.label}
          defaultValue={untracked(props.draft).values[props.id] ?? ''}
          readonly={ro || isSaving(props.draft())}
          style={{ flex: 1, minWidth: 0, opacity: ro ? 0.55 : 1 }}
          onChange={(e) => edit(props.draft, props.id, e.value)}
        />
      </If>
    </View>
  )
}

/** Row of `label + fixed-width numeric input(s)` (one or two, separated by `/` when paired). */
function NumberRow(props: {
  label: string
  ids: Array<string>
  labels?: Array<string>
  width: number
  draft: Signal<SingleDraft>
  ready: () => boolean
}) {
  const input = (id: string, label: string) => {
    const ro = cueReadonly(untracked(props.draft).path, id)
    return (
      <TextInput
        small
        accessibilityLabel={label}
        defaultValue={untracked(props.draft).values[id] ?? ''}
        readonly={ro || isSaving(props.draft())}
        style={{ width: props.width, opacity: ro ? 0.55 : 1 }}
        onChange={(e) => edit(props.draft, id, e.value)}
      />
    )
  }
  const slash = <Text style={{ fontSize: 13, lineHeight: 13, color: faint() }}>/</Text>
  const pair = props.ids.length === 2
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <LabelCell label={props.label} />
      <If
        when={props.ready()}
        else={
          pair ? (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <LoadingInput small width={props.width} />
              {slash}
              <LoadingInput small width={props.width} />
            </View>
          ) : (
            <LoadingInput small width={props.width} />
          )
        }
      >
        <If when={pair} else={input(props.ids[0]!, props.label)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            {input(props.ids[0]!, props.labels![0]!)}
            {slash}
            {input(props.ids[1]!, props.labels![1]!)}
          </View>
        </If>
      </If>
    </View>
  )
}

/** Multiline input (comment / lyrics): grows with text up to `max`, then scrolls internally;
 * remounts with updated draft value whenever `remount` changes. */
function MultiRow(props: {
  label: string
  id: string
  min: number
  max: number
  draft: Signal<SingleDraft>
  ready: () => boolean
  remount?: () => number
}) {
  const ro = cueReadonly(untracked(props.draft).path, props.id)
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
      <View style={{ width: 72, paddingTop: 8 }}>
        <LabelCell label={props.label} />
      </View>
      <If
        when={props.ready()}
        else={
          <View
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: props.min,
              maxHeight: props.max,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: RADIUS_MD,
              borderWidth: 1,
              borderColor: input(),
              backgroundColor: card(),
              overflow: 'hidden',
            }}
          >
            <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: faint() }}>
              {t('meta.loading')}
            </Text>
          </View>
        }
      >
        <Each of={[props.remount?.() ?? 0]}>
          {() => (
            <TextArea
              height={TextAreaHeight.Grow(props.min, props.max)}
              accessibilityLabel={props.label}
              defaultValue={untracked(props.draft).values[props.id] ?? ''}
              readonly={ro || isSaving(props.draft())}
              style={{ flex: 1, minWidth: 0, opacity: ro ? 0.55 : 1 }}
              onChange={(e) => edit(props.draft, props.id, e.value)}
            />
          )}
        </Each>
      </If>
    </View>
  )
}

/** "Import from file" under the lyrics input: pick `.lrc` / `.txt`, auto-detect encoding, and replace the lyrics draft. */
function ImportLyricsRow(props: { draft: Signal<SingleDraft>; remount: Signal<number> }) {
  const cue = Tags.isCue(untracked(props.draft).path)
  const pick = async () => {
    const res = await pickLyricsText()
    if (!res) {
      return
    }
    if (!res.ok) {
      props.draft.update((d) => ({ ...d, status: { kind: 'error', message: res.error } }))
      return
    }
    props.draft.update((d) => ({
      ...d,
      values: { ...d.values, Lyrics: res.text },
      status: { kind: 'idle' },
    }))
    props.remount.update((r) => r + 1)
  }
  return (
    <WrapRow label="">
      <TextButton
        variant="outline"
        size="sm"
        label={t('meta.single.importLyrics')}
        disabled={cue || isSaving(props.draft())}
        onPress={() => void pick()}
      />
    </WrapRow>
  )
}

/** Rating: 5 stars; clicking the active star clears it. */
function RatingRow(props: { draft: Signal<SingleDraft>; ready: () => boolean }) {
  const cue = Tags.isCue(untracked(props.draft).path)
  const rating = () => Number.parseInt(props.draft().values.Rating ?? '', 10) || 0
  const star = (n: number, filled: boolean, interactive: boolean) => (
    <View
      role={interactive ? 'button' : undefined}
      accessibilityLabel={interactive ? t('meta.single.rateStar', { n }) : undefined}
      onPress={
        interactive
          ? () =>
              edit(
                props.draft,
                'Rating',
                untracked(props.draft).values.Rating === String(n) ? '' : String(n),
              )
          : undefined
      }
      hoverStyle={interactive ? { backgroundColor: hover() } : undefined}
      style={{
        width: 22,
        height: 22,
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 4,
        cursor: interactive ? 'pointer' : undefined,
      }}
    >
      <Text style={{ fontSize: 16, lineHeight: 16, color: filled ? primary() : faint() }}>
        {filled ? '★' : '☆'}
      </Text>
    </View>
  )
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <LabelCell label={t('meta.fields.rating')} />
      <If
        when={props.ready()}
        else={
          <View style={{ flexDirection: 'row', gap: 2 }}>
            <Each of={[1, 2, 3, 4, 5]}>{(n) => star(n(), false, false)}</Each>
          </View>
        }
      >
        <If
          when={cue}
          else={
            <View style={{ flexDirection: 'row', gap: 2 }}>
              <Each of={[1, 2, 3, 4, 5]}>{(n) => star(n(), rating() >= n(), true)}</Each>
            </View>
          }
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, opacity: 0.55 }}>
            <Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>
              {t('meta.single.cueNoRating')}
            </Text>
          </View>
        </If>
      </If>
    </View>
  )
}

/** Cover row: thumbnail + replace / remove. */
function CoverRow(props: { draft: Signal<SingleDraft>; ready: () => boolean }) {
  const d = () => props.draft()
  const cue = Tags.isCue(untracked(props.draft).path)
  const src = () => {
    const c = d().cover
    if (c?.kind === 'replace') {
      return c.src
    }
    if (c?.kind === 'remove') {
      return null
    }
    return coverForAlways(d().path, 80)
  }
  const busy = () => !props.ready() || isSaving(d())
  const pick = async () => {
    if (!untracked(props.ready)) {
      return
    }
    const file = await MetaTools.pickFile(
      t('meta.single.pickCoverTitle'),
      t('meta.single.pickCoverFilter'),
      ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
    )
    if (file === null || file === undefined) {
      return
    }
    if (!MetaTools.coverOk(file)) {
      props.draft.update((x) => ({
        ...x,
        status: { kind: 'error', message: t('meta.single.unsupportedImageErr') },
      }))
      return
    }
    props.draft.update((x) => ({
      ...x,
      cover: { kind: 'replace', src: file },
      status: { kind: 'idle' },
    }))
  }
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <LabelCell label={t('meta.fields.pictures')} />
      <Cover src={src()} size={80} radius={8} />
      <View style={{ gap: 6 }}>
        <TextButton
          variant="outline"
          size="sm"
          label={t('meta.single.replaceCover')}
          disabled={busy()}
          onPress={() => void pick()}
        />
        <TextButton
          variant="outline"
          size="sm"
          label={t('meta.single.removeCover')}
          disabled={busy()}
          onPress={() =>
            props.draft.update((x) => ({
              ...x,
              cover: { kind: 'remove' },
              status: x.status.kind === 'saved' ? { kind: 'idle' } : x.status,
            }))
          }
        />
        <If when={cue}>
          <Text style={{ fontSize: 11, lineHeight: 13, color: faint() }}>
            {t('meta.single.cueCoverHint')}
          </Text>
        </If>
      </View>
    </View>
  )
}

/** Header: normal mode ("filename + edit + save + close"); rename mode ("stem input + .ext + confirm + cancel"). */
function SingleHeader(props: {
  path: string
  fileLabel: string
  draft: Signal<SingleDraft>
  ready: () => boolean
  onClose: () => void
}) {
  const stem = stemOf(props.path)
  const ext = extOf(props.path)
  const cue = Tags.isCue(props.path)
  const renaming = signal(false)
  const nameInput = signal(stem)
  const err = signal<string | null>(null)
  const busy = signal(false)
  const commit = () => {
    if (untracked(busy) || !untracked(renaming)) {
      return
    }
    const check = MetaTools.checkName(props.path, untracked(nameInput))
    if (check.status === 'error') {
      err.set(
        check.message !== null && check.message !== undefined
          ? formatRenameError(check.message)
          : null,
      )
      return
    }
    if (check.status === 'unchanged') {
      err.set(null)
      renaming.set(false)
      return
    }
    busy.set(true)
    err.set(null)
    MetaTools.renameOne(props.path, untracked(nameInput)).then(
      (dest) => {
        busy.set(false)
        renaming.set(false)
        // Swap key in selection set so the panel rebuilds for the new path.
        moveSelected([[props.path, dest]])
      },
      (error) => {
        busy.set(false)
        err.set(formatRenameError(String(error instanceof Error ? error.message : error)))
      },
    )
  }
  return (
    <View
      style={{
        height: 36,
        paddingHorizontal: 16,
        borderBottomWidth: 1,
        borderBottomColor: border(),
      }}
    >
      <View style={{ height: '100%', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <If
          when={renaming()}
          else={
            <>
              <View
                style={{ flex: 1, minWidth: 0, flexDirection: 'row', alignItems: 'center', gap: 6 }}
              >
                <If when={cue}>
                  <CueBadge />
                </If>
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    numberOfLines: 1,
                    fontSize: 13,
                    lineHeight: 13,
                    fontWeight: '600',
                    color: fg(),
                  }}
                >
                  {props.fileLabel}
                </Text>
                <IconButton
                  name="edit"
                  size={12}
                  label={t('common.rename')}
                  tint={mutedFg()}
                  disabled={cue || !props.ready() || busy()}
                  onPress={() => {
                    nameInput.set(stem)
                    err.set(null)
                    renaming.set(true)
                  }}
                />
              </View>
              <SaveButton draft={props.draft} ready={props.ready} />
              <IconButton
                name="close"
                size={12}
                label={t('common.close')}
                tint={mutedFg()}
                onPress={props.onClose}
              />
            </>
          }
        >
          <TextInput
            small
            accessibilityLabel={t('meta.fields.file_name')}
            autoFocus
            defaultValue={untracked(nameInput)}
            readonly={busy()}
            style={{ flex: 1, minWidth: 0, height: 24, paddingVertical: 0, fontSize: 12 }}
            onChange={(e) => {
              nameInput.set(e.value)
              const c = MetaTools.checkName(props.path, e.value)
              err.set(c.status === 'error' ? (c.message ?? null) : null)
            }}
            onSubmit={commit}
            onBlur={commit}
          />
          <If when={ext !== null && ext !== undefined}>
            <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{`.${ext}`}</Text>
          </If>
          <If when={err() !== null && err() !== undefined}>
            <View
              accessible
              accessibilityLabel={t('meta.single.renameFailed')}
              tooltip={<Tip text={err() ?? ''} />}
              style={{ flexShrink: 0 }}
            >
              <Icon name="info" size={14} color={destructive()} />
            </View>
          </If>
          <IconButton
            name="check"
            size={12}
            label={t('meta.single.finishRename')}
            tint={mutedFg()}
            disabled={busy() || (err() !== null && err() !== undefined)}
            onPress={commit}
          />
          <IconButton
            name="close"
            size={12}
            label={t('meta.single.cancelRename')}
            tint={mutedFg()}
            disabled={busy()}
            onPress={() => {
              err.set(null)
              nameInput.set(stem)
              renaming.set(false)
            }}
          />
        </If>
      </View>
    </View>
  )
}

/** Header "Save" button: "Saving..." while saving, checkmark when saved (until next edit), red "Save failed" with reason tooltip on error. */
function SaveButton(props: { draft: Signal<SingleDraft>; ready: () => boolean }) {
  const d = () => props.draft()
  const edits = computed(() => editsJson(d().path, d().original, d().values, d().cover))
  const look = () => {
    const st = d().status
    if (st.kind === 'saved' && edits() !== null && edits() !== undefined) {
      return 'idle'
    }
    return st.kind
  }
  const errTip = () => {
    const st = d().status
    return st.kind === 'error' ? st.message : ''
  }
  const blocked = () =>
    !props.ready() ||
    isSaving(d()) ||
    !allValid(d().values) ||
    edits() === null ||
    edits() === undefined
  const save = () => {
    const x = untracked(props.draft)
    const json = editsJson(x.path, x.original, x.values, x.cover)
    if (json === null || json === undefined) {
      return
    }
    props.draft.update((v) => ({ ...v, status: { kind: 'saving' } }))
    Tags.save(x.path, json).then(
      () =>
        props.draft.update((v) => ({
          ...v,
          status: { kind: 'saved' },
          original: { ...v.original, ...v.values },
          cover: null,
        })),
      (error) =>
        props.draft.update((v) => ({
          ...v,
          status: {
            kind: 'error',
            message: String(error instanceof Error ? error.message : error),
          },
        })),
    )
  }
  return (
    <Each of={[look()]}>
      {(l) =>
        l() === 'saving' ? (
          <TextButton
            variant="default"
            size="xs"
            label={t('meta.single.saving')}
            accessibilityLabel={t('common.save')}
            disabled
            onPress={() => {}}
          />
        ) : l() === 'saved' ? (
          <ButtonShell
            variant="default"
            size="xs"
            accessibilityLabel={t('meta.single.saved')}
            disabled
          >
            <Icon name="check" size={glyphSize('xs')} color={foreground('default')} />
          </ButtonShell>
        ) : l() === 'error' ? (
          <TextButton
            variant="destructive"
            size="xs"
            label={t('meta.single.saveFailed')}
            accessibilityLabel={t('common.save')}
            tip={errTip()}
            disabled={blocked()}
            onPress={save}
          />
        ) : (
          <TextButton
            variant="default"
            size="xs"
            label={t('common.save')}
            accessibilityLabel={t('common.save')}
            disabled={blocked()}
            onPress={save}
          />
        )
      }
    </Each>
  )
}

/** "Audio Properties" section: always open, copy button at the end of each row; ends with "Folder". */
function TechSection(props: { path: string; full: () => FullRow | null }) {
  const lines = MetaTools.tech(props.path)
  const folder = (() => {
    const i = Math.max(props.path.lastIndexOf('/'), props.path.lastIndexOf('\\'))
    return i > 0 ? props.path.slice(0, i) : ''
  })()
  return (
    <Section title={t('meta.single.audioSection')}>
      <If when={lines.length > 0}>
        <>
          <Each of={lines.slice(0, 2)}>
            {(l) => (
              <TechLine
                label={t(`meta.tech.${l().key}` as Parameters<typeof t>[0])}
                value={() => l().value}
              />
            )}
          </Each>
          <TechLine
            label={t('meta.single.tagType')}
            value={() => props.full()?.tagType ?? t('meta.single.none')}
          />
          <Each of={lines.slice(2)}>
            {(l) => (
              <TechLine
                label={t(`meta.tech.${l().key}` as Parameters<typeof t>[0])}
                value={() => l().value}
              />
            )}
          </Each>
        </>
      </If>
      <TechLine
        label={t('meta.single.addedAt')}
        value={() => {
          const at = props.full()?.addedAt
          return at !== null && at !== undefined ? MetaTools.formatDatetime(at) : '—'
        }}
      />
      <TechLine label={t('meta.single.folder')} value={() => folder} />
    </Section>
  )
}

/** Technical property row: 72pt label + value + copy button. */
function TechLine(props: { label: string; value: () => string }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ width: 72, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
        {props.label}
      </Text>
      <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: fg() }}>
        {props.value()}
      </Text>
      <ButtonShell
        variant="ghost"
        size="icon-xs"
        accessibilityLabel={t('meta.single.copyField', { label: props.label })}
        onPress={() => void Clipboard.writeText(untracked(props.value))}
      >
        <Icon name="copy" size={11} color={mutedFg()} />
      </ButtonShell>
    </View>
  )
}
