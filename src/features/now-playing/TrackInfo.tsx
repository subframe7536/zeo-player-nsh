import { computed, View, Image, Text, untracked, signal, Clipboard } from 'nsh'
import { Menu } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Library, Player } from 'zeo-core'
import type { MetaInfoJs } from 'zeo-core'
import { Shell } from 'zeo-desktop'

import { Icon } from '../../components/icons/Icon'
import type { IconName } from '../../components/icons/Icon'
import { PlayPause } from '../../components/icons/PlayPause'
import { ArtistLinks } from '../../components/media/ArtistLinks'
import { popupStyle, Separator, Item } from '../../components/menu/MenuParts'
import { AddToSubmenu } from '../../components/tracks/TrackMenu'
import { OnDarkButton } from '../../components/ui/Button'
import { Slider, SliderStyle, Scrub } from '../../components/ui/Slider'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { formatTime } from '../../lib/format'
import { whiteA, likeRed } from '../../styles/theme'
import { revealLabel } from '../appearance/locale'

import { useNowPlaying } from './useNowPlaying'
import type { useSwap } from './useTrackTransition'
import { WaveBars } from './WaveBars'

/** Audio info line below the seekbar: 24-bit / 96kHz / 2304kbps / Stereo. */
function audioLine(meta: MetaInfoJs | null): string {
  const m = meta
  if (!m) {
    return ''
  }
  const parts: Array<string> = []
  if (m.bitDepth !== null && m.bitDepth !== undefined && m.bitDepth > 0) {
    parts.push(`${m.bitDepth}-bit`)
  }
  if (m.sampleRate !== null && m.sampleRate !== undefined) {
    const khz = m.sampleRate / 1000
    parts.push(Number.isInteger(khz) ? `${khz}kHz` : `${khz.toFixed(1)}kHz`)
  }
  if (m.bitRate !== null && m.bitRate !== undefined) {
    parts.push(`${m.bitRate}kbps`)
  }
  if (m.channels === 1) {
    parts.push('Mono')
  } else if (m.channels === 2) {
    parts.push('Stereo')
  } else if (m.channels !== null && m.channels !== undefined && m.channels > 2) {
    parts.push(`${m.channels}ch`)
  }
  return parts.join(' / ')
}

/** Split genres by configured separators, trim empties and deduplicate (matches Tags page). */
function splitGenres(raw: Array<string>, separators: Array<string>): Array<string> {
  const out: Array<string> = []
  for (const value of raw) {
    let parts = [value]
    for (const sep of separators) {
      if (sep !== '') {
        parts = parts.flatMap((p) => p.split(sep))
      }
    }
    for (const part of parts.map((p) => p.trim())) {
      if (part !== '' && !out.includes(part)) {
        out.push(part)
      }
    }
  }
  return out
}

/** Tag row: quality, year, genres (split by configured separators, up to 3), codec. */
function tagList(meta: MetaInfoJs | null, genres: Array<string>): Array<[string, boolean]> {
  const m = meta
  if (!m) {
    return []
  }
  const out: Array<[string, boolean]> = []
  if (m.qualityTag) {
    out.push([m.qualityTag, true])
  }
  if (m.year !== null && m.year !== undefined) {
    out.push([String(m.year), false])
  }
  for (const g of splitGenres(m.genres, genres).slice(0, 3)) {
    out.push([g, false])
  }
  if (m.codec) {
    out.push([m.codec, false])
  }
  return out
}

