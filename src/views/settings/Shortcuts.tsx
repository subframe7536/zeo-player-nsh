// 设置 →「快捷键」（原 ui-view-settings 的 shortcuts.rs）：窗口内动作的可自定义键位
// （覆盖存 `library.json` 的 `keybinds`）与全局快捷键（`global_keybinds`，窗口外 /
// 隐藏到托盘也生效，默认全不绑），改后立即生效。点键位胶囊进入捕获态，按下的下一个
// 组合键即新绑定；撞上已有键位时不顶绑——同键双方都不能触发、红字置顶。
import { cleanup, effect, signal, Text, untracked, View, type ViewRef } from "nsh";
import { t } from "nsh/i18n";
import { AlertDialog, Button } from "nsh/base";
import {
  ALL_ACTIONS,
  actionGroup,
  actionTitle,
  type BindScope,
  captureTable,
  GLOBAL_ACTIONS,
  isPlain,
  type KeyAction,
  keyLabel,
  lookupCapture,
  strokeOfKeyEvent,
} from "../../keybinds";
import { IconButton, TextButton } from "../../ui/components/Button";
import { alpha, bg, border, faint, fg, hover, likeRed, primary } from "../../ui/theme";
import {
  conflicted,
  globalConflicted,
  globalKeybinds,
  keyCapture,
  keybinds,
  keyRecording,
  setConfig,
} from "../../store";
import { defaultKey } from "../../keybinds";
import { SearchField } from "./widgets";

const keyOf = (scope: BindScope, a: KeyAction) => (scope === "local" ? keybinds() : globalKeybinds()).get(a) ?? "";
const labelOf = (scope: BindScope, a: KeyAction) => {
  const k = keyOf(scope, a);
  return k === "" ? "" : keyLabel(k);
};

function setBind(scope: BindScope, action: KeyAction, key: string | null): void {
  setConfig(scope === "local" ? "keybind" : "global_keybind", { action, key });
}

/** 搜索匹配：标题子串（忽略大小写与分隔符）；键位走等值——`"…"` 包住的词只等值比较，
 * 裸词除整组等值外还认尾键等值。键位认原始写法、平台标签与 `mod` 的常见叫法。 */
function actionMatches(scope: BindScope, action: KeyAction, q: string): boolean {
  const norm = (s: string) => s.replace(/[ +\-_/]/g, "").toLowerCase();
  const t = q.trim();
  if (t === "") return true;
  const exact = t.length > 2 && t.startsWith('"') && t.endsWith('"');
  const nq = norm(t.replace(/^"+|"+$/g, ""));
  if (nq === "") return true;
  if (!exact && norm(actionTitle(action)).includes(nq)) return true;
  const key = keyOf(scope, action);
  if (key === "") return false;
  const hay = [key, labelOf(scope, action), ...["cmd", "ctrl", "command", "⌘"].map((a) => key.replace("mod", a))];
  return hay.some((h) => {
    if (norm(h) === nq) return true;
    if (exact) return false;
    const tail = h.split(/[+\- ]/).pop() ?? "";
    return tail !== "" && norm(tail) === nq;
  });
}

/** 一个动作的键位胶囊：常态当前键位（未绑定为「未绑定」），捕获中「按下新快捷键…」，
 * 冲突中红框红字。 */
