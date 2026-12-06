// 导出歌词 / 封面弹窗（原 ui-view-metadata 的 panel/batch_export.rs）：位置（同目录
// 同名 / 另存文件夹 + 文件名模板）、格式选项、覆盖开关、效果预览与执行结果。
// 导出不改标签。选项随批量面板存活（关掉弹窗再开仍保留）。
import { computed, signal, type Signal, Text, untracked, View } from "nsh";
import { MetaTools } from "zeo-native";
import { TextButton } from "../../ui/components/Button";
import { DialogContent, DialogFooter, DialogHeader, Modal, Select } from "../../ui/components/Form";
import { TextInput } from "../../ui/components/TextInput";
import { mutedFg } from "../../ui/theme";
import { CheckWithLabel, PreviewList, SectionTitle, WrapRow } from "./widgets";

export type ExportWhat = "lyrics" | "cover";

interface ExportOpts {
  toFolder: boolean;
  folder: string;
  template: string;
  overwrite: boolean;
  txt: boolean;
  stripTimestamps: boolean;
  removeBlankLines: boolean;
  coverFormat: string;
}

const defaults = (): ExportOpts => ({
  toFolder: false,
  folder: "",
  template: "{artist} - {title}",
  overwrite: false,
  txt: false,
  stripTimestamps: false,
  removeBlankLines: false,
  coverFormat: "original",
});

/** 每种导出各一份选项（随页面存活）。 */
const OPTS: Record<ExportWhat, Signal<ExportOpts>> = {
  lyrics: signal<ExportOpts>(defaults()),
  cover: signal<ExportOpts>(defaults()),
};

const TITLE: Record<ExportWhat, string> = { lyrics: "导出歌词", cover: "导出封面" };
const DESC: Record<ExportWhat, string> = {
  lyrics: "把内嵌歌词写成外部文本文件（UTF-8，无 BOM），不改动标签。",
  cover: "把内嵌封面保存成图片文件，不改动标签。",
};
const COVER_FORMATS = MetaTools.coverFormats();

export function ExportDialog(props: { what: ExportWhat; paths: string[]; onClose: () => void }) {
  const what = props.what;
  const opts = OPTS[what];
  const running = signal(false);
  const result = signal<string | null>(null);
  const sample = props.paths.slice(0, 3);
  const firstLyrics = signal<string | null>(null);
  if (what === "lyrics" && sample[0] != null) void MetaTools.readLyrics(sample[0]).then((l) => firstLyrics.set(l));
  const json = computed(() => JSON.stringify({ what, ...opts() }));
  const preview = computed(() => MetaTools.exportPreview(json(), sample, firstLyrics()));
  const set = (patch: Partial<ExportOpts>) => opts.update((o) => ({ ...o, ...patch }));
  const pickFolder = async () => {
    const dir = await MetaTools.pickDir("选择导出文件夹");
    if (dir != null) set({ folder: dir });
  };
  const run = () => {
    if (untracked(running)) return;
    const err = MetaTools.exportError(untracked(json));
    if (err != null) {
      result.set(err);
      return;
    }
    running.set(true);
    result.set(null);
    void MetaTools.exportRun(untracked(json), props.paths).then((msg) => {
      running.set(false);
      result.set(msg);
    });
  };
  return (
    <Modal onClose={props.onClose}>
      <DialogContent width={520}>
        <DialogHeader title={TITLE[what]} description={DESC[what]} />
        <View style={{ gap: 10 }}>
          <WrapRow label="位置">
            <Select
              current={opts().toFolder ? "另存到文件夹" : "与音频同目录（同名）"}
              label="导出位置"
              width={190}
              options={[
                { label: "与音频同目录（同名）", pick: () => set({ toFolder: false }) },
                { label: "另存到文件夹", pick: () => set({ toFolder: true }) },
              ]}
            />
          </WrapRow>
          <If when={opts().toFolder}>
            <View style={{ gap: 10 }}>
              <WrapRow label="文件夹">
                <TextButton variant="outline" size="sm" label="选择文件夹…" onPress={() => void pickFolder()} />
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                  {opts().folder === "" ? "未选择" : opts().folder}
                </Text>
              </WrapRow>
              <WrapRow label="文件名">
                <TextInput
                  small
                  accessibilityLabel="导出文件名模板"
                  placeholder="{artist} - {title}"
                  value={opts().template}
                  style={{ flex: 1, minWidth: 160 }}
                  onChange={(e) => set({ template: e.value })}
                />
              </WrapRow>
            </View>
          </If>
          {what === "lyrics" ? (
            <>
              <WrapRow label="格式">
                <Select
                  current={opts().txt ? "TXT" : "LRC"}
                  label="歌词文件格式"
                  width={96}
                  options={[
                    { label: "LRC", pick: () => set({ txt: false }) },
                    { label: "TXT", pick: () => set({ txt: true }) },
                  ]}
                />
              </WrapRow>
              <WrapRow label="整理">
                <CheckWithLabel
                  label="去除时间戳"
                  checked={opts().stripTimestamps}
                  // 去掉时间戳后 LRC 没有意义，顺手切成 TXT。
                  onChange={(v) => opts.update((o) => ({ ...o, stripTimestamps: v, txt: o.txt || v }))}
                />
                <CheckWithLabel
                  label="去除空行"
                  checked={opts().removeBlankLines}
                  onChange={(v) => set({ removeBlankLines: v })}
                />
              </WrapRow>
            </>
          ) : (
            <WrapRow label="图片格式">
              <Select
                current={COVER_FORMATS.find((f) => f.id === opts().coverFormat)?.label ?? ""}
                label="封面图片格式"
                width={150}
                options={COVER_FORMATS.map((f) => ({ label: f.label, pick: () => set({ coverFormat: f.id }) }))}
              />
            </WrapRow>
          )}
          <WrapRow label="已有文件">
            <CheckWithLabel label="覆盖" checked={opts().overwrite} onChange={(v) => set({ overwrite: v })} />
          </WrapRow>
        </View>
        <View style={{ gap: 4 }}>
          <SectionTitle title="预览" />
          <PreviewList lines={preview()} />
        </View>
        <If when={result() != null}>
          <Text style={{ fontSize: 12, color: mutedFg() }}>{result() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="ghost" size="default" label="完成" onPress={props.onClose} />
          <TextButton
            variant="default"
            size="default"
            label={`导出 ${props.paths.length} 首`}
            accessibilityLabel={`开始${TITLE[what]}`}
            disabled={running()}
            onPress={run}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}
