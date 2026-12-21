import { signal, untracked, View, Scroll, Text, cleanup, computed, LayoutAnimation } from 'nsh'
import type { Signal, JSX } from 'nsh'
import { Button, Collapsible, Popover } from 'nsh/base'
import { t } from 'nsh/i18n'
import { MetaTools, Tags } from 'zeo-core'
import { Matcher } from 'zeo-matcher'
import type { CandidateJs } from 'zeo-matcher'

import { SOURCES } from '../../components/forms/MatchPreferences'
import { Select } from '../../components/forms/Select'
import { Icon } from '../../components/icons/Icon'
import type { IconName } from '../../components/icons/Icon'
import { CueBadge } from '../../components/media/Badges'
import { Cover } from '../../components/media/Cover'
import { popupStyle } from '../../components/menu/MenuParts'
import { IconButton, TextButton, Tip } from '../../components/ui/Button'
import { Modal, DialogContent, DialogHeader, DialogFooter } from '../../components/ui/Dialog'
import { TextArea, TextAreaHeight, TextInput } from '../../components/ui/TextInput'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { techSummary } from '../../lib/format'
import { FIELD_IDS, isCuePath, cueEditable } from '../../lib/metadata/rules'
import {
  mutedFg,
  destructive,
  alpha,
  primary,
  faint,
  border,
  muted,
  fg,
  hover,
} from '../../styles/theme'

import { CandidateRow } from './BatchMatchDialog'
import { GenreInput } from './GenreInput'
import { allValid, diffFieldEdits, coverEditJson, pickLyricsText } from './SinglePanel'
import type { Fields, CoverChange } from './SinglePanel'
import { RemoveCoverButton } from './widgets'
import { RADIUS_MD } from '../../components/ui/Button'

type MatchAsset = 'cover' | 'lyrics'
type PendingAssets = Record<MatchAsset, number | null>
const hasPendingAssets = (p: PendingAssets) => p.cover !== null || p.lyrics !== null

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
  const { closeEditInfo } = useWindowUi()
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
  const pendingAssets = signal<PendingAssets>({ cover: null, lyrics: null })
  const split = signal(false)
  const setSplit = (next: boolean) => {
    if (next === untracked(split)) {
      return
    }
    LayoutAnimation.configureNext(
      LayoutAnimation.create(
        280,
        LayoutAnimation.Types.easeInEaseOut,
        LayoutAnimation.Properties.opacity,
      ),
    )
    split.set(next)
  }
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
      <DialogContent width={split() ? 960 : 580}>
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
        >
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <DialogHeader title={t('meta.editInfo.title')} />
            <IconButton
              name={split() ? 'foldHorizontal' : 'unfoldHorizontal'}
              size={15}
              label={split() ? t('meta.editInfo.collapseLayout') : t('meta.editInfo.expandLayout')}
              tint={mutedFg()}
              tip={split() ? t('meta.editInfo.collapseLayout') : t('meta.editInfo.expandLayout')}
              onPress={() => setSplit(!untracked(split))}
            />
          </View>
          <IconButton
            name="close"
            size={16}
            label={t('common.close')}
            tint={mutedFg()}
            onPress={close}
          />
        </View>
        {/* Persistent left/right columns inside one scroll view so LayoutAnimation smoothly slides every element on toggle. */}
        <Scroll style={{ height: split() ? 660 : 560, minHeight: 160, flexShrink: 1 }}>
          <View
            style={{
              padding: 6,
              flexDirection: split() ? 'row' : 'column',
              alignItems: split() ? 'flex-start' : 'stretch',
              gap: 20,
            }}
          >
            <View style={{ flex: split() ? 1 : undefined, minWidth: 0, gap: 16 }}>
              <FileCard draft={draft} info={info} />
              <If when={cue}>
                <Text style={{ fontSize: 12, lineHeight: 16, color: mutedFg() }}>
                  {t('meta.editInfo.cueHint')}
                </Text>
              </If>
              <MatchCard
                draft={draft}
                formGen={formGen}
                lyricsGen={lyricsGen}
                pending={pendingAssets}
                onSplitChange={setSplit}
              />
            </View>
            <View style={{ flex: split() ? 1 : undefined, minWidth: 0, gap: 20 }}>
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
                      height={TextAreaHeight.Fixed(80)}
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
            disabled={draft().saving || hasPendingAssets(pendingAssets()) || !valid(draft())}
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
    // Existing cover for the selected target: sidecar or extracted original.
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
          <RemoveCoverButton
            size="sm"
            label={t('meta.editInfo.deleteCover')}
            disabled={removeDisabled()}
            onPress={() => setCover({ kind: 'remove' })}
          />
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

