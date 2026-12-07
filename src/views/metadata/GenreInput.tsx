// Genre (tag) input: multi-select combobox + tag chips (formerly panel/genre.rs in
// ui-view-metadata; shared with the "Edit Metadata" dialog). Stored as "a; b" in the
// draft, keeping the write-back format unchanged.
import { computed, signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Combobox, type SelectEntry, type SelectItem } from "nsh/base";
import { Library } from "zeo-native";
import { RADIUS_MD } from "../../ui/components/Button";
import { TriggerChevron } from "../../ui/components/Form";
import { Icon } from "../../ui/icons/Icon";
import { border, card, faint, fg, hover, input, muted, mutedFg, popover } from "../../ui/theme";
import { libraryVersion } from "../../store";

/** `;`-delimited string -> tag list. */
export function splitGenres(raw: string): string[] {
  return raw
    .split(";")
    .map((s) => s.trim())
    .filter((s) => s !== "");
}

/** Dropdown item: when the input has leading/trailing whitespace, append the raw query to
 * `title` (the list filters by substring against the raw query) while keeping `value` trimmed;
 * `entryLabel` restores the clean text when rendering. */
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
  /** Current genre string ("a; b"). */
  value: () => string;
  /** Called on change. */
  onChange: (raw: string) => void;
  disabled?: () => boolean;
  /** Outer style (fills remaining width in single-edit panel; follows column in edit dialog). */
  style?: object;
  /** 36pt-tall variant for the "Edit Metadata" dialog (single-edit panel uses compact 32pt). */
  large?: boolean;
}

/** Genre input: combobox (Enter to add / pick from existing library tags) + chips + "Genre: ..." summary below. */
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

/** A single genre chip: label + close button. */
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
