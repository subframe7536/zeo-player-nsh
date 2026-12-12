// "Edit Metadata" dialog (formerly ui-view-edit-info): single-track tag editor with a
// scrollable form containing the file card (cover + file info + cover save target),
// online match card, tag fields, and lyrics; saving goes through `Tags.save`
// (atomic write-back + index refresh + reload current track).
import { cleanup, computed, Scroll, signal, Text, untracked, View } from 'nsh'
import type { Signal, JSX } from 'nsh'
import { Button, Collapsible } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Matcher } from 'zeo-matcher'
import { MetaTools, Tags } from 'zeo-core'
import type { CandidateJs } from 'zeo-matcher'

import { closeEditInfo, techSummary } from '../../store'
import { ButtonShell, glyphSize, IconButton, TextButton, Tip } from '../../ui/components/Button'
import { Cover } from '../../ui/components/Cover'
import { DialogContent, DialogFooter, DialogHeader, Modal, Select } from '../../ui/components/Form'
import { TextArea, TextAreaHeight, TextInput } from '../../ui/components/TextInput'
import { CueBadge } from '../../ui/components/Tracks'
import { Icon } from '../../ui/icons/Icon'
import { alpha, border, destructive, faint, fg, muted, mutedFg, primary } from '../../ui/theme'
import { matchPrefs, SOURCES, updateMatchPrefs } from '../base/MatchPrefs'

import { CandidateRow } from './BatchMatchDialog'
import { GenreInput } from './GenreInput'
import { allValid, coverEditJson, diffFieldEdits, pickLyricsText } from './SinglePanel'
import { cueEditable, FIELD_IDS, isCuePath } from './rules'
import type { CoverChange, Fields } from './SinglePanel'

interface TagDraft {
  path: string
  original: Fields
  values: Fields
  /** Embedded cover change. */
  cover: CoverChange | null
  /** Sidecar image with the same stem already exists. */
  artExists: boolean
  /** Write cover to sidecar image file (true) or embed in tags (false). */
  coverTarget: boolean
  /** Cover change targeting the sidecar image file. */
  coverFile: CoverChange | null
  /** Sidecar `.lrc` with the same stem already exists. */
  lrcExists: boolean
  /** Write lyrics to `.lrc` (true) or embed in tags (false). */
  lrcTarget: boolean
  lrcOriginal: string
  lrcText: string
  saving: boolean
  error: string | null
}

const trimmed = (v: string | undefined) => (v ?? '').trim()
const fieldDirty = (d: TagDraft, id: string) => trimmed(d.values[id]) !== trimmed(d.original[id])
const coverDirty = (d: TagDraft) =>
  d.coverTarget
    ? d.coverFile !== null && d.coverFile !== undefined
    : d.cover !== null && d.cover !== undefined
const lyricsDirty = (d: TagDraft) =>
  d.lrcTarget ? d.lrcText.trim() !== d.lrcOriginal.trim() : fieldDirty(d, 'Lyrics')
const hasAnyEdits = (d: TagDraft) =>
  (d.cover !== null && d.cover !== undefined) ||
  (d.coverFile !== null && d.coverFile !== undefined) ||
  d.lrcText.trim() !== d.lrcOriginal.trim() ||
  FIELD_IDS.some((f) => fieldDirty(d, f))

function resetFields(d: TagDraft, ids: Array<string>): TagDraft {
  const values = { ...d.values }
  for (const id of ids) {
    values[id] = d.original[id] ?? ''
  }
  return { ...d, values, error: null }
}

/** Local validation for numeric fields (positive integers for track/disc, u16 for year; empty is valid). */
function valid(d: TagDraft): boolean {
  return allValid(
    Object.fromEntries(
      ['Year', 'Track', 'TrackTotal', 'Disc', 'DiscTotal'].map((id) => [id, d.values[id] ?? '']),
    ),
  )
}

