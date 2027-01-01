import { Text, View, Scroll, locale, untracked, signal, windowSize } from 'nsh'
// Settings dialog (formerly ui-view-settings's lib.rs / nav.rs / catalog.rs): left column has search box
// and categories, right column shows sections for the selected category; when searching, left lists matching
// sections and right shows only matching sections.
import type { JSX } from 'nsh'
import { Button } from 'nsh/base'
import { t } from 'nsh/i18n'

import { SearchField } from '../../components/forms/Fields'
import { Icon } from '../../components/icons/Icon'
import type { IconName } from '../../components/icons/Icon'
import { IconButton } from '../../components/ui/Button'
import { Modal } from '../../components/ui/Dialog'
import { useWindowUi } from '../../hooks/useWindowUi'
import type { Pane } from '../../hooks/useWindowUi'
import { RADIUS_LG } from '../../styles/control'
import {
  alpha,
  primary,
  sidebarFg,
  fg,
  faint,
  sidebar,
  mutedFg,
  border,
  bg,
} from '../../styles/theme'
import { ShortcutsSection } from '../shortcuts/ShortcutsSection'

import { AppSection, UpdateSection, ProxySection, WelcomeSection } from './About'
import {
  LanguageSection,
  AppearanceSection,
  BackdropSection,
  AccentSection,
  FontSection,
} from './Appearance'
import {
  FoldersSection,
  LibrarySection,
  FilterSection,
  DeleteSection,
  LocalCoversSection,
  ListCoversSection,
  LyricsAlignSection,
  LyricsTimestampsSection,
  LyricsBlurSection,
  LyricsOffsetSection,
  LyricsSourceSection,
  WindowSection,
  WaveformSection,
} from './General'
import {
  ArtistSeparatorsSection,
  GenreSeparatorsSection,
  MatchPrefsSection,
  FfmpegSection,
} from './Other'
import {
  FadeSection,
  StatsSection,
  DeviceSection,
  ShuffleSkipSection,
  ReplayGainSection,
  EqSection,
} from './Playback'

const paneTitle = (p: Pane): string => t(`settings.panes.${p}`)

const PANE_GLYPH: Record<Pane, IconName> = {
  library: 'folder',
  playback: 'play',
  lyrics: 'note',
  covers: 'disc',
  window: 'monitor',
  shortcuts: 'keyboard',
  other: 'more',
  appearance: 'sun',
  about: 'info',
}

const GROUPS: Array<['general' | 'metadata' | 'about', Array<Pane>]> = [
  ['general', ['appearance', 'library', 'playback', 'shortcuts', 'window']],
  ['metadata', ['lyrics', 'covers', 'other']],
  ['about', ['about']],
]

const ALL_PANES = GROUPS.flatMap(([, p]) => p)

/** A settings section and its search keywords. */
interface Section {
  pane: Pane
  title: () => string
  keys: string
  build: () => JSX.Element
}

