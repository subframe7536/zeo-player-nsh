// 「元数据」页（原 ui-view-metadata 的 lib.rs）：全库曲目的标签表格 + 复选框多选，
// 右侧单选 / 批量编辑面板；工具栏有批量自动匹配 / 乱码修复 / 批量重命名 / 转换格式 /
// 标签历史入口。表格值直接取曲库索引（开页不扫盘）。
import { computed, effect, signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Library, MetaTable } from "zeo-native";
import { TextButton } from "../../ui/components/Button";
import { Checkbox } from "../../ui/components/Checkbox";
import { PageHeader } from "../../ui/components/Page";
import { contentBreak } from "../../ui/components/Tracks";
import { BAR_SPACE, border, card, mutedFg, PAGE_X } from "../../ui/theme";
import {
  clearMetaSelection,
  libraryVersion,
  metaAnchor,
  metaFilter,
  metaReload,
  metaSelected,
  metaSort,
  metaTool,
  savedMetadataColumns,
  setMetadataColumns,
} from "../../store";
import { libraryEmpty } from "../browse/Browse";
import { NoLibrary } from "../base/TrackList";
import { BatchMatchDialog } from "./BatchMatchDialog";
import { BatchPanel } from "./BatchPanel";
import { SinglePanel } from "./SinglePanel";
import { COLUMNS, ColumnSelector, defaultColumns, MetaDataTable } from "./Table";
import { ConvertDialog, EncodingDialog, HistoryDialog, RenameDialog, SearchBox } from "./ToolDialogs";
import { ToolButton } from "./widgets";

/** 显示列（变化即落盘）。 */
const visibleCols = signal<string[]>(
  (() => {
    const saved = savedMetadataColumns();
    if (saved == null) return defaultColumns();
    const known = new Set(COLUMNS.map(([k]) => k));
    return saved.filter((k) => known.has(k));
  })(),
);
function setVisibleCols(cols: string[]): void {
  visibleCols.set(cols);
  setMetadataColumns(cols);
}

