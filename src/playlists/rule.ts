// 智能歌单的规则与条件（原 `zeo-playlists` 的 rule.rs）。只有数据与校验：
// 规则对曲库的求值（Rust `Rule::matches` / `select`、`Playlist::tracks`）
// 留在 Rust，TS 用 `Library.query({ scope: "rule", rule })` 取结果 id。
import { type Field, type Op, type Sort, fieldKind, parseNumber, rustTrim } from "./fields";

/** 一个条件：字段、比较方式、值（文本；数值字段按字段的单位解析）。
 * JSON：`{"field":"artist","op":"contains","value":"x"}`（`value` 缺省为
 * `""`）。 */
export interface Condition {
  field: Field;
  op: Op;
  value: string;
}

/** 智能歌单的规则。JSON 键名与 Rust 字段同名（`match_all` 是蛇形）：
 * `{"match_all":true,"conditions":[…],"sort":"library","limit":null}`，
 * Rust 总是写全四个键；读时都可缺省（`match_all` 缺省 `true`、
 * `conditions` 缺省 `[]`、`sort` 缺省 `library`、`limit` 缺省 `null`）。 */
export interface Rule {
  /** 全部条件都满足（`true`）还是满足任一（`false`）。 */
  match_all: boolean;
  conditions: Condition[];
  sort: Sort;
  /** 只取排序后的前 N 首（`null`：不限）。 */
  limit: number | null;
}

/** 新条件的默认值：艺术家包含 `""`。 */
export function defaultCondition(): Condition {
  return { field: "artist", op: "contains", value: "" };
}

/** 新规则的默认值（Rust `Rule::default`）：全部满足、一个默认条件、曲库
 * 顺序、不限数量。注意与 JSON 缺省不同：JSON 缺 `conditions` 时是 `[]`。 */
export function defaultRule(): Rule {
  return { match_all: true, conditions: [defaultCondition()], sort: "library", limit: null };
}

/** 值为空或解析不了的条件不参与筛选（编辑到一半时列表不清空）。 */
export function isComplete(c: Condition): boolean {
  switch (fieldKind(c.field)) {
    case "text":
      return rustTrim(c.value) !== "";
    case "number":
    case "date":
      return parseNumber(c.field, c.value) !== null;
  }
}