const SECTIONS: Array<Section> = [
  {
    pane: 'library',
    title: () => t('settings.library.foldersTitle'),
    keys: 'music folders add directory drop root 添加 文件夹 目录 拖放 根目录 mp3 flac wav m4a aac alac ogg opus wv wavpack ape aiff cue',
    build: FoldersSection,
  },
  {
    pane: 'library',
    title: () => t('settings.library.libraryTitle'),
    keys: 'library scan rebuild index watch folder changes stats tracks albums artists duration cache 扫描更新 重建曲库 索引 监视 文件夹变化 自动 统计 曲目 专辑 艺术家 歌手 总时长 缓存',
    build: LibrarySection,
  },
  {
    pane: 'library',
    title: () => t('settings.library.filterTitle'),
    keys: 'audio filter threshold duration size short sec kb 过滤 阈值 时长 大小 短音频 小文件 秒 KB 采样 铃声',
    build: FilterSection,
  },
  {
    pane: 'library',
    title: () => t('settings.library.deleteTitle'),
    keys: 'delete permanently trash recycle bin context menu 删除 文件 回收站 永久删除 直接删除 曲目 右键 菜单',
    build: DeleteSection,
  },
  {
    pane: 'covers',
    title: () => t('settings.covers.localTitle'),
    keys: 'cover art image local sidecar embedded prefer 封面 图片 本地 同名 内嵌 优先 来源 cover jpg jpeg png webp 专辑',
    build: LocalCoversSection,
  },
  {
    pane: 'covers',
    title: () => t('settings.covers.listTitle'),
    keys: 'show covers list memory decode scroll placeholder 封面 列表 显示 开关 省内存 解码 滚动 占位 首字',
    build: ListCoversSection,
  },
  {
    pane: 'playback',
    title: () => t('settings.playback.fadeTitle'),
    keys: 'fade crossfade volume play pause switch ms gapless 播放 音量 渐变 切歌 暂停 毫秒 时长 无缝',
    build: FadeSection,
  },
  {
    pane: 'playback',
    title: () => t('settings.playback.statsTitle'),
    keys: 'play stats count home threshold percent seconds 统计 播放次数 首页 排行 阈值 百分比 秒 听过',
    build: StatsSection,
  },
  {
    pane: 'playback',
    title: () => t('settings.playback.deviceTitle'),
    keys: 'output device headphones unplug pause bluetooth 输出 设备 耳机 拔出 暂停 默认设备 声卡 蓝牙',
    build: DeviceSection,
  },
  {
    pane: 'playback',
    title: () => t('settings.playback.skipTitle'),
    keys: 'shuffle random skip skipped weight next reset 随机 随机播放 跳过 切歌 权重 降权 下一首 重置',
    build: ShuffleSkipSection,
  },
  {
    pane: 'playback',
    title: () => t('settings.playback.rgTitle'),
    keys: 'replaygain loudness normalize album track preamp clip peak 回放增益 音量 标准化 响度 专辑 曲目 预放大 削波 峰值',
    build: ReplayGainSection,
  },
  {
    pane: 'shortcuts',
    title: () => t('settings.panes.shortcuts'),
    keys: '快捷键 自定义 按键 键位 绑定 重新映射 改键 播放 切歌 音量 页面 keyboard shortcut hotkey keybind',
    build: ShortcutsSection,
  },
  {
    pane: 'playback',
    title: () => t('settings.playback.eqTitle'),
    keys: '均衡器 eq equalizer bands bass treble preset pop rock jazz classical vocal 频段 低音 高音 预设 流行 摇滚 爵士 古典 人声',
    build: EqSection,
  },
  {
    pane: 'lyrics',
    title: () => t('settings.lyrics.alignTitle'),
    keys: 'lyrics align left center right fullscreen 歌词 全屏 左对齐 居中 右对齐 对齐方式',
    build: LyricsAlignSection,
  },
  {
    pane: 'lyrics',
    title: () => t('settings.lyrics.timestampsTitle'),
    keys: 'lyrics timestamps line hover seek 歌词 时间戳 行 悬停 时间 跳转 timestamp',
    build: LyricsTimestampsSection,
  },
  {
    pane: 'lyrics',
    title: () => t('settings.lyrics.blurTitle'),
    keys: 'lyrics blur clear fullscreen performance 歌词 模糊 清晰 全屏 性能 blur',
    build: LyricsBlurSection,
  },
  {
    pane: 'lyrics',
    title: () => t('settings.lyrics.offsetTitle'),
    keys: 'lyrics offset global earlier later sync bluetooth delay 歌词 偏移 全局 提前 延后 同步 offset 蓝牙 延迟',
    build: LyricsOffsetSection,
  },
  {
    pane: 'lyrics',
    title: () => t('settings.lyrics.localTitle'),
    keys: 'lyrics local lrc sidecar embedded prefer 歌词 本地 lrc 同名 内嵌 优先 来源',
    build: LyricsSourceSection,
  },
  {
    pane: 'window',
    title: () => t('settings.window.closeTitle'),
    keys: 'close window minimize tray icon colored color svg png quit 彩色 图标 ask remember size position menu bar title track double click 双击 打开 显示 关闭 窗口 最小化 托盘 退出 询问 记住 大小 位置 恢复 菜单栏 曲名 标题',
    build: WindowSection,
  },
  {
    pane: 'other',
    title: () => t('settings.other.artistSepTitle'),
    keys: 'artist separator split semicolon slash 艺术家 歌手 分隔符 分号 顿号 斜杠 拆分',
    build: ArtistSeparatorsSection,
  },
  {
    pane: 'other',
    title: () => t('settings.other.genreSepTitle'),
    keys: 'genre tag separator split semicolon slash 流派 标签 分隔符 分号 顿号 斜杠 拆分',
    build: GenreSeparatorsSection,
  },
  {
    pane: 'other',
    title: () => t('settings.other.matchTitle'),
    keys: 'online match auto batch source strategy fields overwrite cover lyrics 在线 匹配 自动匹配 批量 数据源 平台 智能聚合 严格 宽松 写入字段 覆盖 封面 歌词 lrc 同名 QM NCM KGM KWM MusicBrainz',
    build: MatchPrefsSection,
  },
  {
    pane: 'other',
    title: () => t('settings.other.ffmpegTitle'),
    keys: 'ffmpeg convert format encode mp3 aac alac opus vorbis ogg m4a path 转换 格式 编码 路径 可执行文件',
    build: FfmpegSection,
  },
  {
    pane: 'appearance',
    title: () => t('settings.language.title'),
    keys: 'language locale english chinese 语言 简体中文 英文 跟随系统',
    build: LanguageSection,
  },
  {
    pane: 'appearance',
    title: () => t('settings.appearance.title'),
    keys: 'appearance light dark system theme follow 浅色 深色 系统 主题 颜色 跟随',
    build: AppearanceSection,
  },
  {
    pane: 'appearance',
    title: () => t('settings.appearance.backdropTitle'),
    keys: 'window material backdrop mica alt acrylic vibrancy translucent blur 窗口 材质 毛玻璃 亚克力 半透明 背景 主题',
    build: BackdropSection,
  },
  {
    pane: 'appearance',
    title: () => t('settings.appearance.accentTitle'),
    keys: 'accent color monochrome red orange green blue purple cover custom hex 主题色 颜色 强调色 黑白 红 橙 绿 蓝 紫 封面 自动 自定义 代码',
    build: AccentSection,
  },
  {
    pane: 'appearance',
    title: () => t('settings.appearance.fontTitle'),
    keys: 'font system installed preview glyph 字体 系统字体 已安装 预览 字形',
    build: FontSection,
  },
  {
    pane: 'appearance',
    title: () => t('settings.lyrics.waveformTitle'),
    keys: 'waveform progress bar fullscreen player 波形 进度条 全屏 播放 waveform 普通 性能',
    build: WaveformSection,
  },
  {
    pane: 'about',
    title: () => t('settings.about.appTitle'),
    keys: 'about version build name homepage github license 关于 版本 版本号 名称 主页 项目 仓库 开源 许可证',
    build: AppSection,
  },
  {
    pane: 'about',
    title: () => t('settings.about.updateTitle'),
    keys: 'update check upgrade download install restart auto mirror github 更新 检查更新 升级 新版本 下载 安装 重启 自动检查 更新地址 镜像 mirror',
    build: UpdateSection,
  },
  {
    pane: 'about',
    title: () => t('settings.about.proxyTitle'),
    keys: 'proxy server network http https socks5 system direct update download 代理 服务器 网络 系统代理 自定义 直连 更新 下载',
    build: ProxySection,
  },
  {
    pane: 'about',
    title: () => t('settings.about.welcomeTitle'),
    keys: 'welcome guide tour onboarding reopen 欢迎 指南 引导 新手 教程 首次 入门 重新查看',
    build: WelcomeSection,
  },
]

