// 智能歌单条件的字段、比较方式与排序（原 `zeo-playlists` 的 fields.rs）。
// 各类型的取值就是 serde 落盘的写法（`rename_all = "snake_case"`），与 Rust
// 写出的 JSON 逐字相同，不用转换。

/** 条件可用的字段（值即 JSON 写法）。元数据：`title` `artist` `album`
 * `album_artist` `genre` `year`；音频：`format` `duration` `sample_rate`
 * `bit_rate` `channels`；文件：`folder` `file_name` `size` `modified`。
 *
 * `"genre"` 是「标签」（Rust `Field::Tag`）：genre 按设置的分隔符拆开的
 * 值。文件里沿用旧名 `genre`。 */
export type Field =
  // 元数据
  | "title"
  | "artist"
  | "album"
  | "album_artist"
  | "genre"
  | "year"
  // 音频
  | "format"
  | "duration"
  | "sample_rate"
  | "bit_rate"
  | "channels"
  // 文件
  | "folder"
  | "file_name"
  | "size"
  | "modified";

/** 字段的取值类型（决定可用的比较方式与值的解析）。`date`：修改时间，
 * 按「天前」比较。Rust 里不落盘。 */
export type FieldType = "text" | "number" | "date";

/** 比较方式（值即 JSON 写法）。`in_last`：最近 N 天内；`not_in_last`：
 * N 天之前。 */
export type Op =
  | "contains"
  | "not_contains"
  | "is"
  | "is_not"
  | "starts_with"
  | "ends_with"
  | "greater"
  | "less"
  | "in_last"
  | "not_in_last";

/** 智能歌单的排序（值即 JSON 写法，缺省 `library`）。`library`：曲库顺序
 * （艺术家、专辑、碟号、音轨号）；`year_desc`：年份，新的在前；
 * `modified_desc`：最近修改的在前；`duration_desc`：最长的在前；
 * `bit_rate_desc`：比特率高的在前。 */
export type Sort =
  | "library"
  | "title"
  | "artist"
  | "album"
  | "year_desc"
  | "modified_desc"
  | "duration_desc"
  | "bit_rate_desc";

/** 选择器里的字段顺序，按组：元数据、音频、文件。 */
export const ALL_FIELDS: readonly Field[] = [
  "title",
  "artist",
  "album",
  "album_artist",
  "genre",
  "year",
  "format",
  "duration",
  "sample_rate",
  "bit_rate",
  "channels",
  "folder",
  "file_name",
  "size",
  "modified",
];

/** 全部比较方式（声明顺序）。 */
export const ALL_OPS: readonly Op[] = [
  "contains",
  "not_contains",
  "is",
  "is_not",
  "starts_with",
  "ends_with",
  "greater",
  "less",
  "in_last",
  "not_in_last",
];

/** 全部排序（选择器顺序）。 */
export const ALL_SORTS: readonly Sort[] = [
  "library",
  "title",
  "artist",
  "album",
  "year_desc",
  "modified_desc",
  "duration_desc",
  "bit_rate_desc",
];

const FIELD_LABELS: Readonly<Record<Field, string>> = {
  title: "标题",
  artist: "艺术家",
  album: "专辑",
  album_artist: "专辑艺术家",
  genre: "标签",
  year: "年份",
  format: "格式",
  duration: "时长",
  sample_rate: "采样率",
  bit_rate: "比特率",
  channels: "声道数",
  folder: "文件夹",
  file_name: "文件名",
  size: "文件大小",
  modified: "修改时间",
};

/** 字段名。 */
export function fieldLabel(field: Field): string {
  return FIELD_LABELS[field];
}

/** 分组名（选择器里的小标题）。 */
export function fieldGroup(field: Field): "元数据" | "音频" | "文件" {
  switch (field) {
    case "title":
    case "artist":
    case "album":
    case "album_artist":
    case "genre":
    case "year":
      return "元数据";
    case "format":
    case "duration":
    case "sample_rate":
    case "bit_rate":
    case "channels":
      return "音频";
    case "folder":
    case "file_name":
    case "size":
    case "modified":
      return "文件";
  }
}

