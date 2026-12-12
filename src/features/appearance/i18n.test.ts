// Unit tests for `locales/*.json`: `en.json` / `zh.json` have identical keys and placeholders.

import { test, expect } from 'nsh/test'

import en from '../../../locales/en.json'
import zhCn from '../../../locales/zh.json'

function flatten(obj: Record<string, unknown>, prefix = ''): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [k, v] of Object.entries(obj)) {
    const key = prefix ? `${prefix}.${k}` : k
    if (typeof v === 'string') {
      out[key] = v
    } else if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      Object.assign(out, flatten(v as Record<string, unknown>, key))
    } else {
      throw new Error(`Unexpected locale value at ${key}`)
    }
  }
  return out
}

function placeholders(s: string): Array<string> {
  return [...s.matchAll(/%\{([^}]+)\}/g)].map((m) => m[1] ?? '').sort((a, b) => a.localeCompare(b))
}

test('en.json and zh.json have identical keys and placeholders', () => {
  const enFlat = flatten(en)
  const zhFlat = flatten(zhCn)

  const enKeys = Object.keys(enFlat).sort()
  const zhKeys = Object.keys(zhFlat).sort()
  expect(enKeys).toEqual(zhKeys)

  for (const k of enKeys) {
    if (k !== 'home.unitTracks') {
      expect(enFlat[k]!.trim().length).toBeGreaterThan(0)
    }
    expect(zhFlat[k]!.trim().length).toBeGreaterThan(0)
    expect(placeholders(enFlat[k]!)).toEqual(placeholders(zhFlat[k]!))
  }
})
