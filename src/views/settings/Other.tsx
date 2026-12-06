// 设置 →「其他」各节（原 ui-view-settings 的 other.rs）：艺术家 / 标签分隔符、在线匹配、
// FFmpeg。
import { computed, effect, signal, Text, untracked, View } from "nsh";
import { Combobox } from "nsh/base";
import { Library, MetaTools } from "zeo-native";
import { RADIUS_MD, TextButton } from "../../ui/components/Button";
import { TriggerChevron } from "../../ui/components/Form";
import { TextInput } from "../../ui/components/TextInput";
import { Icon } from "../../ui/icons/Icon";
import { border, card, faint, fg, hover, input, muted, mutedFg, popover } from "../../ui/theme";
import { config, setConfig } from "../../store";
import { MatchSources, MatchStrategy, MatchWriteFields } from "../base/MatchPrefs";
import { SettingSection } from "./widgets";

/** 常用分隔符。 */
const PRESETS: [string, string][] = [
  [";", "分号"],
  ["/", "斜杠"],
  [",", "逗号"],
  ["、", "顿号"],
  ["|", "竖线"],
  ["&", "和号"],
];

function separatorLabel(sep: string): string {
  if (sep === " ") return "空格";
  if (sep.trim() === "") return JSON.stringify(sep);
  return sep;
}

const presetName = (sep: string) => PRESETS.find(([p]) => p === sep)?.[1] ?? null;

/** 分隔符多选：已选的以 chips 排在框内，下拉列出预设 + 已选的自定义符号，打勾即选；
 * 查询不是已有符号时最上面多一项「添加“…”」。 */
function SeparatorsSection(props: {
  title: string;
  desc: string;
  label: string;
  get: () => string[];
  set: (list: string[]) => void;
  defaults: string[];
}) {
  const query = signal("");
  const items = () => {
    const q = query();
    const current = props.get();
    const known = (x: string) => PRESETS.some(([p]) => p === x) || current.includes(x);
    const out: { value: string; title: string }[] = [];
    if (q.trim() !== "" && !known(q)) out.push({ value: q, title: `添加“${separatorLabel(q)}”` });
    out.push(...PRESETS.map(([sep, name]) => ({ value: sep, title: `${sep} ${name}` })));
    out.push(...current.filter((c) => presetName(c) == null).map((c) => ({ value: c, title: separatorLabel(c) })));
    return out;
  };
  const isDefault = () => {
    const cur = props.get();
    return cur.length === props.defaults.length && cur.every((c, i) => c === props.defaults[i]);
  };
  return (
    <SettingSection
      title={props.title}
      body={props.desc}
      action={
        <TextButton variant="ghost" size="sm" label="恢复默认" disabled={isDefault()} onPress={() => props.set([...props.defaults])} />
      }
    >
      <Combobox
        class="shadow-xs focus-within:ring-3 focus-within:ring-ring/50"
        style={{
          width: "100%",
          minHeight: 36,
          flexWrap: "wrap",
          alignItems: "center",
          paddingLeft: 6,
          paddingRight: 30,
          paddingVertical: 5,
          gap: 6,
          borderRadius: RADIUS_MD,
          borderWidth: 1,
          borderColor: input(),
          backgroundColor: card(),
        }}
        items={items()}
        multiple
        value={props.get()}
        query={query()}
        onQueryChange={(e) => query.set(e.query)}
        onChange={(e) => {
          const list: string[] = [];
          for (const x of e.value) if (x.trim() !== "" && !list.includes(x)) list.push(x);
          props.set(list);
          query.set("");
        }}
        placeholder="输入符号，回车添加"
        accessibilityLabel={props.label}
        placement="bottom"
        align="start"
        offset={4}
        margin={8}
        popupClass="shadow-lg"
        popupStyle={{
          minWidth: 200,
          padding: 4,
          borderRadius: 10,
          overflow: "hidden",
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: popover(),
        }}
        itemClass="focus:bg-hover"
        itemStyle={{ paddingHorizontal: 8, paddingVertical: 6, borderRadius: 6 }}
        renderItem={(e) => {
          const name = presetName(e.value);
          return (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View
                style={{
                  width: 16,
                  height: 16,
                  borderRadius: 4,
                  borderWidth: 1,
                  borderColor: border(),
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                <If when={props.get().includes(e.value)}>
                  <Icon name="check" size={10} color={fg()} />
                </If>
              </View>
              <Text style={{ minWidth: 14, fontSize: 13, lineHeight: 13, fontWeight: "600", color: fg() }}>
                {name != null ? separatorLabel(e.value) : e.title}
              </Text>
              {name != null ? <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{name}</Text> : null}
            </View>
          );
        }}
        inputStyle={{ height: 24, flex: 1, minWidth: 140, fontSize: 13, color: fg() }}
        prefix={
          props.get().length > 0 ? (
            <View style={{ flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 4 }}>
              {props.get().map((sep) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 4,
                    height: 24,
                    paddingLeft: 8,
                    paddingRight: 4,
                    borderRadius: 6,
                    backgroundColor: muted(),
                  }}
                >
                  <Text style={{ fontSize: 12, lineHeight: 12, fontWeight: "600", color: fg() }}>{separatorLabel(sep)}</Text>
                  {presetName(sep) != null ? (
                    <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{presetName(sep)!}</Text>
                  ) : null}
                  <View
                    role="button"
                    accessibilityLabel={`移除「${separatorLabel(sep)}」`}
                    onPress={() => props.set(untracked(props.get).filter((x) => x !== sep))}
                    hoverStyle={{ backgroundColor: hover() }}
                    style={{ width: 16, height: 16, alignItems: "center", justifyContent: "center", borderRadius: 4 }}
                  >
                    <Icon name="close" size={10} color={mutedFg()} />
                  </View>
                </View>
              ))}
            </View>
          ) : undefined
        }
        triggerButton={
          <View style={{ position: "absolute", top: 5, right: 6, height: 24, alignItems: "center", justifyContent: "center" }}>
            <TriggerChevron />
          </View>
        }
        empty={<Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>没有匹配的符号</Text>}
      />
    </SettingSection>
  );
}

