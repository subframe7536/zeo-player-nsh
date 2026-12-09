// Full-screen player (formerly ui-now-playing): blurred cover backdrop with dark overlay; centered left column
// (cover, title + "More", artist/album, tags, thin waveform seekbar & audio info, outline controls, volume);
// centered lyrics on the right (`LyricsScroller`, Rust). Hides lyrics area when none exist and centers the left column.
import {
  Clipboard,
  computed,
  createAnimatedValue,
  effect,
  Easing,
  Image,
  keymap,
  platform,
  reduceMotion,
  signal,
  Text,
  untracked,
  View,
  windowSize,
} from 'nsh'
import { Menu, Popover } from 'nsh/base'
import { t } from 'nsh/i18n'
import { Library, LyricsScroller, Player, Shell, WaveBars } from 'zeo-native'

import { ALL_ACTIONS, inFullPlayer, isHold } from '../../keybinds'
import {
  artwork,
  config,
  conflicted,
  currentAlbum,
  currentArtist,
  currentLiked,
  currentLyrics,
  currentMeta,
  currentPath,
  currentTitle,
  cycleLoopMode,
  effectiveLyricsOffset,
  formatTime,
  fullCoveredTs,
  fullScreen,
  genreSeparators,
  keybinds,
  keysSuspended,
  loopMode,
  lyricsOffset,
  nudgeLyricsOffset,
  openEditInfo,
  playback,
  progressFraction,
  queueIndex,
  reveal,
  runKeybind,
  seekPreview,
  seekTo,
  setFullScreen,
  setLyricsOffset,
  setVolume,
  setVolumeLive,
  shownPlaying,
  shownTime,
  toggle,
  toggleLikeCurrent,
  toggleMute,
  trackDuration,
  volume,
  waveformProgress,
} from '../../store'
import { revealLabel } from '../../store/i18n'
import { ArtistLinks } from '../../ui/components/ArtistLinks'
import { IconButton, OnDarkButton, RADIUS_MD } from '../../ui/components/Button'
import { Scrub, Slider, SliderStyle } from '../../ui/components/Slider'
import { Icon } from '../../ui/icons/Icon'
import type { IconName } from '../../ui/icons/Icon'
import { PlayPause } from '../../ui/icons/PlayPause'
import {
  blackA,
  border,
  controlsRight,
  fg,
  input,
  likeRed,
  mutedFg,
  popover,
  topInset,
  whiteA,
} from '../../ui/theme'
import { AddToSubmenu, Item, popupStyle, Separator } from '../base/TrackMenu'

/** Open: fade in and slide up from below, fast-out. */
const IN_MS = 380
const IN_EASE = Easing.bezier(0.22, 1.0, 0.36, 1.0)
/** Close: fade out and slide down, fast-in, shorter than open. */
const OUT_MS = 240
const OUT_EASE = Easing.bezier(0.4, 0.0, 1.0, 1.0)
/** Slide distance (pt) on open/close. */
const SHEET_SLIDE = 56
/** Slide distance on track change. */
const SLIDE = 36
/** Max width of the left column (= cover side length). */
const COLUMN = 326
/** Vertical padding for the lyrics area. */
const LYRICS_BOTTOM = 32
/** Offset rail width. */
const RAIL_W = 48
/** Offset value trigger width. */
const TRIGGER_W = 34

/** Whether to show the lyrics area: hidden when nothing is playing or track has no lyrics; keeps previous state while loading. */
function useLyricsShown() {
  const decide = (): boolean | null => {
    if (currentPath() === null || currentPath() === undefined) {
      return false
    }
    const l = currentLyrics()
    return l === null || l === undefined ? null : l.lines > 0
  }
  const shown = signal(untracked(decide) ?? true)
  effect(() => {
    const next = decide()
    if (next !== null && next !== undefined && next !== untracked(shown)) {
      shown.set(next)
    }
  })
  return shown
}

/** Full-screen player host: fades in/out with `fullScreen`; marks window covered once fade-in completes. */
export function FullPlayerHost() {
  const open = signal(false)
  let closing = false
  const fade = createAnimatedValue(0)
  const doOpen = () => {
    if (untracked(open) && !closing) {
      return
    }
    closing = false
    open.set(true)
    reveal.update((r) => r + 1)
    if (untracked(reduceMotion)) {
      fade.set(1)
      fullCoveredTs.set(true)
      return
    }
    void fade.timing(1, { duration: IN_MS, easing: IN_EASE }).then((done) => {
      if (done.finished && untracked(open) && !closing) {
        fullCoveredTs.set(true)
      }
    })
  }
  const doClose = () => {
    if (!untracked(open) || closing) {
      return
    }
    fullCoveredTs.set(false)
    closing = true
    if (untracked(reduceMotion)) {
      fade.set(0)
      closing = false
      open.set(false)
      return
    }
    void fade.timing(0, { duration: OUT_MS, easing: OUT_EASE }).then((done) => {
      if (done.finished && closing) {
        closing = false
        open.set(false)
      }
    })
  }
  effect(() => (fullScreen() ? untracked(doOpen) : untracked(doClose)))
  return (
    <View
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        pointerEvents: 'box-none',
      }}
    >
      <If when={open()}>
        <FullPlayer fade={fade} onClose={() => setFullScreen(false)} />
      </If>
    </View>
  )
}

