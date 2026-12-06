// 设置 →「曲库」「封面」「歌词」「窗口」各节（原 ui-view-settings 的 library/、
// covers.rs、lyrics.rs、window.rs）。
import { computed, platform, signal, Text, untracked, View } from "nsh";
import { Progress } from "nsh/base";
import { Browse, Folders, Library, Shell } from "zeo-native";
import { IconButton, OutlineButton, PillButton, TextButton } from "../../ui/components/Button";
import { Switch } from "../../ui/components/Form";
import { RadioCard, RadioGroupCards, RadioGroupRow, RadioItem } from "../../ui/components/Radio";
import { Icon } from "../../ui/icons/Icon";
import { alpha, bg, border, destructive, faint, fg, hover, muted, mutedFg, primary } from "../../ui/theme";
import {
  config,
  type CloseAction,
  coversOn,
  formatTotal,
  libraryVersion,
  progress,
  rebuild,
  scan,
  setConfig,
  watcher,
} from "../../store";
import { ControlRow, DraftField, Note, PrefRow, SettingSection } from "./widgets";

const lastSeg = (p: string) => p.split(/[\\/]/).filter((x) => x !== "").pop() ?? p;

// --- 曲库 -----------------------------------------------------------------------

/** 外部文件拖进来（文件夹 / 音频）：加进曲库，结果写到 `message`。 */
function useDrop(message: { set: (v: string) => void }) {
  const dragging = signal(false);
  const props = {
    onFileDragEnter: () => dragging.set(true),
    onFileDragLeave: () => dragging.set(false),
    onFileDrop: (e: { uris: string[] }) => {
      dragging.set(false);
      const r = Folders.addDropped(e.uris);
      if (r.added) scan();
      message.set(r.notes.join("\n"));
    },
  };
  return { dragging, props };
}

/** 空列表的虚线框（拖入时亮主题色）。 */
export function EmptyFolders(props: { dragging: () => boolean; height: number }) {
  return (
    <View
      style={{
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        height: props.height,
        borderRadius: 12,
        borderWidth: 2,
        borderStyle: "dashed",
        borderColor: props.dragging() ? primary() : border(),
        backgroundColor: props.dragging() ? hover() : "transparent",
      }}
    >
      <Icon name="folder" size={24} color={faint()} />
      <Text style={{ fontSize: 13, lineHeight: props.height === 136 ? 13 : undefined, color: mutedFg() }}>
        {props.dragging() ? "松开以添加" : "还没有文件夹。点「添加文件夹…」，或把文件夹拖到这里"}
      </Text>
    </View>
  );
}

/** 选目录加进曲库（防重入）。 */
export function usePick(message: { set: (v: string) => void }) {
  const picking = signal(false);
  const pick = () => {
    if (untracked(picking)) return;
    picking.set(true);
    void Library.pickFolders().then((r) => {
      if (r != null) message.set(r);
      picking.set(false);
    });
  };
  return { picking, pick };
}