/** 字段的取值类型。 */
export function fieldKind(field: Field): FieldType {
  switch (field) {
    case "year":
    case "duration":
    case "sample_rate":
    case "bit_rate":
    case "channels":
    case "size":
      return "number";
    case "modified":
      return "date";
    default:
      return "text";
  }
}

/** 值的单位（输入框旁的提示）。 */
export function fieldUnit(field: Field): string {
  switch (field) {
    case "duration":
      return "分:秒 或 秒";
    case "sample_rate":
      return "kHz";
    case "bit_rate":
      return "kbps";
    case "size":
      return "MB";
    case "modified":
      return "天";
    default:
      return "";
  }
}

const TEXT_OPS: readonly Op[] = ["contains", "not_contains", "is", "is_not", "starts_with", "ends_with"];
const PICK_OPS: readonly Op[] = ["is", "is_not"];
const NUMBER_OPS: readonly Op[] = ["is", "is_not", "greater", "less"];
const DATE_OPS: readonly Op[] = ["in_last", "not_in_last"];

/** 可用的比较方式（第一个为默认）。 */
export function fieldOps(field: Field): readonly Op[] {
  switch (fieldKind(field)) {
    // 格式与标签的值都从列表里选，只有「是 / 不是」有意义。
    case "text":
      return field === "format" || field === "genre" ? PICK_OPS : TEXT_OPS;
    case "number":
      return NUMBER_OPS;
    case "date":
      return DATE_OPS;
  }
}

const OP_LABELS: Readonly<Record<Op, string>> = {
  contains: "包含",
  not_contains: "不包含",
  is: "是",
  is_not: "不是",
  starts_with: "开头是",
  ends_with: "结尾是",
  greater: "大于",
  less: "小于",
  in_last: "在最近",
  not_in_last: "早于最近",
};

/** 比较方式的名字。 */
export function opLabel(op: Op): string {
  return OP_LABELS[op];
}

const SORT_LABELS: Readonly<Record<Sort, string>> = {
  library: "曲库顺序",
  title: "标题",
  artist: "艺术家",
  album: "专辑",
  year_desc: "年份（新到旧）",
  modified_desc: "最近修改",
  duration_desc: "时长（长到短）",
  bit_rate_desc: "比特率（高到低）",
};

/** 排序的名字。 */
export function sortLabel(sort: Sort): string {
  return SORT_LABELS[sort];
}

/** Rust `str::trim`：去掉两端的 Unicode 空白（`White_Space`）。 */
export function rustTrim(s: string): string {
  return s.replace(/^\p{White_Space}+|\p{White_Space}+$/gu, "");
}

/** Rust `str::parse::<f64>`：可带符号的十进制（`1`、`.5`、`5.`、`1e3`），
 * 或 `inf` / `infinity` / `nan`（不分大小写）；不接受空白、空串、十六进制。 */
function parseF64(s: string): number | undefined {
  const m = /^([+-]?)(?:(inf|infinity|nan)|((?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?))$/i.exec(s);
  if (!m) return undefined;
  const neg = m[1] === "-";
  if (m[2] !== undefined) {
    if (m[2].toLowerCase() === "nan") return Number.NaN;
    return neg ? -Infinity : Infinity;
  }
  const n = Number(m[3]);
  return neg ? -n : n;
}

/** 解析数值条件的值：时长接受 `m:ss` / `h:mm:ss` 或秒数，其余为十进制数。
 * 解析不了为 `null`。 */
export function parseNumber(field: Field, value: string): number | null {
  const v = rustTrim(value);
  if (field === "duration" && v.includes(":")) {
    let total = 0;
    for (const part of v.split(":")) {
      const n = parseF64(rustTrim(part));
      if (n === undefined) return null;
      total = total * 60 + n;
    }
    return total;
  }
  const n = parseF64(v);
  return n !== undefined && Number.isFinite(n) ? n : null;
}
