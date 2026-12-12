// Path helpers for the UI: real file operations stay in Rust, but names, dialog
// prefill and drag targets are pure string work, so they need no boundary crossing.

import { platform } from 'nsh'

/** Platform path separator (library paths use it natively). */
const SEP = platform.os === 'windows' ? '\\' : '/'

/** Last path segment (file / folder name); a path of separators only returns itself. */
export function lastSegment(path: string): string {
  return path.split(/[\\/]/).findLast((p) => p !== '') ?? path
}

/** File stem of the last segment: the name without its last extension. Matches
 * Rust `Path::file_stem` (dotfiles keep their name, `a.` -> `a`); `null` for
 * `.` / `..` and an empty name. */
export function fileStem(path: string): string | null {
  const name = lastSegment(path)
  if (name === '' || name === '.' || name === '..') {
    return null
  }
  const dot = name.lastIndexOf('.')
  return dot <= 0 ? name : name.slice(0, dot)
}

/** Parent directory (`null` for root paths; a drive root keeps its separator). */
export function parentPath(path: string, sep: string = SEP): string | null {
  const trimmed = trimEnd(path, sep)
  const cut = trimmed.lastIndexOf(sep)
  if (cut < 0) {
    return null
  }
  const parent = trimmed.slice(0, cut)
  if (parent === '') {
    return sep
  }
  return parent.length === 2 && parent.endsWith(':') ? parent + sep : parent
}

/** Rename dialog prefill: the full name for folders, the file stem for files. */
export function renameDefault(path: string, dir: boolean): string {
  const name = lastSegment(path)
  return dir ? name : (fileStem(path) ?? name)
}

/** Whether `source` can be dropped into `target`: rejects a no-op (onto itself or
 * its current parent) and a folder dropped into its own subtree. `sep` takes the
 * path style (tests pass either). */
export function dropAllowed(
  source: string,
  dir: boolean,
  target: string,
  sep: string = SEP,
): boolean {
  const src = trimEnd(source, sep)
  const dst = trimEnd(target, sep)
  if (dst === '' || src === dst) {
    return false
  }
  const cut = src.lastIndexOf(sep)
  if ((cut < 0 ? '' : src.slice(0, cut)) === dst) {
    return false
  }
  return !dir || !dst.startsWith(`${src}${sep}`)
}

function trimEnd(path: string, sep: string): string {
  let end = path.length
  while (end > 0 && path[end - 1] === sep) {
    end -= 1
  }
  return path.slice(0, end)
}