/** Online candidates can supply tags, a cover, or lyrics independently before saving. */
function MatchCard(props: {
  draft: Signal<TagDraft>
  formGen: Signal<number>
  lyricsGen: Signal<number>
  pending: Signal<PendingAssets>
  onSplitChange: (on: boolean) => void
}) {
  const { matchPrefs, updateMatchPrefs } = useApp().settings
  const draft = props.draft
  const d0 = untracked(draft)
  const cue = isCuePath(d0.path)
  const source = signal(untracked(matchPrefs).single_source)
  const keyword = signal(
    Matcher.keyword(d0.path, d0.values.Title ?? '', d0.values.Artist ?? '', d0.values.Album ?? ''),
  )
  const searching = signal(false)
  const candidates = signal<Array<CandidateJs>>([])
  const expanded = signal(false)
  const status = signal<string | null>(null)
  const thumbs = signal<Record<string, string>>({})
  const pendingKey = signal<{ cover: string | null; lyrics: string | null }>({
    cover: null,
    lyrics: null,
  })
  const appliedKey = signal<{ tags: string | null; cover: string | null; lyrics: string | null }>({
    tags: null,
    cover: null,
    lyrics: null,
  })
  const assetLabel = (asset: MatchAsset) =>
    t(asset === 'cover' ? 'matchPrefs.fields.cover' : 'matchPrefs.fields.lyrics')
  let searchToken = 0
  let assetToken = 0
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
    appliedKey.set({ tags: null, cover: null, lyrics: null })
    pendingKey.set({ cover: null, lyrics: null })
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
          props.onSplitChange(false)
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
        props.onSplitChange(true)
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
  const applyTags = (c: CandidateJs) => {
    if (untracked(draft).saving) {
      return
    }
    const fill = c.fill
    draft.update((d) => {
      const values = { ...d.values }
      fill.ids.forEach((id, i) => (values[id] = fill.values[i] ?? ''))
      return { ...d, values, error: null }
    })
    props.formGen.update((g) => g + 1)
    appliedKey.update((k) => ({ ...k, tags: c.key }))
    status.set(t('meta.editInfo.filledTags', { source: fill.sourceLabel }))
  }
  const applyAsset = async (asset: MatchAsset, c: CandidateJs) => {
    const start = untracked(draft)
    const url = c.fill.coverUrl
    if (start.saving || (asset === 'cover' ? !url : cue)) {
      return
    }
    const field = assetLabel(asset)
    const sidecar = (d: TagDraft) => (asset === 'cover' ? d.coverTarget : d.lrcTarget)
    const target = sidecar(start)
    const valueAtTarget = (d: TagDraft) =>
      asset === 'cover' ? (target ? d.coverFile : d.cover) : target ? d.lrcText : d.values.Lyrics
    const token = ++assetToken
    props.pending.update((p) => ({ ...p, [asset]: token }))
    pendingKey.update((k) => ({ ...k, [asset]: c.key }))
    const result = await (
      asset === 'cover' && url
        ? Matcher.download(url, `cover-${c.key}-${token}`).then((d) => d?.path)
        : Matcher.lyric(c.raw)
    ).catch(() => null)
    if (!alive || untracked(props.pending)[asset] !== token) {
      return
    }
    props.pending.update((p) => ({ ...p, [asset]: null }))
    pendingKey.update((k) => ({ ...k, [asset]: null }))
    if (!result?.trim()) {
      status.set(t('meta.editInfo.assetUnavailable', { field }))
      return
    }
    // A manual edit or target switch during the fetch takes precedence.
    const current = untracked(draft)
    if (sidecar(current) !== target || valueAtTarget(current) !== valueAtTarget(start)) {
      status.set(t('meta.editInfo.assetDraftChanged', { field }))
      return
    }
    if (asset === 'cover') {
      const cover: CoverChange = { kind: 'replace', src: result }
      draft.set(
        target ? { ...current, coverFile: cover, error: null } : { ...current, cover, error: null },
      )
    } else {
      draft.set(
        target
          ? { ...current, lrcText: result, error: null }
          : { ...current, values: { ...current.values, Lyrics: result }, error: null },
      )
      props.lyricsGen.update((g) => g + 1)
    }
    appliedKey.update((k) => ({ ...k, [asset]: c.key }))
    status.set(t('meta.editInfo.filledAsset', { field, source: c.fill.sourceLabel }))
  }
  const applyAll = (c: CandidateJs) => {
    if (untracked(draft).saving) {
      return
    }
    applyTags(c)
    if (c.fill.coverUrl) {
      void applyAsset('cover', c)
    }
    if (!cue) {
      void applyAsset('lyrics', c)
    }
  }
  const reset = () => {
    // Discard pending results so they cannot overwrite the reset draft.
    props.pending.set({ cover: null, lyrics: null })
    pendingKey.set({ cover: null, lyrics: null })
    appliedKey.set({ tags: null, cover: null, lyrics: null })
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
  const message = () => {
    const { cover, lyrics } = props.pending()
    if (cover !== null || lyrics !== null) {
      const fields = [
        cover !== null ? assetLabel('cover') : '',
        lyrics !== null ? assetLabel('lyrics') : '',
      ]
      return t('meta.editInfo.fetchingAsset', {
        field: fields.filter(Boolean).join(t('common.listSep')),
      })
    }
    return searching()
      ? t('meta.editInfo.searching')
      : (status() ?? t('meta.editInfo.foundCandidates', { count: candidates().length }))
  }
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
                    {(c) => {
                      const rowApplied = () =>
                        appliedKey().tags === c().key ||
                        appliedKey().cover === c().key ||
                        appliedKey().lyrics === c().key
                      return (
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 6,
                            paddingRight: 6,
                            borderRadius: RADIUS_MD,
                            backgroundColor: rowApplied() ? alpha(primary(), 0.08) : undefined,
                          }}
                        >
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <CandidateRow
                              c={untracked(c)}
                              thumb={() => thumbs()[untracked(c).key] ?? null}
                            />
                          </View>
                          <CandidateUseButton
                            c={untracked(c)}
                            cue={cue}
                            saving={() => draft().saving}
                            fetching={() =>
                              pendingKey().cover === c().key || pendingKey().lyrics === c().key
                            }
                            applied={rowApplied}
                            onUseAll={() => applyAll(untracked(c))}
                            onCancel={reset}
                            onUseCover={() => void applyAsset('cover', untracked(c))}
                            onUseLyrics={() => void applyAsset('lyrics', untracked(c))}
                          />
                        </View>
                      )
                    }}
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
              {message()}
            </Text>
            <If when={candidates().length > 0}>
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                <IconButton
                  name="rotateCcw"
                  size={12}
                  label={t('meta.editInfo.resetOriginal')}
                  tint={mutedFg()}
                  tip={t('meta.editInfo.resetOriginal')}
                  disabled={
                    draft().saving || (!hasAnyEdits(draft()) && !hasPendingAssets(props.pending()))
                  }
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
                  onPress={() => {
                    const next = !untracked(expanded)
                    expanded.set(next)
                    props.onSplitChange(next && untracked(candidates).length > 0)
                  }}
                />
              </View>
            </If>
          </View>
        </Collapsible>
      </If>
    </View>
  )
}

