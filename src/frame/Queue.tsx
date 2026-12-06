// 播放队列：播放条上的按钮打开的 popover（shadcn Popover 的外观），在按钮上方、
// 右边对齐。列出当前队列，正在播放的一首高亮；点一行跳到那首。
import { computed, List, type Signal, Text, untracked, View, windowSize } from "nsh";
import { t } from "nsh/i18n";
import { Button, Popover } from "nsh/base";
import { Library, Player } from "zeo-native";
import { IconButton, RADIUS_MD, Tip } from "../ui/components/Button";
import { CoverInitial, initialLetter } from "../ui/components/Cover";
import { Icon } from "../ui/icons/Icon";
import {
  BAR_SPACE,
  border,
  faint,
  fg,
  hover,
  mutedFg,
  popover,
  primary,
  STACK_GAP,
  topInset,
} from "../ui/theme";
import { coverFor, coversOn, cycleLoopMode, formatTime, libraryVersion, playback, queue } from "../store";

const ROW = 52;

/** 路径的最后一段（队列里不在曲库的曲目用它当标题）。 */
function lastSegment(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export function loopIcon(mode: string) {
  return mode === "single" ? "repeatOne" : mode === "random" ? "shuffle" : "repeat";
}

/** 队列按钮与它打开的弹层。`open` 由调用方持有（按钮的高亮也读它）。 */
export function QueueButton(props: { open: Signal<boolean> }) {
  const open = props.open;
  // 触发器由 popover 接管按压，所以是普通 View（nsh/base 的 Button 自己吃掉按压）。
  return (
    <Popover
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      placement="top"
      align="end"
      offset={12}
      margin={8}
      popupStyle={{
        // 宽度跟着窗口走：窄窗口不让弹层超出左右边距。
        width: Math.min(340, Math.max(240, windowSize().width - 40)),
        borderRadius: RADIUS_MD,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: popover(),
        overflow: "hidden",
      }}
      popupClass="shadow-md"
      trigger={
        <View
          role="button"
          accessibilityLabel={t("queue.title")}
          tooltip={<Tip text={t("queue.title")} />}
          class="transition-colors duration-150"
          style={{
            width: 32,
            height: 32,
            alignItems: "center",
            justifyContent: "center",
            borderRadius: RADIUS_MD,
            backgroundColor: open() ? hover() : undefined,
          }}
          hoverStyle={{ backgroundColor: hover() }}
          activeStyle={{ opacity: 0.8 }}
        >
          <Icon name="queue" size={16} color={open() ? primary() : mutedFg()} />
        </View>
      }
    >
      <If when={open()}>
        <QueuePanel open={open} />
      </If>
    </Popover>
  );
}

function QueuePanel(props: { open: Signal<boolean> }) {
  const count = computed(() => queue().length);
  // 序号列宽度随队列总曲目数位数自适应。
  const numW = computed(() => Math.max(String(Math.max(count(), 1)).length * 8, 24));
  const current = computed(() => playback().index);
  const start = Math.max(untracked(current), 0);
  return (
    <View
      style={{
        width: "100%",
        height: Math.min(560, Math.max(200, windowSize().height - topInset() - BAR_SPACE - 16)),
      }}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 8 }}>
        <View style={{ flex: 1, gap: STACK_GAP }}>
          <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: "600", color: fg() }}>{t("queue.title")}</Text>
          <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
            {count() === 0 ? t("queue.emptyCount") : t("queue.position", { current: Math.max(current(), 0) + 1, total: count() })}
          </Text>
        </View>
        <IconButton
          name={loopIcon(playback().loopMode)}
          size={14}
          label={t("player.loopMode")}
          tint={fg()}
          onPress={cycleLoopMode}
        />
        <IconButton name="close" size={13} label={t("queue.close")} tint={mutedFg()} onPress={() => props.open.set(false)} />
      </View>
      <View style={{ height: 1, backgroundColor: border() }} />
      <List
        each={queue()}
        keyExtractor={(_, i) => String(i)}
        estimatedItemSize={ROW}
        initialScrollIndex={start}
        contentStyle={{ paddingHorizontal: 8, paddingBottom: 8 }}
        style={{ flex: 1 }}
        empty={
          <View style={{ height: 160, alignItems: "center", justifyContent: "center", gap: 8 }}>
            <Icon name="queue" size={26} color={faint()} />
            <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{t("queue.emptyTitle")}</Text>
            <Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>{t("queue.emptyHint")}</Text>
          </View>
        }
      >
        {(id, index) => <QueueRow id={id} index={index} numW={numW} current={current} />}
      </List>
    </View>
  );
}

function QueueRow(props: { id: () => number; index: () => number; numW: () => number; current: () => number }) {
  const entry = computed(() => {
    libraryVersion();
    return Library.row(props.id());
  });
  const path = computed(() => Library.pathsOf([props.id()])[0] ?? "");
  const isCurrent = () => props.current() === props.index();
  const playing = () => isCurrent() && playback().playing;
  const title = () => entry()?.title ?? lastSegment(path());
  return (
    <Button
      accessibilityLabel={title()}
      selected={isCurrent()}
      selectedStyle={{ backgroundColor: hover() }}
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ opacity: 0.7 }}
      onPress={() => Player.jump(untracked(props.index))}
      style={{ height: ROW, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 10, borderRadius: RADIUS_MD }}
    >
      <View style={{ width: props.numW(), flexShrink: 0, alignItems: "center" }}>
        <If
          when={isCurrent()}
          else={
            <Text class="tabular-nums" style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: faint() }}>
              {String(props.index() + 1)}
            </Text>
          }
        >
          <Icon name={playing() ? "wave" : "play"} size={13} color={primary()} />
        </If>
      </View>
      <If when={coversOn()}>
        <CoverInitial
          src={coverFor(path(), 36)}
          letter={initialLetter(title(), path())}
          size={36}
          radius={6}
        />
      </If>
      <View style={{ flex: 1, minWidth: 0, gap: STACK_GAP }}>
        <Text
          class="transition-colors duration-300"
          style={{
            numberOfLines: 1,
            fontSize: 13,
            lineHeight: 13,
            fontWeight: "500",
            color: isCurrent() ? primary() : fg(),
          }}
        >
          {title()}
        </Text>
        <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>{entry()?.artist ?? ""}</Text>
      </View>
      <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
        {entry() ? formatTime(entry()!.duration) : ""}
      </Text>
    </Button>
  );
}

