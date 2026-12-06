// 「编辑元数据」弹窗（原 ui-view-edit-info）：单曲目的标签编辑，一个滚动表单放文件
// 卡片（封面 + 文件信息 + 封面保存目标）、在线匹配卡片、标签字段与歌词；保存走
// `Tags.save`（原子写回 + 索引刷新 + 当前曲重载）。
import { cleanup, computed, Scroll, signal, type Signal, Text, untracked, View, type JSX } from "nsh";
import { Button, Collapsible } from "nsh/base";
import { Matcher, MetaTools, Tags, type CandidateJs } from "zeo-native";
import { ButtonShell, glyphSize, IconButton, TextButton, Tip } from "../../ui/components/Button";
import { Cover } from "../../ui/components/Cover";
import { DialogContent, DialogFooter, DialogHeader, Modal, Select } from "../../ui/components/Form";
import { TextArea, TextAreaHeight, TextInput } from "../../ui/components/TextInput";
import { CueBadge } from "../../ui/components/Tracks";
import { Icon } from "../../ui/icons/Icon";
import { alpha, border, destructive, faint, fg, muted, mutedFg, primary } from "../../ui/theme";
import { closeEditInfo } from "../../store";
import { matchPrefs, SOURCES, updateMatchPrefs } from "../base/MatchPrefs";
import { CandidateRow } from "./BatchMatchDialog";
import { GenreInput } from "./GenreInput";
import { allValid, type CoverChange, type Fields, FIELD_IDS } from "./SinglePanel";

interface TagDraft {
  path: string;
  original: Fields;
  values: Fields;
  /** 内嵌封面改动。 */
  cover: CoverChange | null;
  /** 同名图片已存在。 */
  artExists: boolean;
  /** 封面写到同名图片文件（true）还是内嵌（false）。 */
  coverTarget: boolean;
  /** 图片文件目标的封面改动。 */
  coverFile: CoverChange | null;
  /** 同名 `.lrc` 已存在。 */
  lrcExists: boolean;
  /** 歌词写到 `.lrc`（true）还是内嵌（false）。 */
  lrcTarget: boolean;
  lrcOriginal: string;
  lrcText: string;
  saving: boolean;
  error: string | null;
}

const trimmed = (v: string | undefined) => (v ?? "").trim();
const fieldDirty = (d: TagDraft, id: string) => trimmed(d.values[id]) !== trimmed(d.original[id]);
const coverDirty = (d: TagDraft) => (d.coverTarget ? d.coverFile != null : d.cover != null);
const lyricsDirty = (d: TagDraft) =>
  d.lrcTarget ? d.lrcText.trim() !== d.lrcOriginal.trim() : fieldDirty(d, "Lyrics");
const hasAnyEdits = (d: TagDraft) =>
  d.cover != null || d.coverFile != null || d.lrcText.trim() !== d.lrcOriginal.trim() || FIELD_IDS.some((f) => fieldDirty(d, f));

function resetFields(d: TagDraft, ids: string[]): TagDraft {
  const values = { ...d.values };
  for (const id of ids) values[id] = d.original[id] ?? "";
  return { ...d, values, error: null };
}

/** 数字字段的本地校验（音轨 / 碟号正整数，年份 u16；空合法）。 */
function valid(d: TagDraft): boolean {
  return allValid(
    Object.fromEntries(["Year", "Track", "TrackTotal", "Disc", "DiscTotal"].map((id) => [id, d.values[id] ?? ""])),
  );
}