const ARTIST_DEFAULTS = Library.defaultArtistSeparators();
const GENRE_DEFAULTS = Library.defaultGenreSeparators();

export const ArtistSeparatorsSection = () => (
  <SeparatorsSection
    title="艺术家分隔符"
    desc="一首歌有多位艺术家时（如「艺术家 A / 艺术家 B」），按选中的符号拆成各自的艺术家。"
    label="艺术家分隔符"
    get={() => config().artist_separators}
    set={(v) => setConfig("artist_separators", v)}
    defaults={ARTIST_DEFAULTS}
  />
);

export const GenreSeparatorsSection = () => (
  <SeparatorsSection
    title="标签分隔符"
    desc="一首歌标了多个流派时（如「流行; 摇滚」），按选中的符号拆成多个标签。"
    label="标签分隔符"
    get={() => config().genre_separators}
    set={(v) => setConfig("genre_separators", v)}
    defaults={GENRE_DEFAULTS}
  />
);

/** 在线匹配：元数据页「批量自动匹配」的数据源、策略与写入字段（与弹窗同一份配置）。 */
export function MatchPrefsSection() {
  const row = (label: string, control: unknown) => (
    <View style={{ flexDirection: "row", alignItems: "flex-start", gap: 12 }}>
      <Text style={{ width: 64, flexShrink: 0, fontSize: 13, lineHeight: 16, color: mutedFg() }}>{label}</Text>
      <View style={{ flex: 1, minWidth: 0 }}>{control as never}</View>
    </View>
  );
  return (
    <SettingSection
      title="在线匹配"
      body="元数据页「批量自动匹配」使用的数据源、匹配策略与写入字段。在匹配弹窗里改动也会记住。"
    >
      {row("数据源", <MatchSources />)}
      {row("策略", <MatchStrategy />)}
      {row("写入字段", <MatchWriteFields />)}
    </SettingSection>
  );
}

/** FFmpeg：留空自动检测，也可手动指定可执行文件；下面一行是检测结果。 */
export function FfmpegSection() {
  const current = () => config().ffmpeg_path ?? "";
  const draft = signal(untracked(current));
  const saved = computed(current);
  effect(() => draft.set(saved()));
  // 检测结果：null = 检测中。
  const status = signal<string | null>(null);
  const detect = (path: string) => {
    status.set(null);
    MetaTools.locateFfmpeg(path).then(
      (msg) => status.set(msg),
      (e) => status.set(`${String(e instanceof Error ? e.message : e)}。格式转换不可用`),
    );
  };
  detect(untracked(current));
  const commit = () => {
    const value = untracked(draft).trim();
    if (value !== untracked(current)) {
      setConfig("ffmpeg_path", value === "" ? null : value);
      detect(value);
    }
  };
  const pick = async () => {
    const file = await MetaTools.pickFile("选择 ffmpeg 可执行文件", "", []);
    if (file != null) {
      draft.set(file);
      setConfig("ffmpeg_path", file);
      detect(file);
    }
  };
  return (
    <SettingSection title="FFmpeg" body="元数据页的格式转换由 ffmpeg 完成。留空自动在 PATH 与常见安装位置查找。">
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput
          small
          accessibilityLabel="ffmpeg 路径"
          placeholder="自动检测"
          value={draft()}
          style={{ flex: 1, minWidth: 200 }}
          onChange={(e) => draft.set(e.value)}
          onSubmit={commit}
          onBlur={commit}
        />
        <TextButton variant="outline" size="sm" label="选择…" onPress={() => void pick()} />
        <TextButton variant="outline" size="sm" label="重新检测" onPress={() => detect(untracked(draft))} />
      </View>
      <Text style={{ fontSize: 12, color: mutedFg() }}>{status() ?? "正在检测…"}</Text>
    </SettingSection>
  );
}
