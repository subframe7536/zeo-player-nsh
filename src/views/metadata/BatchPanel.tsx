// 批量修改面板（原 ui-view-metadata 的 panel/batch.rs、batch_ops.rs）：字段三态
// （保持原值 / 统一设为 / 用已有值 / 清空）+ 统一封面 + 导出入口；「应用到 N 首」
// 一并写回，没有「暂存」这一步。
import { cleanup, Scroll, signal, type Signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Select as BaseSelect } from "nsh/base";
import { MetaTools, Tags } from "zeo-native";
import { ButtonShell, foreground, glyphSize, IconButton, TextButton } from "../../ui/components/Button";
import { Select, SelectTrigger } from "../../ui/components/Form";
import { TextInput } from "../../ui/components/TextInput";
import { CueBadge } from "../../ui/components/Tracks";
import { Icon } from "../../ui/icons/Icon";
import { border, fg, mutedFg, popover } from "../../ui/theme";
import { ExportDialog, type ExportWhat } from "./ExportDialog";
import { Section, SectionTitle, WrapRow } from "./widgets";

type Tri = "keep" | "set" | "existing" | "clear";

const MODES: Tri[] = ["keep", "set", "existing", "clear"];
const modeLabel = (m: Tri) => t(`meta.batch.mode.${m}`);

const FIELD_KEY: Record<string, string> = {
  Title: "title",
  Artist: "artist",
  Album: "album",
  AlbumArtist: "album_artist",
  Genre: "genre",
  Year: "year",
  Track: "track_number",
  TrackTotal: "track_total",
  Disc: "disc_number",
  DiscTotal: "discs_total",
  Composer: "composer",
  Conductor: "conductor",
  Lyricist: "lyricist",
  Publisher: "publisher",
  Comment: "comment",
  Copyright: "copyright",
};
const fieldLabel = (id: string) =>
  FIELD_KEY[id] ? t(`meta.fields.${FIELD_KEY[id]}` as Parameters<typeof t>[0]) : Tags.fieldLabel(id);

/** 批量封面：保持 / 换成图片（路径）/ 移除。 */
type CoverMode = { kind: "keep" } | { kind: "replace"; src: string } | { kind: "remove" };

interface BatchDraft {
  modes: Record<string, Tri>;
  values: Record<string, string>;
  cover: CoverMode;
  applying: boolean;
  /** 上次应用的失败清单（顶栏按钮的悬停提示）。 */
  message: string | null;
}

function hasChanges(d: BatchDraft): boolean {
  return (
    Object.entries(d.modes).some(([f, m]) =>
      m === "keep" ? false : m === "existing" ? (d.values[f] ?? "") !== "" : true,
    ) || d.cover.kind !== "keep"
  );
}

/** 把一个字段切到 `mode`：「用已有值」时草稿值仍在候选里就留着，否则取第一个候选。 */
function setMode(d: BatchDraft, field: string, mode: Tri, candidates: string[]): BatchDraft {
  const modes = { ...d.modes, [field]: mode };
  const values = { ...d.values };
  if (mode === "existing" && !candidates.includes(values[field] ?? "\u0000")) {
    if (candidates.length > 0) values[field] = candidates[0];
    else delete values[field];
  }
  return { ...d, modes, values };
}