/** 草稿 → 写回改动：没动的省略、改空的 clear；歌词按目标只走一条道。 */
function editsJson(d: TagDraft): string {
  const cue = Tags.isCue(d.path);
  const fields: [string, unknown][] = [];
  for (const id of FIELD_IDS) {
    if (cue && !Tags.cueEditable(id)) continue;
    if (d.lrcTarget && id === "Lyrics") continue;
    const old = d.original[id] ?? "";
    const next = trimmed(d.values[id]);
    if (next === old) continue;
    fields.push([id, next === "" ? "clear" : { set: next }]);
  }
  let lrc: unknown = null;
  if (!cue && d.lrcTarget) {
    const next = d.lrcText.trim();
    if (next !== d.lrcOriginal.trim()) lrc = next === "" ? "clear" : { set: next };
  }
  const c = (x: CoverChange | null) => (x == null ? null : x.kind === "remove" ? { kind: "remove" } : { kind: "replace", src: x.src });
  return JSON.stringify({
    fields,
    cover: cue || d.coverTarget ? null : c(d.cover),
    coverFile: cue || d.coverTarget ? c(d.coverFile) : null,
    lrc,
  });
}

/** 「编辑元数据」弹窗。 */
export function EditInfoDialog(props: { path: string }) {
  const info = MetaTools.editInfo(props.path);
  const values: Fields = {};
  info.ids.forEach((id, i) => (values[id] = info.values[i] ?? ""));
  const cue = Tags.isCue(props.path);
  const artExists = info.sidecar != null;
  const draft = signal<TagDraft>({
    path: props.path,
    original: values,
    values: { ...values },
    cover: null,
    artExists,
    coverTarget: cue || artExists,
    coverFile: null,
    lrcExists: !cue && info.lrc != null,
    lrcTarget: !cue && info.lrc != null,
    lrcOriginal: cue ? "" : (info.lrc ?? ""),
    lrcText: cue ? "" : (info.lrc ?? ""),
    saving: false,
    error: null,
  });
  // 回填 / 还原后让非受控输入框按新值重挂的代次。
  const formGen = signal(0);
  const lyricsGen = signal(0);
  const close = () => closeEditInfo();
  const save = () => {
    const d = untracked(draft);
    draft.update((x) => ({ ...x, saving: true, error: null }));
    Tags.save(d.path, editsJson(d)).then(
      () => close(),
      (e) => draft.update((x) => ({ ...x, saving: false, error: String(e instanceof Error ? e.message : e) })),
    );
  };
  return (
    <Modal onClose={close}>
      <DialogContent width={580}>
        <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
          <DialogHeader title="编辑元数据" />
          <IconButton name="close" size={16} label="关闭" tint={mutedFg()} onPress={close} />
        </View>
        {/* 单个滚动表单：固定 560 高，窗口太矮时收缩；内容内缩 4pt 免得聚焦环被裁。 */}
        <Scroll style={{ height: 560, minHeight: 160, flexShrink: 1 }}>
          <View style={{ padding: 4, gap: 20 }}>
            <FileCard draft={draft} info={info} />
            {cue ? (
              <Text style={{ fontSize: 12, lineHeight: 16, color: mutedFg() }}>
                CUE 分轨曲目：修改专辑级字段或同名封面将同步影响同一 .cue 下的全部音轨；音轨号与歌词只读。
              </Text>
            ) : null}
            <MatchCard draft={draft} formGen={formGen} lyricsGen={lyricsGen} />
            <Each of={[formGen()]}>{() => <FieldsForm draft={draft} formGen={formGen} />}</Each>
            <LyricsBlock draft={draft} remount={lyricsGen} />
            <Labeled
              draft={draft}
              label="注释"
              dirty={() => fieldDirty(draft(), "Comment")}
              reset={() => {
                draft.update((d) => resetFields(d, ["Comment"]));
                formGen.update((g) => g + 1);
              }}
            >
              <Each of={[formGen()]}>
                {() => (
                  <TextArea
                    height={TextAreaHeight.Fixed(100)}
                    accessibilityLabel="注释"
                    defaultValue={untracked(draft).values.Comment ?? ""}
                    readonly={draft().saving}
                    onChange={(e) => draft.update((d) => ({ ...d, values: { ...d.values, Comment: e.value } }))}
                  />
                )}
              </Each>
            </Labeled>
          </View>
        </Scroll>
        <If when={draft().error != null}>
          <Text style={{ fontSize: 12, lineHeight: 16, color: destructive() }}>{draft().error ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="outline" size="default" label="取消" onPress={close} />
          <TextButton variant="default" size="default" label="保存" disabled={draft().saving || !valid(draft())} onPress={save} />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}

/** 字段已修改的小徽章：「已修改」+ 还原图标钮（保存中不响应）。 */
function ModifiedBadge(props: { draft: Signal<TagDraft>; field: string; onReset: () => void }) {
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 2,
        paddingLeft: 5,
        paddingRight: 1,
        paddingVertical: 1,
        borderRadius: 4,
        backgroundColor: alpha(primary(), 0.14),
      }}
    >
      <Text style={{ fontSize: 10, lineHeight: 12, fontWeight: "500", color: primary() }}>已修改</Text>
      <Button
        accessibilityLabel={`还原${props.field}`}
        tooltip={<Tip text="还原" />}
        onPress={() => {
          if (!untracked(props.draft).saving) props.onReset();
        }}
        class="transition-colors duration-150"
        hoverStyle={{ backgroundColor: alpha(primary(), 0.18) }}
        activeStyle={{ opacity: 0.6 }}
        style={{ width: 14, height: 14, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: 3 }}
      >
        <Icon name="rotateCcw" size={10} color={primary()} />
      </Button>
    </View>
  );
}

