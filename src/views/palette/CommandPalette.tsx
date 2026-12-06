// 命令面板（原 ui-view-command-palette）：浮动快捷搜索弹窗，可导航页面、执行常用
// 操作（播放 / 暂停、下一首、设置等）、搜索艺术家与曲目并直接播放。
import { computed, signal, Text, untracked, View, windowSize } from "nsh";
import { Command, type CommandEntry, type CommandItem, Dialog } from "nsh/base";
import { Browse } from "zeo-native";
import type { KeyAction } from "../../keybinds";
import { Icon, type IconName } from "../../ui/icons/Icon";
import { alpha, blackA, border, card, faint, fg, muted, mutedFg, primary, STACK_GAP } from "../../ui/theme";
import {
  formatTime,
  keybinds,
  openArtist,
  openWelcome,
  playList,
  runKeybind,
  scan,
  setSearchOpen,
  shownPlaying,
} from "../../store";

/** 匹配：标签或任一关键词包含查询（不分大小写）。 */
function matches(q: string, label: string, keywords: string[]): boolean {
  if (q === "") return true;
  return label.toLowerCase().includes(q) || keywords.some((k) => k.toLowerCase().includes(q));
}

const NAV: [string, string, string[], KeyAction][] = [
  ["nav:home", "首页", ["home", "shouye"], "nav_home"],
  ["nav:library", "音乐库", ["library", "music", "yinyueku", "gequ", "歌曲"], "nav_library"],
  ["nav:artists", "艺术家", ["artist", "singer", "yishujia", "geshou", "歌手"], "nav_artists"],
  ["nav:albums", "专辑", ["album", "zhuanji"], "nav_albums"],
  ["nav:metadata", "元数据", ["metadata", "tag", "yuanshuju", "biaoqian", "标签"], "nav_metadata"],
  ["nav:folders", "文件夹", ["folder", "wenjianjia", "mulu", "目录"], "nav_folders"],
  ["nav:genres", "标签 / 流派", ["tag", "genre", "liupai"], "nav_genres"],
];

const ACTIONS: [string, string | null, string[], KeyAction | null][] = [
  ["action:settings", "偏好设置", ["settings", "shezhi", "preferences", "config"], "settings_open"],
  ["action:play_pause", null, ["play", "pause", "bofang", "zanting"], "toggle"],
  ["action:next", "下一首", ["next", "xiayishou"], "next"],
  ["action:prev", "上一首", ["prev", "previous", "shangyishou"], "prev"],
  ["action:like", "喜欢当前曲目", ["like", "favorite", "xihuan", "shoucang", "喜欢"], "like"],
  ["action:loop", "切换循环模式", ["loop", "repeat", "shuffle", "xunhuan", "suiji"], "loop_mode"],
  ["action:mute", "静音 / 取消静音", ["mute", "volume", "jingyin", "yinliang"], "mute"],
  ["action:fullscreen", "全屏播放", ["fullscreen", "nowplaying", "quanpin", "bofangye"], "full_screen"],
  ["action:scan", "扫描更新曲库", ["scan", "refresh", "rescan", "saomiao", "gengxin"], null],
  ["action:welcome", "欢迎指南", ["welcome", "guide", "tour", "huanying", "zhinan", "引导", "新手"], null],
];

const GLYPHS: Record<string, IconName> = {
  "nav:home": "home",
  "nav:library": "note",
  "nav:artists": "mic",
  "nav:albums": "disc",
  "nav:metadata": "edit",
  "nav:folders": "folder",
  "nav:genres": "tag",
  "action:settings": "settings",
  "action:play_pause": "play",
  "action:next": "nextLine",
  "action:prev": "prevLine",
  "action:like": "heart",
  "action:loop": "repeat",
  "action:mute": "volume",
  "action:fullscreen": "expand",
  "action:scan": "refresh",
  "action:welcome": "info",
};

function ShortcutPill(props: { k: string; label: string }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 4 }}>
      <Text
        style={{
          fontSize: 10,
          lineHeight: 10,
          fontWeight: "500",
          color: faint(),
          paddingHorizontal: 4,
          paddingVertical: 2,
          borderRadius: 3,
          borderWidth: 1,
          borderColor: alpha(border(), 0.5),
        }}
      >
        {props.k}
      </Text>
      <Text style={{ fontSize: 11, lineHeight: 11, color: faint() }}>{props.label}</Text>
    </View>
  );
}