export function FoldersSection() {
  const message = signal("");
  const { dragging, props: drop } = useDrop(message);
  const { picking, pick } = usePick(message);
  const roots = computed(() => config().roots);
  const counts = computed(() => {
    libraryVersion();
    return Browse.rootCounts(roots());
  });
  return (
    <View
      {...drop}
      class="transition-colors duration-300"
      style={{ borderRadius: 10, borderWidth: 1, borderColor: dragging() ? primary() : "transparent" }}
    >
      <SettingSection
        title="音乐文件夹"
        body="扫描这些文件夹里的音频（含子文件夹），也可以把文件夹拖到这一节上。"
        action={
          <View style={{ opacity: picking() ? 0.5 : 1 }}>
            <PillButton glyph="plus" label="添加文件夹…" onPress={pick} />
          </View>
        }
      >
        <View style={{ gap: 8 }}>
          <If when={roots().length > 0} else={<EmptyFolders dragging={dragging} height={120} />}>
            <Each of={roots()}>
              {(root, i) => (
                <View
                  style={{
                    flexDirection: "row",
                    alignItems: "center",
                    gap: 12,
                    height: 56,
                    paddingHorizontal: 12,
                    borderRadius: 10,
                    backgroundColor: alpha(primary(), 0.08),
                  }}
                >
                  <View
                    style={{ width: 36, height: 36, borderRadius: 9, backgroundColor: bg(), alignItems: "center", justifyContent: "center" }}
                  >
                    <Icon name="folder" size={18} color={primary()} />
                  </View>
                  <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                    <Text style={{ numberOfLines: 1, fontSize: 14, lineHeight: 14, fontWeight: "500", color: fg() }}>
                      {lastSeg(root())}
                    </Text>
                    <Text style={{ numberOfLines: 1, fontSize: 12, color: mutedFg() }}>{root()}</Text>
                  </View>
                  <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: faint() }}>
                    {counts()[i()] != null ? `${counts()[i()]} 首` : ""}
                  </Text>
                  <IconButton
                    name="close"
                    size={14}
                    label="移除"
                    tint={mutedFg()}
                    onPress={() => {
                      const r = untracked(root);
                      Library.removeRoot(r);
                      message.set(`已移除 ${r}`);
                      scan();
                    }}
                  />
                </View>
              )}
            </Each>
          </If>
        </View>
        <Note text={message()} />
      </SettingSection>
    </View>
  );
}

function Stat(props: { value: string; label: string }) {
  return (
    <View style={{ gap: 2 }}>
      <Text class="tabular-nums" style={{ fontSize: 22, lineHeight: 22, fontWeight: "700", color: fg() }}>
        {props.value}
      </Text>
      <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{props.label}</Text>
    </View>
  );
}

export function LibrarySection() {
  const scanning = () => progress().scanning;
  const fraction = () => {
    const p = progress();
    return p.total > 0 ? p.done / p.total : 0;
  };
  const stats = computed(() => {
    libraryVersion();
    return Browse.libraryStats();
  });
  return (
    <SettingSection
      title="曲库"
      body="索引保存在本机；「重建曲库」清空标签与封面缓存、从文件重新读取。"
      action={
        <View style={{ flexDirection: "row", gap: 8, opacity: scanning() ? 0.4 : 1 }}>
          <OutlineButton glyph="refresh" label="扫描更新" onPress={scan} />
          <OutlineButton glyph="disc" label="重建曲库" onPress={rebuild} />
        </View>
      }
    >
      <If
        when={scanning()}
        else={
          <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 24 }}>
            <Stat value={String(stats().tracks)} label="首曲目" />
            <Stat value={String(stats().albums)} label="张专辑" />
            <Stat value={String(stats().artists)} label="位艺术家" />
            <Stat value={formatTotal(stats().duration)} label="总时长" />
          </View>
        }
      >
        <View style={{ gap: 8 }}>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
            <Text class="tabular-nums" style={{ fontSize: 13, lineHeight: 13, fontWeight: "500", color: fg() }}>
              {progress().total === 0 ? "正在查找音频文件…" : `正在读取 ${progress().done} / ${progress().total}`}
            </Text>
            <View style={{ flex: 1 }} />
            <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
              {`${Math.round(fraction() * 100)}%`}
            </Text>
          </View>
          <Progress
            accessibilityLabel="扫描进度"
            value={fraction() * 100}
            trackStyle={{ height: 6, width: "100%", borderRadius: 9999, backgroundColor: muted(), overflow: "hidden" }}
            indicatorClass="transition-all duration-150"
            indicatorStyle={{ height: "100%", borderRadius: 9999, backgroundColor: primary() }}
          />
          <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: faint() }}>{progress().current}</Text>
        </View>
      </If>
      <View style={{ height: 1, backgroundColor: border() }} />
      <WatchRow />
    </SettingSection>
  );
}