const matches = (q: string, s: string) => s.toLowerCase().includes(q)

/** Category hit: matches category name, or any of its sections' title/keywords. */
const paneHits = (q: string, p: Pane) =>
  matches(q, paneTitle(p)) ||
  SECTIONS.some((s) => s.pane === p && (matches(q, s.title()) || matches(q, s.keys)))

/** Section visibility in right column: show all sections if category name matched, otherwise filter by title/keywords. */
const sectionHits = (q: string, s: Section) =>
  matches(q, paneTitle(s.pane)) || matches(q, s.title()) || matches(q, s.keys)

/** Left-column category row (matches main sidebar NavRow style). */
function PaneRow(props: { pane: Pane }) {
  const { settingsPane } = useWindowUi()
  const active = () => settingsPane() === props.pane
  return (
    <Button
      accessibilityLabel={paneTitle(props.pane)}
      accessibilityState={{ selected: active() }}
      onPress={() => settingsPane.set(props.pane)}
      hoverStyle={{ backgroundColor: alpha(primary(), 0.08) }}
      activeStyle={{ opacity: 0.7 }}
      style={{
        height: 32,
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        borderRadius: 8,
        backgroundColor: active() ? alpha(primary(), 0.12) : undefined,
      }}
    >
      <Icon name={PANE_GLYPH[props.pane]} size={15} color={active() ? primary() : sidebarFg()} />
      <Text
        style={{
          fontSize: 13,
          lineHeight: 13,
          fontWeight: '500',
          color: active() ? fg() : sidebarFg(),
        }}
      >
        {paneTitle(props.pane)}
      </Text>
    </Button>
  )
}