/** Draft -> write-back edits: omit unchanged fields, "clear" emptied ones; lyrics write only to the chosen target. */
function editsJson(d: TagDraft): string {
  const cue = isCuePath(d.path)
  const fields = diffFieldEdits(
    d.original,
    d.values,
    (id) => (cue && !cueEditable(id)) || (d.lrcTarget && id === 'Lyrics'),
  )
  let lrc: unknown = null
  if (!cue && d.lrcTarget) {
    const next = d.lrcText.trim()
    if (next !== d.lrcOriginal.trim()) {
      lrc = next === '' ? 'clear' : { set: next }
    }
  }
  return JSON.stringify({
    fields,
    cover: cue || d.coverTarget ? null : coverEditJson(d.cover),
    coverFile: cue || d.coverTarget ? coverEditJson(d.coverFile) : null,
    lrc,
  })
}

/** "Edit Metadata" dialog. */
export function EditInfoDialog(props: { path: string }) {
  const info = MetaTools.editInfo(props.path)
  const values: Fields = {}
  info.ids.forEach((id, i) => (values[id] = info.values[i] ?? ''))
  const cue = isCuePath(props.path)
  const artExists = info.sidecar !== null && info.sidecar !== undefined
  const draft = signal<TagDraft>({
    path: props.path,
    original: values,
    values: { ...values },
    cover: null,
    artExists,
    coverTarget: cue || artExists,
    coverFile: null,
    lrcExists: !cue && info.lrc !== null && info.lrc !== undefined,
    lrcTarget: !cue && info.lrc !== null && info.lrc !== undefined,
    lrcOriginal: cue ? '' : (info.lrc ?? ''),
    lrcText: cue ? '' : (info.lrc ?? ''),
    saving: false,
    error: null,
  })
  // Generation counters to remount uncontrolled inputs with new values after fill / reset.
  const formGen = signal(0)
  const lyricsGen = signal(0)
  const close = () => closeEditInfo()
  const save = () => {
    const d = untracked(draft)
    draft.update((x) => ({ ...x, saving: true, error: null }))
    Tags.save(d.path, editsJson(d)).then(
      () => close(),
      (error) =>
        draft.update((x) => ({
          ...x,
          saving: false,
          error: String(error instanceof Error ? error.message : error),
        })),
    )
  }
  return (
    <Modal onClose={close}>
      <DialogContent width={580}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <DialogHeader title={t('meta.editInfo.title')} />
          <IconButton
            name="close"
            size={16}
            label={t('common.close')}
            tint={mutedFg()}
            onPress={close}
          />
        </View>
        {/* Single scrollable form: fixed 560pt tall, shrinks on short windows; 4pt inner padding prevents focus-ring clipping. */}
        <Scroll style={{ height: 560, minHeight: 160, flexShrink: 1 }}>
          <View style={{ padding: 4, gap: 20 }}>
            <FileCard draft={draft} info={info} />
            <If when={cue}>
              <Text style={{ fontSize: 12, lineHeight: 16, color: mutedFg() }}>
                {t('meta.editInfo.cueHint')}
              </Text>
            </If>
            <MatchCard draft={draft} formGen={formGen} lyricsGen={lyricsGen} />
            <Each of={[formGen()]}>{() => <FieldsForm draft={draft} formGen={formGen} />}</Each>
            <LyricsBlock draft={draft} remount={lyricsGen} />
            <Labeled
              draft={draft}
              label={t('meta.fields.comment')}
              dirty={() => fieldDirty(draft(), 'Comment')}
              reset={() => {
                draft.update((d) => resetFields(d, ['Comment']))
                formGen.update((g) => g + 1)
              }}
            >
              <Each of={[formGen()]}>
                {() => (
                  <TextArea
                    height={TextAreaHeight.Fixed(100)}
                    accessibilityLabel={t('meta.fields.comment')}
                    defaultValue={untracked(draft).values.Comment ?? ''}
                    readonly={draft().saving}
                    onChange={(e) =>
                      draft.update((d) => ({ ...d, values: { ...d.values, Comment: e.value } }))
                    }
                  />
                )}
              </Each>
            </Labeled>
          </View>
        </Scroll>
        <If when={draft().error !== null && draft().error !== undefined}>
          <Text style={{ fontSize: 12, lineHeight: 16, color: destructive() }}>
            {draft().error ?? ''}
          </Text>
        </If>
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t('common.cancel')} onPress={close} />
          <TextButton
            variant="default"
            size="default"
            label={t('common.save')}
            disabled={draft().saving || !valid(draft())}
            onPress={save}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  )
}

