// Track table kit (formerly ui-components tracks.rs): column definitions, fixed-width
// cells, column headers, and track rows; shared by folders / browse / playlists / home.
// Row data is fetched per ID from Rust (`Library.row`).

import type { TrackRow } from 'zeo-core'

/** Audio format of a file (uppercase extension); CUE tracks (`album.cue#3`) return `CUE`. */
export function audioFormat(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? ''
  const dot = name.lastIndexOf('.')
  if (dot <= 0) {
    return ''
  }
  return name
    .slice(dot + 1)
    .replace(/#.*/s, '')
    .toUpperCase()
}

function formatSampleRate(hz: number): string {
  const khz = hz / 1000
  return `${Number.isInteger(khz) ? khz : khz.toFixed(1)} kHz`
}

/** Compact audio spec for track lists: e.g. `FLAC · 24-bit / 96 kHz` or `MP3 · 320 kbps`. */
export function audioSpec(
  row: Pick<TrackRow, 'path' | 'codec' | 'sampleRate' | 'bitDepth' | 'bitRate'>,
  includeCodec = true,
): string {
  const label = row.codec && row.codec !== '' ? row.codec : audioFormat(row.path)
  let detail = ''
  if (row.bitDepth !== null && row.bitDepth !== undefined && row.bitDepth > 0) {
    detail =
      row.sampleRate !== null && row.sampleRate !== undefined && row.sampleRate > 0
        ? `${row.bitDepth}-bit / ${formatSampleRate(row.sampleRate)}`
        : `${row.bitDepth}-bit`
  } else if (row.bitRate !== null && row.bitRate !== undefined && row.bitRate > 0) {
    detail = `${row.bitRate} kbps`
  } else if (row.sampleRate !== null && row.sampleRate !== undefined && row.sampleRate > 0) {
    detail = formatSampleRate(row.sampleRate)
  }
  return includeCodec ? [label, detail].filter((p) => p !== '').join(' · ') : detail
}
