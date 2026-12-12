// Track table kit (formerly ui-components tracks.rs): column definitions, fixed-width
// cells, column headers, and track rows; shared by folders / browse / playlists / home.
// Row data is fetched per ID from Rust (`Library.row`).

/** Audio format of a file (uppercase extension); CUE tracks (`album.cue#3`) return `CUE`. */

// Track table kit (formerly ui-components tracks.rs): column definitions, fixed-width
// cells, column headers, and track rows; shared by folders / browse / playlists / home.
// Row data is fetched per ID from Rust (`Library.row`).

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
