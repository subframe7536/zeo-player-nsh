// 曲目右键菜单的两个弹窗（原 ui-views-base 的 new_tag_dialog 与旧根组件的
// delete_prompt）：「新建标签」与「删除文件」确认。
import { signal, Text, untracked } from "nsh";
import { t } from "nsh/i18n";
import { Folders, Library, Tags } from "zeo-native";
import { TextButton } from "../../ui/components/Button";
import { DialogContent, DialogFooter, DialogHeader, Modal } from "../../ui/components/Form";
import { TextInput } from "../../ui/components/TextInput";
import { mutedFg } from "../../ui/theme";
import { deleteAsk, newTagPaths } from "../../store";

/** 「新建标签」：输入名称，回车 /「添加」给这些曲目打上；与已有标签同名（不分大小写）
 * 时沿用已有写法。 */
export function NewTagDialog(props: { paths: string[] }) {
  const name = signal("");
  const close = () => newTagPaths.set(null);
  const save = () => {
    const raw = untracked(name).trim();
    if (raw === "") return;
    const tag = Library.knownTags().find((t) => t.toLowerCase() === raw.toLowerCase()) ?? raw;
    close();
    void Tags.setTag(props.paths, tag, true);
  };
  return (
    <Modal onClose={close}>
      <DialogContent width={425}>
        <DialogHeader
          title={t("dialogs.newTag.title")}
          description={props.paths.length > 1 ? t("dialogs.newTag.descMany") : t("dialogs.newTag.descOne")}
        />
        <TextInput
          accessibilityLabel={t("dialogs.newTag.placeholder")}
          autoFocus
          placeholder={t("dialogs.newTag.placeholder")}
          style={{ width: "100%" }}
          onChange={(e) => name.set(e.value)}
          onSubmit={save}
        />
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t("common.cancel")} onPress={close} />
          <TextButton variant="default" size="default" label={t("common.add")} disabled={name().trim() === ""} onPress={save} />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}

/** 打开「删除文件」确认（删除方式按设置里的「删除文件」选项）。 */
export function askDeleteFiles(paths: string[]): void {
  if (paths.length > 0) deleteAsk.set({ paths, permanent: Folders.deletePermanently() });
}

/** 「删除文件」确认：回收站 / 直接删（不可恢复）；确认后后台删，成功再删曲库记录。 */
export function DeleteFilesDialog(props: { paths: string[]; permanent: boolean }) {
  const cancel = () => deleteAsk.set(null);
  const name =
    props.paths.length === 1
      ? (props.paths[0].split(/[\\/]/).pop() ?? props.paths[0])
      : t("dialogs.deleteFiles.selectedCount", { count: props.paths.length });
  return (
    <Modal onClose={cancel}>
      <DialogContent width={440}>
        <DialogHeader
          title={t("dialogs.deleteFiles.title")}
          description={
            props.permanent ? t("dialogs.deleteFiles.descPermanent") : t("dialogs.deleteFiles.descTrash")
          }
        />
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}>{name}</Text>
        <DialogFooter>
          <TextButton variant="outline" size="default" label={t("common.cancel")} onPress={cancel} />
          <TextButton
            variant="destructive"
            size="default"
            label={props.permanent ? t("dialogs.deleteFiles.confirmPermanent") : t("dialogs.deleteFiles.confirmTrash")}
            onPress={() => {
              deleteAsk.set(null);
              void Folders.deleteFiles(props.paths);
            }}
          />
        </DialogFooter>
      </DialogContent>
    </Modal>
  );
}
