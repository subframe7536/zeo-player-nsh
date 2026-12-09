// Bottom floating player bar: cover & title, playback controls & progress, volume & expand (formerly ui-frame's bar.rs).
import { computed, signal, Text, untracked, View } from 'nsh'
import type { Signal } from 'nsh'
import { Button, Popover } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Library, Player } from 'zeo-native'

import {
  coverForAlways,
  currentArtist,
  currentLiked,
  currentPath,
  currentTitle,
  cycleLoopMode,
  formatTime,
  keyTipOf,
  loopMode,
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
  trackDuration,
  volume,
} from '../store'
import { ArtistLinks } from '../ui/components/ArtistLinks'
import { ButtonShell, IconButton, RADIUS_MD } from '../ui/components/Button'
import { Cover } from '../ui/components/Cover'
import { Slider, SliderStyle } from '../ui/components/Slider'
import { Icon } from '../ui/icons/Icon'
import { PlayPause } from '../ui/icons/PlayPause'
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
} from '../ui/theme'

import { loopIcon, QueueButton } from './Queue'

/** Width of left and right sections: shrinks together on narrow windows (equal width to keep playback controls centered). */
function sideWidth(): number {
  const w = layoutWidth()
  return w >= 1080 ? 232 : w >= 900 ? 180 : 112
}
/** Volume slider is shown only when wide enough (narrow windows keep only the mute icon). */
const fitsVolume = () => layoutWidth() >= 1080
/** Time labels on both sides of the seek bar (narrow windows keep only the slider). */
const fitsTimes = () => layoutWidth() >= 720

export interface PlayerBarProps {
  onExpand: () => void
  queueOpen: Signal<boolean>
}

export function PlayerBar(props: PlayerBarProps) {
  const hasTrack = computed(() => currentPath() !== null && currentPath() !== undefined)
  const error = computed(() => playback().error ?? null)
  // Current track's artist names (split by the configured separator; falls back to whole string if not splittable).
  const artistNames = computed(() => Library.splitArtists(currentArtist()))
  return (
    // Constrained bar width: outer absolute container centers it when wider, keeping 16px side/bottom margin.
    // Container uses box-none so its wider wings don't block clicks and scrolls on the list below.
    <View
      style={{
        position: 'absolute',
        left: 16,
        right: 16,
        bottom: 16,
        alignItems: 'center',
        pointerEvents: 'box-none',
      }}
    >
      <View
        class="shadow-lg backdrop-blur-[24px] transition-colors duration-300"
        style={{
          width: '100%',
          maxWidth: BAR_MAX_W,
          height: 76,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 16,
          paddingHorizontal: 14,
          borderRadius: 16,
          backgroundColor: bar(),
          borderWidth: 1,
          borderColor: border(),
        }}
      >
        {/* Current track */}
        <View
          style={{
            width: sideWidth(),
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            minWidth: 0,
          }}
        >
          <Button
            accessibilityLabel={t('player.openNowPlaying')}
            style={{ borderRadius: RADIUS_MD }}
            activeStyle={{ opacity: 0.7 }}
            onPress={() => props.onExpand()}
          >
            {/* Cover hover: dark translucent overlay with centered expand icon (overlay ignores pointer events). */}
            <View class="group">
              <Cover
                class="shadow-sm"
                src={
                  currentPath() !== null && currentPath() !== undefined
                    ? coverForAlways(currentPath()!, 48)
                    : null
                }
                size={48}
                radius={RADIUS_MD}
              />
              <View
                class="opacity-0 group-hover:opacity-100 transition-opacity duration-150"
                style={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: RADIUS_MD,
                  backgroundColor: blackA(0.45),
                  pointerEvents: 'none',
                }}
              >
                <Icon name="expand" size={18} color={whiteA(0.95)} />
              </View>
            </View>
          </Button>
          <View style={{ flex: 1, minWidth: 0, gap: STACK_GAP }}>
            <Text
              style={{
                numberOfLines: 1,
                fontSize: 14,
                lineHeight: 14,
                fontWeight: '600',
                color: fg(),
              }}
            >
              {hasTrack() ? currentTitle() : t('player.notPlaying')}
            </Text>
            <If
              when={hasTrack() && (error() === null || error() === undefined)}
              else={
                <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
                  {error() ?? (hasTrack() ? '' : t('player.pickTrack'))}
                </Text>
              }
            >
              <ArtistLinks artists={artistNames()} size={12} />
            </If>
          </View>
        </View>

        {/* Playback controls & progress */}
        <View style={{ flex: 1, minWidth: 0, alignItems: 'center', gap: 2 }}>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 10,
            }}
          >
            <IconButton
              name={loopIcon(loopMode())}
              size={14}
              label={t('player.loopMode')}
              tint={fg()}
              tip={keyTipOf(t('player.loopTip'), 'loop_mode')}
              onPress={cycleLoopMode}
            />
            <IconButton
              name="prevLine"
              size={15}
              label={t('player.prev')}
              tint={fg()}
              tip={keyTipOf(t('player.prev'), 'prev')}
              onPress={() => Player.prev()}
            />
            {/* Play button has no background; icon morphs between play and pause. */}
            <ButtonShell
              variant="ghost"
              size="icon-lg"
              accessibilityLabel={t('player.playPause')}
              class="transition-transform duration-120"
              activeStyle={{ transform: [{ scale: 0.92 }] }}
              onPress={toggle}
            >
              <PlayPause size={28} playing={shownPlaying()} color={fg()} />
            </ButtonShell>
            <IconButton
              name="nextLine"
              size={15}
              label={t('player.next')}
              tint={fg()}
              tip={keyTipOf(t('player.next'), 'next')}
              onPress={() => Player.next()}
            />
            <IconButton
              name={currentLiked() ? 'heartFilled' : 'heart'}
              size={14}
              label={t('player.like')}
              tint={likeRed()}
              tip={keyTipOf(t('player.like'), 'like')}
              onPress={toggleLikeCurrent}
            />
          </View>
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 10,
              width: '100%',
              maxWidth: 560,
            }}
          >
            <If when={fitsTimes()}>
              <Text
                class="tabular-nums"
                style={{
                  width: 40,
                  textAlign: 'right',
                  fontSize: 11,
                  lineHeight: 11,
                  color: mutedFg(),
                }}
              >
                {formatTime(shownTime())}
              </Text>
            </If>
            <Slider
              look={SliderStyle.HORIZONTAL}
              label={t('player.seek')}
              fraction={progressFraction()}
              track={input()}
              fill={fg()}
              thumb={fg()}
              onMove={(f) => seekPreview.set(f * untracked(trackDuration))}
              onRelease={(f) =>
                untracked(hasTrack) ? seekTo(f * untracked(trackDuration)) : seekPreview.set(null)
              }
              style={{ flex: 1 }}
            />
            <If when={fitsTimes()}>
              <Text
                class="tabular-nums"
                style={{ width: 40, fontSize: 11, lineHeight: 11, color: mutedFg() }}
              >
                {formatTime(trackDuration())}
              </Text>
            </If>
          </View>
        </View>

        {/* Volume, queue, fullscreen */}
        <View
          style={{
            width: sideWidth(),
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'flex-end',
            gap: 6,
          }}
        >
          <If when={fitsVolume()} else={<VolumePopover />}>
            <VolumeInline />
          </If>
          <QueueButton open={props.queueOpen} />
          <IconButton
            name="expand"
            size={14}
            label={t('player.fullScreen')}
            tint={mutedFg()}
            tip={keyTipOf(t('player.fullScreen'), 'full_screen')}
            onPress={() => props.onExpand()}
          />
        </View>
      </View>
    </View>
  )
}

