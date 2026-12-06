// 单选面板（原 ui-view-metadata 的 panel/single.rs、rows.rs、tech.rs、edits.rs）：
// 全字段编辑 + 顶栏内联改名 + 常开的「音频参数」节。输入框非受控（`defaultValue`
// 只在挂载时生效），字段值先用曲库索引（第 0 帧秒开），后台读到文件里的完整值后
// 补齐没被改过的字段。
import { cleanup, Clipboard, computed, Scroll, signal, type Signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { MetaTable, MetaTools, type FullRow, Tags } from "zeo-native";
import { ButtonShell, foreground, glyphSize, IconButton, RADIUS_MD, TextButton, Tip } from "../../ui/components/Button";
import { Cover } from "../../ui/components/Cover";
import { TextArea, TextAreaHeight, TextInput } from "../../ui/components/TextInput";
import { CueBadge } from "../../ui/components/Tracks";
import { Icon } from "../../ui/icons/Icon";
import { border, card, destructive, faint, fg, hover, input, mutedFg, primary } from "../../ui/theme";
import { coverForAlways, moveSelected } from "../../store";
import { GenreInput } from "./GenreInput";
import { LabelCell, LoadingInput, Section, WrapRow } from "./widgets";

/** 字段 id（与 Rust `TagField::ALL` 同序）。 */
export const FIELD_IDS = [
  "Title",
  "Artist",
  "Album",
  "AlbumArtist",
  "Genre",
  "Year",
  "Track",
  "TrackTotal",
  "Disc",
  "DiscTotal",
  "Composer",
  "Comment",
  "Lyrics",
  "Conductor",
  "Lyricist",
  "Publisher",
  "Copyright",
  "Rating",
  "TrackGain",
  "TrackPeak",
  "AlbumGain",
  "AlbumPeak",
] as const;

export type Fields = Record<string, string>;

/** 封面改动：换成本地图片 / 移除。 */
export type CoverChange = { kind: "replace"; src: string } | { kind: "remove" };

interface SingleDraft {
  path: string;
  original: Fields;
  values: Fields;
  cover: CoverChange | null;
  saving: boolean;
  saved: boolean;
  error: string | null;
}

/** 草稿 → 写回改动 JSON（没动的字段省略，改空的 clear）。 */
export function editsJson(path: string, original: Fields, values: Fields, cover: CoverChange | null): string | null {
  const cue = Tags.isCue(path);
  const fields: [string, unknown][] = [];
  for (const id of FIELD_IDS) {
    if (cue && !Tags.cueEditable(id)) continue;
    if (!(id in values)) continue;
    const old = original[id] ?? "";
    const next = values[id].trim();
    if (next === old) continue;
    fields.push([id, next === "" ? "clear" : { set: next }]);
  }
  const c = cover ? (cover.kind === "remove" ? { kind: "remove" } : { kind: "replace", src: cover.src }) : null;
  if (fields.length === 0 && c == null) return null;
  return JSON.stringify(cue ? { fields, coverFile: c } : { fields, cover: c });
}

/** 字段值都合法（年份、号码、评分、增益 / 峰值）。 */
export function allValid(values: Fields): boolean {
  return Object.entries(values).every(([id, v]) => Tags.valid(id, v));
}

function stemOf(path: string): string {
  const name = path.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(0, dot) : name;
}

function extOf(path: string): string | null {
  const name = path.split(/[\\/]/).pop() ?? "";
  const dot = name.lastIndexOf(".");
  return dot > 0 ? name.slice(dot + 1).split("#")[0] : null;
}

function fieldsOf(row: FullRow): Fields {
  const out: Fields = {};
  row.ids.forEach((id, i) => (out[id] = row.values[i] ?? ""));
  return out;
}

/** 单选面板。`fresh`：标签历史还原后的重建，索引与缓存都可能是旧值，直接读磁盘。 */
export function SinglePanel(props: { path: string; fresh: boolean; onClose: () => void }) {
  const path = props.path;
  const cue = Tags.isCue(path);
  const seed: Fields = {};
  if (!props.fresh) {
    MetaTable.entryFields(path).forEach((v, i) => (seed[FIELD_IDS[i]] = v));
  }
  const draft = signal<SingleDraft>({
    path,
    original: seed,
    values: { ...seed },
    cover: null,
    saving: false,
    saved: false,
    error: null,
  });
  const full = signal<FullRow | null>(null);
  let alive = true;
  cleanup(() => (alive = false));
  void Tags.readRow(path).then((row) => {
    if (!alive) return;
    const fields = fieldsOf(row);
    draft.update((d) => {
      const values = { ...d.values };
      for (const [id, v] of Object.entries(fields)) if (values[id] === d.original[id] || !(id in values)) values[id] = v;
      return { ...d, values, original: fields };
    });
    full.set(row);
  });
  const ready = () => Object.keys(draft().values).length > 0 || full() != null;
  const lyricsRemount = signal(0);
  const name = path.split(/[\\/]/).pop() ?? path;
  return (
    <View style={{ flex: 1, minHeight: 0 }}>
      <SingleHeader path={path} fileLabel={name} draft={draft} ready={ready} onClose={props.onClose} />
      <Scroll style={{ flex: 1, minHeight: 0 }}>
        <View style={{ paddingHorizontal: 16, paddingTop: 14, paddingBottom: 16, gap: 12, overflow: "hidden" }}>
          {cue ? (
            <Text style={{ fontSize: 12, lineHeight: 16, color: mutedFg() }}>
              {t("meta.single.cueNote")}
            </Text>
          ) : null}
          <View style={{ gap: 18 }}>
            <Section title={t("meta.table.groupBasic")}>
              <FieldRow label={t("meta.fields.title")} id="Title" draft={draft} ready={ready} />
              <FieldRow label={t("meta.fields.artist")} id="Artist" draft={draft} ready={ready} />
              <FieldRow label={t("meta.fields.album")} id="Album" draft={draft} ready={ready} />
              <FieldRow label={t("meta.fields.album_artist")} id="AlbumArtist" draft={draft} ready={ready} />
              <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
                <View style={{ width: 72, paddingTop: 8 }}>
                  <LabelCell label={t("meta.fields.genre")} />
                </View>
                <If when={ready()} else={<LoadingInput small />}>
                  <GenreInput
                    value={() => draft().values.Genre ?? ""}
                    onChange={(raw) => edit(draft, "Genre", raw)}
                    disabled={() => draft().saving}
                  />
                </If>
              </View>
              <NumberRow label={t("meta.fields.year")} ids={["Year"]} width={64} draft={draft} ready={ready} />
              <NumberRow label={t("meta.fields.trackPair")} ids={["Track", "TrackTotal"]} labels={[t("meta.fields.track_number"), t("meta.fields.track_total")]} width={56} draft={draft} ready={ready} />
              <NumberRow label={t("meta.fields.discPair")} ids={["Disc", "DiscTotal"]} labels={[t("meta.fields.disc_number"), t("meta.fields.discs_total")]} width={56} draft={draft} ready={ready} />
              <CoverRow draft={draft} ready={ready} />
              <MultiRow label={t("meta.fields.lyrics")} id="Lyrics" min={140} max={260} draft={draft} ready={ready} remount={lyricsRemount} />
              <ImportLyricsRow draft={draft} remount={lyricsRemount} />
              <MultiRow label={t("meta.fields.comment")} id="Comment" min={64} max={120} draft={draft} ready={ready} />
            </Section>
            <Section title={t("meta.table.groupCredits")}>
              <FieldRow label={t("meta.fields.composer")} id="Composer" draft={draft} ready={ready} />
              <FieldRow label={t("meta.fields.conductor")} id="Conductor" draft={draft} ready={ready} />
              <FieldRow label={t("meta.fields.lyricist")} id="Lyricist" draft={draft} ready={ready} />
              <FieldRow label={t("meta.fields.publisher")} id="Publisher" draft={draft} ready={ready} />
              <FieldRow label={t("meta.fields.copyright")} id="Copyright" draft={draft} ready={ready} />
              <RatingRow draft={draft} ready={ready} />
            </Section>
            <Section title="ReplayGain">
              <NumberRow label={t("meta.fields.track_replay_gain")} ids={["TrackGain"]} width={88} draft={draft} ready={ready} />
              <NumberRow label={t("meta.fields.track_replay_peak")} ids={["TrackPeak"]} width={88} draft={draft} ready={ready} />
              <NumberRow label={t("meta.fields.album_replay_gain")} ids={["AlbumGain"]} width={88} draft={draft} ready={ready} />
              <NumberRow label={t("meta.fields.album_replay_peak")} ids={["AlbumPeak"]} width={88} draft={draft} ready={ready} />
            </Section>
            <TechSection path={path} full={full} />
          </View>
        </View>
      </Scroll>
    </View>
  );
}

function edit(draft: Signal<SingleDraft>, id: string, value: string) {
  draft.update((d) => ({ ...d, values: { ...d.values, [id]: value }, saved: false }));
}

/** CUE 分轨不能改的字段：半透明只读。 */
const cueReadonly = (path: string, id: string) => Tags.isCue(path) && !Tags.cueEditable(id);

/** 一行 `标签 + 输入框`。 */
function FieldRow(props: { label: string; id: string; draft: Signal<SingleDraft>; ready: () => boolean }) {
  const ro = cueReadonly(untracked(props.draft).path, props.id);
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <LabelCell label={props.label} />
      <If when={props.ready()} else={<LoadingInput small />}>
        <TextInput
          small
          accessibilityLabel={props.label}
          defaultValue={untracked(props.draft).values[props.id] ?? ""}
          readonly={ro || props.draft().saving}
          style={{ flex: 1, minWidth: 0, opacity: ro ? 0.55 : 1 }}
          onChange={(e) => edit(props.draft, props.id, e.value)}
        />
      </If>
    </View>
  );
}

