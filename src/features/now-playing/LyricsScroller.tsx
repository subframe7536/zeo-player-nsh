import {
  platform,
  signal,
  computed,
  untracked,
  reduceMotion,
  effect,
  cleanup,
  View,
  Text,
  Scroll,
} from 'nsh'
import type { ScrollRef } from 'nsh'
import { t } from 'nsh/i18n'
import type { LyricsJs } from 'zeo-core'

import { useApp } from '../../hooks/useApp'
import { formatTime } from '../../lib/format'
import { whiteA } from '../../styles/theme'

import { useNowPlaying } from './useNowPlaying'

const ANCHOR = 0.35

const EDGE_TOP = 0.18

const EDGE_BOTTOM = 0.28

const LINE_HEIGHT = 67

const WINDOWS = platform.os === 'windows'

const EDGE_MASK = 'linear-gradient(180deg, transparent 0%, black 18%, black 72%, transparent 100%)'

function firstMatching(count: number, matches: (index: number) => boolean) {
  let start = 0
  let end = count
  while (start < end) {
    const middle = (start + end) >>> 1
    if (matches(middle)) {
      end = middle
    } else {
      start = middle + 1
    }
  }
  return start
}

function blurMask(height: number, start: number, end: number) {
  const top = height * ANCHOR - LINE_HEIGHT * 1.25
  const bottom = height * ANCHOR + LINE_HEIGHT * 2.25
  const stop = (point: number) => `${Math.min(height, Math.max(0, point))}px`
  return `linear-gradient(180deg, black ${stop(top - end)}, transparent ${stop(top - start)}, transparent ${stop(bottom + start)}, black ${stop(bottom + end)})`
}

