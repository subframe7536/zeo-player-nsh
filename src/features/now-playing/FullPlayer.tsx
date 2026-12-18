import {
  Easing,
  LayoutAnimation,
  computed,
  linkedSignal,
  untracked,
  effect,
  cleanup,
  createAnimatedValue,
  reduceMotion,
  View,
  keymap,
  Image,
} from 'nsh'
// Full-screen player (formerly ui-now-playing): blurred cover backdrop with dark overlay; centered left column
// (cover, title + "More", artist/album, tags, thin waveform seekbar & audio info, outline controls, volume);
// centered lyrics on the right. Hides lyrics area when none exist and centers the left column.
import { t } from 'nsh/i18n'

import { Icon } from '../../components/icons/Icon'
import { OnDarkButton } from '../../components/ui/Button'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { ALL_ACTIONS, inFullPlayer, isHold } from '../../lib/keybinds'
import { blackA, topInset, controlsRight, whiteA } from '../../styles/theme'
import { useShortcuts } from '../shortcuts/bindings'

import { LYRICS_BOTTOM, LyricsColumn } from './LyricsColumn'
import { LeftColumn } from './TrackInfo'
import { useNowPlaying } from './useNowPlaying'
import { useSwap } from './useTrackTransition'
import type { Animated } from './useTrackTransition'

/** Open: fade in and slide up from below, fast-out. */
const IN_MS = 380

const IN_EASE = Easing.bezier(0.22, 1.0, 0.36, 1.0)

/** Close: fade out and slide down, fast-in, shorter than open. */
const OUT_MS = 240

const OUT_EASE = Easing.bezier(0.4, 0.0, 1.0, 1.0)

/** Slide distance (pt) on open/close. */
const SHEET_SLIDE = 56

/** Whether to show the lyrics area: hidden when nothing is playing or track has no lyrics; keeps previous state while loading. */
function useLyricsShown() {
  const app = useApp()
  const { currentPath } = app.player
  const { currentLyrics } = useNowPlaying()
  let last = true
  const shown = computed(() => {
    if (currentPath() === null || currentPath() === undefined) {
      last = false
      return false
    }
    const l = currentLyrics()
    if (l !== null && l !== undefined) {
      last = l.lines.length > 0
    }
    return last
  })
  let previousPath = untracked(currentPath)
  let previousShown = untracked(shown)
  effect(() => {
    const path = currentPath()
    const visible = shown()
    if (path && !currentLyrics()) {
      return
    }
    const switched = path && previousPath && path !== previousPath
    if (switched && visible !== previousShown && !untracked(reduceMotion)) {
      LayoutAnimation.configureNext({
        duration: 420,
        update: { type: 'bezier', bezier: [0.22, 1, 0.36, 1] },
        create: { type: 'easeOut', property: 'opacity', duration: 260 },
        delete: { type: 'easeOut', property: 'opacity', duration: 160 },
      })
    }
    previousPath = path
    previousShown = visible
  })
  return shown
}

/** Full-screen player host: fades in/out with `fullScreen`; marks window covered once fade-in completes. */
export function FullPlayerHost() {
  const { reveal, fullCovered } = useNowPlaying()
  const { fullScreen, setFullScreen } = useWindowUi()
  let isOpen = false
  const open = linkedSignal(() => {
    const want = fullScreen()
    if (want) {
      isOpen = true
      return true
    }
    if (untracked(reduceMotion)) {
      isOpen = false
      return false
    }
    return isOpen
  })
  let animOpen = false
  let closing = false
  let active = true
  cleanup(() => {
    active = false
    fullCovered.set(false)
  })
  const fade = createAnimatedValue(0)
  const doOpen = () => {
    if (animOpen && !closing) {
      return
    }
    animOpen = true
    closing = false
    queueMicrotask(() => {
      if (!active || !untracked(fullScreen)) {
        return
      }
      reveal.update((r) => r + 1)
      if (untracked(reduceMotion)) {
        fade.set(1)
        fullCovered.set(true)
      }
    })
    if (untracked(reduceMotion)) {
      return
    }
    void fade.timing(1, { duration: IN_MS, easing: IN_EASE }).then((done) => {
      if (active && done.finished && animOpen && !closing) {
        fullCovered.set(true)
      }
    })
  }
  const doClose = () => {
    if (!animOpen || closing) {
      return
    }
    closing = true
    queueMicrotask(() => {
      if (active && !untracked(fullScreen)) {
        fullCovered.set(false)
      }
    })
    if (untracked(reduceMotion)) {
      fade.set(0)
      closing = false
      animOpen = false
      isOpen = false
      return
    }
    void fade.timing(0, { duration: OUT_MS, easing: OUT_EASE }).then((done) => {
      if (active && done.finished && closing) {
        closing = false
        animOpen = false
        isOpen = false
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

/** Full-screen player page (`fade` 0->1 drives both opacity and vertical slide). */
function FullPlayer(props: { fade: Animated; onClose: () => void }) {
  const { keysSuspended } = useWindowUi()
  const { keybinds, conflicted, runKeybind } = useShortcuts()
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
  // Backdrop blur: a container `filter` on both platforms (macOS renders view blur since NSH 0.9.0).
  const layer = (src: () => string | null, alpha: Animated) => (
    <View
      style={{
        position: 'absolute',
        top: -40,
        right: -40,
        bottom: -40,
        left: -40,
        opacity: alpha,
        filter: 'blur(32px)',
      }}
    >
      <If when={src() !== null && src() !== undefined}>
        <Image
          src={src() ?? ''}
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
          style={{
            flex: 1,
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: 36,
            paddingVertical: 222,
          }}
        >
          {/* Size the column from the space left after reserving room for controls and margins. */}
          <View
            style={{
              height: '100%',
              minHeight: 140,
              aspectRatio: 1,
              maxWidth: '100%',
              justifyContent: 'center',
            }}
          >
            <LeftColumn swap={swap} />
          </View>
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
