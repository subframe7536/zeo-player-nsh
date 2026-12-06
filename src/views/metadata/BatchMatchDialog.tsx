// 批量自动匹配弹窗（原 ui-view-metadata 的 panel/batch_match.rs）：单弹窗内完成配置
// （数据源 / 智能聚合 / 严格匹配）、后台匹配与候选展开微调、写入字段与覆盖策略，
// 经 `Matcher.apply` 原子写回并记录标签历史。
import { cleanup, computed, Scroll, signal, Text, untracked, View } from "nsh";
import { Collapsible, Tab } from "nsh/base";
import { Matcher, type BatchItemJs, type CandidateJs } from "zeo-native";
import { IconButton, RADIUS_MD, TextButton } from "../../ui/components/Button";
import { Checkbox } from "../../ui/components/Checkbox";
import { Cover } from "../../ui/components/Cover";
import { DialogContent, DialogFooter, DialogHeader, Modal, TabList } from "../../ui/components/Form";
import { Icon } from "../../ui/icons/Icon";
import { alpha, border, destructive, faint, fg, hover, muted, mutedFg, primary } from "../../ui/theme";
import { coversOn } from "../../store";
import { matchPrefs, MatchSources, MatchStrategy, MatchWriteFields } from "../base/MatchPrefs";
import { Badge, CornerClose, SectionTitle } from "./widgets";

type Stage = "idle" | "matching" | "preview" | "applying";
type FilterTab = "all" | "matched" | "review" | "missed";

interface PreviewRow {
  item: BatchItemJs;
  checked: boolean;
  selected: number | null;
}

/** 候选缩略图（会话临时目录，弹窗卸载时清理）。 */
function useThumbs() {
  const thumbs = signal<Record<string, string>>({});
  const requested = new Set<string>();
  const load = (cands: CandidateJs[]) => {
    if (!untracked(coversOn)) return;
    for (const c of cands) {
      if (c.thumbUrl == null || requested.has(c.key)) continue;
      requested.add(c.key);
      void Matcher.download(c.thumbUrl, `thumb-${c.key}`).then((d) => {
        if (d) thumbs.update((m) => ({ ...m, [c.key]: d.path }));
      });
    }
  };
  return { thumbs, load };
}

/** 候选列表项：缩略图 + 标题 / 平台 / 最佳 / 时长一致徽章 + 副标题 + 时长差。 */
export function CandidateRow(props: {
  c: CandidateJs;
  selected?: boolean;
  thumb: () => string | null;
  onPress: () => void;
}) {
  const c = props.c;
  return (
    <View
      role="button"
      accessibilityLabel={`选择候选 ${c.title}`}
      onPress={props.onPress}
      hoverStyle={{ backgroundColor: hover() }}
      style={{
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        padding: 6,
        borderRadius: RADIUS_MD,
        backgroundColor: props.selected ? alpha(primary(), 0.08) : undefined,
        opacity: c.durationFar ? 0.45 : 1,
      }}
    >
      <If when={coversOn()}>
        <Cover src={props.thumb()} size={40} radius={6} />
      </If>
      <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
          <Text
            style={{ flexShrink: 1, minWidth: 0, numberOfLines: 1, fontSize: 13, lineHeight: 15, fontWeight: "500", color: fg() }}
          >
            {c.title}
          </Text>
          <Badge label={c.source} />
          {c.best ? <Badge label="最佳" accent /> : null}
          {!c.best && c.durationClose ? <Badge label="时长一致" /> : null}
        </View>
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 14, color: mutedFg() }}>{c.sub}</Text>
      </View>
      {c.duration != null ? <Text style={{ fontSize: 11, lineHeight: 13, color: faint() }}>{c.duration}</Text> : null}
      {props.selected ? <Icon name="check" size={14} color={primary()} /> : null}
    </View>
  );
}

