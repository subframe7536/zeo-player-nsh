// 在线匹配偏好（数据源 / 策略 / 写入字段）的共用控件（原 ui-views-base 的
// match_prefs.rs）：元数据页「批量自动匹配」弹窗与设置 → 其他 →「在线匹配」用同一套，
// 改动立即存进 `library.json`。
import { computed, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Matcher } from "zeo-native";
import { config, setConfig } from "../../store";
import { alpha, border, fg } from "../../ui/theme";
import { Checkbox } from "../../ui/components/Checkbox";
import { SwitchRow } from "../metadata/widgets";

export interface MatchFields {
  title: boolean;
  artist: boolean;
  album: boolean;
  album_artist: boolean;
  year: boolean;
  track: boolean;
  disc: boolean;
  cover: boolean;
  lyrics: boolean;
  cover_sidecar: boolean;
  lyrics_sidecar: boolean;
}

export interface MatchPrefs {
  single_source: string;
  batch_smart: boolean;
  batch_sources: string[];
  strictness: string;
  write_policy: string;
  fields: MatchFields;
}

/** 当前持久化的匹配偏好。 */
export const matchPrefs = computed(() => config().match_prefs as unknown as MatchPrefs);

/** 改偏好并落盘。 */
export function updateMatchPrefs(f: (p: MatchPrefs) => MatchPrefs): void {
  setConfig("match_prefs", f(JSON.parse(JSON.stringify(untracked(matchPrefs))) as MatchPrefs));
}

/** 全部数据源（含智能聚合）。 */
export const SOURCES = Matcher.sources();

/** 复选框 + 文字。 */
function CheckRow(props: { label: string; checked: boolean; onChange: (v: boolean) => void; style?: object }) {
  return (
    <View style={[{ flexDirection: "row", alignItems: "center", gap: 6 }, props.style ?? null]}>
      <Checkbox checked={props.checked} label={props.label} onChange={props.onChange} />
      <Text style={{ fontSize: 13, lineHeight: 14, color: fg() }}>{props.label}</Text>
    </View>
  );
}

/** 数据源：各平台一个复选框（勾选顺序即瀑布回退的优先级）。 */
export function MatchSources(props: { style?: object }) {
  return (
    <View style={[{ flexDirection: "row", flexWrap: "wrap", gap: 12 }, props.style ?? null]}>
      {SOURCES.filter((s) => s.provider).map((s) => (
        <CheckRow
          label={s.label}
          checked={matchPrefs().batch_sources.includes(s.id)}
          onChange={(on) =>
            updateMatchPrefs((p) => ({
              ...p,
              batch_sources: on
                ? p.batch_sources.includes(s.id)
                  ? p.batch_sources
                  : [...p.batch_sources, s.id]
                : p.batch_sources.filter((x) => x !== s.id),
            }))
          }
        />
      ))}
    </View>
  );
}

/** 策略：智能聚合与严格匹配（标准 / 宽松）。 */
export function MatchStrategy() {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 18 }}>
      <SwitchRow
        label={t("matchPrefs.batchSmart")}
        checked={matchPrefs().batch_smart}
        onChange={(v) => updateMatchPrefs((p) => ({ ...p, batch_smart: v }))}
      />
      <SwitchRow
        label={t("matchPrefs.strictMatch")}
        checked={matchPrefs().strictness === "standard"}
        onChange={(on) => updateMatchPrefs((p) => ({ ...p, strictness: on ? "standard" : "relaxed" }))}
      />
    </View>
  );
}

const ROW1: ["title" | "artist" | "album" | "album_artist" | "year", keyof MatchFields][] = [
  ["title", "title"],
  ["artist", "artist"],
  ["album", "album"],
  ["album_artist", "album_artist"],
  ["year", "year"],
];
const ROW2: ["track" | "disc" | "cover" | "lyrics", keyof MatchFields][] = [
  ["track", "track"],
  ["disc", "disc"],
  ["cover", "cover"],
  ["lyrics", "lyrics"],
];

/** 写入字段：各字段复选框 + 覆盖 / 侧车选项。 */
export function MatchWriteFields() {
  const cell = ([labelKey, key]: ["title" | "artist" | "album" | "album_artist" | "year" | "track" | "disc" | "cover" | "lyrics", keyof MatchFields]) => (
    <CheckRow
      label={t(`matchPrefs.fields.${labelKey}`)}
      style={{ flex: 1, minWidth: 0 }}
      checked={matchPrefs().fields[key]}
      onChange={(v) => updateMatchPrefs((p) => ({ ...p, fields: { ...p.fields, [key]: v } }))}
    />
  );
  return (
    <View style={{ gap: 10 }}>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>{ROW1.map(cell)}</View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {ROW2.map(cell)}
          <View style={{ flex: 1, minWidth: 0 }} />
        </View>
      </View>
      <View style={{ height: 1, width: "100%", backgroundColor: alpha(border(), 0.6) }} />
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 18 }}>
        <SwitchRow
          label={t("matchPrefs.overwrite")}
          checked={matchPrefs().write_policy === "overwrite"}
          onChange={(on) => updateMatchPrefs((p) => ({ ...p, write_policy: on ? "overwrite" : "fill_empty" }))}
        />
        <SwitchRow
          label={t("matchPrefs.coverSidecar")}
          checked={matchPrefs().fields.cover_sidecar}
          onChange={(v) => updateMatchPrefs((p) => ({ ...p, fields: { ...p.fields, cover_sidecar: v } }))}
        />
        <SwitchRow
          label={t("matchPrefs.lyricsSidecar")}
          checked={matchPrefs().fields.lyrics_sidecar}
          onChange={(v) => updateMatchPrefs((p) => ({ ...p, fields: { ...p.fields, lyrics_sidecar: v } }))}
        />
      </View>
    </View>
  );
}
