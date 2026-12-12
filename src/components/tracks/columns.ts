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
  album: boolean
  size: boolean
  /** Audio format (MP3 / FLAC / ...). */
  format: boolean
}

export const COLUMNS_ALL: Columns = {
  number: false,
  index: false,
  cover: true,
  album: true,
  size: false,
  format: false,
}

/** Library: 1-based list index + size column. */
export const COLUMNS_LIBRARY: Columns = {
  number: false,
  index: true,
  cover: true,
  album: true,
  size: true,
  format: false,
}

/** Album detail: header already has cover & album name; number column shows tag track number. */
export const COLUMNS_ALBUM: Columns = {
  number: true,
  index: false,
  cover: false,
  album: false,
  size: true,
  format: false,
}

/** Column widths (shared by headers, track rows, and folder rows for alignment). */
export const W_NUMBER = 32

export const W_COVER = 40

export const W_ALBUM = 220

export const W_SIZE = 72

export const W_FORMAT = 48

export const W_TIME = 56

export const W_LIKE = 32

/** Track row height. */
export const ROW = 56

/** Content-area width for breakpoints: live window width minus fixed sidebar. */
export const contentBreak = () => layoutWidth() - SIDEBAR

/** Collapse progressively on narrow windows: album (< 760), size (< 600), number (< 420). */
export const fitsAlbum = () => contentBreak() >= 760

export const fitsSize = () => contentBreak() >= 600

export const fitsNumber = () => contentBreak() >= 420
