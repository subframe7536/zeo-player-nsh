// 流派（标签）输入：多选 combobox + 标签 chips（原 ui-view-metadata 的 panel/genre.rs，
// 「编辑元数据」弹窗同款）。草稿里流派仍是 "a; b" 形式，写回格式不变。
import { computed, signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Combobox, type SelectEntry, type SelectItem } from "nsh/base";
import { Library } from "zeo-native";
import { RADIUS_MD } from "../../ui/components/Button";
import { TriggerChevron } from "../../ui/components/Form";
import { Icon } from "../../ui/icons/Icon";
import { border, card, faint, fg, hover, input, muted, mutedFg, popover } from "../../ui/theme";
import { libraryVersion } from "../../store";

/** `;` 分隔串 → 标签列表。 */
export function splitGenres(raw: string): string[] {
  return raw
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/** 下拉项：输入带首尾空白时把原始查询附在 `title` 里（列表按原始查询做子串过滤），
 * `value` 保持 trim 后的文本；渲染时由 `entryLabel` 还原干净文案。 */
const ADD_PREFIX = "\0add:";

export function buildGenreItems(rawQuery: string, known: string[]): SelectItem[] {
  const q = rawQuery.trim();
  const outerWs = rawQuery !== q;
  const ql = q.toLowerCase();
  const items: SelectItem[] = [];
  if (q !== "" && !known.some((g) => g.toLowerCase() === ql)) {
    const label = t("meta.addGenrePrefix", { value: q });
    items.push({ value: q, title: outerWs ? `${ADD_PREFIX}${label} ${rawQuery}` : `${ADD_PREFIX}${label}` });
  }
  for (const g of known) {
    const title = outerWs && q !== "" && g.toLowerCase().includes(ql) ? `${g} ${rawQuery}` : g;
    items.push({ value: g, title });
  }
  return items;
}

function entryLabel(e: SelectEntry): string {
  return e.title.startsWith(ADD_PREFIX) ? t("meta.addGenrePrefix", { value: e.value }) : e.value;
}

export interface GenreInputProps {
  /** 当前的流派串（"a; b"）。 */
  value: () => string;
  /** 改了。 */
  onChange: (raw: string) => void;
  disabled?: () => boolean;
  /** 外层样式（单选面板里占满余宽；编辑弹窗里随列）。 */
  style?: object;
  /** 「编辑元数据」弹窗的 36 高版本（单选面板是 32 高的紧凑版）。 */
  large?: boolean;
}

/** 流派输入：combobox（回车添加 / 从曲库已有标签里选）+ chips + 下方「流派：…」说明。 */
export function GenreInput(props: GenreInputProps) {
  const query = signal("");
  const genres = computed(() => splitGenres(props.value()));
  const known = computed(() => {
    libraryVersion();
    const out: string[] = [];
    for (const g of Library.knownTags()) if (!out.includes(g)) out.push(g);
    return out.sort();
  });
  const set = (list: string[]) => props.onChange(list.join("; "));
  return (
    <View style={[{ flex: 1, minWidth: 0, gap: 4 }, props.style ?? null]}>
      <Combobox
        class="shadow-xs focus-within:ring-3 focus-within:ring-ring/50"
        style={{
          width: "100%",
          minHeight: props.large ? 36 : 32,
          flexWrap: "wrap",
          alignItems: "center",
          paddingLeft: props.large ? 8 : 6,
          paddingRight: props.large ? 30 : 28,
          paddingVertical: props.large ? 5 : 3,
          gap: props.large ? 6 : 4,
          borderRadius: RADIUS_MD,
          borderWidth: 1,
          borderColor: input(),
          backgroundColor: card(),
        }}
        items={buildGenreItems(query(), known())}
        multiple
        value={genres()}
        query={query()}
        onQueryChange={(e) => query.set(e.query)}
        onChange={(e) => {
          const list: string[] = [];
          for (const x of e.value) {
            const g = x.trim();
            if (g !== "" && !list.some((k) => k.toLowerCase() === g.toLowerCase())) list.push(g);
          }
          set(list);
          query.set("");
        }}
        placeholder={t("meta.genrePlaceholder")}
        accessibilityLabel={t("meta.editInfo.genreLabel")}
        disabled={props.disabled?.() ?? false}
        placement="bottom"
        align="start"
        offset={4}
        margin={8}
        popupClass="shadow-lg"
        popupStyle={{
          padding: 4,
          borderRadius: 10,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: popover(),
        }}
        listStyle={{ maxHeight: 224 }}
        itemClass="focus:bg-hover"
        itemStyle={{ paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6 }}
        renderItem={(e) => (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <View
              style={{
                width: 16,
                height: 16,
                borderRadius: 4,
                borderWidth: 1,
                borderColor: border(),
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <If when={genres().includes(e.value)}>
                <Icon name="check" size={10} color={fg()} />
              </If>
            </View>
            <Text style={{ fontSize: 13, lineHeight: 13, color: fg() }}>{entryLabel(e)}</Text>
          </View>
        )}
        inputStyle={{ height: 24, flex: 1, minWidth: 72, fontSize: 13, color: fg() }}
        prefix={
          genres().length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
              {genres().map((g) => (
                <GenreChip
                  name={g}
                  onRemove={() => {
                    if (props.disabled?.()) return;
                    set(untracked(genres).filter((x) => x !== g));
                  }}
                />
              ))}
            </View>
          ) : undefined
        }
        triggerButton={
          <View style={{ position: "absolute", top: props.large ? 5 : 4, right: 6, height: 24, alignItems: "center", justifyContent: "center" }}>
            <TriggerChevron />
          </View>
        }
        empty={<Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>{t("meta.emptyGenreAdd")}</Text>}
      />
      <Text style={{ fontSize: 11, lineHeight: 15, color: mutedFg() }}>{t("meta.genreSummary", { genres: genres().join("; ") })}</Text>
    </View>
  );
}

/** 一个流派 chip：文字 + × 按钮。 */
function GenreChip(props: { name: string; onRemove: () => void }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 4,
        height: 24,
        paddingLeft: 8,
        paddingRight: 4,
        borderRadius: 6,
        backgroundColor: muted(),
      }}
    >
      <Text style={{ fontSize: 12, lineHeight: 12, color: fg() }}>{props.name}</Text>
      <View
        role="button"
        accessibilityLabel={t("meta.removeGenre")}
        onPress={props.onRemove}
        hoverStyle={{ backgroundColor: hover() }}
        style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center", borderRadius: 4 }}
      >
        <Icon name="close" size={10} color={mutedFg()} />
      </View>
    </View>
  );
}
