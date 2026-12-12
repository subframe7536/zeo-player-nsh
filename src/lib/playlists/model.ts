// Playlist data model (formerly `zeo-playlists` model.rs) and JSON codec: shapes
// match Rust serde verbatim (`#[serde(flatten)]` internal `kind` tag, `favorite`
// written only when true), so JSON written by Rust is readable here and vice versa.
//
// Playlist tracks (Rust `Playlist::tracks`) are not evaluated in TS: manual
// playlists map paths to track IDs, and smart playlists use
// `Library.query({ scope: "rule", rule })`, both in Rust.

import { ALL_FIELDS, ALL_OPS, ALL_SORTS } from './fields'
import type { Field, Op, Sort } from './fields'
import type { Rule, Condition } from './rule'

/** Name of the "Favorites" playlist. */
export const FAVORITES_NAME = '我喜欢'

/** Playlist kind (flattened into the playlist object in JSON: `"kind":"manual","tracks":[...]`
 * or `"kind":"smart","rule":{...}`). Manual: track paths in insertion order (paths not in
 * the library are kept and skipped on display); Smart: tracks matching a rule. */
export type Kind = { kind: 'manual'; tracks: Array<string> } | { kind: 'smart'; rule: Rule }

/** A playlist. JSON: `{"id":1,"name":"x","kind":"manual","tracks":[...]}` or
 * `{"id":2,"name":"y","kind":"smart","rule":{...}}`; Favorites also includes
 * `"favorite":true`. */
export type Playlist = {
  /** Playlist ID (Rust `u64`, JSON integer). */
  id: number
  name: string
  /** Fixed Favorites playlist (manual playlist, cannot be renamed or deleted).
   * Absent in legacy files; omitted when false (defaults to false). */
  favorite?: boolean
} & Kind

/** Manual playlist. */
export type ManualPlaylist = Extract<Playlist, { kind: 'manual' }>

/** Smart playlist. */
export type SmartPlaylist = Extract<Playlist, { kind: 'smart' }>

/** Whether a playlist is a smart playlist. */
export function isSmart(p: Playlist): p is SmartPlaylist {
  return p.kind === 'smart'
}

// --- JSON (matches serde shape) ---------------------------------------------------
type Json = Record<string, unknown>

function fail(what: string): never {
  throw new TypeError(`playlists: ${what}`)
}

function object(v: unknown, what: string): Json {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) {
    fail(`${what} is not an object`)
  }
  return v as Json
}

function string(v: unknown, what: string): string {
  if (typeof v !== 'string') {
    fail(`${what} is not a string`)
  }
  return v
}

/** Non-negative integer (Rust `u64` / `usize`). */
function unsigned(v: unknown, what: string): number {
  if (typeof v !== 'number' || !Number.isSafeInteger(v) || v < 0) {
    fail(`${what} is not a non-negative integer`)
  }
  return v
}

function oneOf<T extends string>(all: ReadonlyArray<T>, v: unknown, what: string): T {
  if (typeof v !== 'string' || !(all as ReadonlyArray<string>).includes(v)) {
    fail(`${what} has unrecognized value: ${JSON.stringify(v)}`)
  }
  return v as T
}

/** Parse a condition (deserializes Rust `Condition`): `field` and `op` required,
 * `value` defaults to `""`. Throws `TypeError` if invalid. */
export function conditionFromJson(v: unknown): Condition {
  const o = object(v, 'condition')
  return {
    field: oneOf<Field>(ALL_FIELDS, o.field, 'field'),
    op: oneOf<Op>(ALL_OPS, o.op, 'op'),
    value: o.value === undefined ? '' : string(o.value, 'value'),
  }
}

/** Parse a rule (deserializes Rust `Rule`): all keys optional (`match_all` -> `true`,
 * `conditions` -> `[]`, `sort` -> `library`, `limit` -> `null`). Throws `TypeError` if invalid. */
export function ruleFromJson(v: unknown): Rule {
  const o = object(v, 'rule')
  let conditions: Array<Condition> = []
  if (o.conditions !== undefined) {
    if (!Array.isArray(o.conditions)) {
      fail('conditions is not an array')
    }
    conditions = o.conditions.map(conditionFromJson)
  }
  if (o.match_all !== undefined && typeof o.match_all !== 'boolean') {
    fail('match_all is not a boolean')
  }
  return {
    match_all: o.match_all === undefined ? true : o.match_all,
    conditions,
    sort: o.sort === undefined ? 'library' : oneOf<Sort>(ALL_SORTS, o.sort, 'sort'),
    limit: o.limit === undefined || o.limit === null ? null : unsigned(o.limit, 'limit'),
  }
}

/** Parse a playlist (deserializes Rust `Playlist`): `id`, `name`, `kind`, and matching
 * `tracks` / `rule` required; `favorite` defaults to false; extra keys ignored.
 * Throws `TypeError` if invalid. */
export function playlistFromJson(v: unknown): Playlist {
  const o = object(v, 'playlist')
  const id = unsigned(o.id, 'id')
  const name = string(o.name, 'name')
  if (o.favorite !== undefined && typeof o.favorite !== 'boolean') {
    fail('favorite is not a boolean')
  }
  const favorite = o.favorite === true ? { favorite: true } : {}
  switch (o.kind) {
    case 'manual': {
      if (!Array.isArray(o.tracks)) {
        fail('tracks is not an array')
      }
      const tracks = o.tracks.map((t) => string(t, 'tracks item'))
      return { id, name, kind: 'manual', tracks, ...favorite }
    }
    case 'smart':
      return { id, name, kind: 'smart', rule: ruleFromJson(o.rule), ...favorite }
    default:
      return fail(`unrecognized kind: ${JSON.stringify(o.kind)}`)
  }
}

/** Condition JSON object with serde key order: `field`, `op`, `value`. */
export function conditionToJson(c: Condition): Json {
  return { field: c.field, op: c.op, value: c.value }
}

/** Rule JSON object with serde key order: `match_all`, `conditions`, `sort`,
 * `limit` (writes `null` too). */
export function ruleToJson(r: Rule): Json {
  return {
    match_all: r.match_all,
    conditions: r.conditions.map(conditionToJson),
    sort: r.sort,
    limit: r.limit,
  }
}

/** Playlist JSON object with serde key order: `id`, `name`, `kind`, `tracks` / `rule`,
 * `favorite` written only when true. `JSON.stringify` output matches
 * `serde_json::to_string` verbatim. */
export function playlistToJson(p: Playlist): Json {
  const head = { id: p.id, name: p.name }
  const body =
    p.kind === 'manual'
      ? { ...head, kind: 'manual', tracks: [...p.tracks] }
      : { ...head, kind: 'smart', rule: ruleToJson(p.rule) }
  return p.favorite ? { ...body, favorite: true } : body
}
