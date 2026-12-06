// 工具栏的批量工具弹窗（原 ui-view-metadata 的 panel/tools.rs、batch_rename.rs、
// history.rs、convert.rs）：乱码修复、重命名模板、标签历史、转换格式。作用目标按打开时
// 的所选快照算（显示序 ∩ 所选）。
import { computed, effect, Scroll, signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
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
        <CornerClose label={t("meta.encodingDialog.close")} onPress={props.onClose} />
        <DialogHeader
          title={t("meta.encodingDialog.title")}
          description={t("meta.encodingDialog.description")}
        />
        <PreviewList lines={preview()} />
        <If when={note() != null}>
          <Text style={{ numberOfLines: 2, fontSize: 12, color: mutedFg() }}>{note() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="ghost" size="default" label={t("common.cancel")} onPress={props.onClose} />
          <TextButton variant="default" size="default" label={t("meta.encodingDialog.fixBtn", { count: m })} disabled={applying()} onPress={apply} />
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
const PLACEHOLDERS: [string, "title" | "artist" | "album" | "album_artist" | "genre" | "year" | "track_number" | "track_total" | "disc_number" | "discs_total" | "composer" | "conductor" | "lyricist" | "publisher" | "origFilename"][] = [
  ["{title}", "title"],
  ["{artist}", "artist"],
  ["{album}", "album"],
  ["{album_artist}", "album_artist"],
  ["{genre}", "genre"],
  ["{year}", "year"],
  ["{track}", "track_number"],
  ["{track_total}", "track_total"],
  ["{disc}", "disc_number"],
  ["{disc_total}", "discs_total"],
  ["{composer}", "composer"],
  ["{conductor}", "conductor"],
  ["{lyricist}", "lyricist"],
  ["{publisher}", "publisher"],
  ["{filename}", "origFilename"],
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
      else note.set(t("meta.renameDialog.failures", { count: r.failures.length, brief: MetaTools.brief(r.failures) }));
    });
  };
  const caption = (label: string) => <SectionTitle title={label} />;
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <CornerClose label={t("meta.renameDialog.close")} onPress={props.onClose} />
        <DialogHeader
          title={t("meta.renameDialog.title")}
          description={t("meta.renameDialog.description")}
        />
        <View style={{ gap: 6 }}>
          <TextInput
            accessibilityLabel={t("meta.renameDialog.templateLabel")}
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
          {caption(t("meta.renameDialog.presets"))}
          <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
            {RENAME_PRESETS.map((p) => (
              <TextButton variant="outline" size="xs" label={p} onPress={() => tpl.set(p)} />
            ))}
          </View>
        </View>
        <View style={{ gap: 6 }}>
          {caption(t("meta.renameDialog.placeholders"))}
          <Scroll style={{ maxHeight: 188 }}>
            <View>
              {PLACEHOLDERS.map(([token, labelKey]) => {
                const name = labelKey === "origFilename" ? t("meta.renameDialog.origFilename") : t(`meta.fields.${labelKey}`);
                return (
                  <View
                    role="button"
                    accessibilityLabel={t("meta.renameDialog.insertToken", { token })}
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
                );
              })}
            </View>
          </Scroll>
          <Text style={{ fontSize: 11, color: faint() }}>{t("meta.renameDialog.hint")}</Text>
        </View>
        <If when={note() != null}>
          <Text style={{ numberOfLines: 2, fontSize: 12, color: mutedFg() }}>{note() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="ghost" size="default" label={t("meta.renameDialog.clearTemplate")} onPress={() => tpl.set("")} />
          <TextButton
            variant="default"
            size="default"
            label={plan() != null ? t("meta.renameDialog.renameBtn", { count: plan()!.count }) : t("meta.renameDialog.renameEmpty")}
            accessibilityLabel={t("meta.renameDialog.runLabel")}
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
        (s.coverTouched && contains(t("meta.fields.pictures"), q)) ||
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
    return t("meta.historyDialog.fieldLine", { field: Tags.fieldLabel(id), value: old === "" ? t("meta.historyDialog.emptyVal") : truncate(old, 32) });
  });
  if (s.coverTouched) parts.push(s.hadCover ? t("meta.historyDialog.coverHad") : t("meta.historyDialog.coverNone"));
  return parts.length === 0 ? t("meta.historyDialog.noDetails") : parts.join(" · ");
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
          ? t("meta.historyDialog.restored", { count: saved.written.length })
          : t("meta.historyDialog.restoreFailed", { brief: MetaTools.brief(saved.failed.map((p, i) => `${lastSeg(p)}: ${saved.errors[i]}`)) }),
      );
      restoring.set(false);
      reload();
      if (saved.written.length > 0) metaReload.update((r) => r + 1);
    });
  };
  const filtered = computed(() => filterBatches(batches(), scope(), selectedSet, query()));
  const emptyText = () =>
    batches().length === 0
      ? t("meta.historyDialog.empty")
      : query().trim() !== ""
        ? t("meta.historyDialog.emptyFiltered")
        : scope() === "selected"
          ? t("meta.historyDialog.emptySelected")
          : t("meta.historyDialog.empty");
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={640}>
        <DialogHeader
          title={t("meta.historyDialog.title")}
          description={t("meta.historyDialog.description")}
        />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          {hasSelected ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
              <TextButton
                variant={scope() === "selected" ? "secondary" : "outline"}
                size="xs"
                label={t("meta.historyDialog.selectedTab", { count: selectedSet.size })}
                accessibilityLabel={t("meta.historyDialog.selectedLabel")}
                onPress={() => scope.set("selected")}
              />
              <TextButton
                variant={scope() === "all" ? "secondary" : "outline"}
                size="xs"
                label={t("meta.historyDialog.allTab")}
                accessibilityLabel={t("meta.historyDialog.allTab")}
                onPress={() => scope.set("all")}
              />
            </View>
          ) : null}
          <SearchBox label={t("meta.historyDialog.searchLabel")} placeholder={t("meta.historyDialog.searchPlaceholder")} onChange={(v) => query.set(v)} />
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
          <TextButton variant="default" size="default" label={t("meta.exportDialog.done")} onPress={props.onClose} />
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
    props.scope === "selected" && matched.length < total
      ? t("meta.historyDialog.matchedOfTotal", { matched: matched.length, total })
      : t("meta.historyDialog.totalTracks", { total });
  const files = b.snapshots.slice(0, 2).map((s) => lastSeg(s.path));
  const filesStr = total > 2 ? t("meta.historyDialog.etc", { files: files.join(", ") }) : files.join(", ");
  const meta = `${MetaTools.formatDatetime(b.createdAt)} · ${countDesc} · ${filesStr}`;
  const n = () => checked().size;
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: border(), paddingVertical: 8, gap: 6 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <View
          accessible
          accessibilityLabel={t("meta.historyDialog.expandBatch", { id: b.id })}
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
          label={n() === 0 || (total === 1 && n() === 1) ? t("meta.historyDialog.restore") : t("meta.historyDialog.restoreCount", { count: n() })}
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
                label={t("meta.historyDialog.selectAllBatch")}
                onChange={(next) => checked.set(new Set(next ? all : []))}
              />
              <Text style={{ fontSize: 11, lineHeight: 13, color: mutedFg() }}>{t("meta.historyDialog.selectedOfTotal", { selected: n(), total })}</Text>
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
                  label={t("meta.historyDialog.selectTrack", { name: lastSeg(s.path) })}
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
    if (o().toFolder && o().folder.trim() === "") return t("meta.convertDialog.needFolder");
    const f = ffmpeg();
    if (f == null) return t("meta.convertDialog.checkingFfmpeg");
    if (!f.ok) return t("meta.convertDialog.missingFfmpeg", { msg: f.message });
    return null;
  };
  const busy = () => convertStatus().running;
  const status = (): string | null => {
    const st = convertStatus();
    if (st.running) return t("meta.convertDialog.converting", { done: st.done, total: st.total, name: st.name });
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
    const dir = await MetaTools.pickDir(t("meta.convertDialog.pickOutputDir"));
    if (dir != null) set({ folder: dir });
  };
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <DialogHeader title={t("meta.convertDialog.title")} description={t("meta.convertDialog.description")} />
        <View style={{ gap: 10 }}>
          <WrapRow label={t("meta.exportDialog.formatLabel")}>
            <Select
              current={format().label}
              label={t("meta.convertDialog.targetFormat")}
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
              <WrapRow label={t("meta.convertDialog.bitDepth")}>
                <Select
                  current={DEPTHS.find((d) => d.id === o().bitDepth)?.label ?? ""}
                  label={t("meta.convertDialog.bitDepth")}
                  width={140}
                  options={DEPTHS.map((d) => ({ label: d.label, pick: () => set({ bitDepth: d.id }) }))}
                />
              </WrapRow>
            }
          >
            <WrapRow label={t("meta.convertDialog.bitrate")}>
              <Select
                current={`${o().bitrateKbps} kbps`}
                label={t("meta.convertDialog.bitrate")}
                width={120}
                options={format().bitrates.map((k) => ({ label: `${k} kbps`, pick: () => set({ bitrateKbps: k }) }))}
              />
            </WrapRow>
          </If>
          <WrapRow label={t("meta.exportDialog.location")}>
            <Select
              current={o().toFolder ? t("meta.convertDialog.toFolder") : t("meta.convertDialog.sameDir")}
              label={t("meta.convertDialog.outputLocation")}
              width={190}
              options={[
                { label: t("meta.convertDialog.sameDir"), pick: () => set({ toFolder: false }) },
                { label: t("meta.convertDialog.toFolder"), pick: () => set({ toFolder: true }) },
              ]}
            />
          </WrapRow>
          <If when={o().toFolder}>
            <WrapRow label={t("meta.exportDialog.folderLabel")}>
              <TextButton variant="outline" size="sm" label={t("meta.convertDialog.chooseFolder")} onPress={() => void pickFolder()} />
              <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                {o().folder === "" ? t("meta.convertDialog.notSelected") : o().folder}
              </Text>
            </WrapRow>
          </If>
          <WrapRow label={t("meta.convertDialog.options")}>
            <CheckWithLabel label={t("meta.convertDialog.copyTags")} checked={o().copyTags} onChange={(v) => set({ copyTags: v })} />
            <CheckWithLabel label={t("meta.convertDialog.overwriteExisting")} checked={o().overwrite} onChange={(v) => set({ overwrite: v })} />
          </WrapRow>
        </View>
        <View style={{ gap: 4 }}>
          <SectionTitle title={t("meta.exportDialog.preview")} />
          <PreviewList lines={preview()} />
        </View>
        <If when={status() != null}>
          <Text style={{ fontSize: 12, color: mutedFg() }}>{status() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="ghost" size="default" label={t("meta.exportDialog.done")} onPress={props.onClose} />
          <If when={busy()}>
            <TextButton variant="outline" size="default" label={t("meta.convertDialog.stopConvert")} onPress={() => MetaTools.convertCancel()} />
          </If>
          <TextButton
            variant="default"
            size="default"
            label={t("meta.convertDialog.startConvert", { count: m })}
            accessibilityLabel={t("meta.convertDialog.startConvertLabel")}
            disabled={busy() || blocker() != null}
            onPress={run}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}
