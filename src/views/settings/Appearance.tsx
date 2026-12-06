// 设置 →「外观」各节（原 ui-view-settings 的 appearance.rs）：外观、主题色（欢迎指南
// 也复用）、字体。
import { setColorScheme, signal, Text, untracked, View } from "nsh";
import { ColorArea, ColorField, ColorPicker, ColorSlider, Combobox, Popover } from "nsh/base";
import { Shell } from "zeo-native";
import { RADIUS_MD } from "../../ui/components/Button";
import { SelectWithTrigger, SelectTrigger, TriggerChevron } from "../../ui/components/Form";
import { RadioCard, RadioGroupCards } from "../../ui/components/Radio";
import { Icon, type IconName } from "../../ui/icons/Icon";
import { alpha, border, card, fg, input, mutedFg, popover, primary } from "../../ui/theme";
import { customAccent, fontClass } from "../../ui/theme";
import { accent, config, setConfig } from "../../store";
import { SettingSection } from "./widgets";

const APPEARANCES: [string, IconName, string][] = [
  ["system", "monitor", "系统"],
  ["light", "sun", "浅色"],
  ["dark", "moon", "深色"],
];

/** 换外观：立即换色板并保存。 */
function setAppearance(mode: string): void {
  setColorScheme(mode as "system" | "light" | "dark");
  setConfig("appearance", mode);
}

/** 外观：跟随系统 / 固定浅色 / 固定深色。 */
export function AppearanceSection() {
  const cur = () => APPEARANCES.find(([m]) => m === config().appearance) ?? APPEARANCES[0];
  return (
    <SettingSection
      title="外观"
      body="跟随系统的浅色 / 深色外观，或为界面固定一种。"
      action={
        <SelectWithTrigger
          current={cur()[2]}
          label="外观"
          width={110}
          options={APPEARANCES.map(([mode, glyph, label]) => ({ label, glyph, pick: () => setAppearance(mode) }))}
          trigger={<SelectTrigger current={cur()[2]} glyph={cur()[1]} label="外观" width={110} placeholder="" />}
        />
      }
    />
  );
}