/** Small badge for modified fields: "Modified" + reset icon button (ignored while saving). */
function ModifiedBadge(props: { draft: Signal<TagDraft>; field: string; onReset: () => void }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 2,
        paddingLeft: 5,
        paddingRight: 1,
        paddingVertical: 1,
        borderRadius: 4,
        backgroundColor: alpha(primary(), 0.14),
      }}
    >
      <Text style={{ fontSize: 10, lineHeight: 12, fontWeight: '500', color: primary() }}>
        {t('meta.editInfo.modified')}
      </Text>
      <Button
        accessibilityLabel={t('meta.editInfo.resetField', { field: props.field })}
        tooltip={<Tip text={t('meta.batch.undo')} />}
        onPress={() => {
          if (!untracked(props.draft).saving) {
            props.onReset()
          }
        }}
        class="transition-colors duration-150"
        hoverStyle={{ backgroundColor: alpha(primary(), 0.18) }}
        activeStyle={{ opacity: 0.6 }}
        style={{
          width: 14,
          height: 14,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
          borderRadius: 3,
        }}
      >
        <Icon name="rotateCcw" size={10} color={primary()} />
      </Button>
    </View>
  )
}

/** "Label above, control below" cell: shows "Modified" next to the label when dirty. */
function Labeled(props: {
  draft: Signal<TagDraft>
  label: string
  dirty: () => boolean
  reset: () => void
  children: JSX.Element
}) {
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', height: 18, gap: 6 }}>
        <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{props.label}</Text>
        <If when={props.dirty()}>
          <ModifiedBadge draft={props.draft} field={props.label} onReset={props.reset} />
        </If>
      </View>
      {props.children}
    </View>
  )
}

/** Tag fields section: text fields + genre input + numeric rows (labels above inputs). */
function FieldsForm(props: { draft: Signal<TagDraft>; formGen: Signal<number> }) {
  const draft = props.draft
  const dirty =
    (...ids: Array<string>) =>
    () =>
      ids.some((id) => fieldDirty(draft(), id))
  const reset =
    (...ids: Array<string>) =>
    () => {
      draft.update((d) => resetFields(d, ids))
      props.formGen.update((g) => g + 1)
    }
  const input = (
    label: string,
    id: string,
    extra?: { autoFocus?: boolean; placeholder?: string; flex?: boolean },
  ) => {
    const ro = isCuePath(untracked(draft).path) && !cueEditable(id)
    return (
      <TextInput
        accessibilityLabel={label}
        autoFocus={extra?.autoFocus}
        placeholder={extra?.placeholder}
        defaultValue={untracked(draft).values[id] ?? ''}
        readonly={ro || draft().saving}
        style={[extra?.flex ? { flex: 1 } : { width: '100%' }, { opacity: ro ? 0.55 : 1 }]}
        onChange={(e) => draft.update((d) => ({ ...d, values: { ...d.values, [id]: e.value } }))}
      />
    )
  }
  const field = (label: string, id: string, autoFocus = false) => (
    <Labeled draft={draft} label={label} dirty={dirty(id)} reset={reset(id)}>
      {input(label, id, { autoFocus })}
    </Labeled>
  )
  const pair = (label: string, nl: string, n: string, tl: string, tVal: string) => (
    <Labeled draft={draft} label={label} dirty={dirty(n, tVal)} reset={reset(n, tVal)}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        {input(nl, n, { flex: true })}
        <Text style={{ fontSize: 13, lineHeight: 13, color: faint() }}>/</Text>
        {input(tl, tVal, { flex: true, placeholder: t('meta.editInfo.totalPlaceholder') })}
      </View>
    </Labeled>
  )
  const row = (children: JSX.Element) => (
    <View style={{ flexDirection: 'row', gap: 12 }}>{children}</View>
  )
  return (
    <View style={{ gap: 14 }}>
      {row(field(t('meta.fields.title'), 'Title', true))}
      {row(
        <>
          {field(t('meta.fields.artist'), 'Artist')}
          {field(t('meta.fields.album_artist'), 'AlbumArtist')}
        </>,
      )}
      {row(
        <>
          {field(t('meta.fields.album'), 'Album')}
          {field(t('meta.fields.composer'), 'Composer')}
        </>,
      )}
      {row(
        <Labeled
          draft={draft}
          label={t('meta.editInfo.genreLabel')}
          dirty={dirty('Genre')}
          reset={reset('Genre')}
        >
          <GenreInput
            large
            style={{ flex: undefined, minWidth: 0 }}
            value={() => draft().values.Genre ?? ''}
            onChange={(raw) => draft.update((d) => ({ ...d, values: { ...d.values, Genre: raw } }))}
            disabled={() => draft().saving}
          />
        </Labeled>,
      )}
      {row(
        <>
          {field(t('meta.fields.year'), 'Year')}
          {pair(
            t('meta.fields.trackPair'),
            t('meta.fields.track_number'),
            'Track',
            t('meta.fields.track_total'),
            'TrackTotal',
          )}
          {pair(
            t('meta.fields.discPair'),
            t('meta.fields.disc_number'),
            'Disc',
            t('meta.fields.discs_total'),
            'DiscTotal',
          )}
        </>,
      )}
    </View>
  )
}

