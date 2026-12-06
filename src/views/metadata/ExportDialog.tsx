// 导出歌词 / 封面弹窗（原 ui-view-metadata 的 panel/batch_export.rs）：位置（同目录
// 同名 / 另存文件夹 + 文件名模板）、格式选项、覆盖开关、效果预览与执行结果。
// 导出不改标签。选项随批量面板存活（关掉弹窗再开仍保留）。
import { computed, signal, type Signal, Text, untracked, View } from "nsh";
import { t } from "nsh/i18n";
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

const titleOf = (w: ExportWhat) => t(w === "lyrics" ? "meta.exportDialog.lyricsTitle" : "meta.exportDialog.coverTitle");
const descOf = (w: ExportWhat) => t(w === "lyrics" ? "meta.exportDialog.lyricsDesc" : "meta.exportDialog.coverDesc");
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
    const dir = await MetaTools.pickDir(t("meta.exportDialog.pickFolderTitle"));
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
        <DialogHeader title={titleOf(what)} description={descOf(what)} />
        <View style={{ gap: 10 }}>
          <WrapRow label={t("meta.exportDialog.location")}>
            <Select
              current={opts().toFolder ? t("meta.exportDialog.toFolder") : t("meta.exportDialog.sameDir")}
              label={t("meta.exportDialog.locationLabel")}
              width={190}
              options={[
                { label: t("meta.exportDialog.sameDir"), pick: () => set({ toFolder: false }) },
                { label: t("meta.exportDialog.toFolder"), pick: () => set({ toFolder: true }) },
              ]}
            />
          </WrapRow>
          <If when={opts().toFolder}>
            <View style={{ gap: 10 }}>
              <WrapRow label={t("meta.exportDialog.folderLabel")}>
                <TextButton variant="outline" size="sm" label={t("meta.exportDialog.pickFolder")} onPress={() => void pickFolder()} />
                <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                  {opts().folder === "" ? t("meta.exportDialog.notSelected") : opts().folder}
                </Text>
              </WrapRow>
              <WrapRow label={t("meta.exportDialog.filenameLabel")}>
                <TextInput
                  small
                  accessibilityLabel={t("meta.exportDialog.templateLabel")}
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
              <WrapRow label={t("meta.exportDialog.formatLabel")}>
                <Select
                  current={opts().txt ? "TXT" : "LRC"}
                  label={t("meta.exportDialog.lyricsFormatLabel")}
                  width={96}
                  options={[
                    { label: "LRC", pick: () => set({ txt: false }) },
                    { label: "TXT", pick: () => set({ txt: true }) },
                  ]}
                />
              </WrapRow>
              <WrapRow label={t("meta.exportDialog.cleanupLabel")}>
                <CheckWithLabel
                  label={t("meta.exportDialog.stripTimestamps")}
                  checked={opts().stripTimestamps}
                  // 去掉时间戳后 LRC 没有意义，顺手切成 TXT。
                  onChange={(v) => opts.update((o) => ({ ...o, stripTimestamps: v, txt: o.txt || v }))}
                />
                <CheckWithLabel
                  label={t("meta.exportDialog.stripBlankLines")}
                  checked={opts().removeBlankLines}
                  onChange={(v) => set({ removeBlankLines: v })}
                />
              </WrapRow>
            </>
          ) : (
            <WrapRow label={t("meta.exportDialog.imageFormatLabel")}>
              <Select
                current={COVER_FORMATS.find((f) => f.id === opts().coverFormat)?.label ?? ""}
                label={t("meta.exportDialog.coverFormatLabel")}
                width={150}
                options={COVER_FORMATS.map((f) => ({ label: f.label, pick: () => set({ coverFormat: f.id }) }))}
              />
            </WrapRow>
          )}
          <WrapRow label={t("meta.exportDialog.existingLabel")}>
            <CheckWithLabel label={t("meta.exportDialog.overwrite")} checked={opts().overwrite} onChange={(v) => set({ overwrite: v })} />
          </WrapRow>
        </View>
        <View style={{ gap: 4 }}>
          <SectionTitle title={t("meta.exportDialog.preview")} />
          <PreviewList lines={preview()} />
        </View>
        <If when={result() != null}>
          <Text style={{ fontSize: 12, color: mutedFg() }}>{result() ?? ""}</Text>
        </If>
        <DialogFooter>
          <TextButton variant="ghost" size="default" label={t("meta.exportDialog.done")} onPress={props.onClose} />
          <TextButton
            variant="default"
            size="default"
            label={t("meta.exportDialog.exportBtn", { count: props.paths.length })}
            accessibilityLabel={t("meta.exportDialog.startLabel", { title: titleOf(what) })}
            disabled={running()}
            onPress={run}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}