/** 「标签在上、控件在下」的一格：改过时标签旁显示「已修改」。 */
function Labeled(props: {
  draft: Signal<TagDraft>;
  label: string;
  dirty: () => boolean;
  reset: () => void;
  children: JSX.Element;
}) {
  return (
    <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", height: 18, gap: 6 }}>
        <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{props.label}</Text>
        <If when={props.dirty()}>
          <ModifiedBadge draft={props.draft} field={props.label} onReset={props.reset} />
        </If>
      </View>
      {props.children}
    </View>
  );
}

/** 标签字段区：文本字段 + 流派输入 + 数字行（标签都在输入框上方）。 */
function FieldsForm(props: { draft: Signal<TagDraft>; formGen: Signal<number> }) {
  const draft = props.draft;
  const dirty = (...ids: string[]) => () => ids.some((id) => fieldDirty(draft(), id));
  const reset = (...ids: string[]) => () => {
    draft.update((d) => resetFields(d, ids));
    props.formGen.update((g) => g + 1);
  };
  const input = (label: string, id: string, extra?: { autoFocus?: boolean; placeholder?: string; flex?: boolean }) => {
    const ro = Tags.isCue(untracked(draft).path) && !Tags.cueEditable(id);
    return (
      <TextInput
        accessibilityLabel={label}
        autoFocus={extra?.autoFocus}
        placeholder={extra?.placeholder}
        defaultValue={untracked(draft).values[id] ?? ""}
        readonly={ro || draft().saving}
        style={[extra?.flex ? { flex: 1 } : { width: "100%" }, { opacity: ro ? 0.55 : 1 }]}
        onChange={(e) => draft.update((d) => ({ ...d, values: { ...d.values, [id]: e.value } }))}
      />
    );
  };
  const field = (label: string, id: string, autoFocus = false) => (
    <Labeled draft={draft} label={label} dirty={dirty(id)} reset={reset(id)}>
      {input(label, id, { autoFocus })}
    </Labeled>
  );
  const pair = (label: string, nl: string, n: string, tl: string, t: string) => (
    <Labeled draft={draft} label={label} dirty={dirty(n, t)} reset={reset(n, t)}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
        {input(nl, n, { flex: true })}
        <Text style={{ fontSize: 13, lineHeight: 13, color: faint() }}>/</Text>
        {input(tl, t, { flex: true, placeholder: "总数" })}
      </View>
    </Labeled>
  );
  const row = (children: JSX.Element) => <View style={{ flexDirection: "row", gap: 12 }}>{children}</View>;
  return (
    <View style={{ gap: 14 }}>
      {row(field("标题", "Title", true))}
      {row(
        <>
          {field("艺术家", "Artist")}
          {field("专辑艺术家", "AlbumArtist")}
        </>,
      )}
      {row(
        <>
          {field("专辑", "Album")}
          {field("作曲", "Composer")}
        </>,
      )}
      {row(
        <Labeled draft={draft} label="标签" dirty={dirty("Genre")} reset={reset("Genre")}>
          <GenreInput
            large
            style={{ flex: undefined, minWidth: 0 }}
            value={() => draft().values.Genre ?? ""}
            onChange={(raw) => draft.update((d) => ({ ...d, values: { ...d.values, Genre: raw } }))}
            disabled={() => draft().saving}
          />
        </Labeled>,
      )}
      {row(
        <>
          {field("年份", "Year")}
          {pair("音轨", "音轨号", "Track", "音轨总数", "TrackTotal")}
          {pair("碟号", "碟号", "Disc", "碟总数", "DiscTotal")}
        </>,
      )}
    </View>
  );
}