/** 批量修改面板。`paths` 是显示序的所选路径。 */
export function BatchPanel(props: { paths: string[]; onClose: () => void }) {
  const paths = props.paths;
  const m = paths.length;
  const draft = signal<BatchDraft>({ modes: {}, values: {}, cover: { kind: "keep" }, applying: false, message: null });
  // 应用成功的反馈计数：非 0 时按钮显示 ✓ 三秒。
  const applied = signal(0);
  let alive = true;
  cleanup(() => (alive = false));
  const cueCount = paths.filter((p) => Tags.isCue(p)).length;
  const allCue = cueCount === m;
  const fields = MetaTools.triFields(allCue);
  const exportOpen = signal<ExportWhat | null>(null);
  const apply = () => {
    const d = untracked(draft);
    draft.update((x) => ({ ...x, applying: true, message: null }));
    const cover = d.cover.kind === "keep" ? "keep" : d.cover.kind === "remove" ? "remove" : d.cover.src;
    MetaTools.batchApply(paths, JSON.stringify({ modes: d.modes, values: d.values, cover })).then(
      (note) => {
        if (!alive) return;
        draft.update((x) => ({ ...x, applying: false, message: note }));
        if (note == null) {
          const seq = untracked(applied) + 1;
          applied.set(seq);
          setTimeout(() => {
            if (alive && untracked(applied) === seq) applied.set(0);
          }, 3000);
        }
      },
      (e) => alive && draft.update((x) => ({ ...x, applying: false, message: String(e instanceof Error ? e.message : e) })),
    );
  };
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <View
        style={{
          height: 36,
          paddingHorizontal: 16,
          borderBottomWidth: 1,
          borderBottomColor: border(),
          flexDirection: "row",
          alignItems: "center",
          gap: 8,
        }}
      >
        <Text style={{ fontSize: 15, lineHeight: 15, fontWeight: "600", color: fg() }}>{t("meta.batch.title")}</Text>
        <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
            {cueCount > 0 && !allCue ? t("meta.batch.selectedCue", { count: m, cue: cueCount }) : t("meta.batch.selected", { count: m })}
          </Text>
          {cueCount > 0 ? <CueBadge /> : null}
        </View>
        <Each of={[applied() !== 0 ? "ok" : draft().applying ? "applying" : draft().message ? "failed" : "idle"]}>
          {(look) =>
            look() === "ok" ? (
              <ButtonShell variant="default" size="xs" accessibilityLabel={t("meta.batch.applied")} disabled>
                <Icon name="check" size={glyphSize("xs")} color={foreground("default")} />
              </ButtonShell>
            ) : (
              <TextButton
                variant={look() === "failed" ? "destructive" : "default"}
                size="xs"
                label={look() === "applying" ? t("meta.batch.applying") : look() === "failed" ? t("meta.batch.retry") : t("meta.batch.applyTo", { count: m })}
                accessibilityLabel={t("meta.batch.applyLabel")}
                tip={look() === "failed" ? draft().message : null}
                disabled={draft().applying || !hasChanges(draft())}
                onPress={apply}
              />
            )
          }
        </Each>
        <IconButton name="close" size={12} label={t("common.close")} tint={mutedFg()} onPress={props.onClose} />
      </View>
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 16, paddingBottom: 16, gap: 18, overflow: "hidden" }}>
          {cueCount > 0 ? (
            <Text style={{ fontSize: 12, lineHeight: 16, color: mutedFg() }}>
              {allCue
                ? t("meta.batch.cueAllNote")
                : t("meta.batch.cueMixedNote", { cue: cueCount })}
            </Text>
          ) : null}
          <View style={{ gap: 10 }}>
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <SectionTitle title={t("meta.batch.fieldsSection")} style={{ flex: 1 }} />
              <Select
                current={t("meta.batch.setAll")}
                label={t("meta.batch.setAll")}
                width={112}
                options={MODES.map((mode) => ({
                  label: modeLabel(mode),
                  pick: () =>
                    draft.update((d) =>
                      fields.reduce(
                        (acc, f) => setMode(acc, f, mode, mode === "existing" ? MetaTools.triInfo(paths, f).existing : []),
                        d,
                      ),
                    ),
                }))}
              />
            </View>
            <View style={{ gap: 10 }}>
              {fields.map((f) => (
                <TriRow field={f} paths={paths} draft={draft} />
              ))}
            </View>
          </View>
          <CoverModeRow draft={draft} />
          <Section title={t("meta.batch.fileSection")}>
            <WrapRow label={t("meta.batch.exportLabel")}>
              <TextButton variant="outline" size="sm" label={t("meta.batch.exportLyrics")} onPress={() => exportOpen.set("lyrics")} />
              <TextButton variant="outline" size="sm" label={t("meta.batch.exportCover")} onPress={() => exportOpen.set("cover")} />
            </WrapRow>
          </Section>
        </View>
      </Scroll>
      <If when={exportOpen()}>
        {(what) => <ExportDialog what={what()} paths={paths} onClose={() => exportOpen.set(null)} />}
      </If>
    </View>
  );
}

/** 字段行：标签 + 模式下拉 + 右侧控件（「用已有值」为已有值下拉，其余为输入框——仅
 * 「统一设为」可写，占位显示共同值或「多个值」）。 */