/** 一行 `标签 + 定宽数字输入`（一或两个，两个时中间 `/`）。 */
function NumberRow(props: {
  label: string;
  ids: string[];
  labels?: string[];
  width: number;
  draft: Signal<SingleDraft>;
  ready: () => boolean;
}) {
  const input = (id: string, label: string) => {
    const ro = cueReadonly(untracked(props.draft).path, id);
    return (
      <TextInput
        small
        accessibilityLabel={label}
        defaultValue={untracked(props.draft).values[id] ?? ""}
        readonly={ro || props.draft().saving}
        style={{ width: props.width, opacity: ro ? 0.55 : 1 }}
        onChange={(e) => edit(props.draft, id, e.value)}
      />
    );
  };
  const slash = <Text style={{ fontSize: 13, lineHeight: 13, color: faint() }}>/</Text>;
  const pair = props.ids.length === 2;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <LabelCell label={props.label} />
      <If
        when={props.ready()}
        else={
          pair ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <LoadingInput small width={props.width} />
              {slash}
              <LoadingInput small width={props.width} />
            </View>
          ) : (
            <LoadingInput small width={props.width} />
          )
        }
      >
        {pair ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
            {input(props.ids[0], props.labels![0])}
            {slash}
            {input(props.ids[1], props.labels![1])}
          </View>
        ) : (
          input(props.ids[0], props.label)
        )}
      </If>
    </View>
  );
}

