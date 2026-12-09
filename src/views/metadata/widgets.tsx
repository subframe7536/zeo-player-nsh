// Shared widgets for the metadata page and edit-info dialog (formerly panel/widgets.rs,
// batch_preview preview list, and batch_export labeled checkbox in ui-view-metadata).
import { Text, View } from 'nsh'
import type { JSX } from 'nsh'
import { Switch as BaseSwitch } from 'nsh/base'
import { t } from 'nsh/i18n'
import type { BatchFailureJs, PreviewLine } from 'zeo-native'

import { ButtonShell, IconButton, RADIUS_MD } from '../../ui/components/Button'
import { Checkbox } from '../../ui/components/Checkbox'
import { Icon } from '../../ui/icons/Icon'
import type { IconName } from '../../ui/icons/Icon'
import {
  alpha,
  border,
  card,
  destructive,
  faint,
  fg,
  input,
  muted,
  mutedFg,
  primary,
} from '../../ui/theme'

/** Section title: 12pt semibold muted. */
export function SectionTitle(props: { title: string; style?: object }) {
  return (
    <Text
      style={[
        { fontSize: 12, lineHeight: 12, fontWeight: '600', color: mutedFg() },
        props.style ?? null,
      ]}
    >
      {props.title}
    </Text>
  )
}

/** A section: title + rows with gap 10. */
export function Section(props: { title: string; children: JSX.Element }) {
  return (
    <View style={{ gap: 10 }}>
      <SectionTitle title={props.title} />
      {props.children}
    </View>
  )
}

/** Row-leading label: 72pt column, 13pt muted. */
export function LabelCell(props: { label: string }) {
  return (
    <Text style={{ width: 72, fontSize: 13, lineHeight: 13, color: mutedFg() }}>{props.label}</Text>
  )
}

/** A `label + control group` row: the control group fills remaining width and wraps;
 * a leading 32pt-tall zero-width strut keeps every row aligned to input height
 * (even button-only rows share the label's midline). */
export function WrapRow(props: { label: string; children: JSX.Element }) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
      <View style={{ height: 32, flexShrink: 0, justifyContent: 'center' }}>
        <LabelCell label={props.label} />
      </View>
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          gap: 8,
        }}
      >
        <View style={{ width: 0, height: 32, marginLeft: -8 }} />
        {props.children}
      </View>
    </View>
  )
}

/** Loading input placeholder: matches `TextInput` appearance with "Loading..." text. */
export function LoadingInput(props: { small?: boolean; width?: number | null }) {
  const w = props.width
  return (
    <View
      style={[
        {
          height: props.small ? 32 : 36,
          paddingHorizontal: w !== null && w !== undefined && w < 70 ? 4 : 12,
          borderRadius: RADIUS_MD,
          borderWidth: 1,
          borderColor: input(),
          backgroundColor: card(),
          alignItems: 'flex-start',
          justifyContent: 'center',
          overflow: 'hidden',
        },
        w !== null && w !== undefined ? { width: w } : { flex: 1, minWidth: 0 },
      ]}
    >
      <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: faint() }}>
        {t('meta.loading')}
      </Text>
    </View>
  )
}

const TAG_FIELD_KEY: Record<string, string> = {
  Title: 'title',
  Artist: 'artist',
  Album: 'album',
  AlbumArtist: 'album_artist',
  Genre: 'genre',
  Year: 'year',
  Track: 'track_number',
  TrackTotal: 'track_total',
  Disc: 'disc_number',
  DiscTotal: 'discs_total',
  Composer: 'composer',
  Conductor: 'conductor',
  Lyricist: 'lyricist',
  Publisher: 'publisher',
  Comment: 'comment',
  Copyright: 'copyright',
  Rating: 'rating',
  Lyrics: 'lyrics',
  TrackGain: 'track_replay_gain',
  TrackPeak: 'track_replay_peak',
  AlbumGain: 'album_replay_gain',
  AlbumPeak: 'album_replay_peak',
}

/** Localized label for a `TagField` id (supports both PascalCase ids and snake_case keys). */
export function tagFieldLabel(id: string): string {
  const key = TAG_FIELD_KEY[id] ?? id
  const full = `meta.fields.${key}` as Parameters<typeof t>[0]
  const translated = t(full)
  return translated === full ? id : translated
}

/** Format a `"rename_err:..."` token (or plain string) into a localized message. */
export function formatRenameError(raw: string): string {
  if (!raw.startsWith('rename_err:')) {
    return raw
  }
  const rest = raw.slice('rename_err:'.length)
  const colon = rest.indexOf(':')
  const code = colon === -1 ? rest : rest.slice(0, colon)
  const arg = colon === -1 ? '' : rest.slice(colon + 1)
  switch (code) {
    case 'separator':
      return t('meta.renameErr.separator')
    case 'emptyTemplate':
      return t('meta.renameErr.emptyTemplate')
    case 'unclosedBrace':
      return t('meta.renameErr.unclosedBrace')
    case 'unmatchedBrace':
      return t('meta.renameErr.unmatchedBrace')
    case 'unknownPlaceholder':
      return t('meta.renameErr.unknownPlaceholder', { arg })
    case 'invalidPlaceholderFormat':
      return t('meta.renameErr.invalidPlaceholderFormat', { arg })
    case 'cueReadOnly':
      return t('meta.renameErr.cueReadOnly')
    case 'emptyFilename':
      return t('meta.renameErr.emptyFilename')
    case 'batchConflict':
      return t('meta.renameErr.batchConflict')
    case 'fileExists':
      return t('meta.renameErr.fileExists')
    case 'sidecarExists':
      return t('meta.renameErr.sidecarExists')
    case 'other':
      return arg
    default:
      return raw
  }
}