type Animated = ReturnType<typeof createAnimatedValue>

/** Track switch transition: content fades and slides in from switch direction; blurred backdrop cross-fades
 * more slowly once the new cover is ready (new image fades in on top while old image stays underneath). */
function useSwap() {
  const content = createAnimatedValue(1)
  const shift = createAnimatedValue(0)
  const lyricsShift = createAnimatedValue(0)
  const backdrop = createAnimatedValue(1)
  const underAlpha = createAnimatedValue(1)
  const top = signal<string | null>(untracked(artwork) ?? null)
  const under = signal<string | null>(null)
  let gen = 0
  effect(() => {
    const p = playback()
    const ready = p.coversReady || (p.error !== null && p.error !== undefined)
    const next = artwork() ?? null
    untracked(() => {
      const current = top()
      if (!ready || current === next) {
        return
      }
      const my = ++gen
      top.set(next)
      if (reduceMotion()) {
        under.set(null)
        underAlpha.set(0)
        backdrop.set(1)
        return
      }
      under.set(current)
      if (next !== null && next !== undefined) {
        underAlpha.set(1)
        backdrop.set(0)
        void backdrop.timing(1, { duration: 700, easing: 'easeOut' })
      } else {
        void underAlpha.timing(0, { duration: 700, easing: 'easeOut' })
      }
      setTimeout(() => {
        if (gen === my) {
          under.set(null)
          underAlpha.set(0)
        }
      }, 750)
    })
  })
  let previous: [string | null, number] | null = null
  effect(() => {
    const now: [string | null, number] = [currentPath(), queueIndex()]
    untracked(() => {
      const before = previous
      previous = now
      // Skip animation when opening full-screen; animate only when the track actually changes.
      if (
        before === null ||
        before === undefined ||
        before[0] === now[0] ||
        now[0] === null ||
        now[0] === undefined ||
        reduceMotion()
      ) {
        return
      }
      const dir = now[1] < before[1] ? -1 : 1
      const ease = Easing.bezier(0.22, 1.0, 0.36, 1.0)
      content.set(0)
      shift.set(dir * SLIDE)
      lyricsShift.set(dir * SLIDE * 0.6)
      void content.timing(1, { duration: 320, easing: 'easeOut' })
      void shift.timing(0, { duration: 420, easing: ease })
      void lyricsShift.timing(0, { duration: 480, easing: ease })
    })
  })
  return { content, shift, lyricsShift, backdrop, underAlpha, top, under }
}

/** Full-screen player page (`fade` 0->1 drives both opacity and vertical slide). */
function FullPlayer(props: { fade: Animated; onClose: () => void }) {
  // Customizable keybinds ("In Full-Screen Player" group): rebind all on change; `full_close` closes, others run `runKeybind`.
  effect(() => {
    if (keysSuspended()) {
      return
    }
    const map = keybinds()
    const bad = conflicted()
    const offs: Array<() => void> = []
    for (const action of ALL_ACTIONS) {
      if (!inFullPlayer(action)) {
        continue
      }
      const key = map.get(action) ?? ''
      if (key === '' || bad.has(action)) {
        continue
      }
      try {
        offs.push(
          keymap.bind(
            key,
            () => (action === 'full_close' ? props.onClose() : runKeybind(action)),
            isHold(action) ? { repeat: true } : undefined,
          ),
        )
      } catch {
        // Platform-reserved key: skip if it cannot be bound.
      }
    }
    return () => offs.forEach((off) => off())
  })
  const swap = useSwap()
  const lyricsShown = useLyricsShown()
  // Backdrop blur: baked into the image on macOS (container filter doesn't render), applied on container on Windows.
  const win = platform.os === 'windows'
  const layer = (src: () => string | null, alpha: Animated) => (
    <View
      style={{
        position: 'absolute',
        top: -40,
        right: -40,
        bottom: -40,
        left: -40,
        opacity: alpha,
        filter: win ? 'blur(32px)' : undefined,
      }}
    >
      <If when={src() !== null && src() !== undefined}>
        <Image
          src={src() ?? ''}
          blurRadius={win ? undefined : 32}
          style={{
            position: 'absolute',
            top: -40,
            right: -40,
            bottom: -40,
            left: -40,
            objectFit: 'cover',
            opacity: 0.9,
          }}
        />
      </If>
    </View>
  )
  return (
    <View
      testID="now-playing"
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 50,
        overflow: 'hidden',
        opacity: props.fade,
        transform: [
          {
            translateY: props.fade.interpolate({
              inputRange: [0, 1],
              outputRange: [SHEET_SLIDE, 0],
            }),
          },
        ],
      }}
    >
      <View
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          backgroundColor: '#2a2a2c',
        }}
      >
        {layer(swap.under, swap.underAlpha)}
        {layer(swap.top, swap.backdrop)}
        <View
          style={{
            position: 'absolute',
            top: 0,
            right: 0,
            bottom: 0,
            left: 0,
            backgroundColor: blackA(0.5),
          }}
        />
      </View>
      <View style={{ flex: 1, flexDirection: 'row' }}>
        <View
          style={{ flex: 1, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 32 }}
        >
          <LeftColumn swap={swap} lyricsShown={lyricsShown} />
        </View>
        <If when={lyricsShown()}>
          <View
            style={{
              flex: 1,
              alignItems: 'center',
              paddingLeft: 16,
              paddingRight: 0,
              paddingTop: topInset(),
              paddingBottom: LYRICS_BOTTOM,
            }}
          >
            <LyricsColumn swap={swap} />
          </View>
        </If>
      </View>
      <View
        desktop={{ windowDrag: true }}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: topInset() }}
      />
      {/* Collapse button centered vertically in the title bar row on the right (just left of caption buttons on Windows). */}
      <View
        desktop={{ windowDrag: false }}
        style={{ position: 'absolute', top: (topInset() - 32) / 2, right: controlsRight() + 8 }}
      >
        <OnDarkButton
          side={32}
          accessibilityLabel={t('nowPlaying.collapse')}
          tip={t('nowPlaying.collapse')}
          onPress={props.onClose}
        >
          <Icon name="chevronDown" size={18} color={whiteA(0.7)} />
        </OnDarkButton>
      </View>
    </View>
  )
}