/** Search result row: section title + parent category; selects that category on press. */
function ResultRow(props: { section: Section }) {
  const { settingsPane } = useWindowUi()
  const s = props.section
  return (
    <Button
      accessibilityLabel={s.title()}
      onPress={() => settingsPane.set(s.pane)}
      hoverStyle={{ backgroundColor: alpha(primary(), 0.08) }}
      activeStyle={{ opacity: 0.7 }}
      style={{
        height: 40,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
        paddingHorizontal: 10,
        borderRadius: 8,
      }}
    >
      <Icon name={PANE_GLYPH[s.pane]} size={15} color={sidebarFg()} />
      <View style={{ flex: 1, minWidth: 0, gap: 1 }}>
        <Text style={{ fontSize: 13, lineHeight: 13, fontWeight: '500', color: sidebarFg() }}>
          {s.title()}
        </Text>
        <Text style={{ fontSize: 11, lineHeight: 11, color: faint() }}>{paneTitle(s.pane)}</Text>
      </View>
    </Button>
  )
}

function NavColumn(props: { query: () => string; setQuery: (q: string) => void }) {
  const q = () => props.query().trim().toLowerCase()
  return (
    <View
      testID="settings-nav"
      class="transition-colors duration-300"
      style={{ width: 220, flexShrink: 0, backgroundColor: sidebar() }}
    >
      <View style={{ padding: 10 }}>
        <SearchField query={props.query} setQuery={props.setQuery} />
      </View>
      <Scroll style={{ flex: 1 }}>
        <View style={{ paddingHorizontal: 10, paddingBottom: 10, gap: 2 }}>
          <If
            when={q() === ''}
            else={
              <Each of={SECTIONS.filter((s) => sectionHits(q(), s))} key={(s) => s.title()}>
                {(s) => <ResultRow section={s()} />}
              </Each>
            }
          >
            <Each of={GROUPS}>
              {(item, i) => (
                <>
                  <View
                    style={{
                      paddingHorizontal: 10,
                      paddingTop: i() > 0 ? 18 : 4,
                      paddingBottom: 4,
                    }}
                  >
                    <Text
                      style={{ fontSize: 11, lineHeight: 11, fontWeight: '500', color: faint() }}
                    >
                      {t(`settings.groups.${item()[0]}`)}
                    </Text>
                  </View>
                  <Each of={item()[1]}>{(p) => <PaneRow pane={p()} />}</Each>
                </>
              )}
            </Each>
          </If>
        </View>
      </Scroll>
    </View>
  )
}