/** "Save to" row: label + target dropdown (sidecar file / embedded tags). */
function TargetRow(props: {
  label: string
  file: boolean
  fileName: string
  set: (file: boolean) => void
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
        {t('meta.editInfo.saveTo')}
      </Text>
      <Select
        current={props.file ? props.fileName : t('meta.editInfo.embeddedTags')}
        label={props.label}
        width={110}
        options={[
          { label: props.fileName, pick: () => props.set(true) },
          { label: t('meta.editInfo.embeddedTags'), pick: () => props.set(false) },
        ]}
      />
    </View>
  )
}

/** File card: 96px cover preview + filename, folder & technical info + replace / remove cover and "Save to" target. */
function FileCard(props: { draft: Signal<TagDraft>; info: ReturnType<typeof MetaTools.editInfo> }) {
  const draft = props.draft
  const info = props.info
  const cue = isCuePath(untracked(draft).path)
  const fileMode = () => cue || draft().coverTarget
  const src = () => {
    const d = draft()
    const edit = d.coverTarget ? d.coverFile : d.cover
    if (edit?.kind === 'replace') {
      return edit.src
    }
    if (edit?.kind === 'remove') {
      return null
    }
    // Existing cover for the selected target: image file = sidecar; embedded = embedded cover thumbnail.
    return d.coverTarget ? (info.sidecar ?? null) : (info.embedded ?? null)
  }
  const setCover = (c: CoverChange) =>
    draft.update((d) =>
      d.coverTarget ? { ...d, coverFile: c, error: null } : { ...d, cover: c, error: null },
    )
  const pick = async () => {
    const file = await MetaTools.pickFile(
      t('meta.single.pickCoverTitle'),
      t('meta.single.pickCoverFilter'),
      ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
    )
    if (file === null || file === undefined) {
      return
    }
    if (!MetaTools.coverOk(file)) {
      draft.update((d) => ({ ...d, error: t('meta.single.unsupportedImageErr') }))
      return
    }
    setCover({ kind: 'replace', src: file })
  }
  const message = () =>
    cue
      ? draft().artExists
        ? t('meta.editInfo.coverMsgCueExists')
        : t('meta.editInfo.coverMsgCueNew')
      : fileMode()
        ? draft().artExists
          ? t('meta.editInfo.coverMsgFileExists')
          : t('meta.editInfo.coverMsgFileNew')
        : draft().artExists
          ? t('meta.editInfo.coverMsgEmbExists')
          : t('meta.editInfo.coverMsgEmbNew')
  const removeDisabled = () => {
    const d = draft()
    if (d.saving) {
      return true
    }
    return d.coverTarget
      ? !d.artExists && (d.coverFile === null || d.coverFile === undefined)
      : !info.hasArt && (d.cover === null || d.cover === undefined)
  }
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'flex-start',
        gap: 16,
        padding: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: alpha(muted(), 0.4),
      }}
    >
      <Cover src={src()} size={96} radius={8} />
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', height: 18, gap: 6 }}>
          <If when={cue}>
            <CueBadge />
          </If>
          <Text
            style={{
              flexShrink: 1,
              minWidth: 0,
              numberOfLines: 1,
              fontSize: 14,
              lineHeight: 14,
              fontWeight: '600',
              color: fg(),
            }}
          >
            {info.name}
          </Text>
          <If when={coverDirty(draft())}>
            <ModifiedBadge
              draft={draft}
              field={t('meta.fields.pictures')}
              onReset={() =>
                draft.update((d) =>
                  d.coverTarget
                    ? { ...d, coverFile: null, error: null }
                    : { ...d, cover: null, error: null },
                )
              }
            />
          </If>
        </View>
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: faint() }}>
          {info.dir}
        </Text>
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
          {techSummary(info.tech)}
        </Text>
        <View
          style={{
            flexDirection: 'row',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 8,
            marginTop: 4,
          }}
        >
          <TextButton
            variant="outline"
            size="sm"
            label={t('meta.editInfo.changeCover')}
            onPress={() => void pick()}
          />
          {/* Destructive action: ghost shell + destructive text color. */}
          <ButtonShell
            variant="ghost"
            size="sm"
            accessibilityLabel={t('meta.editInfo.deleteCover')}
            disabled={removeDisabled()}
            onPress={() => setCover({ kind: 'remove' })}
          >
            <Icon name="trash" size={glyphSize('sm')} color={destructive()} />
            <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: '500', color: destructive() }}>
              {t('meta.editInfo.deleteCover')}
            </Text>
          </ButtonShell>
          <View style={{ flex: 1 }} />
          <If
            when={cue}
            else={
              <TargetRow
                label={t('meta.editInfo.coverSaveLocation')}
                file={fileMode()}
                fileName={t('meta.editInfo.sidecarImage')}
                set={(v) => draft.update((d) => ({ ...d, coverTarget: v }))}
              />
            }
          >
            <Text
              style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}
            >{`${t('meta.editInfo.saveTo')}: ${t('meta.editInfo.sidecarImage')}`}</Text>
          </If>
        </View>
        <Text style={{ fontSize: 12, color: faint() }}>{message()}</Text>
      </View>
    </View>
  )
}

