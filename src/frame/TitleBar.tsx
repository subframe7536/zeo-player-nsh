// 标题栏：透明，浮在侧栏与内容区顶部，图标与名称相对整个窗口居中；两侧留出同样
// 宽的边距（取 macOS 交通灯与 Windows 窗口按钮里较宽的一侧），窄窗口时也不会压到
// 它们。其余区域拖动窗口。
import { Image, Text, View } from "nsh";
import { titleBar } from "nsh/desktop";
import { Shell } from "zeo-native";
import { controlsRight, fg, topInset } from "../ui/theme";

const LOGO = Shell.logoUri(18);

export function TitleBar() {
  const inset = () => Math.max(titleBar().left, controlsRight()) + 12;
  return (
    <View
      desktop={{ windowDrag: true }}
      style={{
        position: "absolute",
        top: 0,
        left: 0,
        right: 0,
        height: topInset(),
        flexDirection: "row",
        alignItems: "center",
        justifyContent: "center",
        paddingHorizontal: inset(),
      }}
    >
      <View style={{ flexDirection: "row", flexShrink: 0, alignItems: "center", gap: 8 }}>
        <Image src={LOGO} style={{ width: 18, height: 18, pointerEvents: "none" }} />
        <Text style={{ flexShrink: 0, fontSize: 14, lineHeight: 14, fontWeight: "600", color: fg() }}>Zeo Player</Text>
      </View>
    </View>
  );
}
