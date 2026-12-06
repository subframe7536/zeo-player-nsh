// 表单与弹窗的 shadcn/ui 外观：Select 触发器、Dialog 内容、Tabs
// 分段。行为来自 nsh/base 的 `Select` / `Tabs` / `Tab` / `Dialog`；尺寸、
// 间距、圆角同 shadcn，颜色取自主题（浅色 / 深色）。
// 文本输入在 `./TextInput`（`TextInput` / `TextArea`）。
import { colorScheme, keymap, split, Text, token, View, windowSize, type JSX, type TextStyle, type ViewProps } from "nsh";
import {
  Dialog,
  Select as BaseSelect,
  Switch as BaseSwitch,
  Tab,
  Tabs,
  type SelectEntry,
  type SelectItem,
  type SelectProps as BaseSelectProps,
  type SwitchProps as BaseSwitchProps,
  type TabProps,
  type TabsProps,
} from "nsh/base";
import { RADIUS_MD } from "./Button";
import { Icon, type IconName } from "../icons/Icon";
import { bg, blackA, border, faint, fg, hover, muted, mutedFg, primary } from "../theme";

/** shadcn 的 `rounded-lg`。 */
export const RADIUS_LG = 10;

const cx = (...parts: (string | null | undefined | false)[]) => parts.filter(Boolean).join(" ");

// --- Switch -----------------------------------------------------------------

export interface SwitchProps extends Omit<BaseSwitchProps, "checked" | "onChange"> {
  /** 是否开启。 */
  checked: boolean;
  /** 无障碍标签。 */
  label: string;
  /** 按下请求的目标值。 */
  onChange: (next: boolean) => void;
}

/** shadcn Switch：`w-[42px] h-[24px]` 轨道（`rounded-full bg-muted border border-border`，
 * 开启时 `bg-primary border-primary`），`size-[18px]` 白色滑块（`rounded-full shadow-sm`，
 * 开启时向右平移 18 pt）。 */
export function Switch(props: SwitchProps) {
  const [own, rest] = split(props, [
    "checked",
    "label",
    "onChange",
    "trackClass",
    "trackStyle",
    "thumbClass",
    "thumbStyle",
  ] as const);
  return (
    <BaseSwitch
      accessibilityLabel={own.label}
      {...rest}
      checked={own.checked}
      onChange={(e) => own.onChange(e.checked)}
      // 开启态走轨道 / 滑块的 `checked:` 状态（同 Rust 的 `.checked(..)`）。
      trackClass={cx("transition-colors duration-150 checked:bg-app-primary checked:border-app-primary", own.trackClass)}
      trackStyle={[
        {
          width: 42,
          height: 24,
          padding: 2,
          borderRadius: 9999,
          backgroundColor: muted(),
          borderWidth: 1,
          borderColor: border(),
        },
        // 开启态的主色底直接按 `checked` 给：轨道的 `checked:` 类变体在 TS 里不随受控状态切换。
        own.checked ? { backgroundColor: primary(), borderColor: primary() } : null,
        own.trackStyle,
      ]}
      thumbClass={cx("shadow-sm transition-transform duration-150 checked:translate-x-[18px]", own.thumbClass)}
      thumbStyle={[
        { width: 18, height: 18, borderRadius: 9999, backgroundColor: "#ffffffff" },
        own.thumbStyle,
      ]}
    />
  );
}

// --- Select 触发器 -----------------------------------------------------------

/** 触发器外壳的盒体（`h-8 rounded-md border border-input px-3
 * shadow-xs`，悬停 `bg-hover`，角色与无障碍标签）；宽 / 伸缩由
 * 调用方按所在容器决定：`width` 大于 0 时定宽，否则只保最小宽 80——
 * select 的根是列容器，横向已被拉伸铺满，行方向的伸缩由 `Select` 自身
 * 加（列里 `flex: 1` 长在纵轴，会把触发器高度压没）。 */
function SelectShell(props: { label: string; width: number; children?: JSX.Element }) {
  return (
    <View
      class="shadow-xs"
      role="button"
      accessibilityLabel={props.label}
      style={[
        {
          height: 32,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: 8,
          paddingHorizontal: 12,
          borderRadius: RADIUS_MD,
          borderWidth: 1,
          borderColor: token("input"),
          backgroundColor: token("card"),
        },
        props.width > 0 ? { width: props.width } : { minWidth: 80 },
      ]}
      hoverStyle={{ backgroundColor: hover() }}
    >
      {props.children}
    </View>
  );
}

