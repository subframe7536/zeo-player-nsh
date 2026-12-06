// 页面脚手架：页头（可选返回、大标题、副标题、右侧操作）与空状态。
import { split, Text, View, type JSX, type ViewProps } from "nsh";
import { t } from "nsh/i18n";
import { ButtonShell } from "./Button";
import { Icon, type IconName } from "../icons/Icon";
import { BAR_SPACE, fg, muted, mutedFg, PAGE_HEADER_PB, PAGE_TITLE, PAGE_X } from "../theme";

export interface PageHeaderProps extends Omit<ViewProps, "children"> {
  title: string;
  subtitle: string;
  /** 返回（不给则没有返回按钮）。 */
  onBack?: (() => void) | null;
  /** 右侧操作。 */
  actions?: JSX.Element;
}

/** 页头：可选返回、大标题、副标题、右侧操作；整条可拖动窗口。 */
export function PageHeader(props: PageHeaderProps) {
  const [own, rest] = split(props, ["title", "subtitle", "onBack", "actions", "style", "desktop"] as const);
  // 不留顶部内边距、标题 leading-none：标题顶边与侧栏搜索框顶边对齐。
  return (
    <View
      {...rest}
      desktop={{ windowDrag: true, ...own.desktop }}
      style={[
        {
          flexDirection: "row",
          alignItems: "flex-end",
          gap: 16,
          paddingHorizontal: PAGE_X,
          paddingBottom: PAGE_HEADER_PB,
        },
        own.style,
      ]}
    >
      <View style={{ flex: 1, minWidth: 0, gap: 8 }}>
        {own.onBack ? <BackButton onBack={own.onBack} /> : null}
        <Text
          style={{ numberOfLines: 1, fontSize: PAGE_TITLE, lineHeight: PAGE_TITLE, fontWeight: "700", color: fg() }}
        >
          {own.title}
        </Text>
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: mutedFg() }}>{own.subtitle}</Text>
      </View>
      {own.actions != null ? (
        <View desktop={{ windowDrag: false }} style={{ flexDirection: "row", gap: 8 }}>
          {own.actions}
        </View>
      ) : null}
    </View>
  );
}

/** shadcn ghost / sm，左侧留给图标的内边距收窄，文字与标题左对齐。 */
function BackButton(props: { onBack: () => void }) {
  return (
    <View desktop={{ windowDrag: false }} style={{ alignSelf: "flex-start", marginLeft: -8 }}>
      <ButtonShell
        variant="ghost"
        size="sm"
        style={{ paddingLeft: 6, gap: 2 }}
        accessibilityLabel={t("common.back")}
        onPress={() => props.onBack()}
      >
        <Icon name="chevronLeft" size={16} color={mutedFg()} />
        <Text style={{ fontSize: 13, lineHeight: 13, fontWeight: "500", color: mutedFg() }}>{t("common.back")}</Text>
      </ButtonShell>
    </View>
  );
}

export interface EmptyStateProps extends ViewProps {
  icon: IconName;
  title: string;
  body: string;
}

/** 空状态（居中图标 + 标题 + 说明）。 */
export function EmptyState(props: EmptyStateProps) {
  const [own, rest] = split(props, ["icon", "title", "body", "style", "children"] as const);
  return (
    <View
      {...rest}
      style={[
        {
          flex: 1,
          alignItems: "center",
          justifyContent: "center",
          gap: 8,
          padding: 32,
          paddingBottom: BAR_SPACE,
        },
        own.style,
      ]}
    >
      <View
        style={{
          width: 64,
          height: 64,
          borderRadius: 18,
          backgroundColor: muted(),
          alignItems: "center",
          justifyContent: "center",
          marginBottom: 8,
        }}
      >
        <Icon name={own.icon} size={28} color={mutedFg()} />
      </View>
      <Text style={{ fontSize: 16, lineHeight: 16, fontWeight: "600", color: fg() }}>{own.title}</Text>
      <Text style={{ fontSize: 13, color: mutedFg(), textAlign: "center", maxWidth: 360 }}>{own.body}</Text>
      {own.children}
    </View>
  );
}
