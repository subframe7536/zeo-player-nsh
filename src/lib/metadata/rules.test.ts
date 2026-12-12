// Unit tests for the metadata field rules (the Rust writer keeps its own copy).

import { test, expect } from 'nsh/test'

import { isCuePath, cueEditable, fieldValid } from './rules'

test('isCuePath recognizes <cue>#<track>', () => {
  expect(isCuePath('/m/a.cue#3')).toBe(true)
  expect(isCuePath(String.raw`C:\m\a.CUE#12`)).toBe(true)
  expect(isCuePath('/m/a.cue')).toBe(false)
  expect(isCuePath('/m/a.mp3#3')).toBe(false)
  expect(isCuePath('/m/a.cue#x')).toBe(false)
  expect(isCuePath('/m/a.cue#')).toBe(false)
})

test('cueEditable mirrors the CUE field scope', () => {
  expect(cueEditable('Title')).toBe(true)
  expect(cueEditable('AlbumGain')).toBe(true)
  expect(cueEditable('Track')).toBe(false)
  expect(cueEditable('Rating')).toBe(false)
  expect(cueEditable('Unknown')).toBe(false)
})

test('fieldValid accepts empty (clear) and validates typed fields', () => {
  expect(fieldValid('Track', '')).toBe(true)
  expect(fieldValid('Track', '3')).toBe(true)
  expect(fieldValid('Track', '0')).toBe(false)
  expect(fieldValid('Year', '2024')).toBe(true)
  expect(fieldValid('Year', '70000')).toBe(false)
  expect(fieldValid('Rating', '5')).toBe(true)
  expect(fieldValid('Rating', '6')).toBe(false)
  expect(fieldValid('TrackGain', '-3.5 dB')).toBe(true)
  expect(fieldValid('TrackGain', '61')).toBe(false)
  expect(fieldValid('TrackPeak', '0.98')).toBe(true)
  expect(fieldValid('TrackPeak', '0')).toBe(false)
  expect(fieldValid('Title', 'anything')).toBe(true)
})