/** 文件夹监视开关与状态。 */
function WatchRow() {
  const on = () => config().watch;
  const status = () => {
    const w = watcher();
    if (!on()) return "关闭时文件夹变化要手动「扫描更新」。";
    if (w.error) return w.error;
    let text = `正在监视 ${w.roots} 个文件夹，有变化自动扫描`;
    if (w.lastRescan != null) {
      const ago = Math.max(0, Math.floor(Date.now() / 1000) - w.lastRescan);
      const when = ago < 60 ? "刚刚" : ago < 3600 ? `${Math.floor(ago / 60)} 分钟前` : `${Math.floor(ago / 3600)} 小时前`;
      text = `${text}。上次：${when}，${w.lastChanges} 处变化`;
    }
    return text;
  };
  return (
    <ControlRow title="监视文件夹变化" desc={status()} descColor={on() && watcher().error ? destructive() : mutedFg()}>
      <Switch checked={on()} label="监视文件夹变化" onChange={(v) => setConfig("watch", v)} />
    </ControlRow>
  );
}

const DURATIONS: [number, string][] = [
  [0, "不过滤"],
  [5, "5 秒"],
  [10, "10 秒"],
  [30, "30 秒"],
  [60, "1 分钟"],
];
const SIZES: [number, string][] = [
  [0, "不过滤"],
  [50, "50 KB"],
  [100, "100 KB"],
  [500, "500 KB"],
  [1024, "1 MB"],
];

/** 过滤：低于时长 / 大小阈值的音频不进曲库（改后自动重新扫描）。 */
export function FilterSection() {
  const row = (label: string, options: [number, string][], key: "min_duration_secs" | "min_size_kb") => (
    <View style={{ flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 }}>
      <Text style={{ width: 80, flexShrink: 0, fontSize: 14, lineHeight: 14, fontWeight: "500", color: fg() }}>{label}</Text>
      <RadioGroupRow>
        {options.map(([value, name]) => (
          <RadioItem on={config()[key] === value} label={name} pick={() => setConfig(key, value)} />
        ))}
      </RadioGroupRow>
    </View>
  );
  return (
    <SettingSection title="音频过滤" body="低于阈值的音频不进曲库，修改后自动重扫。">
      {row("最小时长", DURATIONS, "min_duration_secs")}
      {row("最小大小", SIZES, "min_size_kb")}
    </SettingSection>
  );
}

/** 「删除文件」：曲目右键「删除文件…」是否经过回收站。 */
export function DeleteSection() {
  return (
    <SettingSection
      title="直接删除文件"
      body="右键「删除文件…」时不经过回收站，不可恢复。"
      action={
        <Switch
          checked={config().delete_permanently}
          label="直接删除文件"
          onChange={(v) => setConfig("delete_permanently", v)}
        />
      }
    />
  );
}

// --- 封面 -----------------------------------------------------------------------

export function LocalCoversSection() {
  return (
    <SettingSection
      title="本地图片优先"
      body="同目录的同名图片（jpg / jpeg / png / webp）优先于内嵌封面。"
      action={
        <Switch
          checked={config().prefer_local_covers}
          label="本地图片优先"
          onChange={(v) => setConfig("prefer_local_covers", v)}
        />
      }
    />
  );
}

/** 本次运行曾开过「在列表中显示封面」：关掉后要重启才完全生效（释放内存）。 */
const coversEverOn = signal(untracked(coversOn));

export function ListCoversSection() {
  return (
    <SettingSection
      title="在列表中显示封面"
      body="关闭后列表不加载封面，大曲库滚动更省内存。关闭后需重启应用生效。"
      action={
        <Switch
          checked={config().show_covers}
          label="在列表中显示封面"
          onChange={(v) => {
            if (v) coversEverOn.set(true);
            setConfig("show_covers", v);
          }}
        />
      }
    >
      <If when={coversEverOn() && !coversOn()}>
        <View
          style={{
            flexDirection: "row",
            alignItems: "center",
            gap: 12,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 8,
            backgroundColor: muted(),
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: mutedFg() }}>已关闭在列表中显示封面，重启应用后生效。</Text>
          <TextButton variant="default" size="sm" label="立即重启" onPress={() => void Shell.restart()} />
        </View>
      </If>
    </SettingSection>
  );
}

