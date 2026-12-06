// 工具栏的批量工具弹窗（原 ui-view-metadata 的 panel/tools.rs、batch_rename.rs、
// history.rs、convert.rs）：乱码修复、重命名模板、标签历史、转换格式。作用目标按打开时
// 的所选快照算（显示序 ∩ 所选）。
import { computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { MetaTools, Tags, type HistoryBatch, type PreviewLine } from "zeo-native";
import { RADIUS_MD, TextButton } from "../../ui/components/Button";
import { Checkbox } from "../../ui/components/Checkbox";
import { DialogContent, DialogFooter, DialogHeader, Modal, Select } from "../../ui/components/Form";
import { TextInput } from "../../ui/components/TextInput";
import { Icon } from "../../ui/icons/Icon";
import { border, destructive, faint, fg, hover, muted, mutedFg } from "../../ui/theme";
import { convertOpts, metaReload, moveSelected, scan } from "../../store";
import { CheckWithLabel, CornerClose, PreviewList, SectionTitle, WrapRow } from "./widgets";

/** 预览取前几首（按当前显示序）。 */
const PREVIEW_N = 3;

const errText = (e: unknown) => String(e instanceof Error ? e.message : e);

// --- 乱码修复 -------------------------------------------------------------------

/** 乱码修复弹窗：先预览前几首会修的字段（含文件里的完整歌词 / 注释），「修复 N 首」
 * 后台顺序写回；失败留在状态行，全部成功自动收弹窗。 */
export function EncodingDialog(props: { paths: string[]; onClose: () => void }) {
  const m = props.paths.length;
  const applying = signal(false);
  const note = signal<string | null>(null);
  const preview = signal<PreviewLine[]>([]);
  void MetaTools.encodingPreview(props.paths.slice(0, PREVIEW_N), m).then((l) => preview.set(l));
  const apply = () => {
    applying.set(true);
    note.set(null);
    void MetaTools.encodingApply(props.paths).then((n) => {
      applying.set(false);
      if (n == null) props.onClose();
      else note.set(n);
    });
  };
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <CornerClose label="关闭乱码修复" onPress={props.onClose} />
        <DialogHeader
          title="乱码修复"
          description="尽力识别 GBK / Big5 / Shift-JIS 等被误读的标签文本（含歌词、注释），认不准的保持原样。"
        />
        <PreviewList lines={preview()} />
        <If when={note() != null}>
          <Text style={{ numberOfLines: 2, fontSize: 12, color: mutedFg() }}>{note() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="ghost" size="default" label="取消" onPress={props.onClose} />
          <TextButton variant="default" size="default" label={`修复 ${m} 首`} disabled={applying()} onPress={apply} />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}

// --- 重命名模板 -------------------------------------------------------------------

/** 常用模板预设：点一下整个替换当前模板。 */
const RENAME_PRESETS = [
  "{track:02d} - {title}",
  "{artist} - {title}",
  "{title}",
  "{album} - {track:02d} - {title}",
  "{artist} - {album} - {title}",
];

/** 占位符速查：点一下追加到模板末尾。 */
const PLACEHOLDERS: [string, string][] = [
  ["{title}", "标题"],
  ["{artist}", "艺术家"],
  ["{album}", "专辑"],
  ["{album_artist}", "专辑艺术家"],
  ["{genre}", "流派"],
  ["{year}", "年份"],
  ["{track}", "音轨号"],
  ["{track_total}", "音轨总数"],
  ["{disc}", "碟号"],
  ["{disc_total}", "碟总数"],
  ["{composer}", "作曲"],
  ["{conductor}", "指挥"],
  ["{lyricist}", "作词"],
  ["{publisher}", "发行商"],
  ["{filename}", "原文件名（不含扩展名）"],
];

/** 批量重命名弹窗：模板 + 预设 + 占位符速查 + 前几首的改名预览；「重命名 N 首」直接执行
 * （N 只算真要改名的，跳过的在预览下方说明原因）。 */
export function RenameDialog(props: { paths: string[]; onClose: () => void }) {
  const m = props.paths.length;
  const tpl = signal("");
  const error = computed(() => MetaTools.templateError(tpl()));
  const applying = signal(false);
  const note = signal<string | null>(null);
  // 当前模板下的改名计划（后台算：要查目标文件是否已存在）。`null` = 正在算。
  const plan = signal<{ count: number; skipped: string | null } | null>(null);
  let generation = 0;
  effect(() => {
    const t = tpl();
    const current = ++generation;
    plan.set(null);
    void MetaTools.renamePlan(t, props.paths).then((r) => {
      if (generation === current) plan.set(r.error != null ? null : { count: r.count, skipped: r.skipped ?? null });
    });
  });
  const preview = computed(() => MetaTools.renamePreview(tpl(), props.paths.slice(0, PREVIEW_N), m));
  const apply = () => {
    applying.set(true);
    note.set(null);
    void MetaTools.renameApply(untracked(tpl), props.paths).then((r) => {
      applying.set(false);
      moveSelected(r.moved);
      if (r.failures.length === 0) props.onClose();
      else note.set(`${r.failures.length} 个重命名失败：${MetaTools.brief(r.failures)}`);
    });
  };
  const caption = (label: string) => <SectionTitle title={label} />;
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <CornerClose label="关闭重命名模板" onPress={props.onClose} />
        <DialogHeader
          title="重命名模板"
          description="只修改文件名，同名 .lrc 与封面图片一起改名。模板按当前标签值渲染，点「重命名 N 首」立即执行。"
        />
        <View style={{ gap: 6 }}>
          <TextInput
            accessibilityLabel="模板"
            placeholder="{track:02d} - {title}"
            value={tpl()}
            onChange={(e) => tpl.set(e.value)}
          />
          <If when={error() != null}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: destructive() }}>{error() ?? ""}</Text>
          </If>
          <PreviewList lines={preview()} />
          <If when={(plan()?.skipped ?? null) != null}>
            <Text style={{ fontSize: 12, lineHeight: 16, color: mutedFg() }}>{plan()?.skipped ?? ""}</Text>
          </If>
        </View>
        <View style={{ gap: 8 }}>
          {caption("预设")}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {RENAME_PRESETS.map((p) => (
              <TextButton variant="outline" size="xs" label={p} onPress={() => tpl.set(p)} />
            ))}
          </View>
        </View>
        <View style={{ gap: 6 }}>
          {caption("占位符（点一下追加到模板末尾）")}
          <Scroll style={{ maxHeight: 188 }}>
            <View>
              {PLACEHOLDERS.map(([token, name]) => (
                <View
                  role="button"
                  accessibilityLabel={`插入 ${token}`}
                  onPress={() => tpl.update((t) => t + token)}
                  hoverStyle={{ backgroundColor: hover() }}
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 8,
                    height: 28,
                    paddingHorizontal: 8,
                    borderRadius: RADIUS_MD,
                    cursor: "pointer",
                  }}
                >
                  <Text style={{ width: 120, fontSize: 12, lineHeight: 12, color: fg() }}>{token}</Text>
                  <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                    {name}
                  </Text>
                </View>
              ))}
            </View>
          </Scroll>
          <Text style={{ fontSize: 11, color: faint() }}>补零写 {"{track:02d}"}；要写字面大括号用 {"{{"} 和 {"}}"}。</Text>
        </View>
        <If when={note() != null}>
          <Text style={{ numberOfLines: 2, fontSize: 12, color: mutedFg() }}>{note() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="ghost" size="default" label="清除模板" onPress={() => tpl.set("")} />
          <TextButton
            variant="default"
            size="default"
            label={plan() != null ? `重命名 ${plan()!.count} 首` : "重命名"}
            accessibilityLabel="执行重命名"
            disabled={tpl().trim() === "" || error() != null || (plan()?.count ?? 0) === 0 || applying()}
            onPress={apply}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}