/** 多行输入（注释 / 歌词）：随文生长、超过 `max` 锁高内部滚动；`remount` 一变按草稿新值重挂。 */
function MultiRow(props: {
  label: string;
  id: string;
  min: number;
  max: number;
  draft: Signal<SingleDraft>;
  ready: () => boolean;
  remount?: () => number;
}) {
  const ro = cueReadonly(untracked(props.draft).path, props.id);
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
      <View style={{ width: 72, paddingTop: 8 }}>
        <LabelCell label={props.label} />
      </View>
      <If
        when={props.ready()}
        else={
          <View
            style={{
              flex: 1,
              minWidth: 0,
              minHeight: props.min,
              maxHeight: props.max,
              paddingHorizontal: 12,
              paddingVertical: 10,
              borderRadius: RADIUS_MD,
              borderWidth: 1,
              borderColor: input(),
              backgroundColor: card(),
              overflow: "hidden",
            }}
          >
            <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: faint() }}>{t("meta.loading")}</Text>
          </View>
        }
      >
        <Each of={[props.remount?.() ?? 0]}>
          {() => (
            <TextArea
              height={TextAreaHeight.Grow(props.min, props.max)}
              accessibilityLabel={props.label}
              defaultValue={untracked(props.draft).values[props.id] ?? ""}
              readonly={ro || props.draft().saving}
              style={{ flex: 1, minWidth: 0, opacity: ro ? 0.55 : 1 }}
              onChange={(e) => edit(props.draft, props.id, e.value)}
            />
          )}
        </Each>
      </If>
    </View>
  );
}