/** Left column width scales with window: half width when lyrics are shown, shrinks cover on short windows. */
function columnSize(lyricsShown: () => boolean): number {
  const share = lyricsShown() ? windowSize().width / 2 : windowSize().width
  return Math.min(Math.max(Math.min(share - 72, windowSize().height - 380), 140), COLUMN)
}

/** Audio info line below the seekbar: 24-bit / 96kHz / 2304kbps / Stereo. */
function audioLine(): string {
  const m = currentMeta()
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
function tagList(): Array<[string, boolean]> {
  const m = currentMeta()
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
  for (const g of splitGenres(m.genres, genreSeparators()).slice(0, 3)) {
    out.push([g, false])
  }
  if (m.codec) {
    out.push([m.codec, false])
  }
  return out
}

function LeftColumn(props: { swap: ReturnType<typeof useSwap>; lyricsShown: () => boolean }) {
  const size = () => columnSize(props.lyricsShown)
  const artistNames = computed(() => Library.splitArtists(currentArtist()))
  const skip = (glyph: IconName, label: string, press: () => void) => (
    <OnDarkButton side={44} accessibilityLabel={label} tip={label} onPress={press}>
      <Icon name={glyph} size={18} color={whiteA(0.85)} />
    </OnDarkButton>
  )
  const modeIcon = (): IconName =>
    loopMode() === 'single' ? 'repeatOne' : loopMode() === 'random' ? 'shuffle' : 'repeat'
  return (
    <View style={{ width: size(), flexShrink: 0 }}>
      {/* On track switch, cover and info fade in and slide from switch direction; progress and controls stay still. */}
      <View style={{ opacity: props.swap.content, transform: [{ translateX: props.swap.shift }] }}>
        <View
          class="shadow-xl"
          style={{
            width: size(),
            height: size(),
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
            <Text
              style={{
                flex: 1,
                numberOfLines: 1,
                fontSize: 13,
                lineHeight: 13,
                color: whiteA(0.7),
              }}
            >
              {currentAlbum()}
            </Text>
          </View>
        </View>
        {/* Single-row tags (clip overflow); keep row height when empty so seekbar position doesn't jump. */}
        <View style={{ marginTop: 14, height: 20, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <Each of={tagList()}>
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

/** Seek area: waveform (`WaveBars`, Rust) when "Waveform progress" is on, thin track otherwise;
 * below are elapsed time, audio info, and total duration. */
function WaveformSeek() {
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
          <WaveBars
            path={currentPath() ?? undefined}
            fraction={progressFraction()}
            style={{ width: '100%', height: 26 }}
          />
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
          {audioLine()}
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
            Shell.reveal(p)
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

/** Lyrics column: scrollable area (Rust) when lyrics exist, loading/empty hint otherwise;
 * timed lyrics show an offset rail on the right edge (revealed on hover). */
function LyricsColumn(props: { swap: ReturnType<typeof useSwap> }) {
  const has = () => (currentLyrics()?.lines ?? 0) > 0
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
          when={has()}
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
          <Each of={[currentPath() ?? '']}>
            {(p) => (
              <LyricsScroller
                path={p()}
                offsetMs={effectiveLyricsOffset()}
                align={config().lyrics_align}
                timestamps={config().lyrics_timestamps}
                blur={config().lyrics_blur}
                reveal={reveal()}
                jumpToLabel={t('nowPlaying.jumpTo', { time: '{time}' })}
                noTimestampsLabel={t('nowPlaying.noTimestamps')}
                style={{ flex: 1, width: '100%' }}
              />
            )}
          </Each>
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