// --- 标签历史 -------------------------------------------------------------------

type Scope = "selected" | "all";

function contains(hay: string, q: string): boolean {
  return hay.toLowerCase().includes(q);
}

/** 按当前范围与搜索词过滤历史批次。 */
function filterBatches(all: HistoryBatch[], scope: Scope, selected: Set<string>, query: string): HistoryBatch[] {
  const q = query.trim().toLowerCase();
  return all.filter((b) => {
    if (scope === "selected" && !b.snapshots.some((s) => selected.has(s.path))) return false;
    if (q === "") return true;
    if (contains(b.summary, q)) return true;
    return b.snapshots.some(
      (s) =>
        contains(s.path, q) ||
        (s.coverTouched && contains("封面", q)) ||
        s.fields.some((id, i) => contains(Tags.fieldLabel(id), q) || contains(s.values[i] ?? "", q)),
    );
  });
}

function truncate(s: string, max: number): string {
  const first = s.split("\n")[0] ?? s;
  return [...first].length <= max && !s.includes("\n") ? first : `${[...first].slice(0, max).join("")}…`;
}

const lastSeg = (p: string) => p.split(/[\\/]/).filter((x) => x !== "").pop() ?? p;

/** 单首快照里改动的字段旧值与封面状态整理成一行。 */
function snapshotLine(s: HistoryBatch["snapshots"][number]): string {
  const parts = s.fields.map((id, i) => {
    const old = s.values[i] ?? "";
    return `${Tags.fieldLabel(id)}：${old === "" ? "（空）" : truncate(old, 32)}`;
  });
  if (s.coverTouched) parts.push(s.hadCover ? "封面：有旧封面" : "封面：原无封面");
  return parts.length === 0 ? "无字段明细" : parts.join(" · ");
}