/** 歌词输入框下的「从文件导入」：选 `.lrc` / `.txt`，自动识别编码后整段替换歌词草稿。 */
function ImportLyricsRow(props: { draft: Signal<SingleDraft>; remount: Signal<number> }) {
  const cue = Tags.isCue(untracked(props.draft).path);
  const pick = async () => {
    const file = await MetaTools.pickFile(t("meta.single.pickLyricsTitle"), t("meta.single.pickLyricsFilter"), ["lrc", "txt"]);
    if (file == null) return;
    try {
      const text = MetaTools.readTextFile(file);
      if (text.trim() === "") {
        props.draft.update((d) => ({ ...d, error: t("meta.single.lyricsEmptyErr") }));
        return;
      }
      props.draft.update((d) => ({ ...d, values: { ...d.values, Lyrics: text }, saved: false, error: null }));
      props.remount.update((r) => r + 1);
    } catch (e) {
      props.draft.update((d) => ({ ...d, error: String(e instanceof Error ? e.message : e) }));
    }
  };
  return (
    <WrapRow label="">
      <TextButton
        variant="outline"
        size="sm"
        label={t("meta.single.importLyrics")}
        disabled={cue || props.draft().saving}
        onPress={() => void pick()}
      />
    </WrapRow>
  );
}

/** 评分：5 颗星；点当前星清空。 */
function RatingRow(props: { draft: Signal<SingleDraft>; ready: () => boolean }) {
  const cue = Tags.isCue(untracked(props.draft).path);
  const rating = () => Number.parseInt(props.draft().values.Rating ?? "", 10) || 0;
  const star = (n: number, filled: boolean, interactive: boolean) => (
    <View
      role={interactive ? "button" : undefined}
      accessibilityLabel={interactive ? t("meta.single.rateStar", { n }) : undefined}
      onPress={
        interactive
          ? () => edit(props.draft, "Rating", untracked(props.draft).values.Rating === String(n) ? "" : String(n))
          : undefined
      }
      hoverStyle={interactive ? { backgroundColor: hover() } : undefined}
      style={{ width: 22, height: 22, alignItems: "center", justifyContent: "center", borderRadius: 4, cursor: interactive ? "pointer" : undefined }}
    >
      <Text style={{ fontSize: 16, lineHeight: 16, color: filled ? primary() : faint() }}>{filled ? "★" : "☆"}</Text>
    </View>
  );
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <LabelCell label={t("meta.fields.rating")} />
      <If
        when={props.ready()}
        else={<View style={{ flexDirection: "row", gap: 2 }}>{[1, 2, 3, 4, 5].map((n) => star(n, false, false))}</View>}
      >
        {cue ? (
          <View style={{ flexDirection: "row", alignItems: "center", gap: 6, opacity: 0.55 }}>
            <Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>{t("meta.single.cueNoRating")}</Text>
          </View>
        ) : (
          <View style={{ flexDirection: "row", gap: 2 }}>{[1, 2, 3, 4, 5].map((n) => star(n, rating() >= n, true))}</View>
        )}
      </If>
    </View>
  );
}

/** 封面行：缩略图 + 更换 / 移除。 */
function CoverRow(props: { draft: Signal<SingleDraft>; ready: () => boolean }) {
  const d = () => props.draft();
  const cue = Tags.isCue(untracked(props.draft).path);
  const src = () => {
    const c = d().cover;
    if (c?.kind === "replace") return c.src;
    if (c?.kind === "remove") return null;
    return coverForAlways(d().path, 80);
  };
  const busy = () => !props.ready() || d().saving;
  const pick = async () => {
    if (!untracked(props.ready)) return;
    const file = await MetaTools.pickFile(t("meta.single.pickCoverTitle"), t("meta.single.pickCoverFilter"), ["png", "jpg", "jpeg", "webp", "bmp", "gif"]);
    if (file == null) return;
    if (!MetaTools.coverOk(file)) {
      props.draft.update((x) => ({ ...x, error: t("meta.single.unsupportedImageErr") }));
      return;
    }
    props.draft.update((x) => ({ ...x, cover: { kind: "replace", src: file }, saved: false, error: null }));
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <LabelCell label={t("meta.fields.pictures")} />
      <Cover src={src()} size={80} radius={8} />
      <View style={{ gap: 6 }}>
        <TextButton variant="outline" size="sm" label={t("meta.single.replaceCover")} disabled={busy()} onPress={() => void pick()} />
        <TextButton
          variant="outline"
          size="sm"
          label={t("meta.single.removeCover")}
          disabled={busy()}
          onPress={() => props.draft.update((x) => ({ ...x, cover: { kind: "remove" }, saved: false }))}
        />
        {cue ? <Text style={{ fontSize: 11, lineHeight: 13, color: faint() }}>{t("meta.single.cueCoverHint")}</Text> : null}
      </View>
    </View>
  );
}

