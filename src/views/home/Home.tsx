// 「首页」（原 ui-view-home）：时段问候头部、随机推荐、最近播放、热门艺术家、新添加。
// 「播放了多少」按引擎实际播出的帧数算——拖动进度条不算听过；阈值在设置 →「播放」
// →「播放统计」里调。
import { cleanup, computed, effect, Scroll, type Signal, signal, Text, token, untracked, View } from "nsh";
import { t } from "nsh/i18n";
import { Button } from "nsh/base";
import { Browse, type HomeStats, Library } from "zeo-native";
import { IconButton } from "../../ui/components/Button";
import { Cover, CoverInitial, initialLetter } from "../../ui/components/Cover";
import { EmptyState } from "../../ui/components/Page";
import { COLUMNS_ALL, contentBreak, TrackColumns, trackRow, TrackRowView } from "../../ui/components/Tracks";
import { Icon } from "../../ui/icons/Icon";
import {
  alpha,
  bg,
  BAR_SPACE,
  CARD_ART_GAP,
  CARD_ART_RADIUS,
  CARD_PAD,
  CARD_RADIUS,
  faint,
  fg,
  hover,
  mutedFg,
  PAGE_HEADER_PB,
  PAGE_TITLE,
  PAGE_X,
  primary,
  primaryFg,
  STACK_GAP,
} from "../../ui/theme";
import { coverFor, coversOn, libraryVersion, openArtist, playList, queueAdd } from "../../store";
import { Avatar, libraryEmpty } from "../browse/Browse";
import { NoLibrary } from "../base/TrackList";
import { TrackMenu } from "../base/TrackMenu";

/** 随机推荐一批的首数。 */
const FEATURED_N = 5;
/** 取封面缩略图的名义边长。 */
const CARD_ART = 160;
/** 网格每列的最小宽度（含卡片内边距）。 */
const MIN_CARD_W = 184;
/** 节间距。 */
const SECTION_GAP = 40;

