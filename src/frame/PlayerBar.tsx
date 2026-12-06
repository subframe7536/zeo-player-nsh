// 底部浮动播放条：封面与曲名、播放控制与进度、音量与展开（原 ui-frame 的 bar.rs）。
import { computed, signal, type Signal, Text, View } from "nsh";
import { t } from "nsh/i18n";
import { Button, Popover } from "nsh/base";
import { Library, Player } from "zeo-native";
import { ArtistLinks } from "../ui/components/ArtistLinks";
import { ButtonShell, IconButton, RADIUS_MD } from "../ui/components/Button";
import { Cover } from "../ui/components/Cover";
import { Slider, SliderStyle } from "../ui/components/Slider";
import { Icon } from "../ui/icons/Icon";
import { PlayPause } from "../ui/icons/PlayPause";
import {
  BAR_MAX_W,
  bar,
  blackA,
  border,
  fg,
  hover,
  input,
  layoutWidth,
  likeRed,
  mutedFg,
  popover,
  primary,
  STACK_GAP,
  whiteA,
} from "../ui/theme";
import {
  coverForAlways,
  currentLiked,
  cycleLoopMode,
  formatTime,
  keyTipOf,
  playback,
  progressFraction,
  seekPreview,
  seekTo,
  setVolume,
  setVolumeLive,
  shownPlaying,
  shownTime,
  toggle,
  toggleLikeCurrent,
  toggleMute,
  volume,
} from "../store";
import { loopIcon, QueueButton } from "./Queue";

/** 左右两段的宽度：窗口变窄时一起收缩（等宽，播放控制保持居中）。 */
function sideWidth(): number {
  const w = layoutWidth();
  return w >= 1080 ? 232 : w >= 900 ? 180 : 112;
}
/** 音量滑条只在两边够宽时显示（窄了只剩静音图标）。 */
const fitsVolume = () => layoutWidth() >= 1080;
/** 进度条两侧的时间（窄了只留滑条）。 */
const fitsTimes = () => layoutWidth() >= 720;

export interface PlayerBarProps {
  onExpand: () => void;
  queueOpen: Signal<boolean>;
}

export function PlayerBar(props: PlayerBarProps) {
  const hasTrack = () => playback().path != null;
  const duration = () => playback().duration;
  // 当前曲目的艺术家名（按设置的艺术家分隔符拆开；拆不出整串当一个名）。
  const artistNames = computed(() => Library.splitArtists(playback().artist));
  return (
    // 栏体限宽：窗口更宽时外层绝对定位容器负责居中，左右 / 底部 16 的留白不变。容器
    // 本身不吃事件，否则比栏体宽出的两翼会挡住下面列表的点击与滚动。
    <View style={{ position: "absolute", left: 16, right: 16, bottom: 16, alignItems: "center", pointerEvents: "box-none" }}>
      <View
        class="shadow-lg backdrop-blur-[24px] transition-colors duration-300"
        style={{
          width: "100%",
          maxWidth: BAR_MAX_W,
          height: 76,
          flexDirection: "row",
          alignItems: "center",
          gap: 16,
          paddingHorizontal: 14,
          borderRadius: 16,
          backgroundColor: bar(),
          borderWidth: 1,
          borderColor: border(),
        }}
      >
        {/* 当前曲目 */}
        <View style={{ width: sideWidth(), flexDirection: "row", alignItems: "center", gap: 12, minWidth: 0 }}>
          <Button
            accessibilityLabel={t("player.openNowPlaying")}
            style={{ borderRadius: RADIUS_MD }}
            activeStyle={{ opacity: 0.7 }}
            onPress={() => props.onExpand()}
          >
            {/* 悬停封面：压一层半透明暗色，中间浮出展开图标（遮罩自己不吃事件）。 */}
            <View class="group">
              <Cover
                class="shadow-sm"
                src={playback().path != null ? coverForAlways(playback().path!, 48) : null}
                size={48}
                radius={RADIUS_MD}
              />
              <View
                class="opacity-0 group-hover:opacity-100 transition-opacity duration-150"
                style={{
                  position: "absolute",
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  alignItems: "center",
                  justifyContent: "center",
                  borderRadius: RADIUS_MD,
                  backgroundColor: blackA(0.45),
                  pointerEvents: "none",
                }}
              >
                <Icon name="expand" size={18} color={whiteA(0.95)} />
              </View>
            </View>
          </Button>
          <View style={{ flex: 1, minWidth: 0, gap: STACK_GAP }}>
            <Text style={{ numberOfLines: 1, fontSize: 14, lineHeight: 14, fontWeight: "600", color: fg() }}>
              {hasTrack() ? playback().title : t("player.notPlaying")}
            </Text>
            <If
              when={hasTrack() && playback().error == null}
              else={
                <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                  {playback().error ?? (hasTrack() ? "" : t("player.pickTrack"))}
                </Text>
              }
            >
              <ArtistLinks artists={artistNames()} size={12} />
            </If>
          </View>
        </View>

        {/* 播放控制与进度 */}
        <View style={{ flex: 1, minWidth: 0, alignItems: "center", gap: 2 }}>
          <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 10 }}>
            <IconButton
              name={loopIcon(playback().loopMode)}
              size={14}
              label={t("player.loopMode")}
              tint={fg()}
              tip={keyTipOf(t("player.loopTip"), "loop_mode")}
              onPress={cycleLoopMode}
            />
            <IconButton
              name="prevLine"
              size={15}
              label={t("player.prev")}
              tint={fg()}
              tip={keyTipOf(t("player.prev"), "prev")}
              onPress={() => Player.prev()}
            />
            {/* 播放键没有底色、图标在播放与暂停之间形变。 */}
            <ButtonShell
              variant="ghost"
              size="icon-lg"
              accessibilityLabel={t("player.playPause")}
              class="transition-transform duration-120"
              activeStyle={{ transform: [{ scale: 0.92 }] }}
              onPress={toggle}
            >
              <PlayPause size={28} playing={shownPlaying()} color={fg()} />
            </ButtonShell>
            <IconButton
              name="nextLine"
              size={15}
              label={t("player.next")}
              tint={fg()}
              tip={keyTipOf(t("player.next"), "next")}
              onPress={() => Player.next()}
            />
            <IconButton
              name={currentLiked() ? "heartFilled" : "heart"}
              size={14}
              label={t("player.like")}
              tint={likeRed()}
              tip={keyTipOf(t("player.like"), "like")}
              onPress={toggleLikeCurrent}
            />
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10, width: "100%", maxWidth: 560 }}>
            <If when={fitsTimes()}>
              <Text class="tabular-nums" style={{ width: 40, textAlign: "right", fontSize: 11, lineHeight: 11, color: mutedFg() }}>
                {formatTime(shownTime())}
              </Text>
            </If>
            <Slider
              look={SliderStyle.HORIZONTAL}
              label={t("player.seek")}
              fraction={progressFraction()}
              track={input()}
              fill={fg()}
              thumb={fg()}
              onMove={(f) => seekPreview.set(f * duration())}
              onRelease={(f) => (hasTrack() ? seekTo(f * duration()) : seekPreview.set(null))}
              style={{ flex: 1 }}
            />
            <If when={fitsTimes()}>
              <Text class="tabular-nums" style={{ width: 40, fontSize: 11, lineHeight: 11, color: mutedFg() }}>
                {formatTime(duration())}
              </Text>
            </If>
          </View>
        </View>

        {/* 音量、队列、全屏 */}
        <View style={{ width: sideWidth(), flexDirection: "row", alignItems: "center", justifyContent: "flex-end", gap: 6 }}>
          <If when={fitsVolume()} else={<VolumePopover />}>
            <VolumeInline />
          </If>
          <QueueButton open={props.queueOpen} />
          <IconButton
            name="expand"
            size={14}
            label={t("player.fullScreen")}
            tint={mutedFg()}
            tip={keyTipOf(t("player.fullScreen"), "full_screen")}
            onPress={() => props.onExpand()}
          />
        </View>
      </View>
    </View>
  );
}