// --- 歌词 -----------------------------------------------------------------------

export function LyricsAlignSection() {
  const options: [string, string][] = [
    ["left", "左对齐"],
    ["center", "居中"],
    ["right", "右对齐"],
  ];
  return (
    <SettingSection title="歌词对齐" body="全屏播放页里歌词的对齐方式。">
      <RadioGroupCards>
        {options.map(([align, label]) => (
          <RadioCard on={config().lyrics_align === align} label={label} hint="" pick={() => setConfig("lyrics_align", align)} />
        ))}
      </RadioGroupCards>
    </SettingSection>
  );
}

function SwitchSection(props: { title: string; body: string; field: string }) {
  return (
    <SettingSection
      title={props.title}
      body={props.body}
      action={
        <Switch
          checked={(config() as unknown as Record<string, boolean>)[props.field] === true}
          label={props.title}
          onChange={(v) => setConfig(props.field, v)}
        />
      }
    />
  );
}

export const LyricsSourceSection = () => (
  <SwitchSection title="本地歌词优先" body="同目录的同名 .lrc 优先于内嵌歌词。" field="prefer_local_lyrics" />
);
export const LyricsTimestampsSection = () => (
  <SwitchSection title="歌词行时间戳" body="全屏播放页悬停歌词行显示该行时间，点击跳到该行。" field="lyrics_timestamps" />
);
export const LyricsBlurSection = () => (
  <SwitchSection
    title="歌词模糊"
    body="全屏播放页对远离当前行的歌词施加渐进模糊，关闭后保持全部清晰。"
    field="lyrics_blur"
  />
);
export const WaveformSection = () => (
  <SwitchSection title="波形进度条" body="全屏播放页用音频波形显示播放进度，关闭后改用普通进度条。" field="waveform_progress" />
);

/** 全局歌词偏移：所有曲目统一提前 / 延后（与每首的偏移叠加）。 */
export function LyricsOffsetSection() {
  return (
    <SettingSection
      title="全局歌词偏移"
      body="正值提前、负值延后（±30000 内）：补偿蓝牙耳机等固定延迟，与每首的偏移叠加。"
      action={
        <DraftField
          label="全局歌词偏移"
          unit="毫秒"
          get={() => String(config().global_lyrics_offset_ms)}
          commit={(raw) => {
            const t = raw.trim().replace(/^\+/, "");
            if (!/^-?\d+$/.test(t)) return null;
            const ms = Math.max(-30000, Math.min(30000, Number.parseInt(t, 10)));
            setConfig("global_lyrics_offset_ms", ms);
            return String(ms);
          }}
        />
      }
    />
  );
}

// --- 窗口 -----------------------------------------------------------------------

export function WindowSection() {
  const supported = platform.os === "macos" || platform.os === "windows";
  const option = (action: CloseAction, label: string, hint: string) => (
    <RadioCard on={config().close_action === action} label={label} hint={hint} pick={() => setConfig("close_action", action)} />
  );
  return (
    <SettingSection
      title="关闭窗口时"
      body={
        supported
          ? "最小化到托盘后继续播放，界面释放省内存；托盘图标可开窗口、切歌、退出。"
          : "这个平台还没有托盘，关闭窗口即退出。"
      }
    >
      {supported ? (
        <RadioGroupCards>
          {option("ask", "每次询问", "可勾「记住选择」不再询问")}
          {option("tray", "最小化到托盘", "继续播放")}
          {option("quit", "退出", "停止播放并退出")}
        </RadioGroupCards>
      ) : null}
      <PrefRow
        title="记住窗口大小和位置"
        desc="关闭后窗口大小与位置不再保存。"
        checked={config().remember_frame}
        onChange={(v) => setConfig("remember_frame", v)}
      />
    </SettingSection>
  );
}