/** 标签历史弹窗：「当前选中」或「全部历史」，按摘要 / 文件名 / 字段名 / 旧值搜索，
 * 展开批次查看逐曲旧值并多选曲目按子集还原（还原同样记入历史）。 */
export function HistoryDialog(props: { selected: string[]; onClose: () => void }) {
  const selectedSet = new Set(props.selected);
  const hasSelected = selectedSet.size > 0;
  const scope = signal<Scope>(hasSelected ? "selected" : "all");
  const query = signal("");
  const batches = signal<HistoryBatch[]>([]);
  const restoring = signal(false);
  const note = signal<string | null>(null);
  const reload = () => void Tags.history().then((b) => batches.set(b));
  reload();
  const restore = (id: number, targets: string[]) => {
    if (untracked(restoring) || targets.length === 0) return;
    restoring.set(true);
    note.set(null);
    void Tags.restore(id, targets).then((saved) => {
      note.set(
        saved.errors.length === 0
          ? `已还原 ${saved.written.length} 首`
          : `还原失败：${MetaTools.brief(saved.failed.map((p, i) => `${lastSeg(p)}：${saved.errors[i]}`))}`,
      );
      restoring.set(false);
      reload();
      if (saved.written.length > 0) metaReload.update((r) => r + 1);
    });
  };
  const filtered = computed(() => filterBatches(batches(), scope(), selectedSet, query()));
  const emptyText = () =>
    batches().length === 0
      ? "还没有标签历史。保存写回前会自动记下旧值。"
      : query().trim() !== ""
        ? "没有匹配的标签历史。"
        : scope() === "selected"
          ? "当前选中曲目还没有标签历史。可切换到「全部历史」查看。"
          : "还没有标签历史。保存写回前会自动记下旧值。";
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={640}>
        <DialogHeader
          title="标签历史"
          description="保留最近 30 次写回的旧值（含封面）。展开批次可查看字段旧值并多选曲目按子集还原，还原同样记入历史。"
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {hasSelected ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <TextButton
                variant={scope() === "selected" ? "secondary" : "outline"}
                size="xs"
                label={`当前选中 (${selectedSet.size})`}
                accessibilityLabel="当前选中"
                onPress={() => scope.set("selected")}
              />
              <TextButton
                variant={scope() === "all" ? "secondary" : "outline"}
                size="xs"
                label="全部历史"
                accessibilityLabel="全部历史"
                onPress={() => scope.set("all")}
              />
            </View>
          ) : null}
          <SearchBox label="搜索标签历史" placeholder="搜索摘要、文件名、字段或旧值" onChange={(v) => query.set(v)} />
        </View>
        <Scroll style={{ maxHeight: 380 }}>
          <If
            when={filtered().length > 0}
            else={<Text style={{ fontSize: 13, color: mutedFg() }}>{emptyText()}</Text>}
          >
            <View style={{ gap: 4 }}>
              <Each of={filtered()} key={(b) => `${b.id}:${scope()}`}>
                {(b) => (
                  <HistoryRow
                    batch={untracked(b)}
                    scope={untracked(scope)}
                    selected={selectedSet}
                    restoring={restoring}
                    onRestore={restore}
                  />
                )}
              </Each>
            </View>
          </If>
        </Scroll>
        <If when={note() != null}>
          <Text style={{ fontSize: 12, color: mutedFg() }}>{note() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="default" size="default" label="完成" onPress={props.onClose} />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}

/** 带放大镜的搜索框（原生 Input 没有前置图标位：左内边距让出图标宽）。 */
export function SearchBox(props: {
  label: string;
  placeholder: string;
  width?: number;
  initial?: string;
  onChange: (v: string) => void;
}) {
  return (
    <View style={[{ height: 32 }, props.width != null ? { width: props.width } : { flex: 1, minWidth: 0 }]}>
      <TextInput
        small
        accessibilityLabel={props.label}
        placeholder={props.placeholder}
        defaultValue={props.initial ?? ""}
        desktop={{ windowDrag: false }}
        style={{ width: "100%", height: "100%", paddingLeft: 26 }}
        onChange={(e) => props.onChange(e.value)}
      />
      <View
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 9,
          pointerEvents: "none",
        }}
      >
        <Icon name="search" size={14} color={faint()} />
      </View>
    </View>
  );
}