function IconTile(props: { glyph: IconName }) {
  return (
    <View
      style={{
        width: 28,
        height: 28,
        borderRadius: 6,
        backgroundColor: alpha(primary(), 0.08),
        alignItems: "center",
        justifyContent: "center",
        flexShrink: 0,
      }}
    >
      <Icon name={props.glyph} size={14} color={faint()} />
    </View>
  );
}

/** 一行：曲目（图标 + 标题 / 艺术家 · 专辑 + 时长）或页面 / 操作 / 艺术家（图标 + 标签 +
 * 键位或分类徽标）。 */
function ItemView(props: { entry: CommandEntry }) {
  const e = props.entry;
  if (e.group === "曲目" || e.id.startsWith("track:")) {
    const [artist = "", album = "", , dur = ""] = e.keywords;
    const sub = artist !== "" && album !== "" ? `${artist} · ${album}` : artist || album;
    return (
      <View style={{ flex: 1, minWidth: 0, flexDirection: "row", alignItems: "center", gap: 10 }}>
        <IconTile glyph="note" />
        <View style={{ flex: 1, minWidth: 0, gap: STACK_GAP }}>
          <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, fontWeight: "500", color: fg() }}>{e.label}</Text>
          {sub !== "" ? (
            <Text style={{ numberOfLines: 1, fontSize: 11, lineHeight: 11, color: mutedFg() }}>{sub}</Text>
          ) : null}
        </View>
        {dur !== "" ? <Text style={{ fontSize: 11, lineHeight: 11, color: faint(), flexShrink: 0 }}>{dur}</Text> : null}
      </View>
    );
  }
  const glyph: IconName = GLYPHS[e.id] ?? (e.id.startsWith("artist:") ? "mic" : "search");
  const badge = e.group === "页面" ? "页面" : e.group === "艺术家" ? "艺术家" : "操作";
  return (
    <View style={{ flex: 1, minWidth: 0, height: 32, flexDirection: "row", alignItems: "center", gap: 10 }}>
      <IconTile glyph={glyph} />
      <Text style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 13, lineHeight: 13, fontWeight: "500", color: fg() }}>
        {e.label}
      </Text>
      <View style={{ flexShrink: 0 }}>
        {e.shortcutLabel ? (
          <Text
            style={{
              fontSize: 10,
              lineHeight: 10,
              fontWeight: "500",
              color: faint(),
              paddingHorizontal: 5,
              paddingVertical: 2,
              borderRadius: 4,
              borderWidth: 1,
              borderColor: alpha(border(), 0.5),
            }}
          >
            {e.shortcutLabel}
          </Text>
        ) : (
          <Text
            style={{
              fontSize: 10,
              lineHeight: 10,
              color: faint(),
              paddingHorizontal: 5,
              paddingVertical: 2,
              borderRadius: 4,
              backgroundColor: alpha(primary(), 0.06),
            }}
          >
            {badge}
          </Text>
        )}
      </View>
    </View>
  );
}