/** 千分位。 */
function grouped(n: number): string {
  return String(Math.trunc(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** 时段问候：按本地小时分五档。 */
function greeting(hour: number): string {
  if (hour >= 5 && hour <= 10) return t("home.greeting.morning");
  if (hour >= 11 && hour <= 13) return t("home.greeting.noon");
  if (hour >= 14 && hour <= 17) return t("home.greeting.afternoon");
  if (hour >= 18 && hour <= 22) return t("home.greeting.evening");
  return t("home.greeting.night");
}

/** 问候下的副文案，跟着时段换。 */
function tagline(hour: number): string {
  if (hour >= 5 && hour <= 10) return t("home.subtitle.morning");
  if (hour >= 11 && hour <= 13) return t("home.subtitle.noon");
  if (hour >= 14 && hour <= 17) return t("home.subtitle.afternoon");
  if (hour >= 18 && hour <= 22) return t("home.subtitle.evening");
  return t("home.subtitle.night");
}

const EMPTY_STATS: HomeStats = { weekSecs: 0, weekLikes: 0, streak: 0, recent: [], newAdded: [], hotArtists: [] };

export function HomePage() {
  // 随机推荐的一批：进页与曲库成员变化时各抽一次（批里的曲目还在曲库就不动），
  // 卡上「换一批」手动重抽。
  const featured = signal<number[]>([]);
  effect(() => {
    libraryVersion();
    untracked(() => {
      const batch = featured();
      const rows = Library.rows(batch);
      const empty = Library.count() === 0;
      if ((batch.length === 0) !== empty || rows.length !== batch.length) featured.set(Browse.pick(FEATURED_N));
    });
  });

  // 播放统计：进页先读一次；引擎每记一次播放、入库表每对账一次重读。两秒轮询代次，
  // 顺手刷新小时（问候语跨整点自动换）。
  const stats = signal<HomeStats>(EMPTY_STATS);
  const hour = signal(Browse.localHour());
  const reload = () => void Browse.homeStats().then((v) => stats.set(v));
  reload();
  let seen = Browse.statsGeneration();
  const timer = setInterval(() => {
    hour.set(Browse.localHour());
    const g = Browse.statsGeneration();
    if (g !== seen) {
      seen = g;
      reload();
    }
  }, 2000);
  cleanup(() => clearInterval(timer));

  return (
    <View style={{ flex: 1 }}>
      <If when={!libraryEmpty()} else={<NoLibrary />}>
        <View style={{ flex: 1 }}>
          <HomeHero stats={stats} hour={hour} />
          <Scroll style={{ flex: 1 }}>
            <View style={{ paddingHorizontal: PAGE_X, paddingBottom: BAR_SPACE, gap: SECTION_GAP }}>
              <FeaturedCard featured={featured} />
              <Recent stats={stats} />
              <HotArtists stats={stats} />
              <NewAdded stats={stats} />
            </View>
          </Scroll>
        </View>
      </If>
    </View>
  );
}

/** 头部指标：大数字 + 小单位，下面一行 muted 标签。 */
function Metric(props: { value: string; unit: string; label: string }) {
  return (
    <View style={{ gap: 6, alignItems: "flex-end" }}>
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 3 }}>
        <Text class="tabular-nums" style={{ fontSize: 24, lineHeight: 24, fontWeight: "700", color: fg() }}>
          {props.value}
        </Text>
        <Text style={{ fontSize: 13, lineHeight: 16, color: mutedFg() }}>{props.unit}</Text>
      </View>
      <Text style={{ fontSize: 12, lineHeight: 12, color: faint() }}>{props.label}</Text>
    </View>
  );
}

/** 头部：时段问候 + 本周时长 / 新增收藏 / 连续收听；兼任窗口拖动区。 */
function HomeHero(props: { stats: () => HomeStats; hour: () => number }) {
  return (
    <View
      desktop={{ windowDrag: true }}
      style={{ flexDirection: "row", alignItems: "flex-end", paddingHorizontal: PAGE_X, paddingBottom: PAGE_HEADER_PB + 8 }}
    >
      <View style={{ gap: 8 }}>
        <Text style={{ fontSize: PAGE_TITLE, lineHeight: PAGE_TITLE, fontWeight: "700", color: fg() }}>
          {greeting(props.hour())}
        </Text>
        <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{tagline(props.hour())}</Text>
      </View>
      <View style={{ flex: 1 }} />
      <View style={{ flexDirection: "row", alignItems: "flex-end", gap: 32 }}>
        <Metric value={(props.stats().weekSecs / 3600).toFixed(1)} unit="h" label={t("home.weekHours")} />
        <Metric value={grouped(props.stats().weekLikes)} unit={t("home.unitTracks")} label={t("home.weekLikes")} />
        <Metric value={grouped(props.stats().streak)} unit={t("home.unitDays")} label={t("home.streak")} />
      </View>
    </View>
  );
}

function SectionTitle(props: { title: string }) {
  return <Text style={{ fontSize: 20, lineHeight: 20, fontWeight: "700", color: fg() }}>{props.title}</Text>;
}

/** 网格容器宽：内容两侧各让 `PAGE_X - CARD_PAD`。 */
const gridWidth = () => contentBreak() - 2 * (PAGE_X - CARD_PAD);
/** 列数：每列至少 `MIN_CARD_W`，2–8 列。 */
const gridCols = () => Math.min(8, Math.max(2, Math.floor(gridWidth() / MIN_CARD_W)));
/** 一张卡的宽：列宽取整并让出 1 pt，避免浮点累计误差把最后一列挤到下一行。 */
const cardW = () => Math.floor(gridWidth() / gridCols()) - 1;

/** 响应式卡片网格：卡宽按列数均分、放不下折行。 */
function CardGrid(props: { id: string; children: unknown }) {
  return (
    <View testID={props.id} style={{ flexDirection: "row", flexWrap: "wrap", marginHorizontal: -CARD_PAD }}>
      {props.children as never}
    </View>
  );
}

function CardShell(props: { label: string; center?: boolean; onPress: () => void; children: unknown }) {
  return (
    <Button
      accessibilityLabel={props.label}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: hover() }}
      activeStyle={{ opacity: 0.75 }}
      style={{
        width: cardW(),
        flexShrink: 0,
        gap: CARD_ART_GAP,
        alignItems: props.center ? "center" : "flex-start",
        padding: CARD_PAD,
        borderRadius: CARD_RADIUS,
      }}
    >
      {props.children as never}
    </Button>
  );
}