/** 一个批次一行：可展开查看逐曲旧值，按默认范围或批次内勾选多曲还原。 */
function HistoryRow(props: {
  batch: HistoryBatch;
  scope: Scope;
  selected: Set<string>;
  restoring: () => boolean;
  onRestore: (id: number, targets: string[]) => void;
}) {
  const b = props.batch;
  const total = b.snapshots.length;
  const all = b.snapshots.map((s) => s.path);
  const matched = all.filter((p) => props.selected.has(p));
  const expanded = signal(false);
  const checked = signal<Set<string>>(new Set(props.scope === "selected" && matched.length > 0 ? matched : all));
  const countDesc =
    props.scope === "selected" && matched.length < total ? `命中 ${matched.length} / 共 ${total} 首` : `共 ${total} 首`;
  const files = b.snapshots.slice(0, 2).map((s) => lastSeg(s.path));
  const meta = `${MetaTools.formatDatetime(b.createdAt)} · ${countDesc} · ${total > 2 ? `${files.join("、")} 等` : files.join("、")}`;
  const n = () => checked().size;
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: border(), paddingVertical: 8, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View
          accessible
          accessibilityLabel={`展开批次 ${b.id}`}
          onPress={() => expanded.update((e) => !e)}
          style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8, cursor: "pointer" }}
        >
          <Icon name={expanded() ? "chevronDown" : "chevronRight"} size={14} color={mutedFg()} />
          <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
            <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 15, fontWeight: "500", color: fg() }}>{b.summary}</Text>
            <Text style={{ numberOfLines: 1, fontSize: 11, lineHeight: 13, color: mutedFg() }}>{meta}</Text>
          </View>
        </View>
        <TextButton
          variant="outline"
          size="xs"
          label={n() === 0 || (total === 1 && n() === 1) ? "还原" : `还原 ${n()} 首`}
          disabled={props.restoring() || n() === 0}
          onPress={() => props.onRestore(b.id, [...untracked(checked)])}
        />
      </View>
      <If when={expanded()}>
        <View style={{ paddingLeft: 22, paddingRight: 4, paddingTop: 2, gap: 6 }}>
          {total > 1 ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              <Checkbox
                checked={n() === total}
                indeterminate={n() > 0 && n() < total}
                label="全选本批曲目"
                onChange={(next) => checked.set(new Set(next ? all : []))}
              />
              <Text style={{ fontSize: 11, lineHeight: 13, color: mutedFg() }}>{`已选 ${n()} / ${total} 首`}</Text>
            </View>
          ) : null}
          {b.snapshots.map((s) => (
            <View
              style={{
                flexDirection: "row",
                alignItems: "flex-start",
                gap: 8,
                paddingVertical: 4,
                paddingHorizontal: 8,
                borderRadius: 6,
                backgroundColor: muted(),
              }}
            >
              <View style={{ paddingTop: 1 }}>
                <Checkbox
                  checked={checked().has(s.path)}
                  label={`选择 ${lastSeg(s.path)}`}
                  onChange={(next) =>
                    checked.update((set) => {
                      const out = new Set(set);
                      if (next) out.add(s.path);
                      else out.delete(s.path);
                      return out;
                    })
                  }
                />
              </View>
              <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 15, fontWeight: "500", color: fg() }}>
                  {lastSeg(s.path)}
                </Text>
                <Text style={{ fontSize: 11, lineHeight: 15, color: mutedFg() }}>{snapshotLine(s)}</Text>
              </View>
            </View>
          ))}
        </View>
      </If>
    </View>
  );
}

// --- 转换格式 -------------------------------------------------------------------

const FORMATS = MetaTools.convertFormats();
const DEPTHS = MetaTools.bitDepths();

/** 转换的运行状态（模块级：关掉弹窗照常在后台跑，再打开能看到进度 / 结果）。 */
const convertStatus = signal(MetaTools.convertStatus());
let polling = false;
function pollConvert(): void {
  if (polling) return;
  polling = true;
  const tick = () => {
    const st = MetaTools.convertStatus();
    convertStatus.set(st);
    // 写进了曲库文件夹：扫描一次让新文件入库。
    if (st.rescan) scan();
    if (st.running) setTimeout(tick, 200);
    else polling = false;
  };
  tick();
}