export function MetadataPage() {
  // 当前显示序：筛选 + 排序（排序在 Rust 里做）。
  const ids = computed(() => {
    libraryVersion();
    const s = metaSort();
    return MetaTable.query(metaFilter(), s?.key ?? null, (s?.direction ?? "ascending") === "ascending");
  });
  const paths = computed(() => Library.pathsOf(ids()));
  const count = computed(() => {
    libraryVersion();
    return Library.count();
  });
  // 清掉离开曲库的选中路径。
  effect(() => {
    libraryVersion();
    untracked(() => {
      const sel = metaSelected();
      if (sel.size === 0) return;
      const live = [...sel].filter((p) => Library.idsOf([p]).length > 0 && Library.row(Library.idsOf([p])[0]) != null);
      if (live.length !== sel.size) metaSelected.set(new Set(live));
    });
  });
  const hasSelection = () => metaSelected().size > 0;
  const narrow = () => contentBreak() < 860;
  const selState = computed(() => {
    const set = metaSelected();
    const list = paths();
    if (set.size === 0 || list.length === 0) return { all: false, some: false };
    let any = false;
    let all = set.size >= list.length;
    for (const p of list) {
      if (set.has(p)) any = true;
      else all = false;
      if (any && !all) break;
    }
    return { all, some: any && !all };
  });
  /** 打开弹窗那一刻的所选快照（显示序）。 */
  const selectedInOrder = () => {
    const set = untracked(metaSelected);
    return untracked(paths).filter((p) => set.has(p));
  };
  return (
    <View style={{ flex: 1, minWidth: 0 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <View style={{ flex: 1, minWidth: 0 }}>
          <PageHeader title={t("nav.metadata")} subtitle={t("meta.subtitle", { count: count(), selected: metaSelected().size })} />
          <View
            style={{
              flexDirection: "row",
              alignItems: "center",
              gap: narrow() ? 5 : 8,
              paddingHorizontal: PAGE_X,
              paddingBottom: 16,
            }}
          >
            <SearchBox
              label={t("meta.filterLabel")}
              placeholder={t("meta.filterPlaceholder")}
              width={narrow() ? 92 : 260}
              initial={untracked(metaFilter)}
              onChange={(v) => metaFilter.set(v)}
            />
            <ColumnSelector visible={visibleCols} setVisible={setVisibleCols} />
            <ToolButton glyph="smart" label={t("meta.tools.match")} disabled={!hasSelection()} onPress={() => metaTool.set("match")} />
            <ToolButton glyph="spellCheck" label={t("meta.tools.encoding")} disabled={!hasSelection()} onPress={() => metaTool.set("encoding")} />
            <ToolButton glyph="fileRename" label={t("meta.tools.rename")} disabled={!hasSelection()} onPress={() => metaTool.set("rename")} />
            <ToolButton glyph="convert" label={t("meta.tools.convert")} disabled={!hasSelection()} onPress={() => metaTool.set("convert")} />
            <ToolButton glyph="history" label={t("meta.tools.history")} onPress={() => metaTool.set("history")} />
            <View desktop={{ windowDrag: true }} style={{ flex: 1, minWidth: 0, alignSelf: "stretch" }} />
            <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
              {/* 「全选」不放表头格：工具栏的复选框在真机 / headless 都稳。 */}
              <Checkbox
                checked={selState().all}
                indeterminate={selState().some}
                label={t("meta.selectAll")}
                onChange={(next) => {
                  const list = untracked(paths);
                  metaSelected.update((set) => {
                    const out = new Set(set);
                    for (const p of list) next ? out.add(p) : out.delete(p);
                    return out;
                  });
                  if (next) metaAnchor.set(list[0] ?? null);
                }}
              />
              {/* 窄窗口省掉「全选」文字只留复选框。 */}
              <If when={!narrow()}>
                <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{t("meta.selectAll")}</Text>
              </If>
            </View>
            <If when={hasSelection()}>
              <TextButton
                variant="ghost"
                size="xs"
                glyph="close"
                label={narrow() ? t("meta.deselectShort") : t("meta.deselectAll")}
                accessibilityLabel={t("meta.deselectAll")}
                onPress={clearMetaSelection}
              />
            </If>
          </View>
          <View
            style={{
              flex: 1,
              minHeight: 0,
              flexDirection: "row",
              paddingHorizontal: PAGE_X,
              paddingBottom: BAR_SPACE,
              gap: narrow() ? 10 : 16,
            }}
          >
            <View
              class="shadow-xs"
              style={{
                flex: 1,
                minWidth: 0,
                borderRadius: 12,
                borderWidth: 1,
                borderColor: border(),
                backgroundColor: card(),
                overflow: "hidden",
              }}
            >
              <MetaDataTable paths={paths} ids={ids} visible={visibleCols} />
            </View>
            <If when={hasSelection()}>
              <Panel paths={paths} />
            </If>
          </View>
        </View>
      </If>
      <Each of={metaTool() != null && (metaTool() === "history" || hasSelection()) ? [metaTool()!] : []}>
        {(tool) => {
          const order = selectedInOrder();
          const close = () => metaTool.set(null);
          switch (tool()) {
            case "match":
              return <BatchMatchDialog paths={order} onClose={close} />;
            case "encoding":
              return <EncodingDialog paths={order} onClose={close} />;
            case "rename":
              return <RenameDialog paths={order} onClose={close} />;
            case "convert":
              return <ConvertDialog paths={order} onClose={close} />;
            default:
              return <HistoryDialog selected={order} onClose={close} />;
          }
        }}
      </Each>
    </View>
  );
}

/** 面板（固定宽，随断点 280 / 320 / 380）：单选表单 / 批量修改，按选中数切换——各按
 * 「单选路径 / 批量集合」作键，集合没变不重建（草稿留得住）。 */
function Panel(props: { paths: () => string[] }) {
  const single = computed(() => {
    const set = metaSelected();
    return set.size === 1 ? [...set][0] : null;
  });
  const batch = computed(() => {
    const set = metaSelected();
    return set.size >= 2 ? [...set].sort().join("\n") : null;
  });
  let seenReload = untracked(metaReload);
  const w = () => (contentBreak() < 760 ? 280 : contentBreak() < 960 ? 320 : 380);
  return (
    <View
      style={{
        width: w(),
        flexShrink: 0,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: card(),
        overflow: "hidden",
      }}
    >
      <Each of={single() != null ? [`${single()}\n${metaReload()}`] : []}>
        {() => {
          // 这次重建是不是标签历史还原引起的（只有那一次要无视旧缓存）。
          const gen = untracked(metaReload);
          const fresh = gen !== seenReload;
          seenReload = gen;
          return <SinglePanel path={untracked(single)!} fresh={fresh} onClose={clearMetaSelection} />;
        }}
      </Each>
      <Each of={batch() != null ? [batch()!] : []}>
        {() => {
          // 编号按当前显示序（不是选择集的字典序）。
          const set = untracked(metaSelected);
          const ordered = untracked(props.paths).filter((p) => set.has(p));
          for (const p of set) if (!ordered.includes(p)) ordered.push(p);
          return <BatchPanel paths={ordered} onClose={clearMetaSelection} />;
        }}
      </Each>
    </View>
  );
}