function KeyPill(props: { scope: BindScope; action: KeyAction; conflicted: boolean }) {
  const capturing = () => {
    const c = keyCapture();
    return c != null && c[0] === props.scope && c[1] === props.action;
  };
  const label = () => (capturing() ? t("settings.shortcuts.pressKey") : labelOf(props.scope, props.action) || t("settings.shortcuts.unbound"));
  const unbound = () => !capturing() && labelOf(props.scope, props.action) === "";
  return (
    <Button
      accessibilityLabel={t("settings.shortcuts.rebindLabel", { action: actionTitle(props.action) })}
      onPress={() => {
        keyRecording.set(false);
        keyCapture.set(untracked(capturing) ? null : [props.scope, props.action]);
      }}
      class="transition-colors duration-150"
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ opacity: 0.7 }}
      style={{
        minWidth: 64,
        height: 26,
        paddingHorizontal: 10,
        alignItems: "center",
        justifyContent: "center",
        borderRadius: 6,
        borderWidth: 1,
        borderColor: capturing() ? primary() : props.conflicted ? likeRed() : border(),
        backgroundColor: capturing() ? alpha(primary(), 0.12) : bg(),
      }}
    >
      <Text
        style={{
          fontSize: 12,
          lineHeight: 12,
          fontWeight: "500",
          color: capturing() ? primary() : props.conflicted ? likeRed() : unbound() ? faint() : fg(),
        }}
      >
        {label()}
      </Text>
    </Button>
  );
}

function ActionRow(props: { scope: BindScope; action: KeyAction; conflicted: boolean }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", height: 32, gap: 12 }}>
      <Text
        style={{
          flex: 1,
          minWidth: 0,
          numberOfLines: 1,
          fontSize: 13,
          lineHeight: 13,
          color: props.conflicted ? likeRed() : fg(),
        }}
      >
        {actionTitle(props.action)}
      </Text>
      <KeyPill scope={props.scope} action={props.action} conflicted={props.conflicted} />
    </View>
  );
}

const GroupHead = (props: { name: string }) => (
  <Text style={{ fontSize: 11, lineHeight: 11, fontWeight: "600", color: faint(), paddingBottom: 4 }}>{props.name}</Text>
);

/** 录键视图：捕获或录制中才挂上，挂上即取得键盘焦点收下一个按键（`captureKeys: all`
 * 让 Esc 关弹窗等平台默认动作不跑）。Esc 取消，单按 Backspace / Delete 解绑（录制态：
 * 清空搜索框），表外的键不理、继续等。 */
function KeyRecorder(props: { setQuery: (q: string) => void }) {
  const table = captureTable();
  return (
    <If when={keyCapture() != null || keyRecording()}>
      {(() => {
        let ref: ViewRef | undefined;
        setTimeout(() => ref?.focus(), 16);
        return (
          <View
            ref={(r) => (ref = r)}
            focusable
            accessibilityLabel={t("settings.shortcuts.recordLabel")}
            captureKeys="all"
            style={{ position: "absolute", width: 1, height: 1, opacity: 0 }}
            onKeyDown={(e) => {
              if (e.repeat) return;
              const stroke = strokeOfKeyEvent(e);
              if (stroke == null) return;
              const plain = isPlain(stroke.modifiers);
              const clear = plain && (stroke.key === "backspace" || stroke.key === "delete");
              const cancel = plain && stroke.key === "escape";
              const text = cancel ? undefined : lookupCapture(table, stroke);
              const cap = untracked(keyCapture);
              if (cap != null) {
                if (clear) setBind(cap[0], cap[1], "");
                else if (text != null) setBind(cap[0], cap[1], text);
                else if (!cancel) return;
                keyCapture.set(null);
              } else if (untracked(keyRecording)) {
                if (clear) props.setQuery("");
                else if (text != null) props.setQuery(`"${keyLabel(text)}"`);
                else if (!cancel) return;
                keyRecording.set(false);
              }
            }}
          />
        );
      })()}
    </If>
  );
}