/** 顶栏：常态「文件名 + 铅笔 + 保存 + ✕」；改名模式「主干输入 + .扩展名 + ✓ + ✕」。 */
function SingleHeader(props: {
  path: string;
  fileLabel: string;
  draft: Signal<SingleDraft>;
  ready: () => boolean;
  onClose: () => void;
}) {
  const stem = stemOf(props.path);
  const ext = extOf(props.path);
  const cue = Tags.isCue(props.path);
  const renaming = signal(false);
  const nameInput = signal(stem);
  const err = signal<string | null>(null);
  const busy = signal(false);
  const commit = () => {
    if (untracked(busy) || !untracked(renaming)) return;
    const check = MetaTools.checkName(props.path, untracked(nameInput));
    if (check.status === "error") {
      err.set(check.message ?? null);
      return;
    }
    if (check.status === "unchanged") {
      err.set(null);
      renaming.set(false);
      return;
    }
    busy.set(true);
    err.set(null);
    MetaTools.renameOne(props.path, untracked(nameInput)).then(
      (dest) => {
        busy.set(false);
        renaming.set(false);
        // 选中集换键：面板随之按新路径重建。
        moveSelected([[props.path, dest]]);
      },
      (e) => {
        busy.set(false);
        err.set(String(e instanceof Error ? e.message : e));
      },
    );
  };
  return (
    <View style={{ height: 36, paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: border() }}>
      <View style={{ height: "100%", flexDirection: "row", alignItems: "center", gap: 8 }}>
        <If
          when={renaming()}
          else={
            <>
              <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 6 }}>
                {cue ? <CueBadge /> : null}
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 13, lineHeight: 13, fontWeight: "600", color: fg() }}>
                  {props.fileLabel}
                </Text>
                <IconButton
                  name="edit"
                  size={12}
                  label={t("common.rename")}
                  tint={mutedFg()}
                  disabled={cue || !props.ready() || busy()}
                  onPress={() => {
                    nameInput.set(stem);
                    err.set(null);
                    renaming.set(true);
                  }}
                />
              </View>
              <SaveButton draft={props.draft} ready={props.ready} />
              <IconButton name="close" size={12} label={t("common.close")} tint={mutedFg()} onPress={props.onClose} />
            </>
          }
        >
          <TextInput
            small
            accessibilityLabel={t("meta.fields.file_name")}
            autoFocus
            defaultValue={untracked(nameInput)}
            readonly={busy()}
            style={{ flex: 1, minWidth: 0, height: 24, paddingVertical: 0, fontSize: 12 }}
            onChange={(e) => {
              nameInput.set(e.value);
              const c = MetaTools.checkName(props.path, e.value);
              err.set(c.status === "error" ? (c.message ?? null) : null);
            }}
            onSubmit={commit}
            onBlur={commit}
          />
          {ext != null ? <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{`.${ext}`}</Text> : null}
          <If when={err() != null}>
            <View accessible accessibilityLabel={t("meta.single.renameFailed")} tooltip={<Tip text={err() ?? ""} />} style={{ flexShrink: 0 }}>
              <Icon name="info" size={14} color={destructive()} />
            </View>
          </If>
          <IconButton
            name="check"
            size={12}
            label={t("meta.single.finishRename")}
            tint={mutedFg()}
            disabled={busy() || err() != null}
            onPress={commit}
          />
          <IconButton
            name="close"
            size={12}
            label={t("meta.single.cancelRename")}
            tint={mutedFg()}
            disabled={busy()}
            onPress={() => {
              err.set(null);
              nameInput.set(stem);
              renaming.set(false);
            }}
          />
        </If>
      </View>
    </View>
  );
}