/** Right column: current category header and close button, followed by its sections;
 * when searching, shows only matching sections and falls back to the first category with hits. */
function ContentColumn(props: { query: () => string }) {
  const { settingsPane, setSettingsOpen } = useWindowUi()
  const shown = () => {
    const q = props.query().trim().toLowerCase()
    const hits = ALL_PANES.filter((p) => paneHits(q, p))
    const cur = settingsPane()
    const p = hits.includes(cur) ? cur : hits[0]
    return p === null || p === undefined ? null : `${p}\n${q}\n${locale()}`
  }
  return (
    <View testID="settings-content" style={{ flex: 1, minWidth: 0 }}>
      <If
        when={shown() !== null && shown() !== undefined}
        else={
          <View
            style={{ flex: 1, alignItems: 'center', justifyContent: 'center', gap: 8, padding: 32 }}
          >
            <Icon name="search" size={24} color={faint()} />
            <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: '500', color: fg() }}>
              {t('settings.noMatchTitle')}
            </Text>
            <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
              {t('settings.noMatchBody')}
            </Text>
          </View>
        }
      >
        {/* Rebuild right column when category or query changes; reading config inside a section won't rebuild it (keeps dragged faders intact). */}
        <Each of={[shown() ?? '']}>
          {(key) => {
            const [p, q] = untracked(key).split('\n') as [Pane, string]
            return (
              <View style={{ flex: 1 }}>
                <View
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    height: 52,
                    paddingLeft: 24,
                    paddingRight: 14,
                    borderBottomWidth: 1,
                    borderBottomColor: border(),
                  }}
                >
                  <Text style={{ fontSize: 15, lineHeight: 20, fontWeight: '600', color: fg() }}>
                    {paneTitle(p)}
                  </Text>
                  <View style={{ flex: 1 }} />
                  <IconButton
                    name="close"
                    size={14}
                    label={t('settings.close')}
                    tint={mutedFg()}
                    onPress={() => setSettingsOpen(false)}
                  />
                </View>
                <Scroll style={{ flex: 1 }}>
                  <View
                    style={{ paddingHorizontal: 24, paddingTop: 20, paddingBottom: 28, gap: 36 }}
                  >
                    <Each of={SECTIONS.filter((s) => s.pane === p && sectionHits(q, s))}>
                      {(s) => s().build()}
                    </Each>
                  </View>
                </Scroll>
              </View>
            )
          }}
        </Each>
      </If>
    </View>
  )
}

/** Settings dialog (dismisses on Esc or backdrop press). */
export function SettingsDialog() {
  const { setSettingsOpen } = useWindowUi()
  const query = signal('')
  const close = () => setSettingsOpen(false)
  return (
    <Modal onClose={close}>
      <View
        class="shadow-lg transition-colors duration-300"
        onPress={() => {}}
        style={{
          width: 920,
          maxWidth: Math.max(400, windowSize().width - 32),
          height: 640,
          maxHeight: Math.max(400, windowSize().height - 60),
          flexDirection: 'row',
          overflow: 'hidden',
          borderRadius: RADIUS_LG,
          borderWidth: 1,
          borderColor: border(),
          backgroundColor: bg(),
        }}
      >
        <NavColumn query={query} setQuery={(q) => query.set(q)} />
        <View style={{ width: 1, backgroundColor: border(), flexShrink: 0 }} />
        <ContentColumn query={query} />
      </View>
    </Modal>
  )
}