/** 随机推荐：一批随机曲目的小歌单卡 + 右侧编号列表（行即播）。 */
function FeaturedCard(props: { featured: Signal<number[]> }) {
  const rows = computed(() => {
    libraryVersion();
    return Library.rows(props.featured());
  });
  const reroll = () => props.featured.set(Browse.pick(FEATURED_N));
  return (
    <If when={rows().length > 0}>
      <View
        style={{
          flexDirection: "row",
          alignItems: "center",
          gap: 28,
          padding: 24,
          borderRadius: 20,
          backgroundColor: alpha(primary(), 0.08),
        }}
      >
        <If when={coversOn()}>
          <Cover class="shadow-md" src={coverFor(rows()[0].path, 400)} size={176} radius={12} />
        </If>
        <View style={{ flex: 1, minWidth: 0, alignItems: "flex-start", gap: 12 }}>
          <View style={{ paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, backgroundColor: bg() }}>
            <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{t("home.localLibrary")}</Text>
          </View>
          <Text style={{ numberOfLines: 2, fontSize: 24, lineHeight: 30, fontWeight: "700", color: fg() }}>
            {t("home.pickedTrack", { title: rows()[0].title })}
          </Text>
          <View style={{ height: 4 }} />
          <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
            <Button
              accessibilityLabel={t("home.playNow")}
              onPress={() => playList(untracked(props.featured), 0)}
              hoverStyle={{ opacity: 0.85 }}
              style={{
                height: 38,
                paddingHorizontal: 18,
                borderRadius: 9999,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: primary(),
              }}
            >
              <Icon name="play" size={14} color={primaryFg()} />
              <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: "600", color: primaryFg() }}>{t("home.playNow")}</Text>
            </Button>
            <Button
              accessibilityLabel={t("home.addToQueue")}
              onPress={() => queueAdd(untracked(props.featured))}
              hoverStyle={{ opacity: 0.85 }}
              style={{
                height: 38,
                paddingHorizontal: 18,
                borderRadius: 9999,
                flexDirection: "row",
                alignItems: "center",
                gap: 6,
                backgroundColor: token("secondary"),
              }}
            >
              <Icon name="plus" size={14} color={fg()} />
              <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: "600", color: fg() }}>{t("home.addToQueue")}</Text>
            </Button>
            <IconButton name="shuffle" size={15} label={t("home.reroll")} tint={mutedFg()} onPress={reroll} />
          </View>
        </View>
        {/* 列直接当卡片的 flex 子项：整列 ≤ 卡宽 40%、贴右缘；窄（< 880）不显示。 */}
        <View
          style={{
            flex: 1,
            minWidth: 0,
            maxWidth: "40%",
            marginLeft: "auto",
            justifyContent: "center",
            gap: 2,
            display: contentBreak() < 880 ? "none" : undefined,
          }}
        >
          <Each of={rows().slice(0, FEATURED_N)} key="index">
            {(t, i) => (
              <View
                role="button"
                accessibilityLabel={t().title}
                onPress={() => playList(untracked(props.featured), untracked(i))}
                hoverStyle={{ backgroundColor: hover() }}
                style={{ height: 36, flexDirection: "row", alignItems: "center", gap: 12, paddingHorizontal: 12, borderRadius: 8 }}
              >
                <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: faint() }}>
                  {String(i() + 1).padStart(2, "0")}
                </Text>
                <Text
                  style={{ flex: 1, minWidth: 0, numberOfLines: 1, fontSize: 14, lineHeight: 14, fontWeight: "500", color: fg() }}
                >
                  {t().title}
                </Text>
                {/* 艺术家先省略：封顶 240、收缩权重×2、允许缩到 0。 */}
                <Text
                  style={{
                    minWidth: 0,
                    maxWidth: 240,
                    flexShrink: 2,
                    numberOfLines: 1,
                    textAlign: "right",
                    fontSize: 13,
                    lineHeight: 13,
                    color: mutedFg(),
                  }}
                >
                  {t().artist}
                </Text>
              </View>
            )}
          </Each>
        </View>
      </View>
    </If>
  );
}