/** Format a batch/tag error token (`unsupported_image`, `read_image:...`, `read_lyrics:...`). */
export function formatBatchError(raw: string): string {
  if (raw === 'unsupported_image') {
    return t('meta.batch.unsupportedImage')
  }
  if (raw.startsWith('read_image:')) {
    return t('meta.batch.readImageFailed', { error: raw.slice('read_image:'.length) })
  }
  if (raw.startsWith('read_lyrics:')) {
    return t('meta.batch.readLyricsFailed', { error: raw.slice('read_lyrics:'.length) })
  }
  return raw
}

/** Format a `BatchFailureJs` into a single status string. */
export function formatBatchFailure(f: BatchFailureJs): string {
  if (f.empty) {
    return t('meta.batch.noMojibake')
  }
  return t('meta.batch.failedSummary', {
    count: f.count,
    detail: f.lines.join(t('common.listSep')),
  })
}

/** Format a `PreviewLine` using its `kind` and `args`, or fall back to `line.text`. */
export function formatPreviewLine(l: PreviewLine): string {
  const a = l.args
  switch (l.kind) {
    case 'more':
      return t('meta.preview.more', { total: a[0] ?? '' })
    case 'unchanged':
      return t('meta.preview.unchanged', { name: a[0] ?? '' })
    case 'encoding_diff':
      return t('meta.preview.encodingDiff', {
        field: tagFieldLabel(a[0] ?? ''),
        old: a[1] ?? '',
        next: a[2] ?? '',
      })
    case 'rename_err':
      return formatRenameError(a[0] ?? '')
    case 'rename_conflict':
      return t('meta.preview.renameConflict', {
        old: a[0] ?? '',
        next: a[1] ?? '',
        reason: formatRenameError(a[2] ?? ''),
      })
    case 'export_original':
      return t('meta.preview.exportOriginal', { name: a[0] ?? '', stem: a[1] ?? '' })
    case 'convert_same':
      return t('meta.preview.convertSame', { name: a[0] ?? '' })
    default:
      return l.text
  }
}

/** Vertical list of preview lines (red / muted); collapses when empty. */
export function PreviewList(props: { lines: Array<PreviewLine> }) {
  return (
    <View style={{ gap: 3, paddingBottom: props.lines.length === 0 ? 0 : 4 }}>
      <Each of={props.lines}>
        {(l) => (
          <Text
            style={{
              numberOfLines: 1,
              fontSize: 11,
              lineHeight: 14,
              color: l().bad ? destructive() : mutedFg(),
            }}
          >
            {formatPreviewLine(l())}
          </Text>
        )}
      </Each>
    </View>
  )
}

/** Labeled checkbox (toggled by the box; the text is descriptive only). */
export function CheckWithLabel(props: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
  size?: number
}) {
  const size = props.size ?? 12
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Checkbox checked={props.checked} label={props.label} onChange={props.onChange} />
      <Text style={{ fontSize: size, lineHeight: size, color: fg() }}>{props.label}</Text>
    </View>
  )
}

/** Outlined toolbar icon button (shows tooltip on hover). */
export function ToolButton(props: {
  glyph: IconName
  label: string
  disabled?: boolean
  onPress: () => void
}) {
  return (
    <ButtonShell
      variant="outline"
      size="icon-sm"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      tip={props.label}
      onPress={() => props.onPress()}
    >
      <Icon name={props.glyph} size={14} color={mutedFg()} />
    </ButtonShell>
  )
}

/** Close button in the top-right corner of a dialog: flush to corner, 24pt hit target. */
export function CornerClose(props: { label: string; onPress: () => void }) {
  return (
    <View style={{ position: 'absolute', top: 8, right: 8 }}>
      <IconButton
        name="close"
        size={12}
        label={props.label}
        tint={mutedFg()}
        onPress={props.onPress}
      />
    </View>
  )
}

/** Compact form switch (30x18 track + 12x12 thumb) + label. */
export function SwitchRow(props: {
  label: string
  checked: boolean
  onChange: (v: boolean) => void
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <BaseSwitch
        checked={props.checked}
        accessibilityLabel={props.label}
        onChange={(e) => props.onChange(e.checked)}
        trackClass="transition-colors duration-150 checked:bg-app-primary checked:border-app-primary"
        trackStyle={{
          width: 30,
          height: 18,
          padding: 2,
          borderRadius: 9999,
          backgroundColor: muted(),
          borderWidth: 1,
          borderColor: border(),
          ...(props.checked ? { backgroundColor: primary(), borderColor: primary() } : {}),
        }}
        thumbClass="shadow-sm transition-transform duration-150 checked:translate-x-[12px]"
        thumbStyle={[{ width: 12, height: 12, borderRadius: 9999, backgroundColor: '#ffffff' }]}
      />
      <Text style={{ fontSize: 13, lineHeight: 14, color: fg() }}>{props.label}</Text>
    </View>
  )
}

/** Small badge inside a card (source, best match, duration match). */
export function Badge(props: { label: string; accent?: boolean }) {
  return (
    <View
      style={{
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        backgroundColor: props.accent ? alpha(primary(), 0.14) : muted(),
      }}
    >
      <Text
        style={{
          fontSize: 10,
          lineHeight: 12,
          fontWeight: '500',
          color: props.accent ? primary() : mutedFg(),
        }}
      >
        {props.label}
      </Text>
    </View>
  )
}