/** 转换格式弹窗：格式、码率 / 位深、位置、选项、预览、进度与结果。 */
export function ConvertDialog(props: { paths: string[]; onClose: () => void }) {
  const m = props.paths.length;
  const ffmpeg = signal<{ ok: boolean; message: string } | null>(null);
  void MetaTools.ffmpeg().then(
    (v) => ffmpeg.set({ ok: true, message: v }),
    (e) => ffmpeg.set({ ok: false, message: errText(e) }),
  );
  pollConvert();
  const o = () => convertOpts();
  const set = (patch: Partial<ReturnType<typeof convertOpts>>) => convertOpts.update((x) => ({ ...x, ...patch }));
  const format = computed(() => FORMATS.find((f) => f.id === o().format) ?? FORMATS[0]);
  const blocker = (): string | null => {
    if (o().toFolder && o().folder.trim() === "") return "请先选择输出文件夹";
    const f = ffmpeg();
    if (f == null) return "正在检测 ffmpeg…";
    if (!f.ok) return `${f.message}：格式转换需要 ffmpeg，可在 设置 → 其他 → FFmpeg 指定路径`;
    return null;
  };
  const busy = () => convertStatus().running;
  const status = (): string | null => {
    const st = convertStatus();
    if (st.running) return `正在转换 ${st.done}/${st.total}：${st.name}`;
    return st.result ?? blocker();
  };
  const preview = computed(() => MetaTools.convertPreview(JSON.stringify(o()), props.paths.slice(0, PREVIEW_N)));
  const run = () => {
    if (untracked(busy)) return;
    if (untracked(blocker) != null) return;
    MetaTools.convertStart(props.paths, JSON.stringify(untracked(convertOpts)));
    convertStatus.set(MetaTools.convertStatus());
    pollConvert();
  };
  const pickFolder = async () => {
    const dir = await MetaTools.pickDir("选择输出文件夹");
    if (dir != null) set({ folder: dir });
  };
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <DialogHeader title="转换格式" description="把所选曲目转成其他音频格式，另存为新文件（原文件不动）。" />
        <View style={{ gap: 10 }}>
          <WrapRow label="格式">
            <Select
              current={format().label}
              label="目标格式"
              width={190}
              options={FORMATS.map((f) => ({
                label: f.label,
                pick: () =>
                  convertOpts.update((x) => ({
                    ...x,
                    format: f.id,
                    bitrateKbps: f.lossy && !f.bitrates.includes(x.bitrateKbps) ? f.defaultBitrate : x.bitrateKbps,
                  })),
              }))}
            />
          </WrapRow>
          <If
            when={format().lossy}
            else={
              <WrapRow label="位深">
                <Select
                  current={DEPTHS.find((d) => d.id === o().bitDepth)?.label ?? ""}
                  label="位深"
                  width={140}
                  options={DEPTHS.map((d) => ({ label: d.label, pick: () => set({ bitDepth: d.id }) }))}
                />
              </WrapRow>
            }
          >
            <WrapRow label="码率">
              <Select
                current={`${o().bitrateKbps} kbps`}
                label="码率"
                width={120}
                options={format().bitrates.map((k) => ({ label: `${k} kbps`, pick: () => set({ bitrateKbps: k }) }))}
              />
            </WrapRow>
          </If>
          <WrapRow label="位置">
            <Select
              current={o().toFolder ? "另存到文件夹" : "与源文件同目录"}
              label="输出位置"
              width={190}
              options={[
                { label: "与源文件同目录", pick: () => set({ toFolder: false }) },
                { label: "另存到文件夹", pick: () => set({ toFolder: true }) },
              ]}
            />
          </WrapRow>
          <If when={o().toFolder}>
            <WrapRow label="文件夹">
              <TextButton variant="outline" size="sm" label="选择文件夹…" onPress={() => void pickFolder()} />
              <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                {o().folder === "" ? "未选择" : o().folder}
              </Text>
            </WrapRow>
          </If>
          <WrapRow label="选项">
            <CheckWithLabel label="复制标签和封面" checked={o().copyTags} onChange={(v) => set({ copyTags: v })} />
            <CheckWithLabel label="覆盖已有文件" checked={o().overwrite} onChange={(v) => set({ overwrite: v })} />
          </WrapRow>
        </View>
        <View style={{ gap: 4 }}>
          <SectionTitle title="预览" />
          <PreviewList lines={preview()} />
        </View>
        <If when={status() != null}>
          <Text style={{ fontSize: 12, color: mutedFg() }}>{status() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="ghost" size="default" label="完成" onPress={props.onClose} />
          <If when={busy()}>
            <TextButton variant="outline" size="default" label="取消转换" onPress={() => MetaTools.convertCancel()} />
          </If>
          <TextButton
            variant="default"
            size="default"
            label={`转换 ${m} 首`}
            accessibilityLabel="开始转换"
            disabled={busy() || blocker() != null}
            onPress={run}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}