/** Split button for a candidate row: main "Use" applies all (switches to "Undo" once applied), chevron opens cover/lyrics menu. */
function CandidateUseButton(props: {
  c: CandidateJs
  cue: boolean
  saving: () => boolean
  fetching: () => boolean
  applied: () => boolean
  onUseAll: () => void
  onCancel: () => void
  onUseCover: () => void
  onUseLyrics: () => void
}) {
  const open = signal(false)
  const hasCover = Boolean(props.c.fill.coverUrl)
  const disabled = () => props.saving() || props.fetching()
  const menuItem = (item: {
    glyph: IconName
    label: string
    accessibilityLabel: string
    disabled: boolean
    onPress: () => void
  }) => (
    <View
      role="button"
      accessibilityLabel={item.accessibilityLabel}
      disabled={item.disabled}
      onPress={() => {
        if (item.disabled) {
          return
        }
        open.set(false)
        item.onPress()
      }}
      hoverStyle={item.disabled ? undefined : { backgroundColor: hover() }}
      activeStyle={item.disabled ? undefined : { backgroundColor: hover() }}
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        paddingVertical: 6,
        borderRadius: 6,
        opacity: item.disabled ? 0.4 : 1,
      }}
    >
      <Icon name={item.glyph} size={14} color={mutedFg()} />
      <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 14, color: fg() }}>
        {item.label}
      </Text>
    </View>
  )
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        height: 26,
        borderRadius: 6,
        overflow: 'hidden',
        borderWidth: 1,
        borderColor: border(),
        opacity: disabled() ? 0.55 : 1,
      }}
    >
      <View
        role="button"
        accessibilityLabel={
          props.applied()
            ? t('meta.editInfo.cancelCandidateUse', { title: props.c.title })
            : t('meta.editInfo.useCandidateAll', { title: props.c.title })
        }
        disabled={disabled()}
        onPress={() => {
          if (disabled()) {
            return
          }
          if (props.applied()) {
            props.onCancel()
          } else {
            props.onUseAll()
          }
        }}
        hoverStyle={disabled() ? undefined : { backgroundColor: hover() }}
        style={{
          height: '100%',
          paddingHorizontal: 10,
          justifyContent: 'center',
          alignItems: 'center',
        }}
      >
        <Text
          style={{
            fontSize: 12,
            lineHeight: 12,
            fontWeight: '500',
            color: fg(),
          }}
        >
          {props.fetching()
            ? t('meta.editInfo.fetchingBtn')
            : props.applied()
              ? t('meta.editInfo.cancelUse')
              : t('meta.editInfo.useAll')}
        </Text>
      </View>
      <View
        style={{
          width: 1,
          height: 14,
          backgroundColor: border(),
        }}
      />
      <Popover
        open={open()}
        onOpenChange={(e) => open.set(e.open)}
        placement="bottom"
        align="end"
        offset={4}
        popupClass="shadow-lg"
        popupStyle={popupStyle(0)}
        trigger={
          <View
            role="button"
            accessibilityLabel={t('meta.editInfo.useMore', { title: props.c.title })}
            disabled={disabled()}
            hoverStyle={disabled() ? undefined : { backgroundColor: hover() }}
            style={{
              width: 24,
              height: '100%',
              justifyContent: 'center',
              alignItems: 'center',
            }}
          >
            <Icon name="chevronDown" size={12} color={mutedFg()} />
          </View>
        }
      >
        <View style={{ gap: 2 }}>
          {menuItem({
            glyph: 'disc',
            label: t('meta.editInfo.useCover'),
            accessibilityLabel: t('meta.editInfo.useCandidateCover', { title: props.c.title }),
            disabled: props.saving() || !hasCover,
            onPress: props.onUseCover,
          })}
          {menuItem({
            glyph: 'note',
            label: t('meta.editInfo.useLyrics'),
            accessibilityLabel: t('meta.editInfo.useCandidateLyrics', { title: props.c.title }),
            disabled: props.saving() || props.cue,
            onPress: props.onUseLyrics,
          })}
        </View>
      </Popover>
    </View>
  )
}