export interface SelectTriggerProps {
  /** 当前值的文字（空串时显示 `placeholder`）。 */
  current: string;
  /** 当前值的前置图标（可无，随 `current` 变化）。 */
  glyph?: IconName | null;
  /** 无障碍标签。 */
  label: string;
  /** 宽度；不大于 0 时随父容器伸缩（最小 80）。 */
  width: number;
  /** 值为空时显示的浅色占位。 */
  placeholder?: string;
}

/** shadcn SelectTrigger（`size="sm"`）：`h-8 rounded-md border border-input
 * px-3 text-sm shadow-xs`，右侧 16 pt chevron 半透明。`width` 不大于 0
 * 时随父容器伸缩（最小 80）；值为空时显示浅色的 `placeholder`。
 * `glyph` 是当前值的前置图标（可无，随 `current` 变化）。 */
export function SelectTrigger(props: SelectTriggerProps) {
  return (
    <SelectShell label={props.label} width={props.width}>
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 8 }}>
        {props.glyph ? <Icon name={props.glyph} size={14} color={fg()} /> : null}
        <Text
          style={{
            flex: 1,
            minWidth: 0,
            numberOfLines: 1,
            fontSize: 14,
            lineHeight: 14,
            color: props.current === "" ? faint() : fg(),
          }}
        >
          {props.current === "" ? (props.placeholder ?? "") : props.current}
        </Text>
      </View>
      <TriggerChevron />
    </SelectShell>
  );
}

/** SelectTrigger 右侧的 chevron（16 pt，半透明）。 */
export function TriggerChevron() {
  return (
    <View style={{ opacity: 0.5 }}>
      <Icon name="chevronDown" size={16} color={mutedFg()} />
    </View>
  );
}

// --- Dialog -----------------------------------------------------------------

export interface DialogContentProps extends ViewProps {
  /** 宽（shadcn 默认 `sm:max-w-lg` 即 512）。 */
  width: number;
}

/** shadcn DialogContent：`rounded-lg border bg-background p-6 gap-4
 * shadow-lg`，宽 `width`（shadcn 默认 `sm:max-w-lg` 即 512）。点在内容上
 * 不会穿到背后的遮罩。 */
export function DialogContent(props: DialogContentProps) {
  const [own, rest] = split(props, ["width", "class", "style", "children"] as const);
  return (
    <View
      onPress={() => {}}
      {...rest}
      class={cx("transition-colors duration-300 shadow-lg", own.class)}
      style={[
        {
          width: own.width,
          maxWidth: Math.max(windowSize().width - 32, 240),
          maxHeight: Math.max(windowSize().height - 80, 240),
          padding: 24,
          gap: 16,
          borderRadius: RADIUS_LG,
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: bg(),
        },
        own.style,
      ]}
    >
      {own.children}
    </View>
  );
}

export interface DialogHeaderProps {
  title: string;
  description?: string | null;
}

/** shadcn DialogHeader：标题 `text-lg font-semibold leading-none`，说明
 * `text-sm text-muted-foreground`，间距 8。 */
export function DialogHeader(props: DialogHeaderProps) {
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ fontSize: 18, lineHeight: 18, fontWeight: "600", color: fg() }}>{props.title}</Text>
      {props.description != null ? (
        <Text style={{ fontSize: 14, color: mutedFg() }}>{props.description}</Text>
      ) : null}
    </View>
  );
}

/** shadcn DialogFooter：靠右横排，间距 8。 */
export function DialogFooter(props: ViewProps) {
  const [own, rest] = split(props, ["style", "children"] as const);
  return (
    <View {...rest} style={[{ flexDirection: "row", justifyContent: "flex-end", gap: 8 }, own.style]}>
      {own.children}
    </View>
  );
}

const BACKDROP = {
  position: "absolute",
  top: 0,
  right: 0,
  bottom: 0,
  left: 0,
  alignItems: "center",
  justifyContent: "center",
} as const;

export interface ModalProps {
  /** 关闭（Esc、点遮罩）。 */
  onClose: () => void;
  /** 内容（通常是 `DialogContent`）。 */
  children?: JSX.Element;
}

/** 弹窗（nsh/base `Dialog`，浮在一切之上；Esc 关闭）：半透明遮罩
 * （shadcn `bg-black/50`），点遮罩关闭，内容居中。 */
