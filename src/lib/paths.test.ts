// Unit tests for the pure path helpers (they replaced the Rust `folders`
// helpers the UI used to cross the boundary for).

import { test, expect } from 'nsh/test'

import { lastSegment, fileStem, renameDefault, parentPath, dropAllowed } from './paths'

test('lastSegment returns the folder or file name', () => {
  expect(lastSegment('/m/a/b')).toBe('b')
  expect(lastSegment('/m/a/')).toBe('a')
  expect(lastSegment(String.raw`C:\m\s.flac`)).toBe('s.flac')
  expect(lastSegment('/')).toBe('/')
})

test('fileStem matches Rust Path::file_stem', () => {
  expect(fileStem('/m/a/s.mp3')).toBe('s')
  expect(fileStem('/m/a/s.tar.gz')).toBe('s.tar')
  expect(fileStem('/m/a/.env')).toBe('.env')
  expect(fileStem('/m/a/s.')).toBe('s')
  expect(fileStem('/m/a/s')).toBe('s')
  expect(fileStem('/m/a/..')).toBeNull()
})

test('renameDefault keeps the full name for folders and the stem for files', () => {
  expect(renameDefault('/m/a/b', true)).toBe('b')
  expect(renameDefault('/m/a/s.mp3', false)).toBe('s')
  expect(renameDefault(String.raw`C:\m\s.flac`, false)).toBe('s')
})

test('parentPath returns the parent directory', () => {
  expect(parentPath('/m', '/')).toBe('/')
  expect(parentPath('/m/a', '/')).toBe('/m')
  expect(parentPath('/m/a/', '/')).toBe('/m')
  expect(parentPath(String.raw`C:\m\a`, '\\')).toBe(String.raw`C:\m`)
  expect(parentPath(String.raw`C:\a`, '\\')).toBe('C:\\')
  expect(parentPath('C:\\', '\\')).toBeNull()
})

test('dropAllowed rejects no-ops and a folder dropped into its subtree', () => {
  // File / folder dropped into another folder: allowed.
  expect(dropAllowed('/m/a/1.mp3', false, '/m/b', '/')).toBe(true)
  expect(dropAllowed('/m/a', true, '/x', '/')).toBe(true)
  // Onto itself or its current parent: rejected (no-op).
  expect(dropAllowed('/m/a', true, '/m/a', '/')).toBe(false)
  expect(dropAllowed('/m/a', true, '/m', '/')).toBe(false)
  expect(dropAllowed('/m/a/1.mp3', false, '/m/a', '/')).toBe(false)
  // A folder cannot go into its own subtree; siblings sharing a prefix can.
  expect(dropAllowed('/m/a', true, '/m/a/b', '/')).toBe(false)
  expect(dropAllowed('/m/ab', true, '/m/abc', '/')).toBe(true)
  // Trailing separators do not affect the check.
  expect(dropAllowed('/m/a/', true, '/m', '/')).toBe(false)
  // Same rules for Windows paths.
  expect(dropAllowed(String.raw`C:\m\a`, true, String.raw`C:\x`, '\\')).toBe(true)
  expect(dropAllowed(String.raw`C:\m\a`, true, String.raw`C:\m\a\b`, '\\')).toBe(false)
  expect(dropAllowed(String.raw`C:\m\a`, true, String.raw`C:\m`, '\\')).toBe(false)
})
