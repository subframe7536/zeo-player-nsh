// 元数据页与编辑弹窗共用的小部件（原 ui-view-metadata 的 panel/widgets.rs、
// batch_preview 的预览列表、batch_export 的带字复选框）。
import { Text, View, type JSX } from "nsh";
import { t } from "nsh/i18n";
import { Switch as BaseSwitch } from "nsh/base";
import type { PreviewLine } from "zeo-native";
import { ButtonShell, IconButton, RADIUS_MD } from "../../ui/components/Button";
import { Checkbox } from "../../ui/components/Checkbox";
import { Icon, type IconName } from "../../ui/icons/Icon";
import { alpha, border, card, destructive, faint, fg, input, muted, mutedFg, primary } from "../../ui/theme";

/** 节标题：12pt semibold muted。 */
export function SectionTitle(props: { title: string; style?: object }) {
  return (
    <Text style={[{ fontSize: 12, lineHeight: 12, fontWeight: "600", color: mutedFg() }, props.style ?? null]}>
      {props.title}
    </Text>
  );
}

/** 一节：标题 + 间距 10 的若干行。 */
export function Section(props: { title: string; children: JSX.Element }) {
  return (
    <View style={{ gap: 10 }}>
      <SectionTitle title={props.title} />
      {props.children}
    </View>
  );
}

/** 行首标签：72pt 列，13pt 淡色。 */
export function LabelCell(props: { label: string }) {
  return <Text style={{ width: 72, fontSize: 13, lineHeight: 13, color: mutedFg() }}>{props.label}</Text>;
}

/** 一行 `标签 + 控件组`：控件组占满余宽并可折行，首位一根 32pt 高的零宽撑杆把每行撑到
 * 输入框高（只有按钮的行也与标签同一条中线）。 */
export function WrapRow(props: { label: string; children: JSX.Element }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 8 }}>
      <View style={{ height: 32, flexShrink: 0, justifyContent: "center" }}>
        <LabelCell label={props.label} />
      </View>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 8 }}>
        <View style={{ width: 0, height: 32, marginLeft: -8 }} />
        {props.children}
      </View>
    </View>
  );
}

/** 加载中的输入框占位：与 `TextInput` 同款外观，文字「加载中...」。 */
export function LoadingInput(props: { small?: boolean; width?: number | null }) {
  const w = props.width;
  return (
    <View
      style={[
        {
          height: props.small ? 32 : 36,
          paddingHorizontal: w != null && w < 70 ? 4 : 12,
          borderRadius: RADIUS_MD,
          borderWidth: 1,
          borderColor: input(),
          backgroundColor: card(),
          alignItems: "flex-start",
          justifyContent: "center",
          overflow: "hidden",
        },
        w != null ? { width: w } : { flex: 1, minWidth: 0 },
      ]}
    >
      <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: faint() }}>{t("meta.loading")}</Text>
    </View>
  );
}

/** 预览行的纵向列表（红 / 淡）；空预览不占位。 */
export function PreviewList(props: { lines: PreviewLine[] }) {
  return (
    <View style={{ gap: 3, paddingBottom: props.lines.length === 0 ? 0 : 4 }}>
      {props.lines.map((l) => (
        <Text style={{ numberOfLines: 1, fontSize: 11, lineHeight: 14, color: l.bad ? destructive() : mutedFg() }}>
          {l.text}
        </Text>
      ))}
    </View>
  );
}

/** 带文字的复选框（点框触发，文字只是说明）。 */
export function CheckWithLabel(props: { label: string; checked: boolean; onChange: (v: boolean) => void; size?: number }) {
  const size = props.size ?? 12;
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
      <Checkbox checked={props.checked} label={props.label} onChange={props.onChange} />
      <Text style={{ fontSize: size, lineHeight: size, color: fg() }}>{props.label}</Text>
    </View>
  );
}

/** 工具栏的外框图标钮（悬停出提示）。 */
export function ToolButton(props: { glyph: IconName; label: string; disabled?: boolean; onPress: () => void }) {
  return (
    <ButtonShell
      variant="outline"
      size="icon-sm"
      accessibilityLabel={props.label}
      disabled={props.disabled}
      tip={props.label}
      onPress={() => props.onPress()}
    >
      <Icon name={props.glyph} size={14} color={mutedFg()} />
    </ButtonShell>
  );
}

/** 弹窗右上角的关闭钮：贴角放，24pt 小命中框。 */
export function CornerClose(props: { label: string; onPress: () => void }) {
  return (
    <View style={{ position: "absolute", top: 8, right: 8 }}>
      <IconButton name="close" size={12} label={props.label} tint={mutedFg()} onPress={props.onPress} />
    </View>
  );
}

/** 表单用的紧凑开关（30×18 轨道 + 12×12 滑块）+ 文字。 */
export function SwitchRow(props: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <BaseSwitch
        checked={props.checked}
        accessibilityLabel={props.label}
        onChange={(e) => props.onChange(e.checked)}
        trackClass="transition-colors duration-150 checked:bg-app-primary checked:border-app-primary"
        trackStyle={{
          width: 30,
          height: 18,
          padding: 2,
          borderRadius: 9999,
          backgroundColor: muted(),
          borderWidth: 1,
          borderColor: border(),
          ...(props.checked ? { backgroundColor: primary(), borderColor: primary() } : {}),
        }}
        thumbClass="shadow-sm transition-transform duration-150 checked:translate-x-[12px]"
        thumbStyle={[
          { width: 12, height: 12, borderRadius: 9999, backgroundColor: "#ffffff" },
        ]}
      />
      <Text style={{ fontSize: 13, lineHeight: 14, color: fg() }}>{props.label}</Text>
    </View>
  );
}

/** 卡片内的小徽章（来源、最佳、时长一致）。 */
export function Badge(props: { label: string; accent?: boolean }) {
  return (
    <View
      style={{
        paddingHorizontal: 5,
        paddingVertical: 1,
        borderRadius: 4,
        backgroundColor: props.accent ? alpha(primary(), 0.14) : muted(),
      }}
    >
      <Text style={{ fontSize: 10, lineHeight: 12, fontWeight: "500", color: props.accent ? primary() : mutedFg() }}>
        {props.label}
      </Text>
    </View>
  );
}