export function Modal(props: ModalProps) {
  // data_table 等拿键盘的组件已先绑了自己的 Esc（清内置选中 → 放键盘
  // 两层），弹层的 `onCancel` 要等它们让完才轮得到。给弹层挂一条
  // `overFocused` 的 passThrough 绑定（#2755）：它排在组件键位之
  // 后查找、先命中，组件便不再消费 Esc；passThrough 把键放回默认路
  // 径到 `onCancel`——Esc 一次即关（见 upstream.md「组件键位层盖过
  // 弹层取消」）。handler 空转：关闭仍由 `onCancel` 负责，录键等下
  // 层消费者也照常拿到这键。绑定随组件卸载移除。
  keymap.bind("escape", () => {}, { passThrough: true, overFocused: true });
  return (
    <Dialog animation="fade" style={{ flex: 1 }} onCancel={() => props.onClose()}>
      <View style={[BACKDROP, { backgroundColor: blackA(0.5) }]} onPress={() => props.onClose()}>
        {props.children}
      </View>
    </Dialog>
  );
}

/** 警报弹窗（`role: alertdialog` 的 `Dialog`）：外观与 `Modal` 相同，但
 * Esc 与点遮罩都关不掉——警报要求用户当场做出选择，没有「顺手点掉」
 * 的出口；关闭只能由内容里的按钮改写它的挂载条件。 */
export function AlertDialog(props: { children?: JSX.Element }) {
  return (
    <Dialog animation="fade" role="alertdialog" closeOnEscape={false} closeOnBackdropPress={false} style={{ flex: 1 }}>
      <View style={[BACKDROP, { backgroundColor: blackA(0.5) }]} onPress={() => {}}>
        {props.children}
      </View>
    </Dialog>
  );
}

// --- Tabs -------------------------------------------------------------------

/** shadcn TabsList：`h-9 rounded-lg bg-muted p-[3px]`。选中的凸起片
 * （底色、边框、`shadow-sm`）画在列表的 indicator 上：它在各 tab 底下、
 * 贴到选中项并原生弹簧跟过去，上下收进列表的 3pt 内边距。浅色用 `card`
 * （白片落在 muted 列表上，且不随封面染色——染过色的 background 与
 * muted 几乎同亮会分不出选中；深色里 card 比列表暗，改用亮一档的
 * `input` 表面）。 */
export function TabList(props: TabsProps) {
  const [own, rest] = split(props, ["style", "indicatorClass", "indicatorStyle"] as const);
  return (
    <Tabs
      {...rest}
      style={[{ flexDirection: "row", height: 36, padding: 3, borderRadius: RADIUS_LG, backgroundColor: muted() }, own.style]}
      indicatorClass={cx("shadow-sm", own.indicatorClass)}
      indicatorStyle={[
        {
          top: 3,
          bottom: 3,
          borderRadius: RADIUS_MD,
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: colorScheme() === "dark" ? token("input") : token("card"),
        },
        own.indicatorStyle,
      ]}
    />
  );
}

export interface TabTriggerProps extends Omit<TabProps, "selected" | "onPress" | "children"> {
  /** 是否选中。 */
  on: boolean;
  /** 前置图标（可无）；与文字颜色一样。 */
  glyph?: IconName | null;
  /** 文字，也是无障碍标签。 */
  label: string;
  /** 按下（含方向键移焦点到它）。 */
  press: () => void;
}

/** shadcn TabsTrigger：`rounded-md px-2 py-1 text-sm font-medium`。选中态
 * 的凸起底 / 边框 / 阴影由 `TabList` 的 indicator 画，tab 自己只管
 * 内容与文字色（选中变深）。`glyph` 为前置图标（可无）；图标与文字
 * 颜色一样。 */
export function TabTrigger(props: TabTriggerProps) {
  const [own, rest] = split(props, ["on", "glyph", "label", "press", "class", "style"] as const);
  return (
    <Tab
      accessibilityLabel={own.label}
      {...rest}
      selected={own.on}
      onPress={() => own.press()}
      class={cx("transition-colors duration-150", own.class)}
      style={[
        {
          height: "100%",
          paddingHorizontal: 8,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "center",
          gap: 6,
          borderRadius: RADIUS_MD,
        },
        own.style,
      ]}
    >
      {own.glyph ? <Icon name={own.glyph} size={14} color={own.on ? fg() : mutedFg()} /> : null}
      <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: "500", color: own.on ? fg() : mutedFg() }}>
        {own.label}
      </Text>
    </Tab>
  );
}

// --- Select -----------------------------------------------------------------

