// Smart playlist condition fields, operators, and sort orders (formerly fields.rs
// in `zeo-playlists`). Enum values match serde's `rename_all = "snake_case"`
// representation verbatim with Rust JSON output, requiring no conversion.

import { t } from 'nsh/i18n'

/** Available condition fields (values match JSON representation).
 * Metadata: `title`, `artist`, `album`, `album_artist`, `genre`, `year`;
 * Audio: `format`, `duration`, `sample_rate`, `bit_rate`, `channels`;
 * File: `folder`, `file_name`, `size`, `modified`.
 *
 * `"genre"` represents "Tag" (Rust `Field::Tag`): genre values split by the
 * configured delimiter. The legacy name `genre` is kept on disk. */
export type Field =
  // Metadata
  | 'title'
  | 'artist'
  | 'album'
  | 'album_artist'
  | 'genre'
  | 'year'
  // Audio
  | 'format'
  | 'duration'
  | 'sample_rate'
  | 'bit_rate'
  | 'channels'
  // File
  | 'folder'
  | 'file_name'
  | 'size'
  | 'modified'

/** Field value type (determines available operators and value parsing). `date`:
 * modification time, compared as "days ago". Not persisted in Rust. */
export type FieldType = 'text' | 'number' | 'date'

/** Comparison operator (values match JSON representation). `in_last`: within the
 * last N days; `not_in_last`: older than N days. */
export type Op =
  | 'contains'
  | 'not_contains'
  | 'is'
  | 'is_not'
  | 'starts_with'
  | 'ends_with'
  | 'greater'
  | 'less'
  | 'in_last'
  | 'not_in_last'

/** Smart playlist sort order (values match JSON representation; defaults to `library`).
 * `library`: library order (artist, album, disc, track); `year_desc`: newest year first;
 * `modified_desc`: most recently modified first; `duration_desc`: longest first;
 * `bit_rate_desc`: highest bit rate first. */
export type Sort =
  | 'library'
  | 'title'
  | 'artist'
  | 'album'
  | 'year_desc'
  | 'modified_desc'
  | 'duration_desc'
  | 'bit_rate_desc'

/** Field order in the picker, grouped by metadata, audio, file. */
export const ALL_FIELDS: ReadonlyArray<Field> = [
  'title',
  'artist',
  'album',
  'album_artist',
  'genre',
  'year',
  'format',
  'duration',
  'sample_rate',
  'bit_rate',
  'channels',
  'folder',
  'file_name',
  'size',
  'modified',
]

/** All comparison operators (declaration order). */
export const ALL_OPS: ReadonlyArray<Op> = [
  'contains',
  'not_contains',
  'is',
  'is_not',
  'starts_with',
  'ends_with',
  'greater',
  'less',
  'in_last',
  'not_in_last',
]

/** All sort orders (picker order). */
export const ALL_SORTS: ReadonlyArray<Sort> = [
  'library',
  'title',
  'artist',
  'album',
  'year_desc',
  'modified_desc',
  'duration_desc',
  'bit_rate_desc',
]

/** Field display name. */
export function fieldLabel(field: Field): string {
  return t(`playlists.fields.${field}`)
}

/** Group name (section heading in the picker). */
export function fieldGroup(field: Field): string {
  switch (field) {
    case 'title':
    case 'artist':
    case 'album':
    case 'album_artist':
    case 'genre':
    case 'year':
      return t('playlists.groups.metadata')
    case 'format':
    case 'duration':
    case 'sample_rate':
    case 'bit_rate':
    case 'channels':
      return t('playlists.groups.audio')
    case 'folder':
    case 'file_name':
    case 'size':
    case 'modified':
      return t('playlists.groups.file')
  }
}

/** Field value type. */
export function fieldKind(field: Field): FieldType {
  switch (field) {
    case 'year':
    case 'duration':
    case 'sample_rate':
    case 'bit_rate':
    case 'channels':
    case 'size':
      return 'number'
    case 'modified':
      return 'date'
    default:
      return 'text'
  }
}

/** Value unit (hint next to the input box). */
export function fieldUnit(field: Field): string {
  switch (field) {
    case 'duration':
      return t('playlists.units.duration')
    case 'sample_rate':
      return 'kHz'
    case 'bit_rate':
      return 'kbps'
    case 'size':
      return 'MB'
    case 'modified':
      return t('playlists.units.days')
    default:
      return ''
  }
}

const TEXT_OPS: ReadonlyArray<Op> = [
  'contains',
  'not_contains',
  'is',
  'is_not',
  'starts_with',
  'ends_with',
]

const PICK_OPS: ReadonlyArray<Op> = ['is', 'is_not']

const NUMBER_OPS: ReadonlyArray<Op> = ['is', 'is_not', 'greater', 'less']

const DATE_OPS: ReadonlyArray<Op> = ['in_last', 'not_in_last']

/** Available operators (first is the default). */
export function fieldOps(field: Field): ReadonlyArray<Op> {
  switch (fieldKind(field)) {
    // Format and tag values are picked from a list, so only "is / is not" make sense.
    case 'text':
      return field === 'format' || field === 'genre' ? PICK_OPS : TEXT_OPS
    case 'number':
      return NUMBER_OPS
    case 'date':
      return DATE_OPS
  }
}

/** Operator display name. */
export function opLabel(op: Op): string {
  return t(`playlists.ops.${op}`)
}

/** Sort order display name. */
export function sortLabel(sort: Sort): string {
  return t(`playlists.sorts.${sort}`)
}

/** Rust `str::trim`: strips leading and trailing Unicode whitespace (`White_Space`). */
export function rustTrim(s: string): string {
  return s.replaceAll(/^\p{White_Space}+|\p{White_Space}+$/gu, '')
}

/** Rust `str::parse::<f64>`: optional-sign decimal (`1`, `.5`, `5.`, `1e3`),
 * or `inf` / `infinity` / `nan` (case-insensitive); rejects whitespace, empty strings, hex. */
function parseF64(s: string): number | undefined {
  const m = /^([+-]?)(?:(inf|infinity|nan)|((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?))$/i.exec(s)
  if (!m) {
    return undefined
  }
  const neg = m[1] === '-'
  if (m[2] !== undefined) {
    if (m[2].toLowerCase() === 'nan') {
      return Number.NaN
    }
    return neg ? -Infinity : Infinity
  }
  const n = Number(m[3])
  return neg ? -n : n
}

/** Parse numeric condition value: duration accepts `m:ss` / `h:mm:ss` or seconds;
 * others accept decimal numbers. Returns `null` if unparseable. */
export function parseNumber(field: Field, value: string): number | null {
  const v = rustTrim(value)
  if (field === 'duration' && v.includes(':')) {
    let total = 0
    for (const part of v.split(':')) {
      const n = parseF64(rustTrim(part))
      if (n === undefined) {
        return null
      }
      total = total * 60 + n
    }
    return total
  }
  const n = parseF64(v)
  return n !== undefined && Number.isFinite(n) ? n : null
}