/** 最近播放：推荐同款卡排成网格；点卡以本节为队列从本卡开始播。空榜出空态。 */
function Recent(props: { stats: () => HomeStats }) {
  const rows = computed(() => {
    libraryVersion();
    return Library.rows(props.stats().recent);
  });
  return (
    <If
      when={rows().length > 0}
      else={
        <View style={{ height: 240 }}>
          <EmptyState
            icon="wave"
            title={t("home.noHistoryTitle")}
            body={t("home.noHistoryBody")}
          />
        </View>
      }
    >
      <View style={{ gap: 16 }}>
        <SectionTitle title={t("home.recentPlayed")} />
        <CardGrid id="home-recent-grid">
          <Each of={rows()} key={(t) => t.id}>
            {(t, i) => (
              <CardShell label={t().title} onPress={() => playList(untracked(rows).map((r) => r.id), untracked(i))}>
                <If when={coversOn()}>
                  <CoverInitial
                    src={coverFor(t().path, CARD_ART)}
                    letter={initialLetter(t().title, t().path)}
                    radius={CARD_ART_RADIUS}
                  />
                </If>
                <View style={{ width: "100%", paddingHorizontal: 2, gap: STACK_GAP }}>
                  <Text style={{ numberOfLines: 1, fontSize: 14, lineHeight: 14, fontWeight: "600", color: fg() }}>
                    {t().title}
                  </Text>
                  <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>{t().artist}</Text>
                </View>
              </CardShell>
            )}
          </Each>
        </CardGrid>
      </View>
    </If>
  );
}

/** 热门艺术家：居中头像 + 名 +「N 首」；点卡进「艺术家」详情。 */
function HotArtists(props: { stats: () => HomeStats }) {
  return (
    <If when={props.stats().hotArtists.length > 0}>
      <View style={{ gap: 16 }}>
        <SectionTitle title={t("home.hotArtists")} />
        <CardGrid id="home-artists-grid">
          <Each of={props.stats().hotArtists} key={(a) => a.name}>
            {(a) => (
              <CardShell label={a().name} center onPress={() => openArtist(untracked(a).name)}>
                <If when={coversOn()}>
                  <Avatar cover={a().cover ?? null} name={a().name} />
                </If>
                <View style={{ width: "100%", alignItems: "center", gap: STACK_GAP }}>
                  <Text style={{ numberOfLines: 1, fontSize: 14, lineHeight: 14, fontWeight: "600", color: fg() }}>
                    {a().name}
                  </Text>
                  <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>{t("home.artistTracks", { count: a().count })}</Text>
                </View>
              </CardShell>
            )}
          </Each>
        </CardGrid>
      </View>
    </If>
  );
}

/** 「新添加」：最近入库的曲目，与曲库页相同的曲目行（双击播放、右键菜单）。行距用
 * `marginHorizontal: -12` 抵到与曲库页同一内容线。 */
function NewAdded(props: { stats: () => HomeStats }) {
  const ids = computed(() => {
    libraryVersion();
    return Library.rows(props.stats().newAdded).map((r) => r.id);
  });
  return (
    <If when={ids().length > 0}>
      <View style={{ gap: 16 }}>
        <SectionTitle title={t("home.newAdded")} />
        <View>
          <TrackColumns cols={COLUMNS_ALL} style={{ marginHorizontal: -12 }} />
          <Each of={ids()}>
            {(id, i) => {
              const track = trackRow(id);
              const play = () => playList(untracked(ids), untracked(i));
              return (
                <TrackMenu path={() => track()?.path ?? null} play={play}>
                  <TrackRowView
                    track={track}
                    number={() => String(i() + 1)}
                    cols={COLUMNS_ALL}
                    onPlay={play}
                    style={{ marginHorizontal: -12 }}
                  />
                </TrackMenu>
              );
            }}
          </Each>
        </View>
      </View>
    </If>
  );
}
