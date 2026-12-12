// Metadata field rules for the edit dialogs: pure UI logic (the Rust writer
// validates again on save, so a difference here only changes when Save is
// enabled). The field order mirrors Rust `TagField::ALL`.

/** Field IDs (same order as Rust `TagField::ALL`). */

// Metadata field rules for the edit dialogs: pure UI logic (the Rust writer
// validates again on save, so a difference here only changes when Save is
// enabled). The field order mirrors Rust `TagField::ALL`.

/** Field IDs (same order as Rust `TagField::ALL`). */

// Metadata field rules for the edit dialogs: pure UI logic (the Rust writer
// validates again on save, so a difference here only changes when Save is
// enabled). The field order mirrors Rust `TagField::ALL`.

/** Field IDs (same order as Rust `TagField::ALL`). */

// Metadata field rules for the edit dialogs: pure UI logic (the Rust writer
// validates again on save, so a difference here only changes when Save is
// enabled). The field order mirrors Rust `TagField::ALL`.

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

const FIELD_SET = new Set<string>(FIELD_IDS)

/** Fields a CUE split track cannot edit (Rust: `zeo_metadata::cue::field_scope`). */
const CUE_READ_ONLY = new Set([
  'Track',
  'TrackTotal',
  'Lyrics',
  'Conductor',
  'Lyricist',
  'Publisher',
  'Copyright',
  'Rating',
])

/** Whether `path` is a CUE virtual track (`<cue>#<track>`). */
export function isCuePath(path: string): boolean {
  const hash = path.lastIndexOf('#')
  if (hash <= 0) {
    return false
  }
  const track = path.slice(hash + 1)
  return /^\d+$/.test(track) && path.slice(0, hash).toLowerCase().endsWith('.cue')
}

/** Whether a field can be edited on a CUE split track (unknown ids cannot). */
export function cueEditable(id: string): boolean {
  return FIELD_SET.has(id) && !CUE_READ_ONLY.has(id)
}

const FLOAT = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?$/

const POSITIVE_INT = /^\+?\d+$/

/** Client-side check mirroring the Rust writer's validation (empty = clear). */
export function fieldValid(id: string, value: string): boolean {
  const v = value.trim()
  if (v === '') {
    return true
  }
  switch (id) {
    case 'Year':
      return POSITIVE_INT.test(v) && Number(v) <= 65_535
    case 'Track':
    case 'TrackTotal':
    case 'Disc':
    case 'DiscTotal':
      return POSITIVE_INT.test(v) && Number(v) > 0 && Number(v) <= 4_294_967_295
    case 'Rating':
      return /^\+?[1-5]$/.test(v)
    case 'TrackGain':
    case 'AlbumGain': {
      const text = v.toLowerCase().endsWith('db') ? v.slice(0, -2).trim() : v
      const n = Number(text)
      return FLOAT.test(text) && Number.isFinite(n) && n >= -60 && n <= 60
    }
    case 'TrackPeak':
    case 'AlbumPeak': {
      const n = Number(v)
      return FLOAT.test(v) && Number.isFinite(n) && n > 0
    }
    default:
      return true
  }
}