function TriRow(props: { field: string; paths: string[]; draft: Signal<BatchDraft> }) {
  const label = fieldLabel(props.field);
  const info = MetaTools.triInfo(props.paths, props.field);
  const mode = () => props.draft().modes[props.field] ?? "keep";
  return (
    <WrapRow label={label}>
      <Select
        current={modeLabel(mode())}
        label={label}
        width={112}
        options={MODES.map((m) => ({
          label: modeLabel(m),
          pick: () => props.draft.update((d) => setMode(d, props.field, m, info.existing)),
        }))}
      />
      <View style={{ flex: 1, minWidth: 120, flexDirection: "row" }}>
        <If
          when={mode() === "existing"}
          else={
            <TextInput
              small
              accessibilityLabel={t("meta.batch.inputLabel", { label })}
              placeholder={info.placeholder}
              defaultValue={untracked(props.draft).values[props.field] ?? ""}
              readonly={mode() !== "set" || props.draft().applying}
              style={{ flex: 1, minWidth: 0 }}
              onChange={(e) => props.draft.update((d) => ({ ...d, values: { ...d.values, [props.field]: e.value } }))}
            />
          }
        >
          <ExistingSelect label={label} field={props.field} existing={info.existing} draft={props.draft} />
        </If>
      </View>
    </WrapRow>
  );
}

/** 已有值下拉：所选曲目在该字段上的去重非空值。 */
function ExistingSelect(props: { label: string; field: string; existing: string[]; draft: Signal<BatchDraft> }) {
  const current = () => props.draft().values[props.field] ?? "";
  return (
    <BaseSelect
      style={{ flex: 1, minWidth: 0 }}
      items={props.existing.map((v) => ({ value: v, title: v }))}
      value={current() !== "" ? current() : null}
      accessibilityLabel={t("meta.batch.existingLabel", { label: props.label })}
      placement="bottom"
      align="start"
      offset={4}
      margin={8}
      onChange={(e) => {
        if (e.value != null) props.draft.update((d) => ({ ...d, values: { ...d.values, [props.field]: e.value! } }));
      }}
      popupClass="shadow-lg"
      popupStyle={{
        minWidth: 160,
        padding: 4,
        borderRadius: 10,
        overflow: "hidden",
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: popover(),
      }}
      itemClass="focus:bg-hover"
      itemStyle={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 6, fontSize: 13, lineHeight: 13, color: fg() }}
      empty={
        <View style={{ height: 48, alignItems: "center", justifyContent: "center" }}>
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{t("meta.batch.noExisting")}</Text>
        </View>
      }
      trigger={
        <SelectTrigger
          current={current()}
          label={t("meta.batch.existingLabel", { label: props.label })}
          width={0}
          placeholder={props.existing.length > 0 ? t("meta.batch.pickExisting") : t("meta.batch.noExisting")}
        />
      }
    />
  );
}

/** 批量封面行：保持 / 替换…（文件选择器暂存）/ 移除；已暂存显示说明与「撤销」。 */
function CoverModeRow(props: { draft: Signal<BatchDraft> }) {
  const pick = async () => {
    const file = await MetaTools.pickFile(t("meta.single.pickCoverTitle"), t("meta.single.pickCoverFilter"), ["png", "jpg", "jpeg", "webp", "bmp", "gif"]);
    if (file != null && MetaTools.coverOk(file)) props.draft.update((d) => ({ ...d, cover: { kind: "replace", src: file } }));
  };
  const cover = () => props.draft().cover;
  return (
    <WrapRow label={t("meta.fields.pictures")}>
      <If
        when={cover().kind === "keep"}
        else={
          <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 12, lineHeight: 12, color: fg() }}>
              {(() => {
                const c = cover();
                return c.kind === "replace"
                  ? t("meta.batch.replaceWith", { name: c.src.split(/[\\/]/).pop() ?? c.src })
                  : t("meta.single.removeCover");
              })()}
            </Text>
            <TextButton
              variant="ghost"
              size="sm"
              label={t("meta.batch.undo")}
              onPress={() => props.draft.update((d) => ({ ...d, cover: { kind: "keep" } }))}
            />
          </View>
        }
      >
        <View style={{ flexDirection: "row", gap: 8 }}>
          <TextButton variant="outline" size="sm" label={t("meta.batch.replaceEllipsis")} onPress={() => void pick()} />
          <TextButton
            variant="outline"
            size="sm"
            label={t("meta.batch.remove")}
            onPress={() => props.draft.update((d) => ({ ...d, cover: { kind: "remove" } }))}
          />
        </View>
      </If>
    </WrapRow>
  );
}

