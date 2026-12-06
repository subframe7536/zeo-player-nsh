// 封面：图片或占位（图标 / 首字 + 柔和底色）。
import { computed, Image, platform, split, Text, View, type JSX, type ViewProps, type ViewStyle } from "nsh";
import { Icon } from "../icons/Icon";
import { faint, muted, mutedFg } from "../theme";

export interface CoverProps extends Omit<ViewProps, "children"> {
  /** 封面图地址（父级查好传入：`cover_for` 等；`null` 为无图，显示占位）。 */
  src: string | null | undefined;
  /** 边长；不给（`null`）时铺满宽度、正方形。 */
  size?: number | null;
  /** 圆角。 */
  radius: number;
}

/** 封面：图片或占位（音符 + 柔和底色）。`size` 为空时铺满宽度、正方形。 */
export function Cover(props: CoverProps) {
  const [own, rest] = split(props, ["src", "size", "radius", "style"] as const);
  return (
    <CoverFrame {...rest} src={own.src} size={own.size} radius={own.radius} style={own.style}>
      {(g) => <Icon name="note" size={g} color={faint()} />}
    </CoverFrame>
  );
}

export interface CoverInitialProps extends CoverProps {
  /** 占位的首字（`initialLetter(title, path)`）。 */
  letter: string;
}

/** 封面：图片或首字占位（`letter` 给标题 / 文件名的首字符）。
 * `size` 为空时铺满宽度、正方形。 */
export function CoverInitial(props: CoverInitialProps) {
  const [own, rest] = split(props, ["src", "size", "radius", "style", "letter"] as const);
  return (
    <CoverFrame {...rest} src={own.src} size={own.size} radius={own.radius} style={own.style}>
      {(g) => (
        <Text style={{ fontSize: g, lineHeight: g, fontWeight: "600", color: mutedFg() }}>{own.letter}</Text>
      )}
    </CoverFrame>
  );
}

/** 首字占位取哪个字符：标题首字符；标题为空退回文件名（去扩展名末段）首字符。 */
export function initialLetter(title: string, path: string): string {
  const first = (s: string) => {
    for (const ch of s) return ch;
    return "";
  };
  return first(title) || first(fileStem(path) ?? "");
}

/** 同 Rust `Path::file_stem`：末段文件名去掉最后一个扩展名（`.bashrc` 这类
 * 只有前导点的整段保留）；Windows 上 `\` 也是分隔符。 */
function fileStem(path: string): string | null {
  const parts = path.split(platform.os === "windows" ? /[\\/]/ : "/").filter((p) => p !== "" && p !== ".");
  const name = parts[parts.length - 1];
  if (name == null || name === "..") return null;
  const dot = name.lastIndexOf(".");
  if (dot <= 0) return name;
  return name.slice(0, dot);
}

interface FrameProps extends Omit<ViewProps, "children"> {
  src: string | null | undefined;
  size?: number | null;
  radius: number;
  /** 占位：按字形 / 图标边长画。 */
  children: (glyph: number) => JSX.Element;
}

function CoverFrame(props: FrameProps) {
  const [own, rest] = split(props, ["src", "size", "radius", "style", "children"] as const);
  const box = (): ViewStyle =>
    own.size != null ? { width: own.size, height: own.size } : { width: "100%", aspectRatio: 1 };
  const glyph = () => (own.size != null ? Math.min(96, Math.max(14, own.size * 0.38)) : 40);
  // 收敛 src 为单一派生值，避免条件 / 拖尾 / 图片三处重复读。
  const resolved = computed(() => own.src ?? null);
  return (
    <View
      testID="cover"
      {...rest}
      style={[
        {
          borderRadius: own.radius,
          overflow: "hidden",
          backgroundColor: muted(),
          alignItems: "center",
          justifyContent: "center",
        },
        box(),
        own.style,
      ]}
    >
      {own.children(glyph())}
      <If when={resolved() != null}>
        <CoverImage src={resolved} />
      </If>
    </View>
  );
}

/** 盖在占位上的图片：换图时以上一张作 placeholder，新图加载完前不闪回占位。 */
function CoverImage(props: { src: () => string | null }) {
  let last: string | null = null;
  const trail = computed(() => {
    const now = props.src() ?? "";
    const prev = last;
    last = now;
    return prev != null && prev !== "" ? prev : now;
  });
  return (
    <Image
      src={props.src() ?? ""}
      placeholder={trail()}
      testID="cover-img"
      style={{ position: "absolute", top: 0, right: 0, bottom: 0, left: 0, objectFit: "cover" }}
    />
  );
}
