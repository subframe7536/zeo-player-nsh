// 单选：nsh/base 的 `RadioGroup` / `Radio`（键盘激活、单选角色与选中
// 状态）加上 shadcn/ui RadioGroup 的外观：16 pt 圆形指示器（`border-input
// shadow-xs`，选中时主色描边 + 8 pt 主色圆点）、与标签间距 12 pt、标签
// `text-sm font-medium`。选项卡片版本同 shadcn 的 choice card（`rounded-lg
// border p-3`，选中时 `border-primary bg-primary/5`）。
import { split, Text, token, View } from "nsh";
import {
  Radio as BaseRadio,
  RadioGroup,
  type RadioGroupProps,
  type RadioProps as BaseRadioProps,
} from "nsh/base";
import { alpha, fg, hover, mutedFg, primary } from "../theme";

/** shadcn 的 `rounded-lg`（`--radius` 0.625rem）。 */
const RADIUS_LG = 10;

/** 选项组（横排、可换行）。 */
export function RadioGroupRow(props: RadioGroupProps) {
  const [own, rest] = split(props, ["style"] as const);
  return (
    <RadioGroup
      {...rest}
      style={[{ flexDirection: "row", flexWrap: "wrap", columnGap: 24, rowGap: 12 }, own.style]}
    />
  );
}

/** 选项组（卡片横排，可换行）。 */
export function RadioGroupCards(props: RadioGroupProps) {
  const [own, rest] = split(props, ["style", "children"] as const);
  return (
    <RadioGroup {...rest} style={[{ flexDirection: "row", flexWrap: "wrap", gap: 12 }, own.style]}>
      {own.children}
    </RadioGroup>
  );
}

/** 圆形指示器。 */
function Indicator(props: { on: boolean }) {
  return (
    <View
      class="shadow-xs transition-colors duration-150"
      style={{
        width: 16,
        height: 16,
        flexShrink: 0,
        borderRadius: 9999,
        borderWidth: 1,
        borderColor: props.on ? primary() : token("input"),
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <View
        class="transition-colors duration-300"
        style={{ width: 8, height: 8, borderRadius: 9999, backgroundColor: primary(), opacity: props.on ? 1 : 0 }}
      />
    </View>
  );
}

export interface RadioItemProps extends Omit<BaseRadioProps, "checked" | "onChange" | "children"> {
  /** 是否选中。 */
  on: boolean;
  /** 标签，也是无障碍标签。 */
  label: string;
  /** 选中它（按下未选中的项或方向键移到它）。 */
  pick: () => void;
}

const BASE_KEYS = ["on", "label", "pick", "class", "style", "disabledStyle"] as const;

/** 一个选项：指示器 + 标签。 */
export function RadioItem(props: RadioItemProps) {
  const [own, rest] = split(props, BASE_KEYS);
  return (
    <BaseRadio
      accessibilityLabel={own.label}
      {...rest}
      checked={own.on}
      onChange={() => own.pick()}
      class={["focus-visible:ring-3 focus-visible:ring-ring/50", own.class ?? ""].join(" ")}
      disabledStyle={[{ opacity: 0.5 }, own.disabledStyle]}
      style={[{ flexDirection: "row", alignItems: "center", gap: 12, borderRadius: 4 }, own.style]}
    >
      <Indicator on={own.on} />
      <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: "500", color: fg() }}>{own.label}</Text>
    </BaseRadio>
  );
}

export interface RadioCardProps extends RadioItemProps {
  /** 说明（空串不显示）。 */
  hint: string;
}

/** 选项卡片：指示器在左上，右侧标题 + 说明。 */
export function RadioCard(props: RadioCardProps) {
  const [own, rest] = split(props, [...BASE_KEYS, "hint", "checkedStyle", "hoverStyle"] as const);
  return (
    <BaseRadio
      accessibilityLabel={own.label}
      {...rest}
      checked={own.on}
      onChange={() => own.pick()}
      class={["focus-visible:ring-3 focus-visible:ring-ring/50 transition-colors duration-150", own.class ?? ""].join(
        " ",
      )}
      disabledStyle={[{ opacity: 0.5 }, own.disabledStyle]}
      style={[
        {
          flex: 1,
          minWidth: 160,
          flexDirection: "row",
          alignItems: "flex-start",
          gap: 12,
          padding: 12,
          borderRadius: RADIUS_LG,
          borderWidth: 1,
          borderColor: token("border"),
          backgroundColor: "transparent",
        },
        own.style,
      ]}
      checkedStyle={[{ borderColor: primary(), backgroundColor: alpha(primary(), 0.05) }, own.checkedStyle]}
      hoverStyle={[{ backgroundColor: hover() }, own.hoverStyle]}
    >
      <Indicator on={own.on} />
      <View style={{ flex: 1, gap: 6 }}>
        <Text style={{ fontSize: 14, lineHeight: 16, fontWeight: "500", color: fg() }}>{own.label}</Text>
        {own.hint !== "" ? <Text style={{ fontSize: 14, color: mutedFg() }}>{own.hint}</Text> : null}
      </View>
    </BaseRadio>
  );
}