/** 顶栏「保存」钮：保存中「保存中…」、成功 ✓（直到再次修改）、失败红「保存失败」带原因提示。 */
function SaveButton(props: { draft: Signal<SingleDraft>; ready: () => boolean }) {
  const d = () => props.draft();
  const edits = computed(() => editsJson(d().path, d().original, d().values, d().cover));
  const look = () => (d().saving ? "saving" : d().error ? "failed" : d().saved && edits() == null ? "saved" : "idle");
  const blocked = () => !props.ready() || d().saving || !allValid(d().values) || edits() == null;
  const save = () => {
    const x = untracked(props.draft);
    const json = editsJson(x.path, x.original, x.values, x.cover);
    if (json == null) return;
    props.draft.update((v) => ({ ...v, saving: true, saved: false, error: null }));
    Tags.save(x.path, json).then(
      () =>
        props.draft.update((v) => ({
          ...v,
          saving: false,
          saved: true,
          original: { ...v.original, ...v.values },
          cover: null,
        })),
      (e) => props.draft.update((v) => ({ ...v, saving: false, error: String(e instanceof Error ? e.message : e) })),
    );
  };
  return (
    <Each of={[look()]}>
      {(l) =>
        l() === "saving" ? (
          <TextButton variant="default" size="xs" label={t("meta.single.saving")} accessibilityLabel={t("common.save")} disabled onPress={() => {}} />
        ) : l() === "saved" ? (
          <ButtonShell variant="default" size="xs" accessibilityLabel={t("meta.single.saved")} disabled>
            <Icon name="check" size={glyphSize("xs")} color={foreground("default")} />
          </ButtonShell>
        ) : l() === "failed" ? (
          <TextButton
            variant="destructive"
            size="xs"
            label={t("meta.single.saveFailed")}
            accessibilityLabel={t("common.save")}
            tip={d().error ?? ""}
            disabled={blocked()}
            onPress={save}
          />
        ) : (
          <TextButton variant="default" size="xs" label={t("common.save")} accessibilityLabel={t("common.save")} disabled={blocked()} onPress={save} />
        )
      }
    </Each>
  );
}

/** 「音频参数」节：常开，每行尾部一颗复制钮；「文件夹」行收尾。 */
function TechSection(props: { path: string; full: () => FullRow | null }) {
  const lines = MetaTools.tech(props.path);
  const folder = (() => {
    const i = Math.max(props.path.lastIndexOf("/"), props.path.lastIndexOf("\\"));
    return i > 0 ? props.path.slice(0, i) : "";
  })();
  return (
    <Section title={t("meta.single.audioSection")}>
      {lines.length > 0 ? (
        <>
          {lines.slice(0, 2).map((l) => (
            <TechLine label={l.label} value={() => l.value} />
          ))}
          <TechLine label={t("meta.single.tagType")} value={() => props.full()?.tagType ?? t("meta.single.none")} />
          {lines.slice(2).map((l) => (
            <TechLine label={l.label} value={() => l.value} />
          ))}
        </>
      ) : null}
      <TechLine
        label={t("meta.single.addedAt")}
        value={() => {
          const at = props.full()?.addedAt;
          return at != null ? MetaTools.formatDatetime(at) : "—";
        }}
      />
      <TechLine label={t("meta.single.folder")} value={() => folder} />
    </Section>
  );
}

/** 技术参数行：72pt 标签 + 值 + 复制钮。 */
function TechLine(props: { label: string; value: () => string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text style={{ width: 72, fontSize: 12, lineHeight: 12, color: mutedFg() }}>{props.label}</Text>
      <Text style={{ flex: 1, minWidth: 0, fontSize: 12, lineHeight: 16, color: fg() }}>{props.value()}</Text>
      <ButtonShell
        variant="ghost"
        size="icon-xs"
        accessibilityLabel={t("meta.single.copyField", { label: props.label })}
        onPress={() => void Clipboard.writeText(untracked(props.value))}
      >
        <Icon name="copy" size={11} color={mutedFg()} />
      </ButtonShell>
    </View>
  );
}