/** 「保存到」行：标签 + 目标下拉（同名文件 / 内嵌标签）。 */
function TargetRow(props: { label: string; file: boolean; fileName: string; set: (file: boolean) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>保存到</Text>
      <Select
        current={props.file ? props.fileName : "内嵌标签"}
        label={props.label}
        width={110}
        options={[
          { label: props.fileName, pick: () => props.set(true) },
          { label: "内嵌标签", pick: () => props.set(false) },
        ]}
      />
    </View>
  );
}

/** 文件卡片：96px 封面预览 + 文件名、目录与技术参数 + 更换 / 删除封面与「保存到」目标。 */
function FileCard(props: { draft: Signal<TagDraft>; info: ReturnType<typeof MetaTools.editInfo> }) {
  const draft = props.draft;
  const info = props.info;
  const cue = Tags.isCue(untracked(draft).path);
  const fileMode = () => cue || draft().coverTarget;
  const src = () => {
    const d = draft();
    const edit = d.coverTarget ? d.coverFile : d.cover;
    if (edit?.kind === "replace") return edit.src;
    if (edit?.kind === "remove") return null;
    // 目标的现有封面：图片文件 = 同名侧车；内嵌 = 内嵌封面缩略图。
    return d.coverTarget ? (info.sidecar ?? null) : (info.embedded ?? null);
  };
  const setCover = (c: CoverChange) =>
    draft.update((d) => (d.coverTarget ? { ...d, coverFile: c, error: null } : { ...d, cover: c, error: null }));
  const pick = async () => {
    const file = await MetaTools.pickFile("选择封面图片", "图片", ["png", "jpg", "jpeg", "webp", "bmp", "gif"]);
    if (file == null) return;
    if (!MetaTools.coverOk(file)) {
      draft.update((d) => ({ ...d, error: "不支持的图片格式（PNG / JPEG / WebP / BMP / GIF）" }));
      return;
    }
    setCover({ kind: "replace", src: file });
  };
  const message = () =>
    cue
      ? draft().artExists
        ? "CUE 封面存为同名图片（作用于同一 .cue 下全部音轨）；删除封面会删掉该文件。"
        : "CUE 不支持内嵌封面；保存时新建同名图片（作用于同一 .cue 下全部音轨）。"
      : fileMode()
        ? draft().artExists
          ? "封面存为同名图片；删除封面会删掉这个文件。"
          : "保存时新建同名图片文件。"
        : draft().artExists
          ? "保存后替换内嵌图片。已有同名图片时，「封面来源」本地优先会显示同名图片。"
          : "保存后替换文件里的全部内嵌图片。";
  const removeDisabled = () => {
    const d = draft();
    if (d.saving) return true;
    return d.coverTarget ? !d.artExists && d.coverFile == null : !info.hasArt && d.cover == null;
  };
  return (
    <View
      style={{
        flexDirection: "row",
        alignItems: "flex-start",
        gap: 16,
        padding: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: alpha(muted(), 0.4),
      }}
    >
      <Cover src={src()} size={96} radius={8} />
      <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
        <View style={{ flexDirection: "row", alignItems: "center", height: 18, gap: 6 }}>
          {cue ? <CueBadge /> : null}
          <Text style={{ flexShrink: 1, minWidth: 0, numberOfLines: 1, fontSize: 14, lineHeight: 14, fontWeight: "600", color: fg() }}>
            {info.name}
          </Text>
          <If when={coverDirty(draft())}>
            <ModifiedBadge
              draft={draft}
              field="封面"
              onReset={() =>
                draft.update((d) => (d.coverTarget ? { ...d, coverFile: null, error: null } : { ...d, cover: null, error: null }))
              }
            />
          </If>
        </View>
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: faint() }}>{info.dir}</Text>
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>{info.tech}</Text>
        <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8, marginTop: 4 }}>
          <TextButton variant="outline" size="sm" label="更换封面…" onPress={() => void pick()} />
          {/* 危险操作：ghost 外壳 + destructive 文字色。 */}
          <ButtonShell
            variant="ghost"
            size="sm"
            accessibilityLabel="删除封面"
            disabled={removeDisabled()}
            onPress={() => setCover({ kind: "remove" })}
          >
            <Icon name="trash" size={glyphSize("sm")} color={destructive()} />
            <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: "500", color: destructive() }}>删除封面</Text>
          </ButtonShell>
          <View style={{ flex: 1 }} />
          {cue ? (
            <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>保存到：同名图片</Text>
          ) : (
            <TargetRow
              label="封面保存位置"
              file={fileMode()}
              fileName="同名图片"
              set={(v) => draft.update((d) => ({ ...d, coverTarget: v }))}
            />
          )}
        </View>
        <Text style={{ fontSize: 12, color: faint() }}>{message()}</Text>
      </View>
    </View>
  );
}