/** Lyrics block: "Import from file" + "Save to" target (`.lrc` or embedded), hint + multiline input;
 * drafts for both targets are independent, and only the selected target is written on save. */
function LyricsBlock(props: { draft: Signal<TagDraft>; remount: Signal<number> }) {
  const draft = props.draft
  const cue = isCuePath(untracked(draft).path)
  if (cue) {
    return (
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
          {t('meta.fields.lyrics')}
        </Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: faint() }}>
          {t('meta.editInfo.cueNoLyrics')}
        </Text>
      </View>
    )
  }
  const lrcExists = untracked(draft).lrcExists
  const fileMode = () => draft().lrcTarget
  const pick = async () => {
    const res = await pickLyricsText()
    if (!res) {
      return
    }
    if (!res.ok) {
      draft.update((d) => ({ ...d, error: res.error }))
      return
    }
    draft.update((d) =>
      d.lrcTarget
        ? { ...d, lrcText: res.text, error: null }
        : { ...d, values: { ...d.values, Lyrics: res.text }, error: null },
    )
    props.remount.update((r) => r + 1)
  }
  const hint = () =>
    fileMode()
      ? lrcExists
        ? t('meta.editInfo.lrcHintFileExists')
        : t('meta.editInfo.lrcHintFileNew')
      : lrcExists
        ? t('meta.editInfo.lrcHintEmb')
        : null
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', height: 18, gap: 6 }}>
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
            {t('meta.fields.lyrics')}
          </Text>
          <If when={lyricsDirty(draft())}>
            <ModifiedBadge
              draft={draft}
              field={t('meta.fields.lyrics')}
              onReset={() => {
                draft.update((d) =>
                  d.lrcTarget
                    ? { ...d, lrcText: d.lrcOriginal, error: null }
                    : resetFields(d, ['Lyrics']),
                )
                props.remount.update((r) => r + 1)
              }}
            />
          </If>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <TextButton
            variant="outline"
            size="sm"
            label={t('meta.single.importLyrics')}
            disabled={draft().saving}
            onPress={() => void pick()}
          />
          <TargetRow
            label={t('meta.editInfo.lyricsSaveLocation')}
            file={fileMode()}
            fileName={t('meta.editInfo.lrcFile')}
            set={(v) => draft.update((d) => ({ ...d, lrcTarget: v }))}
          />
        </View>
      </View>
      <If when={hint() !== null && hint() !== undefined}>
        <Text style={{ fontSize: 12, color: faint() }}>{hint() ?? ''}</Text>
      </If>
      <Each of={[`${fileMode()}-${props.remount()}`]}>
        {() => {
          const file = untracked(fileMode)
          return (
            <TextArea
              height={TextAreaHeight.Fixed(200)}
              accessibilityLabel={t('meta.fields.lyrics')}
              placeholder={t('meta.editInfo.lyricsPlaceholder')}
              defaultValue={
                file ? untracked(draft).lrcText : (untracked(draft).values.Lyrics ?? '')
              }
              readonly={draft().saving}
              onChange={(e) =>
                draft.update((d) =>
                  file
                    ? { ...d, lrcText: e.value }
                    : { ...d, values: { ...d.values, Lyrics: e.value } },
                )
              }
            />
          )
        }}
      </Each>
    </View>
  )
}

