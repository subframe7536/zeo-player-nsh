// 侧栏导航行：图标 + 文字，导航 / 设置 / 歌单共用外观。
import { split, Text, View, type ViewProps } from "nsh";
import { Icon, type IconName } from "../icons/Icon";
import { alpha, fg, primary, sidebarFg } from "../theme";

export interface NavRowProps extends Omit<ViewProps, "children" | "onPress"> {
  glyph: IconName;
  /** 文字，也是无障碍标签（导航是静态串，歌单是名字）。 */
  label: string;
  /** 是否是当前路由。 */
  selected: boolean;
  onPress: () => void;
}

/** 侧栏里的一行：图标 + 文字。不是按钮——只指示当前路由：无按下反馈，
 * 连点同项不跳变。 */
export function NavRow(props: NavRowProps) {
  const [own, rest] = split(props, ["glyph", "label", "selected", "onPress", "style", "hoverStyle"] as const);
  return (
    <View
      role="link"
      accessibilityLabel={own.label}
      {...rest}
      accessibilityState={{ selected: own.selected }}
      onPress={() => own.onPress()}
      style={[
        {
          width: "100%",
          height: 34,
          flexDirection: "row",
          alignItems: "center",
          // 图标列中心固定在 30 pt（10 外边距 + 10 行内边距 + 半个
          // 20 pt 图标格），与「曲库」小标题的左缘对齐。
          paddingLeft: 10,
          paddingRight: 10,
          gap: 10,
          borderRadius: 8,
          overflow: "hidden",
          cursor: "pointer",
          backgroundColor: own.selected ? alpha(primary(), 0.12) : "transparent",
        },
        own.style,
      ]}
      hoverStyle={[{ backgroundColor: alpha(primary(), 0.08) }, own.hoverStyle]}
    >
      <View style={{ width: 20, height: 20, flexShrink: 0, alignItems: "center", justifyContent: "center" }}>
        <Icon name={own.glyph} size={17} color={own.selected ? primary() : sidebarFg()} />
      </View>
      <View style={{ flex: 1, minWidth: 0 }}>
        <Text
          style={{
            numberOfLines: 1,
            fontSize: 14,
            lineHeight: 14,
            fontWeight: "500",
            color: own.selected ? fg() : sidebarFg(),
          }}
        >
          {own.label}
        </Text>
      </View>
    </View>
  );
}