/** 「歌词」块：「从文件导入」与「保存到」目标（`.lrc` 或内嵌），提示 + 多行输入；
 * 两种目标的草稿互不影响，保存时只写选中的那处。 */
function LyricsBlock(props: { draft: Signal<TagDraft>; remount: Signal<number> }) {
  const draft = props.draft;
  const cue = Tags.isCue(untracked(draft).path);
  if (cue) {
    return (
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>歌词</Text>
        <Text style={{ fontSize: 12, lineHeight: 16, color: faint() }}>CUE 分轨曲目不支持编辑歌词。</Text>
      </View>
    );
  }
  const lrcExists = untracked(draft).lrcExists;
  const fileMode = () => draft().lrcTarget;
  const pick = async () => {
    const file = await MetaTools.pickFile("选择歌词文件", "歌词", ["lrc", "txt"]);
    if (file == null) return;
    try {
      const text = MetaTools.readTextFile(file);
      if (text.trim() === "") {
        draft.update((d) => ({ ...d, error: "歌词文件是空的" }));
        return;
      }
      draft.update((d) =>
        d.lrcTarget ? { ...d, lrcText: text, error: null } : { ...d, values: { ...d.values, Lyrics: text }, error: null },
      );
      props.remount.update((r) => r + 1);
    } catch (e) {
      draft.update((d) => ({ ...d, error: String(e instanceof Error ? e.message : e) }));
    }
  };
  const hint = () =>
    fileMode()
      ? lrcExists
        ? "保存到同名 .lrc 文件；清空会删除它。"
        : "保存时新建同名 .lrc 文件。"
      : lrcExists
        ? "检测到同名 .lrc——「歌词来源」本地优先时，播放页显示它而不是内嵌歌词。"
        : null;
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <View style={{ flexDirection: "row", alignItems: "center", height: 18, gap: 6 }}>
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>歌词</Text>
          <If when={lyricsDirty(draft())}>
            <ModifiedBadge
              draft={draft}
              field="歌词"
              onReset={() => {
                draft.update((d) => (d.lrcTarget ? { ...d, lrcText: d.lrcOriginal, error: null } : resetFields(d, ["Lyrics"])));
                props.remount.update((r) => r + 1);
              }}
            />
          </If>
        </View>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <TextButton variant="outline" size="sm" label="从文件导入歌词…" disabled={draft().saving} onPress={() => void pick()} />
          <TargetRow
            label="歌词保存位置"
            file={fileMode()}
            fileName=".lrc 文件"
            set={(v) => draft.update((d) => ({ ...d, lrcTarget: v }))}
          />
        </View>
      </View>
      <If when={hint() != null}>
        <Text style={{ fontSize: 12, color: faint() }}>{hint() ?? ""}</Text>
      </If>
      <Each of={[`${fileMode()}-${props.remount()}`]}>
        {() => {
          const file = untracked(fileMode);
          return (
            <TextArea
              height={TextAreaHeight.Fixed(200)}
              accessibilityLabel="歌词"
              placeholder="粘贴歌词文本（支持 LRC 时间轴）"
              defaultValue={file ? untracked(draft).lrcText : (untracked(draft).values.Lyrics ?? "")}
              readonly={draft().saving}
              onChange={(e) =>
                draft.update((d) => (file ? { ...d, lrcText: e.value } : { ...d, values: { ...d.values, Lyrics: e.value } }))
              }
            />
          );
        }}
      </Each>
    </View>
  );
}