export function LeftColumn(props: { swap: ReturnType<typeof useSwap> }) {
  const app = useApp()
  const { fullScreen, openAlbum } = useWindowUi()
  const {
    currentArtist,
    loopMode,
    artwork,
    currentTitle,
    currentAlbum,
    cycleLoopMode,
    toggle,
    shownPlaying,
  } = app.player
  const { toggleLikeCurrent, currentLiked } = app.playlists
  const { currentMeta } = useNowPlaying()
  const { genreSeparators } = app.settings
  const artistNames = computed(() => Library.splitArtists(currentArtist()))
  const albumLink = computed(() => {
    const path = app.player.currentPath()
    if (!path || !currentMeta()?.album.trim()) {
      return null
    }
    app.library.libraryVersion()
    const id = Library.idsOf([path])[0]!
    const key = Library.albumKey(id)
    return key ? { key, id } : null
  })
  const albumHover = signal(false)
  const skip = (glyph: IconName, label: string, press: () => void) => (
    <OnDarkButton side={44} accessibilityLabel={label} tip={label} onPress={press}>
      <Icon name={glyph} size={18} color={whiteA(0.85)} />
    </OnDarkButton>
  )
  const modeIcon = (): IconName =>
    loopMode() === 'single' ? 'repeatOne' : loopMode() === 'random' ? 'shuffle' : 'repeat'
  return (
    <View style={{ width: '100%', maxWidth: 420, alignSelf: 'center', flexShrink: 0 }}>
      {/* On track switch, cover and info fade in and slide from switch direction; progress and controls stay still. */}
      <View style={{ opacity: props.swap.content, transform: [{ translateX: props.swap.shift }] }}>
        {/* Keep the image at its final layout size throughout the shared move (see upstream.md). */}
        <If when={fullScreen()} else={<View style={{ width: '100%', aspectRatio: 1 }} />}>
          <View
            sharedBounds="now-playing-cover"
            sharedResize="scale"
            sharedTransition={{ type: 'bezier', duration: 380, bezier: [0.22, 1, 0.36, 1] }}
            class="shadow-xl"
            style={{
              width: '100%',
              aspectRatio: 1,
              borderRadius: 10,
              overflow: 'hidden',
              backgroundColor: whiteA(0.08),
              alignItems: 'center',
              justifyContent: 'center',
            }}
          >
            <Icon name="note" size={96} color={whiteA(0.3)} />
            <If when={artwork() !== null && artwork() !== undefined}>
              <Image
                src={artwork() ?? ''}
                style={{
                  position: 'absolute',
                  top: 0,
                  right: 0,
                  bottom: 0,
                  left: 0,
                  objectFit: 'cover',
                }}
              />
            </If>
          </View>
        </If>
        <View style={{ height: 24 }} />
        <View style={{ height: 28, flexDirection: 'row', alignItems: 'center', gap: 8 }}>
          <Text
            style={{
              flex: 1,
              numberOfLines: 1,
              fontSize: 20,
              lineHeight: 20,
              fontWeight: '600',
              color: whiteA(0.95),
            }}
          >
            {currentTitle() === '' ? 'Zeo Player' : currentTitle()}
          </Text>
          <MoreMenu />
        </View>
        <View style={{ gap: 6, paddingTop: 14 }}>
          <View style={{ height: 18, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="person" size={13} color={whiteA(0.6)} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <ArtistLinks
                artists={artistNames()}
                size={13}
                color={whiteA(0.7)}
                hoverColor={whiteA(0.95)}
              />
            </View>
          </View>
          <View style={{ height: 18, flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <Icon name="disc" size={13} color={whiteA(0.6)} />
            <View
              testID="now-playing-album"
              role={albumLink() ? 'button' : undefined}
              accessibilityLabel={currentAlbum()}
              style={{ minWidth: 0, flexShrink: 1, cursor: albumLink() ? 'pointer' : 'default' }}
              onMouseEnter={() => albumHover.set(true)}
              onMouseLeave={() => albumHover.set(false)}
              onPress={
                albumLink()
                  ? () => {
                      const link = untracked(albumLink)
                      if (link) {
                        openAlbum(link.key, link.id)
                      }
                    }
                  : undefined
              }
            >
              <Text
                style={{
                  numberOfLines: 1,
                  fontSize: 13,
                  lineHeight: 13,
                  color: whiteA(albumLink() && albumHover() ? 0.95 : 0.7),
                }}
              >
                {currentAlbum()}
              </Text>
            </View>
          </View>
        </View>
        {/* Single-row tags (clip overflow); keep row height when empty so seekbar position doesn't jump. */}
        <View style={{ marginTop: 14, height: 20, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Each of={tagList(currentMeta(), genreSeparators())}>
              {(item) => (
                <View
                  style={{
                    height: 20,
                    paddingHorizontal: 7,
                    justifyContent: 'center',
                    borderRadius: 4,
                    backgroundColor: item()[1] ? '#7fae8a73' : whiteA(0.14),
                  }}
                >
                  <Text
                    style={{
                      numberOfLines: 1,
                      fontSize: 11,
                      lineHeight: 11,
                      fontWeight: '500',
                      color: whiteA(0.85),
                    }}
                  >
                    {item()[0]}
                  </Text>
                </View>
              )}
            </Each>
          </View>
        </View>
      </View>
      <View style={{ paddingTop: 28 }}>
        <WaveformSeek />
      </View>
      <View style={{ paddingTop: 20 }}>
        {/* Loop mode and Like on the outer ends (smallest), Prev/Play/Next in the center with Play largest. */}
        <View
          style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 18 }}
        >
          <OnDarkButton
            side={36}
            accessibilityLabel={t('player.loopMode')}
            tip={t('player.loopTip')}
            onPress={cycleLoopMode}
          >
            <Icon name={modeIcon()} size={16} color={whiteA(0.85)} />
          </OnDarkButton>
          {skip('prevLine', t('player.prev'), () => Player.prev())}
          <OnDarkButton
            side={56}
            accessibilityLabel={t('player.playPause')}
            class="transition-transform duration-[120ms] active:scale-[0.92]"
            onPress={toggle}
          >
            <PlayPause size={34} playing={shownPlaying()} color={whiteA(0.95)} />
          </OnDarkButton>
          {skip('nextLine', t('player.next'), () => Player.next())}
          <OnDarkButton
            side={36}
            accessibilityLabel={t('player.like')}
            tip={t('player.like')}
            onPress={toggleLikeCurrent}
          >
            <Icon name={currentLiked() ? 'heartFilled' : 'heart'} size={16} color={likeRed()} />
          </OnDarkButton>
        </View>
      </View>
      <View style={{ paddingTop: 18 }}>
        <VolumeRow />
      </View>
    </View>
  )
}

/** Seek area: waveform when "Waveform progress" is on, thin track otherwise;
 * below are elapsed time, audio info, and total duration. */
function WaveformSeek() {
  const { currentMeta } = useNowPlaying()
  const app = useApp()
  const { trackDuration, progressFraction, seekPreview, seekTo, shownTime } = app.player
  const { waveformProgress } = app.settings
  const duration = trackDuration
  const small = { fontSize: 12, lineHeight: 12, color: whiteA(0.75) } as const
  return (
    <View style={{ width: '100%', height: 26 + 26, gap: 10 }}>
      <If
        when={waveformProgress()}
        else={
          <View style={{ width: '100%', height: 26, justifyContent: 'center' }}>
            <Slider
              look={SliderStyle.HORIZONTAL}
              label={t('player.seek')}
              fraction={progressFraction()}
              track={whiteA(0.2)}
              fill={whiteA(0.9)}
              thumb={whiteA(1)}
              onMove={(f) => seekPreview.set(f * untracked(duration))}
              onRelease={(f) => seekTo(f * untracked(duration))}
              style={{ width: '100%' }}
            />
          </View>
        }
      >
        <Scrub
          vertical={false}
          label={t('player.seek')}
          fraction={progressFraction()}
          onMove={(f) => seekPreview.set(f * untracked(duration))}
          onRelease={(f) => seekTo(f * untracked(duration))}
          style={{ width: '100%', height: 26 }}
        >
          <WaveBars fraction={progressFraction()} />
        </Scrub>
      </If>
      <View style={{ height: 16, flexDirection: 'row', alignItems: 'center' }}>
        <Text class="tabular-nums" style={{ ...small, width: 48 }}>
          {formatTime(shownTime())}
        </Text>
        <Text
          style={{
            flex: 1,
            textAlign: 'center',
            numberOfLines: 1,
            fontSize: 10.5,
            lineHeight: 10.5,
            color: whiteA(0.45),
          }}
        >
          {audioLine(currentMeta())}
        </Text>
        <Text class="tabular-nums" style={{ ...small, width: 48, textAlign: 'right' }}>
          {formatTime(duration())}
        </Text>
      </View>
    </View>
  )
}

/** Volume row: mute button + slider + percentage (icon and percentage track drag live; commit on release). */
function VolumeRow() {
  const { volume, toggleMute, setVolumeLive, setVolume } = useApp().player
  const live = signal<number | null>(null)
  const shown = () => live() ?? volume()
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <OnDarkButton
        side={28}
        accessibilityLabel={t('player.mute')}
        tip={t('player.mute')}
        onPress={toggleMute}
      >
        <Icon name={shown() <= 0 ? 'mute' : 'volume'} size={15} color={whiteA(0.7)} />
      </OnDarkButton>
      <Slider
        look={SliderStyle.HORIZONTAL}
        label={t('player.volume')}
        fraction={volume()}
        track={whiteA(0.2)}
        fill={whiteA(0.9)}
        thumb={whiteA(1)}
        onMove={(f) => {
          live.set(f)
          setVolumeLive(f)
        }}
        onRelease={(f) => {
          setVolume(f)
          live.set(null)
        }}
        style={{ flex: 1 }}
      />
      <Text
        class="tabular-nums"
        style={{ width: 26, textAlign: 'right', fontSize: 11, lineHeight: 11, color: whiteA(0.55) }}
      >
        {String(Math.round(shown() * 100))}
      </Text>
    </View>
  )
}

/** "...": add to playlist, edit metadata, reveal in file manager, copy file path. */
function MoreMenu() {
  const app = useApp()
  const { currentPath } = app.player
  const { openEditInfo } = useWindowUi()
  const path = () => untracked(currentPath)
  return (
    <Menu
      offset={4}
      popupClass="shadow-lg"
      popupStyle={popupStyle(200, 2000)}
      trigger={
        <View
          role="button"
          accessibilityLabel={t('common.more')}
          hoverStyle={{ backgroundColor: whiteA(0.1) }}
          activeStyle={{ opacity: 0.6 }}
          style={{
            width: 28,
            height: 28,
            borderRadius: 6,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="more" size={18} color={whiteA(0.7)} />
        </View>
      }
    >
      <AddToSubmenu paths={() => (path() !== null && path() !== undefined ? [path()!] : [])} />
      <Separator />
      <Item
        label={t('trackMenu.editMeta')}
        glyph="edit"
        onSelect={() => {
          const p = path()
          if (p !== null && p !== undefined) {
            openEditInfo(p)
          }
        }}
      />
      <Item
        label={revealLabel()}
        glyph="reveal"
        onSelect={() => {
          const p = path()
          if (p !== null && p !== undefined) {
            void Shell.reveal(p)
          }
        }}
      />
      <Separator />
      <Item
        label={t('nowPlaying.copyPath')}
        glyph="copy"
        onSelect={() => {
          const p = path()
          if (p !== null && p !== undefined) {
            void Clipboard.writeText(p)
          }
        }}
      />
    </Menu>
  )
}