/** 批量自动匹配弹窗。`paths` 为显示序的所选路径。 */
export function BatchMatchDialog(props: { paths: string[]; onClose: () => void }) {
  const total = props.paths.length;
  const stage = signal<Stage>("idle");
  const tab = signal<FilterTab>("all");
  const progressText = signal(`已选 ${total} 首曲目，配置数据源后点击「开始匹配」`);
  const ratio = signal(0);
  const rows = signal<PreviewRow[]>([]);
  const expanded = signal<Set<number>>(new Set());
  const note = signal<string | null>(null);
  const { thumbs, load } = useThumbs();
  let stopMatch: (() => void) | null = null;
  let stopApply: (() => void) | null = null;
  let alive = true;
  cleanup(() => {
    alive = false;
    stopMatch?.();
    stopApply?.();
    Matcher.cleanup();
  });
  const close = () => {
    stopMatch?.();
    props.onClose();
  };

  const start = async () => {
    if (untracked(matchPrefs).batch_sources.length === 0) {
      note.set("请至少选择一个数据源");
      return;
    }
    stopMatch?.();
    rows.set([]);
    expanded.set(new Set());
    ratio.set(0);
    progressText.set(`准备匹配 0 / ${total} 首…`);
    note.set(null);
    stage.set("matching");
    stopMatch = await Matcher.batch(props.paths, (e) => {
      if (!alive) return;
      if (e.finished) {
        ratio.set(1);
        stage.set("preview");
        return;
      }
      ratio.set(e.total === 0 ? 1 : e.done / e.total);
      progressText.set(`已处理 ${e.done} / ${e.total} · 命中 ${e.matched} · 待确认 ${e.review} · 未命中 ${e.missed}`);
      const item = e.item;
      if (item) rows.update((l) => [...l, { item, checked: item.status === "matched", selected: item.selected ?? null }]);
    });
  };

  const apply = async () => {
    const plans = untracked(rows)
      .filter((r) => r.checked && r.selected != null)
      .map((r) => [r.item.path, r.item.candidates[r.selected!].raw]);
    if (plans.length === 0) {
      note.set("没有勾选可写入的匹配项");
      return;
    }
    stage.set("applying");
    note.set(null);
    ratio.set(0);
    progressText.set(`正在下载封面与歌词 0 / ${plans.length}…`);
    stopApply = await Matcher.apply(plans, (e) => {
      if (!alive) return;
      if (!e.finished) {
        ratio.set(e.total === 0 ? 1 : e.done / e.total);
        progressText.set(`正在准备写盘资源 ${e.done} / ${e.total}…`);
        return;
      }
      if (e.note == null) props.onClose();
      else {
        stage.set("preview");
        note.set(e.note);
      }
    });
  };

  const writeCount = computed(() => rows().filter((r) => r.checked && r.selected != null).length);
  const counts = computed(() => {
    const l = rows();
    return {
      all: l.length,
      matched: l.filter((r) => r.item.status === "matched").length,
      review: l.filter((r) => r.item.status === "review").length,
      missed: l.filter((r) => r.item.status === "missed").length,
    };
  });
  const selectable = computed(() => {
    const withCands = rows().filter((r) => r.item.candidates.length > 0);
    return { total: withCands.length, checked: withCands.filter((r) => r.checked).length };
  });
  const toggleAll = () => {
    const { total: t, checked } = untracked(selectable);
    if (t === 0) return;
    const next = checked < t;
    rows.update((l) =>
      l.map((r) =>
        r.item.candidates.length === 0 ? r : { ...r, checked: next, selected: next && r.selected == null ? 0 : r.selected },
      ),
    );
  };
  const busy = () => stage() === "matching" || stage() === "applying";
  const tabItem = (id: FilterTab, name: string) => (
    <Tab
      selected={tab() === id}
      accessibilityLabel={name}
      onPress={() => tab.set(id)}
      class="transition-colors duration-150"
      style={{
        height: "100%",
        paddingHorizontal: 10,
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        borderRadius: RADIUS_MD,
      }}
    >
      <Text style={{ fontSize: 13, lineHeight: 14, fontWeight: "500", color: tab() === id ? fg() : mutedFg() }}>
        {`${name} (${counts()[id]})`}
      </Text>
    </Tab>
  );
  const shown = computed(() =>
    rows()
      .map((r, i) => [r, i] as const)
      .filter(([r]) => tab() === "all" || r.item.status === tab()),
  );
  const card = (children: unknown) => (
    <View
      style={{
        gap: 10,
        paddingHorizontal: 12,
        paddingVertical: 10,
        borderRadius: 8,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: alpha(muted(), 0.3),
      }}
    >
      {children as never}
    </View>
  );
  return (
    <Modal onClose={close}>
      <DialogContent width={680} style={{ gap: 12 }}>
        <CornerClose label="关闭批量自动匹配" onPress={close} />
        <DialogHeader
          title="批量自动匹配元数据"
          description="从在线音乐库自动搜索并匹配标签、封面与歌词；先预览确认后再原子写盘，可在标签历史中撤销。"
        />
        <View style={{ gap: 10 }}>
          {card(
            <>
              <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                <SectionTitle title="数据源" style={{ width: 48 }} />
                <MatchSources style={{ flex: 1, minWidth: 0 }} />
              </View>
              <View style={{ height: 1, width: "100%", backgroundColor: alpha(border(), 0.5) }} />
              <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <SectionTitle title="策略" style={{ width: 48 }} />
                  <MatchStrategy />
                </View>
                <Each of={[stage()]}>
                  {(s) =>
                    s() === "matching" ? (
                      <TextButton variant="outline" size="sm" label="停止匹配" onPress={() => stopMatch?.()} />
                    ) : s() === "idle" ? (
                      <TextButton variant="default" size="sm" glyph="smart" label={`开始匹配 (${total})`} onPress={() => void start()} />
                    ) : (
                      <TextButton
                        variant="outline"
                        size="sm"
                        glyph="refresh"
                        label="重新匹配"
                        disabled={stage() === "applying"}
                        onPress={() => void start()}
                      />
                    )
                  }
                </Each>
              </View>
            </>,
          )}
          <If when={busy()}>
            <View style={{ height: 4, width: "100%", borderRadius: 9999, backgroundColor: muted(), overflow: "hidden" }}>
              <View style={{ height: "100%", width: `${Math.min(1, Math.max(0, ratio())) * 100}%`, backgroundColor: primary() }} />
            </View>
          </If>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
            <TabList>
              {tabItem("all", "全部")}
              {tabItem("matched", "已命中")}
              {tabItem("review", "待确认")}
              {tabItem("missed", "未命中")}
            </TabList>
            <If
              when={busy()}
              else={
                <If when={selectable().total > 0}>
                  <TextButton
                    variant="ghost"
                    size="xs"
                    label={selectable().checked < selectable().total ? "全选可写项" : "取消全选"}
                    onPress={toggleAll}
                  />
                </If>
              }
            >
              <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 14, color: mutedFg() }}>{progressText()}</Text>
            </If>
          </View>
          <Scroll
            style={{ height: 248, minHeight: 120, flexShrink: 1, borderRadius: 8, borderWidth: 1, borderColor: border() }}
          >
            <If
              when={shown().length > 0}
              else={
                <View style={{ height: 244, width: "100%", alignItems: "center", justifyContent: "center", gap: 6 }}>
                  <Icon name="smart" size={22} color={faint()} />
                  <Text style={{ fontSize: 13, lineHeight: 15, fontWeight: "500", color: fg() }}>
                    {stage() === "idle" ? `已选 ${total} 首曲目` : stage() === "matching" ? "正在搜索在线音乐库…" : "当前分类下暂无曲目"}
                  </Text>
                  <Text style={{ fontSize: 12, lineHeight: 14, color: mutedFg() }}>
                    {stage() === "idle"
                      ? "配置上方数据源后点击「开始匹配」开始在线检索"
                      : stage() === "matching"
                        ? "匹配结果将随进度逐条显示在此处"
                        : "可切换其他筛选标签或调整数据源重新匹配"}
                  </Text>
                </View>
              }
            >
              <View>
                <Each of={shown()} key={([r, i]) => `${i}:${r.checked}:${r.selected}`}>
                  {(entry) => {
                    const [row, idx] = untracked(entry);
                    const has = row.item.candidates.length > 0;
                    const active = row.selected ?? (has ? 0 : null);
                    const summary =
                      active != null ? row.item.candidates[active]?.summary : (row.item.error ?? "无匹配结果");
                    const isOpen = () => has && expanded().has(idx);
                    const toggle = () => {
                      if (!has) return;
                      const open = !untracked(expanded).has(idx);
                      expanded.update((s) => {
                        const n = new Set(s);
                        if (open) n.add(idx);
                        else n.delete(idx);
                        return n;
                      });
                      if (open) load(row.item.candidates);
                    };
                    return (
                      <View style={{ borderBottomWidth: 1, borderColor: alpha(border(), 0.5) }}>
                        <Collapsible
                          open={isOpen()}
                          reveal
                          content={
                            <View style={{ paddingLeft: 34, paddingRight: 10, paddingBottom: 8, paddingTop: 2 }}>
                              <View style={{ padding: 4, gap: 2, borderRadius: 8, backgroundColor: alpha(muted(), 0.35) }}>
                                {row.item.candidates.map((c, ci) => (
                                  <CandidateRow
                                    c={c}
                                    selected={active === ci}
                                    thumb={() => thumbs()[c.key] ?? null}
                                    onPress={() => {
                                      rows.update((l) => l.map((r, j) => (j === idx ? { ...r, selected: ci, checked: true } : r)));
                                      expanded.update((s) => {
                                        const n = new Set(s);
                                        n.delete(idx);
                                        return n;
                                      });
                                    }}
                                  />
                                ))}
                              </View>
                            </View>
                          }
                        >
                          <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 10, paddingVertical: 7 }}>
                            <Checkbox
                              checked={row.checked}
                              label="选择写入"
                              onChange={(next) => {
                                if (!has) return;
                                rows.update((l) =>
                                  l.map((r, j) =>
                                    j === idx ? { ...r, checked: next, selected: next && r.selected == null ? 0 : r.selected } : r,
                                  ),
                                );
                              }}
                            />
                            <View onPress={toggle} style={{ flex: 1, minWidth: 0, gap: 2 }}>
                              <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 15, fontWeight: "500", color: fg() }}>
                                {row.item.name}
                              </Text>
                              <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 14, color: mutedFg() }}>{summary ?? ""}</Text>
                            </View>
                            <Text style={{ fontSize: 11, lineHeight: 13, color: mutedFg() }}>{row.item.statusLabel}</Text>
                            {has ? (
                              <IconButton
                                name={isOpen() ? "chevronUp" : "chevronDown"}
                                size={12}
                                label="展开或收起候选"
                                tint={mutedFg()}
                                tip={isOpen() ? "收起候选" : "展开候选"}
                                onPress={toggle}
                              />
                            ) : null}
                          </View>
                        </Collapsible>
                      </View>
                    );
                  }}
                </Each>
              </View>
            </If>
          </Scroll>
          {card(
            <>
              <SectionTitle title="写入字段" />
              <MatchWriteFields />
            </>,
          )}
        </View>
        <If when={note() != null}>
          <Text style={{ numberOfLines: 2, fontSize: 12, color: destructive() }}>{note() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="outline" size="default" label="取消" disabled={stage() === "applying"} onPress={close} />
          <TextButton
            variant="default"
            size="default"
            label={stage() === "applying" ? "正在写回…" : `写入已选 ${writeCount()} 首`}
            disabled={busy() || writeCount() === 0}
            onPress={() => void apply()}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}