const hex = (rgb: number) => `#${rgb.toString(16).padStart(6, "0")}`;
const parseHex = (s: string) => Number.parseInt(s.replace(/^#/, "").slice(0, 6), 16);
/** 配置里的主题色（预设名或 `#rrggbb`）→ RGB；黑白 / 封面为 `null`。 */
const NAMED: Record<string, number> = { red: 0xe5263f, orange: 0xea580c, green: 0x16a34a, blue: 0x2563eb, purple: 0x9333ea };
const rgbOf = (v: string): number | null => (v in NAMED ? NAMED[v] : v.startsWith("#") ? parseHex(v) : null);

/** 主题色：「黑白」/「封面」/「自定义」卡片；选中「自定义」时标题右侧的色块打开取色器。 */
export function AccentSection() {
  const theme = () => config().theme_color;
  const isCustom = () => rgbOf(theme()) != null;
  const lastCustom = signal(rgbOf(untracked(theme)) ?? 0x2563eb);
  return (
    <SettingSection
      title="主题色"
      body="按钮与选中态的颜色。"
      action={isCustom() ? <CustomPicker last={lastCustom} /> : undefined}
    >
      <RadioGroupCards>
        <RadioCard on={theme() === "neutral"} label="黑白" hint="浅色下主黑、深色下主白" pick={() => setConfig("theme_color", "neutral")} />
        <RadioCard on={theme() === "cover"} label="封面" hint="取当前曲目封面主色调" pick={() => setConfig("theme_color", "cover")} />
        <RadioCard on={isCustom()} label="自定义" hint="预设色或颜色代码" pick={() => setConfig("theme_color", hex(untracked(lastCustom)))} />
      </RadioGroupCards>
    </SettingSection>
  );
}

/** 「自定义」取色器：色块触发器 + 弹层（HSB 区域 + 色相条 + HEX 字段）。拖动中只改强调色
 * 预览（不写配置），松手才保存。 */
function CustomPicker(props: { last: { (): number; set: (v: number) => void } }) {
  const thumb = { width: 14, height: 14, borderRadius: 9999, borderWidth: 2, borderColor: "#ffffff" } as const;
  return (
    <Popover
      placement="bottom"
      align="end"
      offset={8}
      popupClass="shadow-lg"
      popupStyle={{ padding: 12, borderRadius: 10, borderWidth: 1, borderColor: border(), backgroundColor: popover() }}
      trigger={
        <View
          role="button"
          accessibilityLabel="自定义颜色"
          class="shadow-xs transition-colors duration-150"
          style={{ width: 28, height: 28, borderRadius: 6, borderWidth: 1, borderColor: border(), backgroundColor: hex(props.last()) }}
        />
      }
    >
      <ColorPicker
        value={hex(props.last())}
        onChange={(e) => {
          const v = parseHex(e.value);
          props.last.set(v);
          accent.set(customAccent(v));
        }}
        onChangeEnd={(e) => {
          const v = parseHex(e.value);
          props.last.set(v);
          setConfig("theme_color", hex(v));
        }}
      >
        <View style={{ gap: 10 }}>
          <ColorArea
            accessibilityLabel="自定义颜色"
            style={{ width: 216, height: 140 }}
            panelStyle={{ borderRadius: 6 }}
            fillThumb
            thumbClass="shadow-xs"
            thumbStyle={thumb}
          />
          <ColorSlider
            accessibilityLabel="色相"
            style={{ width: 216, height: 16, justifyContent: "center" }}
            trackStyle={{ height: 10, borderRadius: 9999 }}
            fillThumb
            thumbClass="shadow-xs"
            thumbStyle={thumb}
          />
          <ColorField
            accessibilityLabel="自定义颜色代码"
            class="shadow-xs"
            style={{
              height: 32,
              paddingHorizontal: 10,
              borderRadius: RADIUS_MD,
              borderWidth: 1,
              borderColor: input(),
              backgroundColor: card(),
            }}
          />
        </View>
      </ColorPicker>
    </Popover>
  );
}

const SYSTEM = "system-ui";

/** 字体：系统字体或任一已安装字体（打开弹层才枚举，带搜索与逐字体预览）。 */
export function FontSection() {
  const current = () => config().font ?? null;
  const installed = signal<string[] | null>(null);
  const items = () => {
    const list = [{ value: SYSTEM, title: "系统字体" }, ...(installed() ?? []).map((f) => ({ value: f, title: f }))];
    const cur = current();
    if (cur != null && !list.some((i) => i.value === cur)) list.push({ value: cur, title: cur });
    return list;
  };
  return (
    <SettingSection
      title="字体"
      body="整个界面换用所选字体，立即生效。"
      action={
        <Combobox
          class={`shadow-xs focus-within:ring-3 focus-within:ring-ring/50 ${fontClass(current() ?? SYSTEM)}`}
          style={{
            width: 200,
            height: 32,
            alignItems: "center",
            gap: 4,
            paddingLeft: 12,
            paddingRight: 8,
            borderRadius: RADIUS_MD,
            borderWidth: 1,
            borderColor: input(),
            backgroundColor: card(),
          }}
          items={items()}
          value={[current() ?? SYSTEM]}
          placeholder="搜索或输入字体"
          accessibilityLabel="字体"
          cleanable={current() != null}
          clearButton={
            <View style={{ width: 20, height: 20, alignItems: "center", justifyContent: "center" }}>
              <Icon name="close" size={12} color={mutedFg()} />
            </View>
          }
          clearButtonAccessibilityLabel="重置为系统字体"
          placement="bottom"
          align="end"
          offset={4}
          margin={8}
          onOpen={() => {
            if (untracked(installed) == null) void Shell.fonts().then((l) => installed.set(l));
          }}
          onChange={(e) => {
            const f = e.value[0];
            setConfig("font", f == null || f === SYSTEM ? null : f);
          }}
          renderItem={(e) => {
            const on = () => (current() ?? SYSTEM) === e.value;
            return (
              <View
                style={{
                  height: 40,
                  flexDirection: "row",
                  alignItems: "center",
                  gap: 8,
                  paddingHorizontal: 8,
                  borderRadius: 6,
                  backgroundColor: on() ? alpha(primary(), 0.12) : undefined,
                }}
              >
                <Text
                  style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontFamily: e.value, fontSize: 14, lineHeight: 14, color: fg() }}
                >
                  {`${e.title} · 歌词 Aa あ`}
                </Text>
                <If when={on()}>
                  <Icon name="check" size={14} color={primary()} />
                </If>
              </View>
            );
          }}
          popupClass="shadow-lg"
          popupStyle={{
            width: 300,
            padding: 4,
            borderRadius: 10,
            overflow: "hidden",
            borderWidth: 1,
            borderColor: border(),
            backgroundColor: popover(),
          }}
          listStyle={{ maxHeight: 216 }}
          itemClass="focus:bg-hover"
          itemStyle={{ borderRadius: 6 }}
          inputStyle={{ flex: 1, minWidth: 0, fontSize: 14, color: fg() }}
          triggerButton={<TriggerChevron />}
          empty={
            <View style={{ height: 64, alignItems: "center", justifyContent: "center" }}>
              <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
                {installed() == null ? "正在读取字体…" : "没有匹配的字体"}
              </Text>
            </View>
          }
        />
      }
    />
  );
}