/** Wide window: mute button + 96px volume slider. Local volume tracks drag smoothly; state and media session commit once on release. */
function VolumeInline() {
  const live = signal<number | null>(null)
  const shown = () => live() ?? volume()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
      <IconButton
        name={shown() <= 0 ? 'mute' : 'volume'}
        size={16}
        label={t('player.mute')}
        tint={mutedFg()}
        tip={t('player.mute')}
        onPress={toggleMute}
      />
      <Slider
        look={SliderStyle.HORIZONTAL}
        label={t('player.volume')}
        fraction={volume()}
        track={input()}
        fill={mutedFg()}
        thumb={fg()}
        onMove={(f) => {
          live.set(f)
          setVolumeLive(f)
        }}
        onRelease={(f) => {
          setVolume(f)
          live.set(null)
        }}
        style={{ width: 96 }}
      />
    </View>
  )
}

/** Narrow window (volume slider doesn't fit): button opens a popover like Queue with a vertical slider and mute button.
 * Uses a plain View as trigger because nsh/base Button consumes press events before Popover sees them. */
function VolumePopover() {
  const open = signal(false)
  const live = signal<number | null>(null)
  const shown = () => live() ?? volume()
  const glyph = () => (shown() <= 0 ? 'mute' : 'volume')
  return (
    <Popover
      open={open()}
      onOpenChange={(e) => open.set(e.open)}
      placement="top"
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
          accessibilityLabel={t('player.volume')}
          class="transition-colors duration-150"
          style={{
            width: 32,
            height: 32,
            alignItems: 'center',
            justifyContent: 'center',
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
      <View style={{ alignItems: 'center', paddingHorizontal: 8, paddingVertical: 10, gap: 8 }}>
        <Slider
          look={SliderStyle.VERTICAL}
          label={t('player.volume')}
          fraction={volume()}
          track={input()}
          fill={mutedFg()}
          thumb={fg()}
          onMove={(f) => {
            live.set(f)
            setVolumeLive(f)
          }}
          onRelease={(f) => {
            setVolume(f)
            live.set(null)
          }}
          style={{ height: 112 }}
        />
        <IconButton
          name={glyph()}
          size={15}
          label={t('player.mute')}
          tint={mutedFg()}
          onPress={toggleMute}
        />
      </View>
    </Popover>
  )
}
