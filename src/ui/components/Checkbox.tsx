// 复选框：nsh/base 的 `Checkbox`（checked / unchecked / indeterminate
// 三态、键盘激活与无障碍）加上 shadcn Checkbox 的外观：16 pt 方框
// （`rounded-[4px] border shadow-xs`），选中 / 半选时主色底 + 勾 / 减号
// 图标（10 pt，主色前景），指示器外 6 pt 点击余量。
import { split, View } from "nsh";
import { Checkbox as BaseCheckbox, type CheckboxProps as BaseCheckboxProps } from "nsh/base";
import { Icon } from "../icons/Icon";
import { border, primary, primaryFg } from "../theme";

export interface CheckboxProps extends Omit<BaseCheckboxProps, "checked" | "indeterminate" | "onChange" | "indicator"> {
  /** 是否选中（读自调用方状态）。 */
  checked: boolean;
  /** 是否半选（优先于 `checked` 显示）。 */
  indeterminate?: boolean;
  /** 无障碍标签。 */
  label: string;
  /** 按下请求的目标值（半选 / 未选 → `true`，已选 → `false`）。 */
  onChange: (next: boolean) => void;
}

/** 三态复选框：`checked` 与 `indeterminate` 都读自调用方状态（半选优先
 * 显示），`label` 是无障碍标签，`onChange` 收到按下请求的目标值
 * （半选 / 未选 → `true`，已选 → `false`）。 */
export function Checkbox(props: CheckboxProps) {
  const [own, rest] = split(props, [
    "checked",
    "indeterminate",
    "label",
    "onChange",
    "style",
    "indicatorClass",
    "indicatorStyle",
  ] as const);
  return (
    <BaseCheckbox
      accessibilityLabel={own.label}
      hitSlop={6}
      {...rest}
      checked={own.checked}
      indeterminate={own.indeterminate ?? false}
      style={[{ alignItems: "center", justifyContent: "center" }, own.style]}
      // 选中 / 半选的主色底与描边走指示器的 `checked:` / `indeterminate:`
      // 状态（同 Rust 的 `.checked(..)` / `.indeterminate(..)`，禁用时不套）。
      // 选中 / 半选的主色底与描边按状态直接给（同 Rust 的 `.checked(..)` /
      // `.indeterminate(..)`，禁用时不套）：指示器的 `checked:` 类变体在 TS
      // 里不随受控状态切换。
      indicatorClass={["shadow-xs transition-colors duration-150", own.indicatorClass ?? ""].join(" ")}
      indicatorStyle={[
        {
          width: 16,
          height: 16,
          borderRadius: 4,
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: "transparent",
          alignItems: "center",
          justifyContent: "center",
        },
        (own.checked || own.indeterminate) && !props.disabled
          ? { backgroundColor: primary(), borderColor: primary() }
          : null,
        own.indicatorStyle,
      ]}
      indicator={
        own.indeterminate ? (
          <Icon name="minus" size={10} color={primaryFg()} />
        ) : own.checked ? (
          <Icon name="check" size={10} color={primaryFg()} />
        ) : (
          <View />
        )
      }
      onChange={(e) => own.onChange(e.checked)}
    />
  );
}
