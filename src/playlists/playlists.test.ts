// Unit tests for `src/playlists`: ported from the non-evaluation parts of
// `crates/playlists/src/tests.rs` (rule evaluation stays in Rust), plus JSON
// shape and label table checks.
import { setLocale } from "nsh/i18n";
import { expect, test } from "nsh/test";

setLocale("zh-CN");
import {
  ALL_FIELDS,
  ALL_SORTS,
  type Condition,
  FAVORITES_NAME,
  type Field,
  type Op,
  type Playlist,
  conditionFromJson,
  conditionToJson,
  dedup,
  defaultRule,
  ensureFavorites,
  fieldGroup,
  fieldKind,
  fieldLabel,
  fieldOps,
  fieldUnit,
  isComplete,
  isSmart,
  nextId,
  opLabel,
  parseNumber,
  playlistFromJson,
  playlistToJson,
  ruleFromJson,
  sortLabel,
} from "./index";

function cond(field: Field, op: Op, value: string): Condition {
  return { field, op, value };
}

function manual(id: number, favorite: boolean): Playlist {
  return { id, name: `p${id}`, kind: "manual", tracks: [], ...(favorite ? { favorite } : {}) };
}

test("number values use field units", () => {
  expect(parseNumber("duration", "1:02:03")).toBe(3723);
  expect(parseNumber("duration", "5:00")).toBe(300);
  expect(parseNumber("duration", " 3:05 ")).toBe(185);
  expect(parseNumber("duration", "3: 05")).toBe(185);
  expect(parseNumber("duration", "185")).toBe(185);
  expect(parseNumber("duration", "3:x")).toBe(null);
  expect(parseNumber("duration", "3:")).toBe(null);
  expect(parseNumber("sample_rate", "44.1")).toBe(44.1);
  expect(parseNumber("size", "7.5")).toBe(7.5);
  expect(parseNumber("year", " 2000 ")).toBe(2000);
  expect(parseNumber("year", ".5")).toBe(0.5);
  expect(parseNumber("year", "5.")).toBe(5);
  expect(parseNumber("year", "-1e3")).toBe(-1000);
  expect(parseNumber("year", "+2")).toBe(2);
  // Syntax rejected by Rust `f64::from_str` but accepted by JS `Number`: all must fail.
  for (const bad of ["", "  ", "0x10", "1_000", "1,5", "abc", "inf", "NaN", "Infinity", "1e999"]) {
    expect(parseNumber("year", bad)).toBe(null);
  }
});

test("incomplete conditions are skipped", () => {
  expect(isComplete(cond("title", "contains", "  "))).toBe(false);
  expect(isComplete(cond("title", "contains", " a "))).toBe(true);
  expect(isComplete(cond("genre", "is", "rock"))).toBe(true);
  expect(isComplete(cond("duration", "greater", "5:00"))).toBe(true);
  expect(isComplete(cond("year", "less", "20x0"))).toBe(false);
  expect(isComplete(cond("modified", "in_last", "7"))).toBe(true);
  expect(isComplete(cond("modified", "in_last", ""))).toBe(false);
  // New rule has one empty condition: does not filter.
  expect(defaultRule()).toEqual({
    match_all: true,
    conditions: [{ field: "artist", op: "contains", value: "" }],
    sort: "library",
    limit: null,
  });
  expect(defaultRule().conditions.every((c) => !isComplete(c))).toBe(true);
});

test("saves and loads both kinds", () => {
  const lists: Playlist[] = [
    { id: 1, name: "Manual", kind: "manual", tracks: ["/a.mp3"] },
    {
      id: 2,
      name: "Smart",
      kind: "smart",
      rule: {
        match_all: false,
        conditions: [cond("bit_rate", "greater", "256")],
        sort: "year_desc",
        limit: 25,
      },
    },
  ];
  // Matches `serde_json::to_string` verbatim.
  const text = lists.map((p) => JSON.stringify(playlistToJson(p)));
  expect(text).toEqual([
    '{"id":1,"name":"Manual","kind":"manual","tracks":["/a.mp3"]}',
    '{"id":2,"name":"Smart","kind":"smart","rule":{"match_all":false,"conditions":[{"field":"bit_rate","op":"greater","value":"256"}],"sort":"year_desc","limit":25}}',
  ]);
  expect(text.map((t) => playlistFromJson(JSON.parse(t)))).toEqual(lists);
  expect(nextId(lists)).toBe(3);
  expect(nextId([])).toBe(1);
  expect(lists.map(isSmart)).toEqual([false, true]);
});

