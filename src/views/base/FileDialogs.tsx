// 曲目右键菜单的两个弹窗（原 ui-views-base 的 new_tag_dialog 与旧根组件的
// delete_prompt）：「新建标签」与「删除文件」确认。
import { signal, Text, untracked } from "nsh";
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
          title="新建标签"
          description={
            props.paths.length > 1 ? "写入所选曲目的流派字段，标签页按它分组。" : "写入曲目的流派字段，标签页按它分组。"
          }
        />
        <TextInput
          accessibilityLabel="标签名称"
          autoFocus
          placeholder="标签名称"
          style={{ width: "100%" }}
          onChange={(e) => name.set(e.value)}
          onSubmit={save}
        />
        <DialogFooter>
          <TextButton variant="outline" size="default" label="取消" onPress={close} />
          <TextButton variant="default" size="default" label="添加" disabled={name().trim() === ""} onPress={save} />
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
    props.paths.length === 1 ? (props.paths[0].split(/[\\/]/).pop() ?? props.paths[0]) : `选中的 ${props.paths.length} 个文件`;
  return (
    <Modal onClose={cancel}>
      <DialogContent width={440}>
        <DialogHeader
          title="删除文件"
          description={
            props.permanent ? "将被永久删除（不经过回收站，无法恢复），曲库记录一并移除。" : "将被移到回收站，曲库记录一并移除。"
          }
        />
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}>{name}</Text>
        <DialogFooter>
          <TextButton variant="outline" size="default" label="取消" onPress={cancel} />
          <TextButton
            variant="destructive"
            size="default"
            label={props.permanent ? "永久删除" : "移到回收站"}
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
