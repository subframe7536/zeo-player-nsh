// Track table kit (formerly ui-components tracks.rs): column definitions, fixed-width
// cells, column headers, and track rows; shared by folders / browse / playlists / home.
// Row data is fetched per ID from Rust (`Library.row`).

import { layoutWidth, SIDEBAR } from '../../styles/theme'

/** Columns shown in a track list. */
export interface Columns {
  /** Number column shows tag track number (enabled only in album detail). */
  number: boolean
  /** Number column shows 1-based list index. */
  index: boolean
  cover: boolean
  /** Album artist column (empty when tag is absent). */
  albumArtist: boolean
  album: boolean
  size: boolean
  /** Audio quality spec (e.g. FLAC · 24-bit / 96 kHz, MP3 · 320 kbps). */
  quality: boolean
  /** Separate codec and channel count columns on album details. */
  audioDetails?: boolean
  /** Audio format (MP3 / FLAC / ...). */
  format: boolean
}

export const COLUMNS_ALL: Columns = {
  number: false,
  index: false,
  cover: true,
  albumArtist: false,
  album: true,
  size: false,
  quality: false,
  format: false,
}

/** Library: 1-based list index + size column. */
export const COLUMNS_LIBRARY: Columns = {
  number: false,
  index: true,
  cover: true,
  albumArtist: false,
  album: true,
  size: true,
  quality: true,
  format: false,
}

/** Album detail: header already has cover & album name; number column shows tag track number. */
export const COLUMNS_ALBUM: Columns = {
  audioDetails: true,
  number: true,
  index: false,
  cover: false,
  albumArtist: true,
  album: false,
  size: true,
  quality: true,
  format: false,
}

/** Column widths (shared by headers, track rows, and folder rows for alignment). */
export const W_NUMBER = 32

export const W_COVER = 40

/** Reserve the same flexible title cell in headers and rows. Auto margin
 * keeps trailing columns aligned when the album column collapses. */
export const TITLE_CELL = {
  flex: 3,
  minWidth: 0,
  maxWidth: '60%',
  marginRight: 'auto',
  overflow: 'hidden',
} as const

export const W_ALBUM_ARTIST = 140

export const W_ALBUM = 140

export const W_SIZE = 72

export const W_QUALITY = 164
export const W_AUDIO_QUALITY = 112
export const W_CODEC = 72
export const W_CHANNELS = 76

export const W_FORMAT = 48

export const W_TIME = 56

export const W_LIKE = 32

/** Track row height. */
export const ROW = 56

/** Content-area width for breakpoints: live window width minus fixed sidebar. */
export const contentBreak = () => layoutWidth() - SIDEBAR

/** Hide file size before quality. Folder lists have no quality column. */
export const fitsSize = (cols: Columns) => contentBreak() >= (cols.quality ? 920 : 600)

export const fitsAlbum = () => contentBreak() >= 760

export const fitsQuality = () => contentBreak() >= 600

export const fitsNumber = () => contentBreak() >= 420
