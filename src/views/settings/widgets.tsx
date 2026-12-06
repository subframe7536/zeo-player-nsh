// 设置页的共用部件（原 ui-view-settings 的 widgets.rs、nav.rs 的搜索框、playback.rs
// 的数字输入）：一节的标题行、开关行、草稿制数字输入、结果说明。
import { computed, effect, signal, Text, untracked, View, type JSX } from "nsh";
import { t } from "nsh/i18n";
import { Input } from "nsh/base";
import { IconButton } from "../../ui/components/Button";
import { Switch } from "../../ui/components/Form";
import { TextInput } from "../../ui/components/TextInput";
import { Icon } from "../../ui/icons/Icon";
import { alpha, bg, border, faint, fg, mutedFg, primary } from "../../ui/theme";

/** 设置里的一节：标题、说明、右上角操作，然后是内容（无卡片包装）。 */
export function SettingSection(props: {
  title: string;
  body: string;
  action?: JSX.Element;
  children?: JSX.Element;
  style?: object;
}) {
  return (
    <View style={[{ width: "100%", gap: 16 }, props.style ?? null]}>
      <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "flex-start", gap: 16 }}>
        <View style={{ flex: 1, minWidth: 240, gap: 6 }}>
          <Text style={{ fontSize: 15, lineHeight: 15, fontWeight: "600", color: fg() }}>{props.title}</Text>
          <Text style={{ fontSize: 13, color: mutedFg() }}>{props.body}</Text>
        </View>
        {/* `marginLeft: auto`：标题列太宽把操作挤到第二行时，它仍贴右缘。 */}
        {props.action != null ? (
          <View style={{ flexDirection: "row", gap: 8, marginLeft: "auto" }}>{props.action}</View>
        ) : null}
      </View>
      {props.children}
    </View>
  );
}

/** 一行说明文字（操作结果）；空串不显示。 */
export function Note(props: { text: string }) {
  return (
    <If when={props.text !== ""}>
      <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{props.text}</Text>
    </If>
  );
}

/** 标题 + 说明 | 右侧控件（开关、输入组）的一行。 */
export function ControlRow(props: { title: string; desc: string; descColor?: string; children: JSX.Element }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 16 }}>
      <View style={{ flex: 1, minWidth: 200, gap: 6 }}>
        <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: "500", color: fg() }}>{props.title}</Text>
        <Text style={{ fontSize: 12, color: props.descColor ?? mutedFg() }}>{props.desc}</Text>
      </View>
      {props.children}
    </View>
  );
}

/** 开关行：标题 + 说明 + 右侧开关。 */
export function PrefRow(props: { title: string; desc: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <ControlRow title={props.title} desc={props.desc}>
      <Switch checked={props.checked} label={props.title} onChange={props.onChange} />
    </ControlRow>
  );
}

/** 草稿制数字输入 + 单位：输入中只改草稿，回车 / 失焦提交（`parse` 返回 `null` 回退为
 * 当前值）；外部改了值时同步草稿。 */
export function DraftField(props: {
  label: string;
  unit: string;
  get: () => string;
  commit: (raw: string) => string | null;
}) {
  const draft = signal(untracked(props.get));
  // 外部改了配置时同步草稿；computed 拦掉无关的配置写，不顶掉输入中的草稿。
  const saved = computed(props.get);
  effect(() => draft.set(saved()));
  const commit = () => {
    const next = props.commit(untracked(draft));
    draft.set(next ?? untracked(props.get));
  };
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <TextInput
        small
        accessibilityLabel={props.label}
        keyboardType="number-pad"
        value={draft()}
        style={{ width: 88 }}
        onChange={(e) => draft.set(e.value)}
        onSubmit={commit}
        onBlur={commit}
      />
      <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{props.unit}</Text>
    </View>
  );
}

/** 整数输入（非法回退，提交钳到 `max`）。 */
export function IntField(props: { label: string; unit: string; max: number; get: () => number; set: (v: number) => void }) {
  return (
    <DraftField
      label={props.label}
      unit={props.unit}
      get={() => String(props.get())}
      commit={(raw) => {
        const t = raw.trim();
        if (!/^\d+$/.test(t)) return null;
        const v = Math.min(Number.parseInt(t, 10), props.max);
        props.set(v);
        return String(v);
      }}
    />
  );
}

/** 设置左栏顶部的搜索框（外观同主侧栏的搜索框；有词时出现清空按钮）。`trailing` 挂在最右
 * 端（快捷键页的「按键搜索」）；`accent` 为真时整框主色高亮（录键反馈）。 */
export function SearchField(props: {
  query: () => string;
  setQuery: (q: string) => void;
  trailing?: JSX.Element;
  accent?: () => boolean;
  style?: object;
}) {
  const accent = () => props.accent?.() ?? false;
  return (
    <View
      class="transition-colors duration-150"
      style={[
        {
          height: 28,
          flexDirection: "row",
          alignItems: "center",
          paddingLeft: 10,
          paddingRight: 4,
          borderRadius: 14,
          borderWidth: 1,
          borderColor: accent() ? primary() : border(),
          backgroundColor: accent() ? alpha(primary(), 0.12) : bg(),
        },
        props.style ?? null,
      ]}
    >
      <View style={{ flexShrink: 0 }}>
        <Icon name="search" size={13} color={accent() ? primary() : faint()} />
      </View>
      <Input
        accessibilityLabel={t("settings.searchLabel")}
        placeholder={t("settings.searchPlaceholder")}
        value={props.query()}
        onChange={(e) => props.setQuery(e.value)}
        style={{ flex: 1, minWidth: 0, height: 26, paddingHorizontal: 6, fontSize: 13, color: fg() }}
      />
      <If when={props.query() !== ""}>
        <View style={{ flexShrink: 0 }}>
          <IconButton name="close" size={10} label={t("settings.clearSearch")} tint={faint()} onPress={() => props.setQuery("")} />
        </View>
      </If>
      {props.trailing}
    </View>
  );
}
