import { View, Text, signal } from 'nsh'
import { Popover } from 'nsh/base'
import { t } from 'nsh/i18n'

import { Icon } from '../../components/icons/Icon'
import { OnDarkButton, RADIUS_MD, IconButton } from '../../components/ui/Button'
import { Slider, SliderStyle } from '../../components/ui/Slider'
import { useApp } from '../../hooks/useApp'
import { whiteA, border, popover, input, fg, mutedFg } from '../../styles/theme'

import { LyricsScroller } from './LyricsScroller'
import { useNowPlaying } from './useNowPlaying'
import type { useSwap } from './useTrackTransition'

/** Vertical padding for the lyrics area. */
export const LYRICS_BOTTOM = 32

/** Offset rail width. */
const RAIL_W = 48

/** Offset value trigger width. */
const TRIGGER_W = 34

/** Lyrics column: scrollable area when lyrics exist, loading/empty hint otherwise;
 * timed lyrics show an offset rail on the right edge (revealed on hover). */
export function LyricsColumn(props: { swap: ReturnType<typeof useSwap> }) {
  const app = useApp()
  const { currentLyrics } = useNowPlaying()
  const { currentPath } = app.player
  const lyrics = () => {
    const trackLyrics = currentLyrics()
    return trackLyrics?.lines.length ? trackLyrics : null
  }
  const timed = () => currentLyrics()?.timed === true
  return (
    <View
      class="group/lyrics"
      style={{
        width: '100%',
        height: '100%',
        flexDirection: 'row',
        opacity: props.swap.content,
        transform: [{ translateX: props.swap.lyricsShift }],
      }}
    >
      <View style={{ flex: 1, height: '100%', minWidth: 0 }}>
        <If
          when={lyrics()}
          else={
            <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 15, lineHeight: 15, color: whiteA(0.4) }}>
                {(currentLyrics() === null || currentLyrics() === undefined) &&
                currentPath() !== null &&
                currentPath() !== undefined
                  ? t('nowPlaying.loadingLyrics')
                  : t('nowPlaying.noLyrics')}
              </Text>
            </View>
          }
        >
          {(loaded) => <Each of={[loaded()]}>{(data) => <LyricsScroller lyrics={data()} />}</Each>}
        </If>
      </View>
      <If when={timed()}>
        <OffsetRail />
      </If>
    </View>
  )
}

/** `+0.5s` / `−0.5s` (1 decimal place, signed; uses `−` for minus). */
function fmtOffset(ms: number): string {
  return `${ms < 0 ? '−' : '+'}${(Math.abs(ms) / 1000).toFixed(1)}s`
}

/** Right-edge offset rail: vertical [+] value [−]; hovering value turns it into a pencil, clicking opens a vertical
 * slider popover; ± steps by 0.5s, and shows global offset below when non-zero. Hidden until lyrics or popover active. */
function OffsetRail() {
  const app = useApp()
  const { lyricsOffset, setLyricsOffset, nudgeLyricsOffset } = useNowPlaying()
  const { config } = app.settings
  const open = signal(false)
  const hovered = signal(false)
  const pen = () => hovered() && !open()
  const value = () => (lyricsOffset() === 0 ? '0s' : fmtOffset(lyricsOffset()))
  const fraction = () => (lyricsOffset() + 30_000) / 60_000
  const apply = (f: number) => setLyricsOffset(Math.round((f * 60_000 - 30_000) / 100) * 100)
  const global = () => config().global_lyrics_offset_ms
  return (
    <View
      style={{
        height: '100%',
        width: RAIL_W,
        flexShrink: 0,
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <View
        class={`transition-opacity duration-200 ${open() ? 'opacity-100' : 'opacity-0 group-hover/lyrics:opacity-100 group-focus-within/lyrics:opacity-100'}`}
        style={{
          alignItems: 'center',
          gap: 2,
          paddingVertical: 4,
          paddingHorizontal: 1,
          borderRadius: 12,
          backgroundColor: whiteA(0.06),
        }}
      >
        <OnDarkButton
          side={28}
          accessibilityLabel={t('nowPlaying.offsetEarlier')}
          onPress={() => nudgeLyricsOffset(500)}
        >
          <Icon name="plus" size={14} color={whiteA(0.85)} />
        </OnDarkButton>
        <Popover
          open={open()}
          onOpenChange={(e) => open.set(e.open)}
          placement="left"
          align="center"
          offset={12}
          margin={8}
          popupClass="shadow-md"
          popupStyle={{
            borderRadius: RADIUS_MD,
            borderWidth: 1,
            borderColor: border(),
            backgroundColor: popover(),
            overflow: 'hidden',
          }}
          trigger={
            <View
              role="button"
              accessibilityLabel={t('nowPlaying.offsetAdjust')}
              onMouseEnter={() => hovered.set(true)}
              onMouseLeave={() => hovered.set(false)}
              activeStyle={{ opacity: 0.8 }}
              style={{
                width: TRIGGER_W,
                height: 28,
                alignItems: 'center',
                justifyContent: 'center',
              }}
            >
              <Text
                class="tabular-nums transition-opacity duration-150"
                style={{ fontSize: 10, lineHeight: 10, color: whiteA(0.8), opacity: pen() ? 0 : 1 }}
              >
                {value()}
              </Text>
              <View
                class="transition-opacity duration-150"
                style={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                  pointerEvents: 'none',
                  opacity: pen() ? 1 : 0,
                }}
              >
                <Icon name="edit" size={14} color={whiteA(0.85)} />
              </View>
            </View>
          }
        >
          <View
            style={{
              alignItems: 'center',
              paddingHorizontal: 8,
              paddingTop: 12,
              paddingBottom: 6,
              gap: 6,
            }}
          >
            <Slider
              look={SliderStyle.VERTICAL}
              label={t('nowPlaying.offsetLabel')}
              fraction={fraction()}
              track={input()}
              fill={fg()}
              thumb={fg()}
              onMove={apply}
              onRelease={apply}
              style={{ height: 140 }}
            />
            <IconButton
              name="refresh"
              size={12}
              label={t('nowPlaying.offsetReset')}
              tint={mutedFg()}
              tip={t('common.reset')}
              disabled={lyricsOffset() === 0}
              onPress={() => nudgeLyricsOffset(null)}
            />
            <If when={global() !== 0}>
              <View style={{ alignItems: 'center', gap: 3, paddingBottom: 4 }}>
                <Text
                  class="tabular-nums"
                  style={{ fontSize: 10, lineHeight: 10, color: mutedFg() }}
                >
                  {t('nowPlaying.offsetGlobal')}
                </Text>
                <Text
                  class="tabular-nums"
                  style={{ fontSize: 10, lineHeight: 10, color: mutedFg() }}
                >
                  {fmtOffset(global())}
                </Text>
              </View>
            </If>
          </View>
        </Popover>
        <OnDarkButton
          side={28}
          accessibilityLabel={t('nowPlaying.offsetLater')}
          onPress={() => nudgeLyricsOffset(-500)}
        >
          <Icon name="minus" size={14} color={whiteA(0.85)} />
        </OnDarkButton>
      </View>
    </View>
  )
}