export function ShortcutsSection() {
  const query = signal("");
  // 搜索词一变就退出捕获态（输入框聚焦时修饰键仍会进捕获，继续捕获只会误绑）。
  effect(() => {
    query();
    untracked(() => keyCapture.set(null));
  });
  // 离开本节时收起捕获 / 录制，不然快捷键一直停用。
  cleanup(() => {
    keyCapture.set(null);
    keyRecording.set(false);
  });
  const dirty = () =>
    [...globalKeybinds().values()].some((k) => k !== "") ||
    ALL_ACTIONS.some((a) => (keybinds().get(a) ?? "") !== defaultKey(a));
  const reset = () =>
    void AlertDialog.show({
      title: t("settings.shortcuts.resetTitle"),
      description: t("settings.shortcuts.resetDesc"),
      actions: [
        { id: "cancel", label: t("common.cancel"), role: "cancel" },
        { id: "reset", label: t("settings.shortcuts.resetConfirm"), role: "destructive" },
      ],
    }).then((r) => {
      if (r.action === "reset") setConfig("reset_keybinds", null);
    });
  const conflictRows = (): [BindScope, KeyAction][] => [
    ...ALL_ACTIONS.filter((a) => conflicted().has(a)).map((a) => ["local", a] as [BindScope, KeyAction]),
    ...GLOBAL_ACTIONS.filter((a) => globalConflicted().has(a)).map((a) => ["global", a] as [BindScope, KeyAction]),
  ];
  const hits = () => conflictRows().filter(([s, a]) => actionMatches(s, a, query()));
  const groups = () =>
    (["playback", "ui", "window", "fullPlayer"] as const)
      .map((g) => t(`keybinds.groups.${g}`))
      .map((g) => ({
        name: g,
        rows: ALL_ACTIONS.filter((a) => actionGroup(a) === g && !conflicted().has(a) && actionMatches("local", a, query())),
      }))
      .filter((g) => g.rows.length > 0);
  const globals = () => GLOBAL_ACTIONS.filter((a) => !globalConflicted().has(a) && actionMatches("global", a, query()));
  const none = () => query().trim() !== "" && hits().length === 0 && groups().length === 0 && globals().length === 0;
  return (
    <View style={{ width: "100%", gap: 16 }}>
      <View style={{ gap: 8 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
          <SearchField
            style={{ flex: 1, minWidth: 0 }}
            query={query}
            setQuery={(q) => query.set(q)}
            accent={keyRecording}
            trailing={
              <IconButton
                name="keyboard"
                size={12}
                label={t("settings.shortcuts.searchKey")}
                tint={keyRecording() ? primary() : faint()}
                onPress={() => {
                  keyCapture.set(null);
                  keyRecording.update((r) => !r);
                }}
              />
            }
          />
          <View style={{ opacity: dirty() ? 1 : 0.4 }}>
            <TextButton variant="outline" size="sm" label={t("settings.shortcuts.resetBtn")} onPress={reset} />
          </View>
        </View>
        <Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>
          {t("settings.shortcuts.hint")}
        </Text>
      </View>
      <View style={{ gap: 16 }}>
        <If when={hits().length > 0}>
          <View style={{ gap: 2 }}>
            {hits().map(([scope, a]) => (
              <ActionRow scope={scope} action={a} conflicted />
            ))}
          </View>
        </If>
        {groups().map((g) => (
          <View style={{ gap: 2 }}>
            <GroupHead name={g.name} />
            {g.rows.map((a) => (
              <ActionRow scope="local" action={a} conflicted={false} />
            ))}
          </View>
        ))}
        <If when={globals().length > 0}>
          <View style={{ gap: 2 }}>
            <GroupHead name={t("settings.shortcuts.globalGroup")} />
            <Text style={{ fontSize: 11, lineHeight: 15, color: faint(), paddingBottom: 6 }}>
              {t("settings.shortcuts.globalHint")}
            </Text>
            {globals().map((a) => (
              <ActionRow scope="global" action={a} conflicted={false} />
            ))}
          </View>
        </If>
        <If when={none()}>
          <Text style={{ width: "100%", textAlign: "center", fontSize: 13, color: faint() }}>{t("settings.shortcuts.empty")}</Text>
        </If>
      </View>
      <KeyRecorder setQuery={(q) => query.set(q)} />
    </View>
  );
}
