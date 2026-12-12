// Smart playlist rules and conditions (formerly rule.rs in `zeo-playlists`).
// Data and validation only: library evaluation (Rust `Rule::matches` / `select`,
// `Playlist::tracks`) stays in Rust; TS fetches matching IDs via
// `Library.query({ scope: "rule", rule })`.

import { fieldKind, rustTrim, parseNumber } from './fields'
import type { Field, Op, Sort } from './fields'

/** A single condition: field, operator, and value (text; numeric fields parse
 * in the field's unit). JSON: `{"field":"artist","op":"contains","value":"x"}`
 * (`value` defaults to `""`). */
export interface Condition {
  field: Field
  op: Op
  value: string
}

/** Smart playlist rule. JSON keys match Rust fields (`match_all` is snake_case):
 * `{"match_all":true,"conditions":[...],"sort":"library","limit":null}`. Rust
 * always writes all four keys; all are optional when reading (`match_all`: `true`,
 * `conditions`: `[]`, `sort`: `library`, `limit`: `null`). */
export interface Rule {
  /** Match all conditions (`true`) or any condition (`false`). */
  match_all: boolean
  conditions: Array<Condition>
  sort: Sort
  /** Take only the first N tracks after sorting (`null` = unlimited). */
  limit: number | null
}

/** Default for a new condition: artist contains `""`. */
export function defaultCondition(): Condition {
  return { field: 'artist', op: 'contains', value: '' }
}

/** Default for a new rule (Rust `Rule::default`): match all, one default condition,
 * library order, no limit. Note: differs from JSON default where missing `conditions` is `[]`. */
export function defaultRule(): Rule {
  return { match_all: true, conditions: [defaultCondition()], sort: 'library', limit: null }
}

/** Conditions with empty or unparseable values do not filter (so the list doesn't
 * clear mid-edit). */
export function isComplete(c: Condition): boolean {
  switch (fieldKind(c.field)) {
    case 'text':
      return rustTrim(c.value) !== ''
    case 'number':
    case 'date':
      return parseNumber(c.field, c.value) !== null
  }
}