/** 下拉项的描述：文字、回调，可选分组小标题与前置图标。 */
export interface SelectOption {
  /** 分组小标题（相邻同标题的项归一组）。 */
  heading?: string | null;
  /** 前置图标。 */
  glyph?: IconName | null;
  /** 文字（也用来与 `current` 比对选中项）。 */
  label: string;
  /** 选中它。 */
  pick: () => void;
}

export interface SelectWithTriggerProps
  extends Omit<BaseSelectProps, "items" | "value" | "onChange" | "trigger" | "accessibilityLabel"> {
  /** 当前值（与选项 `label` 比对）。 */
  current: string;
  /** 无障碍标签。 */
  label: string;
  options: SelectOption[];
  /** 宽度；不大于 0 时随父容器伸缩（`flex: 1`，弹层最小 120）。 */
  width: number;
  /** 自定义触发器；不给时回落默认 `SelectTrigger`。注意：自定义触发器的
   * 宽由调用方给（Rust 会对它补 `.w(width)`）。 */
  trigger?: JSX.Element;
}

const ITEM_STYLE: TextStyle = {
  paddingHorizontal: 8,
  paddingVertical: 5,
  borderRadius: 5,
  fontSize: 13,
  lineHeight: 13,
};

/** 支持自定义触发器的下拉选择：触发器自定义（不给时回落默认 `SelectTrigger`）；
 * 弹层外观、间距、键盘焦点由全局统一收敛。 */
export function SelectWithTrigger(props: SelectWithTriggerProps) {
  const [own, rest] = split(props, [
    "current",
    "label",
    "options",
    "width",
    "trigger",
    "style",
    "popupClass",
    "popupStyle",
    "itemClass",
    "itemStyle",
    "groupStyle",
  ] as const);
  const items = (): SelectItem[] =>
    own.options.map((o, i) => ({ value: String(i), title: o.label, group: o.heading ?? null }));
  const value = (): string | null => {
    const i = own.options.findIndex((o) => o.label === own.current);
    return i >= 0 ? String(i) : null;
  };
  const hasGlyph = () => own.options.some((o) => o.glyph != null);
  const renderItem = (e: SelectEntry) => {
    const glyph = own.options[e.index]?.glyph;
    const label = own.options[e.index]?.label ?? "";
    return (
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        {glyph ? <Icon name={glyph} size={14} color={mutedFg()} /> : null}
        <Text style={{ flex: 1, numberOfLines: 1, fontSize: 13, lineHeight: 13, color: fg() }}>{label}</Text>
      </View>
    );
  };
  // 分组小标题是文字：类型上 `groupStyle` 只收 ViewStyle，文字键经 TextStyle 变量传入。
  const groupStyle = (): TextStyle => ({
    fontSize: 11,
    lineHeight: 11,
    fontWeight: "600",
    color: faint(),
    paddingHorizontal: 8,
    paddingTop: 6,
    paddingBottom: 2,
  });
  return (
    <BaseSelect
      {...rest}
      items={items()}
      value={value()}
      accessibilityLabel={own.label}
      placement="bottom"
      align="start"
      offset={4}
      margin={8}
      onChange={(e) => {
        if (e.value == null) return;
        const i = Number.parseInt(e.value, 10);
        own.options[i]?.pick();
      }}
      popupClass={cx("shadow-lg", own.popupClass)}
      popupStyle={[
        own.width > 0 ? null : { minWidth: 120 },
        {
          padding: 4,
          borderRadius: 8,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: token("popover"),
        },
        own.popupStyle,
      ]}
      itemClass={cx("focus:bg-hover", own.itemClass)}
      itemStyle={[ITEM_STYLE, { color: fg() }, own.itemStyle]}
      groupStyle={[groupStyle(), own.groupStyle]}
      renderItem={hasGlyph() ? renderItem : undefined}
      trigger={own.trigger ?? <SelectTrigger current={own.current} label={own.label} width={own.width} placeholder="" />}
      style={[own.width > 0 ? null : { flex: 1, minWidth: 0 }, own.style]}
    />
  );
}

export type SelectProps = Omit<SelectWithTriggerProps, "trigger">;

/** 下拉选择：nsh/base `Select`（键盘导航、typeahead、无障碍、虚拟化列表），
 * 触发器与弹层仍是 shadcn 外观；`options` 可带分组小标题与图标。 */
export function Select(props: SelectProps) {
  return <SelectWithTrigger {...props} />;
}