/** 命令面板弹窗（Esc / 点遮罩关闭）。 */
export function CommandPalette() {
  const query = signal("");
  const close = () => setSearchOpen(false);
  const hits = computed(() => Browse.search(query(), 60));
  const items = computed((): CommandItem[] => {
    const q = query().trim().toLowerCase();
    const keys = keybinds();
    const list: CommandItem[] = [];
    for (const [id, label, kws, action] of NAV) {
      if (!matches(q, label, kws)) continue;
      const key = keys.get(action) ?? "";
      list.push({ id, label, group: "页面", keywords: kws, shortcut: key !== "" ? key : null });
    }
    const playing = shownPlaying();
    for (const [id, fixed, kws, action] of ACTIONS) {
      const label = fixed ?? (playing ? "暂停播放" : "开始播放");
      if (!matches(q, label, kws)) continue;
      const key = action ? (keys.get(action) ?? "") : "";
      list.push({ id, label, group: "操作", keywords: kws, shortcut: key !== "" ? key : null });
    }
    for (const name of Browse.searchArtists(query(), 5)) {
      list.push({ id: `artist:${name}`, label: name, group: "艺术家" });
    }
    for (const t of hits()) {
      list.push({
        id: `track:${t.id}`,
        label: t.title,
        group: "曲目",
        keywords: [t.artist, t.album, t.fileName, formatTime(t.duration)],
      });
    }
    return list;
  });
  const select = (id: string) => {
    if (id.startsWith("nav:")) {
      const nav = NAV.find(([k]) => k === id);
      if (nav) runKeybind(nav[3]);
    } else if (id.startsWith("action:")) {
      const act = ACTIONS.find(([k]) => k === id);
      if (id === "action:scan") scan();
      else if (id === "action:welcome") openWelcome();
      else if (id === "action:fullscreen") runKeybind("full_screen");
      else if (act?.[3]) runKeybind(act[3]);
    } else if (id.startsWith("artist:")) {
      openArtist(id.slice("artist:".length));
    } else if (id.startsWith("track:")) {
      const tid = Number(id.slice("track:".length));
      const ids = untracked(hits).map((h) => h.id);
      const pos = ids.indexOf(tid);
      if (pos >= 0) playList(ids, pos);
    }
    close();
  };
  const win = () => windowSize();
  return (
    <Dialog animation="fade" style={{ flex: 1 }} onCancel={close}>
      <View
        onPress={close}
        style={{
          position: "absolute",
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: blackA(0.5),
          alignItems: "center",
          paddingTop: 80,
        }}
      >
        <View
          class="shadow-xl"
          onPress={() => {}}
          style={{
            width: 580,
            maxWidth: Math.max(240, win().width - 32),
            maxHeight: Math.max(240, win().height - 120),
            borderRadius: 12,
            borderWidth: 1,
            borderColor: border(),
            backgroundColor: card(),
            overflow: "hidden",
          }}
        >
          <Command
            autoFocus
            placeholder="搜索音乐、艺术家、专辑、页面与操作..."
            accessibilityLabel="命令面板"
            searchPrefix={
              <View style={{ flexShrink: 0, marginLeft: 14, marginRight: 2 }}>
                <Icon name="search" size={15} color={faint()} />
              </View>
            }
            searchBarStyle={{
              height: 46,
              flexDirection: "row",
              alignItems: "center",
              borderBottomWidth: 1,
              borderBottomColor: border(),
              backgroundColor: card(),
            }}
            searchStyle={{ flex: 1, minWidth: 0, height: 44, paddingHorizontal: 8, fontSize: 14, color: fg() }}
            listStyle={{ maxHeight: 360, padding: 6 }}
            itemClass="focus:bg-primary/10 rounded-lg"
            itemStyle={{ paddingHorizontal: 8, paddingVertical: 6, borderRadius: 8, cursor: "pointer" }}
            groupStyle={{
              paddingHorizontal: 10,
              paddingTop: 10,
              paddingBottom: 4,
              fontSize: 11,
              lineHeight: 11,
              color: faint(),
              fontWeight: "600",
            }}
            separatorStyle={{ height: 1, marginVertical: 4, backgroundColor: alpha(border(), 0.5) }}
            filterable={false}
            items={items()}
            onQueryChange={(e) => query.set(e.query)}
            onSelect={(e) => select(e.id)}
            onCancel={close}
            renderItem={(e) => <ItemView entry={e} />}
            empty={
              <View style={{ paddingVertical: 36, alignItems: "center", justifyContent: "center", gap: 8 }}>
                <Icon name="search" size={22} color={faint()} />
                <Text style={{ fontSize: 13, lineHeight: 13, fontWeight: "500", color: mutedFg() }}>未找到匹配的结果</Text>
                <Text style={{ fontSize: 11, lineHeight: 11, color: faint() }}>
                  尝试搜索曲目标题、艺术家、专辑、页面或操作
                </Text>
              </View>
            }
            footer={
              <View
                style={{
                  height: 34,
                  paddingHorizontal: 14,
                  borderTopWidth: 1,
                  borderTopColor: border(),
                  backgroundColor: alpha(muted(), 0.2),
                  flexDirection: "row",
                  alignItems: "center",
                  justifyContent: "space-between",
                }}
              >
                <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                  <ShortcutPill k="↑↓" label="导航" />
                  <ShortcutPill k="↵" label="选择" />
                  <ShortcutPill k="Esc" label="关闭" />
                </View>
                {items().length > 0 ? (
                  <Text style={{ fontSize: 11, lineHeight: 11, color: faint() }}>{`${items().length} 项结果`}</Text>
                ) : (
                  <View />
                )}
              </View>
            }
          />
        </View>
      </View>
    </Dialog>
  );
}
