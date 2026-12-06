// 歌单的数据模型（原 `zeo-playlists` 的 model.rs）与它的 JSON 编解码：形状
// 与 Rust serde 逐字一致（`#[serde(flatten)]` 的 `kind` 内部标签、
// `favorite` 只在为真时写），Rust 写的 JSON 这里能读、这里写的 Rust 能读。
//
// 歌单曲目（Rust `Playlist::tracks`）不在 TS 求值：手动歌单按路径映射曲目
// id，智能歌单用 `Library.query({ scope: "rule", rule })`，都在 Rust 里做。
import { ALL_FIELDS, ALL_OPS, ALL_SORTS, type Field, type Op, type Sort } from "./fields";
import type { Condition, Rule } from "./rule";

/** 「我喜欢」歌单的名称。 */
export const FAVORITES_NAME = "我喜欢";

/** 歌单的种类（JSON 里与歌单的其他键平铺：`"kind":"manual","tracks":[…]` 或
 * `"kind":"smart","rule":{…}`）。手动：曲目路径，按加入顺序（不在曲库里的
 * 路径保留，显示时跳过）；智能：规则求值的结果。 */
export type Kind = { kind: "manual"; tracks: string[] } | { kind: "smart"; rule: Rule };

/** 一个歌单。JSON：`{"id":1,"name":"x","kind":"manual","tracks":[…]}`、
 * `{"id":2,"name":"y","kind":"smart","rule":{…}}`，「我喜欢」再带
 * `"favorite":true`。 */
export type Playlist = {
  /** 歌单 id（Rust `u64`，JSON 整数）。 */
  id: number;
  name: string;
  /** 固定的「我喜欢」歌单（手动歌单，不能改名或删除）。旧文件里没有
   * 这个字段；为假时不写（缺省即假）。 */
  favorite?: boolean;
} & Kind;

/** 手动歌单。 */
export type ManualPlaylist = Extract<Playlist, { kind: "manual" }>;
/** 智能歌单。 */
export type SmartPlaylist = Extract<Playlist, { kind: "smart" }>;

/** 是否智能歌单。 */
export function isSmart(p: Playlist): p is SmartPlaylist {
  return p.kind === "smart";
}

// --- JSON（与 serde 同形） -----------------------------------------------------------

type Json = Record<string, unknown>;

function fail(what: string): never {
  throw new TypeError(`playlists: ${what}`);
}

function object(v: unknown, what: string): Json {
  if (typeof v !== "object" || v === null || Array.isArray(v)) fail(`${what} 不是对象`);
  return v as Json;
}

function string(v: unknown, what: string): string {
  if (typeof v !== "string") fail(`${what} 不是字符串`);
  return v;
}

/** 非负整数（Rust `u64` / `usize`）。 */
function unsigned(v: unknown, what: string): number {
  if (typeof v !== "number" || !Number.isSafeInteger(v) || v < 0) fail(`${what} 不是非负整数`);
  return v;
}

function oneOf<T extends string>(all: readonly T[], v: unknown, what: string): T {
  if (typeof v !== "string" || !(all as readonly string[]).includes(v)) {
    fail(`${what} 取值不认识：${JSON.stringify(v)}`);
  }
  return v as T;
}

/** 读一个条件（Rust `Condition` 的反序列化）：`field`、`op` 必填，`value`
 * 缺省 `""`。不合法时抛 `TypeError`。 */
export function conditionFromJson(v: unknown): Condition {
  const o = object(v, "条件");
  return {
    field: oneOf<Field>(ALL_FIELDS, o.field, "field"),
    op: oneOf<Op>(ALL_OPS, o.op, "op"),
    value: o.value === undefined ? "" : string(o.value, "value"),
  };
}

/** 读一条规则（Rust `Rule` 的反序列化）：各键都可缺省（`match_all` →
 * `true`、`conditions` → `[]`、`sort` → `library`、`limit` → `null`）。
 * 不合法时抛 `TypeError`。 */
export function ruleFromJson(v: unknown): Rule {
  const o = object(v, "规则");
  let conditions: Condition[] = [];
  if (o.conditions !== undefined) {
    if (!Array.isArray(o.conditions)) fail("conditions 不是数组");
    conditions = o.conditions.map(conditionFromJson);
  }
  if (o.match_all !== undefined && typeof o.match_all !== "boolean") fail("match_all 不是布尔值");
  return {
    match_all: o.match_all === undefined ? true : o.match_all,
    conditions,
    sort: o.sort === undefined ? "library" : oneOf<Sort>(ALL_SORTS, o.sort, "sort"),
    limit: o.limit === undefined || o.limit === null ? null : unsigned(o.limit, "limit"),
  };
}

/** 读一个歌单（Rust `Playlist` 的反序列化）：`id`、`name`、`kind` 与对应的
 * `tracks` / `rule` 必填，`favorite` 缺省为假；多余的键忽略。不合法时抛
 * `TypeError`。 */
export function playlistFromJson(v: unknown): Playlist {
  const o = object(v, "歌单");
  const id = unsigned(o.id, "id");
  const name = string(o.name, "name");
  if (o.favorite !== undefined && typeof o.favorite !== "boolean") fail("favorite 不是布尔值");
  const favorite = o.favorite === true ? { favorite: true } : {};
  switch (o.kind) {
    case "manual": {
      if (!Array.isArray(o.tracks)) fail("tracks 不是数组");
      const tracks = o.tracks.map((t) => string(t, "tracks 的项"));
      return { id, name, kind: "manual", tracks, ...favorite };
    }
    case "smart":
      return { id, name, kind: "smart", rule: ruleFromJson(o.rule), ...favorite };
    default:
      return fail(`kind 取值不认识：${JSON.stringify(o.kind)}`);
  }
}

/** 条件的 JSON 对象，键序同 serde：`field`、`op`、`value`。 */
export function conditionToJson(c: Condition): Json {
  return { field: c.field, op: c.op, value: c.value };
}

/** 规则的 JSON 对象，键序同 serde：`match_all`、`conditions`、`sort`、
 * `limit`（`null` 也写）。 */
export function ruleToJson(r: Rule): Json {
  return {
    match_all: r.match_all,
    conditions: r.conditions.map(conditionToJson),
    sort: r.sort,
    limit: r.limit,
  };
}

/** 歌单的 JSON 对象，键序同 serde：`id`、`name`、`kind`、`tracks` / `rule`，
 * `favorite` 只在为真时写。`JSON.stringify` 的结果与
 * `serde_json::to_string` 逐字相同。 */
export function playlistToJson(p: Playlist): Json {
  const head = { id: p.id, name: p.name };
  const body =
    p.kind === "manual"
      ? { ...head, kind: "manual", tracks: [...p.tracks] }
      : { ...head, kind: "smart", rule: ruleToJson(p.rule) };
  return p.favorite ? { ...body, favorite: true } : body;
}