/** 宽窗口：静音键 + 96 宽的音量滑条。拖动中的本地音量让图标跟手，状态与媒体会话
 * 留到抬起时 `setVolume` 一次。 */
function VolumeInline() {
  const live = signal<number | null>(null);
  const shown = () => live() ?? volume();
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
      <IconButton name={shown() <= 0 ? "mute" : "volume"} size={16} label={t("player.mute")} tint={mutedFg()} tip={t("player.mute")} onPress={toggleMute} />
      <Slider
        look={SliderStyle.HORIZONTAL}
        label={t("player.volume")}
        fraction={volume()}
        track={input()}
        fill={mutedFg()}
        thumb={fg()}
        onMove={(f) => {
          live.set(f);
          setVolumeLive(f);
        }}
        onRelease={(f) => {
          setVolume(f);
          live.set(null);
        }}
        style={{ width: 96 }}
      />
    </View>
  );
}

/** 窄窗口（音量滑条放不下）：按钮打开与队列一样的 popover，里面是竖向音量滑条与
 * 静音键。触发器用普通 View（nsh/base 的 Button 会吃掉按压，popover 收不到）。 */
function VolumePopover() {
  const open = signal(false);
  const live = signal<number | null>(null);
  const shown = () => live() ?? volume();
  const glyph = () => (shown() <= 0 ? "mute" : "volume");
  return (
    <Popover
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      placement="top"
      align="center"
      offset={12}
      margin={8}
      popupClass="shadow-md"
      popupStyle={{ borderRadius: RADIUS_MD, borderWidth: 1, borderColor: border(), backgroundColor: popover(), overflow: "hidden" }}
      trigger={
        <View
          role="button"
          accessibilityLabel={t("player.volume")}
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
          <Icon name={glyph()} size={16} color={open() ? primary() : mutedFg()} />
        </View>
      }
    >
      <View style={{ alignItems: "center", paddingHorizontal: 8, paddingVertical: 10, gap: 8 }}>
        <Slider
          look={SliderStyle.VERTICAL}
          label={t("player.volume")}
          fraction={volume()}
          track={input()}
          fill={mutedFg()}
          thumb={fg()}
          onMove={(f) => {
            live.set(f);
            setVolumeLive(f);
          }}
          onRelease={(f) => {
            setVolume(f);
            live.set(null);
          }}
          style={{ height: 112 }}
        />
        <IconButton name={glyph()} size={15} label={t("player.mute")} tint={mutedFg()} onPress={toggleMute} />
      </View>
    </Popover>
  );
}
