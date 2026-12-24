import { computed, platform, View, Text, untracked } from 'nsh'
// Bottom floating player bar: cover & title, playback controls & progress, volume & expand (formerly ui-frame's bar.rs).
import type { Signal } from 'nsh'
import { Button } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Library, Player } from 'zeo-core'

import { Icon } from '../../components/icons/Icon'
import { PlayPause } from '../../components/icons/PlayPause'
import { ArtistLinks } from '../../components/media/ArtistLinks'
import { Cover } from '../../components/media/Cover'
import { RADIUS_MD, IconButton, ButtonShell } from '../../components/ui/Button'
import { Slider, SliderStyle } from '../../components/ui/Slider'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { formatTime } from '../../lib/format'
import {
  layoutWidth,
  BAR_MAX_W,
  bar,
  border,
  blackA,
  whiteA,
  STACK_GAP,
  fg,
  mutedFg,
  likeRed,
  input,
} from '../../styles/theme'
import { QueueButton } from '../queue/QueueButton'
import { useShortcuts } from '../shortcuts/bindings'

import { loopIcon } from './loopIcon'
import { VolumePopover, VolumeInline } from './VolumeControl'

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
  const app = useApp()
  const { fullScreen } = useWindowUi()
  const {
    currentPath,
    playback,
    currentArtist,
    currentTitle,
    loopMode,
    cycleLoopMode,
    toggle,
    shownPlaying,
    shownTime,
    progressFraction,
    seekPreview,
    trackDuration,
    seekTo,
  } = app.player
  const { coverForAlways } = app.covers
  const { keyTipOf } = useShortcuts()
  const { currentLiked, toggleLikeCurrent } = app.playlists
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
        {/* A second pass after the tint softens residual text on transparent Windows
            surfaces (see upstream.md). Paint it before any player controls. */}
        <If when={platform.os === 'windows' && app.appearance.backdropActive()}>
          <View
            style={{
              position: 'absolute',
              top: 0,
              backgroundColor: bar(),
              right: 0,
              bottom: 0,
              left: 0,
              borderRadius: 16,
              backdropFilter: 'blur(8px)',
              pointerEvents: 'none',
            }}
          />
        </If>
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
            <View class="group" style={{ width: 48, height: 48 }}>
              <If when={!fullScreen()}>
                <Cover
                  sharedBounds="now-playing-cover"
                  sharedResize="scale"
                  sharedTransition={{ type: 'easeInEaseOut', duration: 240 }}
                  class="shadow-sm"
                  src={
                    currentPath() !== null && currentPath() !== undefined
                      ? coverForAlways(currentPath()!)
                      : null
                  }
                  size={48}
                  radius={RADIUS_MD}
                />
              </If>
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