test("json defaults and errors match serde", () => {
  // Key order independent, extra keys ignored, `favorite: false` read as absent.
  const p = playlistFromJson(
    JSON.parse(
      '{"name":"s","id":4,"rule":{},"kind":"smart","favorite":false,"extra":1}',
    ),
  );
  expect(p).toEqual({
    id: 4,
    name: "s",
    kind: "smart",
    rule: { match_all: true, conditions: [], sort: "library", limit: null },
  });
  expect(JSON.stringify(playlistToJson(p))).toBe(
    '{"id":4,"name":"s","kind":"smart","rule":{"match_all":true,"conditions":[],"sort":"library","limit":null}}',
  );
  expect(ruleFromJson({ limit: null, sort: "title" })).toEqual({
    match_all: true,
    conditions: [],
    sort: "title",
    limit: null,
  });
  expect(conditionFromJson({ field: "year", op: "less" })).toEqual(cond("year", "less", ""));
  for (const bad of [
    '{"id":5,"name":"s","kind":"smart"}',
    '{"id":6,"name":"m","kind":"manual"}',
    '{"id":8.5,"name":"m","kind":"manual","tracks":[]}',
    '{"id":-1,"name":"m","kind":"manual","tracks":[]}',
    '{"name":"m","kind":"manual","tracks":[]}',
    '{"id":1,"name":"m","kind":"folder","tracks":[]}',
    '{"id":9,"name":"s","kind":"smart","rule":{"match_all":null}}',
    '{"id":9,"name":"s","kind":"smart","rule":{"sort":"random"}}',
    '{"id":9,"name":"s","kind":"smart","rule":{"conditions":[{"field":"tag","op":"is"}]}}',
    '{"id":9,"name":"s","kind":"smart","rule":{"conditions":[{"field":"genre"}]}}',
  ]) {
    expect(() => playlistFromJson(JSON.parse(bad))).toThrow(TypeError);
  }
});

test("genre field reads as tag", () => {
  // Legacy files store the field as "genre", read as Tag; written back as "genre".
  const c = conditionFromJson(JSON.parse('{"field":"genre","op":"is","value":"rock"}'));
  expect(c.field).toBe("genre");
  expect(fieldLabel(c.field)).toBe("标签");
  expect(JSON.stringify(conditionToJson(c))).toContain('"field":"genre"');
});

test("favorites are created once and kept first", () => {
  // Legacy file without Favorites: creates one with a non-conflicting ID.
  let lists = ensureFavorites([manual(1, false), manual(4, false)]);
  expect(lists[0]).toEqual({ id: 5, name: FAVORITES_NAME, kind: "manual", tracks: [], favorite: true });
  expect(lists.filter((p) => p.favorite).length).toBe(1);
  expect(lists.map((p) => p.id)).toEqual([5, 1, 4]);
  // Moves existing Favorites to front; demotes extras to regular playlists.
  const input = [manual(1, false), manual(2, true), manual(3, true)];
  lists = ensureFavorites(input);
  expect(lists.map((p) => [p.id, p.favorite === true])).toEqual([
    [2, true],
    [1, false],
    [3, false],
  ]);
  expect("favorite" in lists[2]).toBe(false);
  // Does not mutate input.
  expect(input.map((p) => p.id)).toEqual([1, 2, 3]);
  expect(input[2].favorite).toBe(true);
  // A smart playlist cannot be Favorites.
  lists = ensureFavorites([
    { id: 7, name: "s", kind: "smart", rule: defaultRule(), favorite: true },
  ]);
  expect(lists.map((p) => [p.id, p.favorite === true])).toEqual([
    [8, true],
    [7, false],
  ]);
  // Legacy files without `favorite` still load; regular playlists omit the field.
  const old = playlistFromJson(JSON.parse('{"id":1,"name":"x","kind":"manual","tracks":[]}'));
  expect(old.favorite === true).toBe(false);
  expect(JSON.stringify(playlistToJson(old))).not.toContain("favorite");
  expect(JSON.stringify(playlistToJson(ensureFavorites([old])[0]))).toBe(
    `{"id":2,"name":"${FAVORITES_NAME}","kind":"manual","tracks":[],"favorite":true}`,
  );
});

test("dedup keeps first occurrences", () => {
  expect(dedup(["/b", "/a", "/b", "/c", "/a"])).toEqual(["/b", "/a", "/c"]);
  expect(dedup([])).toEqual([]);
});

test("label tables match the Rust enums", () => {
  expect(ALL_FIELDS.length).toBe(15);
  expect(ALL_FIELDS.map(fieldGroup)).toEqual([
    ...Array(6).fill("元数据"),
    ...Array(5).fill("音频"),
    ...Array(4).fill("文件"),
  ]);
  expect(ALL_FIELDS.filter((f) => fieldKind(f) === "number")).toEqual([
    "year",
    "duration",
    "sample_rate",
    "bit_rate",
    "channels",
    "size",
  ]);
  expect(fieldKind("modified")).toBe("date");
  expect(fieldOps("genre")).toEqual(["is", "is_not"]);
  expect(fieldOps("format")).toEqual(["is", "is_not"]);
  expect(fieldOps("title")).toEqual([
    "contains",
    "not_contains",
    "is",
    "is_not",
    "starts_with",
    "ends_with",
  ]);
  expect(fieldOps("size")).toEqual(["is", "is_not", "greater", "less"]);
  expect(fieldOps("modified")).toEqual(["in_last", "not_in_last"]);
  expect(fieldUnit("duration")).toBe("分:秒 或 秒");
  expect(fieldUnit("sample_rate")).toBe("kHz");
  expect(fieldUnit("title")).toBe("");
  expect(fieldLabel("album_artist")).toBe("专辑艺术家");
  expect(opLabel("not_in_last")).toBe("早于最近");
  expect(ALL_SORTS.map(sortLabel)).toEqual([
    "曲库顺序",
    "标题",
    "艺术家",
    "专辑",
    "年份（新到旧）",
    "最近修改",
    "时长（长到短）",
    "比特率（高到低）",
  ]);
});