/** Single-track "Online Match" card: keyword + source dropdown + "Match", candidates expand inline;
 * clicking a candidate fills text fields, then fetches cover and lyrics asynchronously for user review before "Save". */
function MatchCard(props: {
  draft: Signal<TagDraft>
  formGen: Signal<number>
  lyricsGen: Signal<number>
}) {
  const draft = props.draft
  const d0 = untracked(draft)
  const source = signal(untracked(matchPrefs).single_source)
  const keyword = signal(
    Matcher.keyword(d0.path, d0.values.Title ?? '', d0.values.Artist ?? '', d0.values.Album ?? ''),
  )
  const searching = signal(false)
  const candidates = signal<Array<CandidateJs>>([])
  const expanded = signal(false)
  const status = signal<string | null>(null)
  const thumbs = signal<Record<string, string>>({})
  let searchToken = 0
  let lyricToken = 0
  let alive = true
  cleanup(() => {
    alive = false
    Matcher.cleanup()
  })
  const run = () => {
    const kw = untracked(keyword).trim()
    if (kw === '' || untracked(searching)) {
      return
    }
    const tok = ++searchToken
    searching.set(true)
    status.set(null)
    const d = untracked(draft)
    Matcher.search(
      untracked(source),
      d.path,
      kw,
      d.values.Title ?? '',
      d.values.Artist ?? '',
      d.values.Album ?? '',
    ).then(
      (list) => {
        if (!alive || tok !== searchToken) {
          return
        }
        searching.set(false)
        if (list.length === 0) {
          candidates.set([])
          expanded.set(false)
          status.set(t('meta.editInfo.noOnlineMatch'))
          return
        }
        for (const c of list.slice(0, 10)) {
          if (
            c.thumbUrl === null ||
            c.thumbUrl === undefined ||
            (untracked(thumbs)[c.key] !== null && untracked(thumbs)[c.key] !== undefined)
          ) {
            continue
          }
          void Matcher.download(c.thumbUrl, `thumb-${c.key}`).then((dl) => {
            if (alive && tok === searchToken && dl) {
              thumbs.update((m) => ({ ...m, [c.key]: dl.path }))
            }
          })
        }
        candidates.set(list)
        expanded.set(true)
      },
      (error) => {
        if (!alive || tok !== searchToken) {
          return
        }
        searching.set(false)
        status.set(String(error instanceof Error ? error.message : error))
      },
    )
  }
  const apply = (c: CandidateJs) => {
    const fill = c.fill
    draft.update((d) => {
      const values = { ...d.values }
      fill.ids.forEach((id, i) => (values[id] = fill.values[i] ?? ''))
      return { ...d, values, error: null }
    })
    props.formGen.update((g) => g + 1)
    expanded.set(false)
    status.set(t('meta.editInfo.fetchingAssets', { source: fill.sourceLabel }))
    const tok = ++lyricToken
    if (fill.coverUrl !== null && fill.coverUrl !== undefined) {
      void Matcher.download(fill.coverUrl, `cover-${c.key}`).then((dl) => {
        if (!alive || tok !== lyricToken || !dl) {
          return
        }
        const cover: CoverChange = { kind: 'replace', src: dl.path }
        draft.update((d) => (d.coverTarget ? { ...d, coverFile: cover } : { ...d, cover }))
      })
    }
    void Matcher.lyric(c.raw).then((lrc) => {
      if (!alive || tok !== lyricToken) {
        return
      }
      if (lrc !== null && lrc !== undefined) {
        draft.update((d) =>
          d.lrcTarget ? { ...d, lrcText: lrc } : { ...d, values: { ...d.values, Lyrics: lrc } },
        )
        props.lyricsGen.update((g) => g + 1)
        status.set(t('meta.editInfo.filledWithLyrics', { source: fill.sourceLabel }))
      } else {
        status.set(t('meta.editInfo.filledNoLyrics', { source: fill.sourceLabel }))
      }
    })
  }
  const reset = () => {
    // Cancel in-flight cover download and lyrics fetch so stale callbacks don't overwrite after reset.
    lyricToken++
    draft.update((d) => ({
      ...d,
      values: { ...d.original },
      cover: null,
      coverFile: null,
      lrcText: d.lrcOriginal,
      error: null,
    }))
    props.formGen.update((g) => g + 1)
    props.lyricsGen.update((g) => g + 1)
    status.set(t('meta.editInfo.resetDone'))
  }
  const visible = computed(
    () => searching() || (status() !== null && status() !== undefined) || candidates().length > 0,
  )
  return (
    <View
      style={{
        gap: 10,
        padding: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: alpha(muted(), 0.4),
      }}
    >
      <Text style={{ fontSize: 13, lineHeight: 13, fontWeight: '500', color: mutedFg() }}>
        {t('meta.editInfo.onlineSearch')}
      </Text>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <TextInput
          small
          accessibilityLabel={t('meta.editInfo.onlineSearch')}
          placeholder={t('meta.editInfo.searchPlaceholder')}
          defaultValue={untracked(keyword)}
          readonly={searching() || draft().saving}
          style={{ flex: 1, minWidth: 0 }}
          onChange={(e) => keyword.set(e.value)}
          onSubmit={run}
        />
        <Select
          current={SOURCES.find((s) => s.id === source())?.label ?? ''}
          label={t('meta.editInfo.matchSource')}
          width={112}
          options={SOURCES.map((s) => ({
            label: s.label,
            pick: () => {
              source.set(s.id)
              updateMatchPrefs((p) => ({ ...p, single_source: s.id }))
            },
          }))}
        />
        <TextButton
          variant="default"
          size="sm"
          glyph="smart"
          label={t('meta.editInfo.matchBtn')}
          disabled={searching() || draft().saving || keyword().trim() === ''}
          onPress={run}
        />
      </View>
      <If when={visible()}>
        <Collapsible
          open={expanded() && candidates().length > 0}
          reveal
          content={
            <View style={{ paddingTop: 8 }}>
              <Scroll style={{ maxHeight: 220 }}>
                <View style={{ gap: 2 }}>
                  <Each of={candidates()} key={(c) => c.key}>
                    {(c) => (
                      <CandidateRow
                        c={untracked(c)}
                        thumb={() => thumbs()[untracked(c).key] ?? null}
                        onPress={() => apply(untracked(c))}
                      />
                    )}
                  </Each>
                </View>
              </Scroll>
            </View>
          }
        >
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'space-between',
              gap: 8,
            }}
          >
            <Text
              style={{
                flex: 1,
                minWidth: 0,
                numberOfLines: 1,
                fontSize: 12,
                lineHeight: 16,
                color: mutedFg(),
              }}
            >
              {searching()
                ? t('meta.editInfo.searching')
                : (status() ?? t('meta.editInfo.foundCandidates', { count: candidates().length }))}
            </Text>
            <If when={candidates().length > 0}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <IconButton
                  name="rotateCcw"
                  size={12}
                  label={t('meta.editInfo.resetOriginal')}
                  tint={mutedFg()}
                  tip={t('meta.editInfo.resetOriginal')}
                  disabled={draft().saving || !hasAnyEdits(draft())}
                  onPress={reset}
                />
                <IconButton
                  name={expanded() ? 'chevronUp' : 'chevronDown'}
                  size={12}
                  label={t('meta.editInfo.toggleCandidates')}
                  tint={mutedFg()}
                  tip={
                    expanded()
                      ? t('meta.editInfo.collapseCandidates')
                      : t('meta.editInfo.expandCandidates')
                  }
                  onPress={() => expanded.update((e) => !e)}
                />
              </View>
            </If>
          </View>
        </Collapsible>
      </If>
    </View>
  )
}
