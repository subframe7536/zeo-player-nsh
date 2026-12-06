// 点关闭：最小化到托盘还是退出。警报式弹窗——Esc 与点遮罩都关不掉，必须选一个；
// 「记住选择」勾上才把这次的选择写进配置（下次关闭不再询问），不勾就只做这一次。
import { Text, View } from "nsh";
import { t } from "nsh/i18n";
import { TextButton } from "../ui/components/Button";
import { Checkbox } from "../ui/components/Checkbox";
import { AlertDialog, DialogContent, DialogFooter, DialogHeader } from "../ui/components/Form";
import { fg } from "../ui/theme";
import { answerClose, closeRemember } from "../store";

export function ClosePrompt() {
  const toggle = () => closeRemember.update((on) => !on);
  return (
    <AlertDialog>
      <DialogContent width={440}>
        <DialogHeader
          title={t("closePrompt.title")}
          description={t("closePrompt.description")}
        />
        {/* 整行可点：复选框本身与标签都能切换（复选框吃掉按压，行不会再收到一次）。 */}
        <View
          onPress={toggle}
          style={{ flexDirection: "row", alignItems: "center", gap: 8, cursor: "pointer" }}
        >
          <Checkbox checked={closeRemember()} label={t("closePrompt.remember")} onChange={(on) => closeRemember.set(on)} />
          <Text style={{ fontSize: 14, lineHeight: 14, color: fg() }}>{t("closePrompt.remember")}</Text>
        </View>
        <DialogFooter>
          <TextButton variant="secondary" size="default" label={t("closePrompt.quit")} onPress={() => answerClose("quit")} />
          <TextButton variant="default" size="default" label={t("closePrompt.tray")} onPress={() => answerClose("tray")} />
        </DialogFooter>
      </DialogContent>
    </AlertDialog>
  );
}