/** 单曲「在线匹配」卡片：关键词 + 平台下拉 +「匹配」，候选在卡片内展开；点候选回填文本
 * 字段，再异步下载封面与歌词，由用户确认后点「保存」。 */
function MatchCard(props: { draft: Signal<TagDraft>; formGen: Signal<number>; lyricsGen: Signal<number> }) {
  const draft = props.draft;
  const d0 = untracked(draft);
  const source = signal(untracked(matchPrefs).single_source);
  const keyword = signal(Matcher.keyword(d0.path, d0.values.Title ?? "", d0.values.Artist ?? "", d0.values.Album ?? ""));
  const searching = signal(false);
  const candidates = signal<CandidateJs[]>([]);
  const expanded = signal(false);
  const status = signal<string | null>(null);
  const thumbs = signal<Record<string, string>>({});
  let searchToken = 0;
  let lyricToken = 0;
  let alive = true;
  cleanup(() => {
    alive = false;
    Matcher.cleanup();
  });
  const run = () => {
    const kw = untracked(keyword).trim();
    if (kw === "" || untracked(searching)) return;
    const tok = ++searchToken;
    searching.set(true);
    status.set(null);
    const d = untracked(draft);
    Matcher.search(untracked(source), d.path, kw, d.values.Title ?? "", d.values.Artist ?? "", d.values.Album ?? "").then(
      (list) => {
        if (!alive || tok !== searchToken) return;
        searching.set(false);
        if (list.length === 0) {
          candidates.set([]);
          expanded.set(false);
          status.set("未找到匹配的在线曲目，可尝试调整关键词或切换数据源");
          return;
        }
        for (const c of list.slice(0, 10)) {
          if (c.thumbUrl == null || untracked(thumbs)[c.key] != null) continue;
          void Matcher.download(c.thumbUrl, `thumb-${c.key}`).then((dl) => {
            if (alive && tok === searchToken && dl) thumbs.update((m) => ({ ...m, [c.key]: dl.path }));
          });
        }
        candidates.set(list);
        expanded.set(true);
      },
      (e) => {
        if (!alive || tok !== searchToken) return;
        searching.set(false);
        status.set(String(e instanceof Error ? e.message : e));
      },
    );
  };
  const apply = (c: CandidateJs) => {
    const fill = Matcher.fill(c.raw);
    draft.update((d) => {
      const values = { ...d.values };
      fill.ids.forEach((id, i) => (values[id] = fill.values[i]));
      return { ...d, values, error: null };
    });
    props.formGen.update((g) => g + 1);
    expanded.set(false);
    status.set(`已回填来自 ${fill.sourceLabel} 的元数据，正在拉取封面与歌词…`);
    const tok = ++lyricToken;
    if (fill.coverUrl != null) {
      void Matcher.download(fill.coverUrl, `cover-${c.key}`).then((dl) => {
        if (!alive || tok !== lyricToken || !dl) return;
        const cover: CoverChange = { kind: "replace", src: dl.path };
        draft.update((d) => (d.coverTarget ? { ...d, coverFile: cover } : { ...d, cover }));
      });
    }
    void Matcher.lyric(c.raw).then((lrc) => {
      if (!alive || tok !== lyricToken) return;
      if (lrc != null) {
        draft.update((d) => (d.lrcTarget ? { ...d, lrcText: lrc } : { ...d, values: { ...d.values, Lyrics: lrc } }));
        props.lyricsGen.update((g) => g + 1);
        status.set(`已填充来自 ${fill.sourceLabel} 的元数据与歌词，请确认后点击「保存」`);
      } else {
        status.set(`已填充来自 ${fill.sourceLabel} 的元数据（未获取到在线歌词），请确认后点击「保存」`);
      }
    });
  };
  const reset = () => {
    // 取消在途的封面下载与歌词拉取，免得重置后被旧回调覆盖。
    lyricToken++;
    draft.update((d) => ({
      ...d,
      values: { ...d.original },
      cover: null,
      coverFile: null,
      lrcText: d.lrcOriginal,
      error: null,
    }));
    props.formGen.update((g) => g + 1);
    props.lyricsGen.update((g) => g + 1);
    status.set("已重置为原始元数据");
  };
  const visible = computed(() => searching() || status() != null || candidates().length > 0);
  return (
    <View
      style={{
        gap: 10,
        padding: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: alpha(muted(), 0.4),
      }}
    >
      <Text style={{ fontSize: 13, lineHeight: 13, fontWeight: "500", color: mutedFg() }}>在线搜索</Text>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput
          small
          accessibilityLabel="在线匹配关键词"
          placeholder="输入歌名 / 艺术家关键词"
          defaultValue={untracked(keyword)}
          readonly={searching() || draft().saving}
          style={{ flex: 1, minWidth: 0 }}
          onChange={(e) => keyword.set(e.value)}
          onSubmit={run}
        />
        <Select
          current={SOURCES.find((s) => s.id === source())?.label ?? ""}
          label="匹配数据源"
          width={112}
          options={SOURCES.map((s) => ({
            label: s.label,
            pick: () => {
              source.set(s.id);
              updateMatchPrefs((p) => ({ ...p, single_source: s.id }));
            },
          }))}
        />
        <TextButton
          variant="default"
          size="sm"
          glyph="smart"
          label="匹配"
          disabled={searching() || draft().saving || keyword().trim() === ""}
          onPress={run}
        />
      </View>
      <If when={visible()}>
        <Collapsible
          open={expanded() && candidates().length > 0}
          reveal
          content={
            <View style={{ paddingTop: 8 }}>
              <Scroll style={{ maxHeight: 220 }}>
                <View style={{ gap: 2 }}>
                  <Each of={candidates()} key={(c) => c.key}>
                    {(c) => <CandidateRow c={untracked(c)} thumb={() => thumbs()[untracked(c).key] ?? null} onPress={() => apply(untracked(c))} />}
                  </Each>
                </View>
              </Scroll>
            </View>
          }
        >
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
            <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 12, lineHeight: 16, color: mutedFg() }}>
              {searching()
                ? "正在搜索在线元数据…"
                : (status() ?? `找到 ${candidates().length} 条候选，点击任一项回填表单`)}
            </Text>
            <If when={candidates().length > 0}>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
                <IconButton
                  name="rotateCcw"
                  size={12}
                  label="重置为原始元数据"
                  tint={mutedFg()}
                  tip="重置为原始元数据"
                  disabled={draft().saving || !hasAnyEdits(draft())}
                  onPress={reset}
                />
                <IconButton
                  name={expanded() ? "chevronUp" : "chevronDown"}
                  size={12}
                  label="收起或展开候选"
                  tint={mutedFg()}
                  tip={expanded() ? "收起候选" : "展开候选"}
                  onPress={() => expanded.update((e) => !e)}
                />
              </View>
            </If>
          </View>
        </Collapsible>
      </If>
    </View>
  );
}