/** A track-keyed scroller: the native Scroll owns scrolling, TSX owns following and row styles. */
export function LyricsScroller(props: { lyrics: LyricsJs }) {
  const app = useApp()
  const { config } = app.settings
  const { reveal, effectiveLyricsOffset } = useNowPlaying()
  const { playbackTime, seekTo } = app.player
  const { lines, timed } = props.lyrics
  const alignment = computed(() => config().lyrics_align)
  const showTimestamps = computed(() => config().lyrics_timestamps)
  const useBlur = computed(() => timed && config().lyrics_blur)
  const activeLine = computed(() => {
    if (!timed) {
      return -1
    }
    const adjusted = playbackTime() + effectiveLyricsOffset() / 1000
    const target = adjusted + (adjusted > 1 ? 0.5 : 0)
    const index = firstMatching(lines.length, (i) => lines[i]!.time > target) - 1
    return index >= 0 && lines[index]!.time >= 0 ? index : -1
  })
  const rows = lines.map((line, i) => ({
    line,
    active: computed(() => activeLine() === i),
    opacity: signal(0),
    blur: signal(0),
  }))
  const viewport = signal(0)
  const placed = signal(false)
  const hovered = signal(false)
  // Offscreen rows may not report layout until they enter the viewport.
  const heights = lines.map(
    (line) =>
      (line.metadata ? 28 + 24 * line.text.split('\n').length : LINE_HEIGHT) +
      (line.translation ? 4 + 28 * line.translation.split('\n').length : 0),
  )
  const offsets = new Array<number>(lines.length + 1).fill(0)
  let scroll: ScrollRef | null = null
  let frame: number | undefined
  let resume: ReturnType<typeof setTimeout> | undefined
  let follow = true
  let dragging = false
  let scrollY = 0
  let programmaticUntil = 0
  let active = -1
  let previousTime = -1
  let previousReveal = untracked(reveal)
  let pendingUntil = 0
  let pendingLine = -1
  let visibleStart = 0
  let visibleEnd = 0

  function updateVisible() {
    if (!WINDOWS || !untracked(placed)) {
      return
    }
    const height = untracked(viewport)
    const origin = height * ANCHOR - scrollY
    const start = firstMatching(rows.length, (i) => offsets[i + 1]! + origin >= -300)
    const end = firstMatching(rows.length, (i) => offsets[i]! + origin > height + 250)
    const blur = untracked(useBlur) && !untracked(hovered)
    for (let i = visibleStart; i < Math.min(start, visibleEnd); i++) {
      rows[i]!.opacity.set(0)
    }
    for (let i = Math.max(end, visibleStart); i < visibleEnd; i++) {
      rows[i]!.opacity.set(0)
    }
    for (let i = start; i < end; i++) {
      const y = origin + offsets[i]! + heights[i]! / 2
      const edge = Math.min(
        y / Math.max(1, height * EDGE_TOP),
        (height - y) / Math.max(1, height * EDGE_BOTTOM),
      )
      const fade = Math.round(Math.min(1, Math.max(0, edge)) * 50) / 50
      rows[i]!.opacity.set(fade)
      if (fade === 0) {
        continue
      }
      const distance = Math.max(
        0,
        height * ANCHOR - LINE_HEIGHT * 1.25 - y,
        y - height * ANCHOR - LINE_HEIGHT * 2.25,
      )
      rows[i]!.blur.set(blur ? Math.round(Math.min(1, distance / 260) * 8) / 2 : 0)
    }
    visibleStart = start
    visibleEnd = end
  }

  function scrollTo(index: number, animated: boolean) {
    if (!scroll || !untracked(placed) || index < 0) {
      return
    }
    const y = offsets[index]!
    programmaticUntil = Date.now() + 700
    scroll.scrollTo({ y, animated: animated && !untracked(reduceMotion) })
  }

  function placeRows() {
    if (frame !== undefined || !scroll || !untracked(viewport)) {
      return
    }
    frame = requestAnimationFrame(() => {
      frame = undefined
      for (let i = 0; i < heights.length; i++) {
        offsets[i + 1] = offsets[i]! + heights[i]!
      }
      placed.set(true)
      if (follow) {
        scrollTo(pendingUntil > Date.now() ? pendingLine : active, false)
      }
      updateVisible()
    })
  }

  function cancelResume() {
    if (resume === undefined) {
      return
    }
    clearTimeout(resume)
    resume = undefined
  }

  function resumeWhenIdle() {
    if (follow || dragging || untracked(hovered)) {
      return
    }
    cancelResume()
    resume = setTimeout(() => {
      resume = undefined
      follow = true
      scrollTo(active, true)
    }, 3000)
  }

  function interrupt() {
    if (!timed) {
      return
    }
    follow = false
    programmaticUntil = 0
    resumeWhenIdle()
  }

  let activeMount = true

  effect(() => {
    const opened = reveal()
    const reopened = previousReveal !== opened
    previousReveal = opened
    if (!timed) {
      return
    }
    const next = activeLine()
    const time = untracked(playbackTime)
    const jumped = previousTime >= 0 && Math.abs(time - previousTime) > 1.5
    previousTime = time
    const changed = next !== active
    active = next
    if (reopened) {
      follow = true
      cancelResume()
      pendingUntil = 0
    }
    if (pendingUntil && active !== pendingLine && Date.now() < pendingUntil) {
      return
    }
    const wasPending = pendingUntil !== 0
    pendingUntil = 0
    if (follow && (changed || jumped || reopened || wasPending)) {
      scrollTo(active, !reopened)
    }
  })

  effect(() => {
    if (!WINDOWS) {
      return
    }
    useBlur()
    hovered()
    queueMicrotask(() => {
      if (activeMount) {
        updateVisible()
      }
    })
  })

  cleanup(() => {
    activeMount = false
    cancelResume()
    if (frame !== undefined) {
      cancelAnimationFrame(frame)
    }
  })

  return (
    <View
      style={{ flex: 1, width: '100%' }}
      onMouseEnter={() => {
        hovered.set(true)
        cancelResume()
      }}
      onMouseLeave={() => {
        hovered.set(false)
        resumeWhenIdle()
      }}
    >
      <If when={!timed}>
        <Text
          style={{
            textAlign: 'center',
            fontSize: 11,
            letterSpacing: 0.6,
            color: whiteA(0.4),
            paddingBottom: 8,
          }}
        >
          {t('nowPlaying.noTimestamps')}
        </Text>
      </If>
      <View
        style={{ flex: 1 }}
        onLayout={({ bounds }) => {
          viewport.set(bounds.size.height)
          placeRows()
        }}
      >
        {/* Mask the fixed viewport, not the potentially very tall scroll content. */}
        <View style={{ flex: 1, maskImage: WINDOWS ? undefined : EDGE_MASK }}>
          <Scroll
            ref={(ref) => {
              scroll = ref
              placeRows()
            }}
            style={{ flex: 1 }}
            scrollbar={false}
            onWheel={interrupt}
            onScroll={({ offset }) => {
              const moved = Math.abs(scrollY - offset.y) > 0.5
              scrollY = offset.y
              if (moved && untracked(placed) && Date.now() >= programmaticUntil && follow) {
                interrupt()
              }
              updateVisible()
            }}
            onScrollDragStart={() => {
              dragging = true
              interrupt()
              cancelResume()
            }}
            onScrollDragEnd={() => {
              dragging = false
              resumeWhenIdle()
            }}
          >
            <View style={{ width: '100%' }}>
              <View style={{ height: viewport() * ANCHOR, flexShrink: 0 }} />
              <Each of={rows}>
                {(row, index) => {
                  const { line } = row()
                  const seekable = line.time >= 0
                  const fade = row().opacity
                  const rowBlur = row().blur
                  const alignItems = () =>
                    alignment() === 'left'
                      ? 'flex-start'
                      : alignment() === 'right'
                        ? 'flex-end'
                        : 'center'
                  return (
                    <View
                      class="group"
                      role={seekable ? 'button' : undefined}
                      focusable={seekable}
                      accessibilityLabel={
                        seekable
                          ? t('nowPlaying.jumpTo', { time: formatTime(line.time) })
                          : undefined
                      }
                      onPress={
                        seekable
                          ? () => {
                              cancelResume()
                              pendingLine = index()
                              pendingUntil = Date.now() + 1500
                              follow = true
                              seekTo(
                                Math.max(0, line.time - untracked(effectiveLyricsOffset) / 1000),
                              )
                              scrollTo(pendingLine, true)
                            }
                          : undefined
                      }
                      onLayout={({ bounds }) => {
                        const i = index()
                        const height = bounds.size.height
                        if (height <= 0 || heights[i] === height) {
                          return
                        }
                        heights[i] = height
                        placeRows()
                      }}
                      style={{
                        flexDirection: alignment() === 'right' ? 'row-reverse' : 'row',
                        alignItems: 'center',
                        width: '100%',
                        flexShrink: 0,
                        opacity: WINDOWS ? fade() : 1,
                        visibility: WINDOWS && fade() === 0 ? 'hidden' : 'visible',
                      }}
                    >
                      <View style={{ flex: 1, minWidth: 0, alignItems: alignItems() }}>
                        <View
                          class="group-hover:bg-white/7 transition-colors duration-150"
                          style={{
                            maxWidth: 520,
                            paddingVertical: 14,
                            paddingHorizontal: 20,
                            borderRadius: 12,
                            gap: 4,
                            alignItems: alignItems(),
                            filter: WINDOWS && rowBlur() > 0 ? `blur(${rowBlur()}px)` : undefined,
                          }}
                        >
                          <Text
                            class="transition-opacity duration-300 ease-out"
                            style={{
                              textAlign: alignment(),
                              color: whiteA(1),
                              fontSize: line.metadata ? 16 : 30,
                              lineHeight: line.metadata ? 24 : 39,
                              fontWeight: line.metadata ? '500' : '700',
                              opacity: !timed || row().active() ? 0.92 : 0.3,
                            }}
                          >
                            {line.text.trim() || '· · ·'}
                          </Text>
                          <If when={line.translation}>
                            <Text
                              style={{
                                textAlign: alignment(),
                                color: whiteA(row().active() ? 0.75 : 0.35),
                                fontSize: 20,
                                lineHeight: 28,
                                fontWeight: '600',
                              }}
                            >
                              {line.translation}
                            </Text>
                          </If>
                        </View>
                      </View>
                      <If when={seekable && showTimestamps()}>
                        <View
                          class="opacity-0 group-hover:opacity-100 transition-opacity duration-150"
                          style={{
                            height: 22,
                            marginHorizontal: 6,
                            paddingHorizontal: 8,
                            justifyContent: 'center',
                            borderRadius: 6,
                            backgroundColor: 'rgba(28, 34, 48, 0.75)',
                            pointerEvents: 'none',
                          }}
                        >
                          <Text
                            class="tabular-nums"
                            style={{
                              color: whiteA(0.8),
                              fontSize: 12,
                              lineHeight: 12,
                              fontWeight: '500',
                            }}
                          >
                            {formatTime(line.time)}
                          </Text>
                        </View>
                      </If>
                    </View>
                  )
                }}
              </Each>
              <View style={{ height: viewport() * (1 - ANCHOR), flexShrink: 0 }} />
            </View>
          </Scroll>
        </View>
        <If when={platform.os === 'macos' && placed() && viewport() > 0 && useBlur()}>
          <View
            class="absolute inset-0 transition-opacity duration-300"
            style={{ opacity: hovered() ? 0 : 1, pointerEvents: 'none' }}
          >
            <View
              class="absolute inset-0"
              style={{
                backdropFilter: 'blur(2px)',
                maskImage: blurMask(viewport(), 0, 143),
                pointerEvents: 'none',
              }}
            />
            <View
              class="absolute inset-0"
              style={{
                backdropFilter: 'blur(4px)',
                maskImage: blurMask(viewport(), 78, 260),
                pointerEvents: 'none',
              }}
            />
          </View>
        </If>
      </View>
    </View>
  )
}
