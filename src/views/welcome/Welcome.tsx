// First-launch welcome page (formerly ui-view-welcome): full-window step-by-step onboarding —
// welcome / add music folders / accent color / feature overview. Completing, clicking "Skip", or Esc marks it done.
//
// Shell matches FullPlayer: absolute full-window View (not a native Dialog layer), with a `topInset()`-tall
// drag bar at the top and "Skip" clearing `controlsRight()`. Step index is page-local, always starting from 0.
import {
  createAnimatedValue,
  Image,
  keymap,
  reduceMotion,
  Scroll,
  signal,
  Text,
  untracked,
  View,
  windowSize,
} from 'nsh'
import { t } from 'nsh/i18n'
import { Folders, Library } from 'zeo-native'

import logo from '../../../resources/icon.svg'
import {
  finishWelcome,
  hasRoots,
  keyLabelOf,
  libraryRoots,
  pickMusicFolders,
  scan,
} from '../../store'
import { formatDropNote } from '../../store/folders'
import { IconButton, OutlineButton, TextButton } from '../../ui/components/Button'
import { Icon } from '../../ui/icons/Icon'
import type { IconName } from '../../ui/icons/Icon'
import {
  alpha,
  bg,
  border,
  controlsRight,
  faint,
  fg,
  hover,
  mutedFg,
  PAGE_TITLE,
  PAGE_X,
  primary,
  topInset,
} from '../../ui/theme'
import { AccentSection } from '../settings/Appearance'

/** Total steps: welcome, add music folders, accent color, feature overview. */
const STEPS = 4
/** Max width of the content column. */
const COLUMN_W = 640
/** Bottom navigation bar height. */
const FOOTER_H = 88
/** Width of each side slot in the navigation bar. */
const SLOT_W = 150
/** Fade-in / fade-out duration (ms). */
const IN_MS = 240
const OUT_MS = 180
/** Step 1 hero title font size. */
const HERO_TITLE = 32
/** Minimum width of feature cards. */
const CARD_MIN_W = 180

const lastSeg = (p: string) => p.split(/[\\/]/).findLast((x) => x !== '') ?? p

/** Step header: large title + short description. */
function StepHeader(props: { title: string; desc: string }) {
  return (
    <View style={{ gap: 10 }}>
      <Text
        style={{ fontSize: PAGE_TITLE, lineHeight: PAGE_TITLE, fontWeight: '600', color: fg() }}
      >
        {props.title}
      </Text>
      <Text style={{ fontSize: 15, color: mutedFg() }}>{props.desc}</Text>
    </View>
  )
}

function WelcomeStep() {
  return (
    <View style={{ alignItems: 'center', gap: 16 }}>
      <Image src={logo} style={{ width: 104, height: 104, pointerEvents: 'none' }} />
      <Text
        style={{
          fontSize: HERO_TITLE,
          lineHeight: HERO_TITLE,
          fontWeight: '600',
          color: fg(),
          marginTop: 12,
        }}
      >
        {t('welcome.heroTitle')}
      </Text>
      <Text style={{ fontSize: 16, color: mutedFg(), textAlign: 'center', maxWidth: 480 }}>
        {t('welcome.heroDesc')}
      </Text>
    </View>
  )
}

/** Step 2: Music folders. List, remove, picker, and drag-and-drop match Settings > Library;
 * `message` and `picking` are owned by the page so switching steps preserves them. */
function FoldersStep(props: {
  message: { (): string; set: (v: string) => void }
  picking: { (): boolean; set: (v: boolean) => void }
}) {
  const dragging = signal(false)
  const pick = () => {
    if (untracked(props.picking)) {
      return
    }
    props.picking.set(true)
    void pickMusicFolders().then((r) => {
      if (r !== null && r !== undefined) {
        props.message.set(r)
      }
      props.picking.set(false)
    })
  }
  const roots = libraryRoots
  return (
    <View
      style={{ gap: 20 }}
      onFileDragEnter={() => dragging.set(true)}
      onFileDragLeave={() => dragging.set(false)}
      onFileDrop={(e) => {
        dragging.set(false)
        const r = Folders.addDropped(e.uris)
        if (r.added) {
          scan()
        }
        props.message.set(r.notes.map(formatDropNote).join('\n'))
      }}
    >
      <StepHeader title={t('welcome.foldersTitle')} desc={t('welcome.foldersDesc')} />
      {/* Drop target border: transparent normally, highlights in accent color on file drag-over. */}
      <View
        class="transition-colors duration-300"
        style={{
          borderRadius: 12,
          borderWidth: 1,
          borderColor: dragging() ? primary() : 'transparent',
        }}
      >
        <If
          when={roots().length > 0}
          else={
            <View
              style={{
                alignItems: 'center',
                justifyContent: 'center',
                gap: 8,
                height: 136,
                borderRadius: 12,
                borderWidth: 2,
                borderStyle: 'dashed',
                borderColor: dragging() ? primary() : border(),
                backgroundColor: dragging() ? hover() : 'transparent',
              }}
            >
              <Icon name="folder" size={24} color={faint()} />
              <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
                {dragging() ? t('welcome.dropActive') : t('welcome.dropEmpty')}
              </Text>
            </View>
          }
        >
          <Scroll style={{ maxHeight: 224 }}>
            <View style={{ gap: 8 }}>
              <Each of={roots()}>
                {(root) => (
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: 12,
                      height: 48,
                      paddingLeft: 12,
                      paddingRight: 6,
                      borderRadius: 10,
                      backgroundColor: alpha(primary(), 0.08),
                    }}
                  >
                    <View style={{ flexShrink: 0 }}>
                      <Icon name="folder" size={18} color={primary()} />
                    </View>
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                      <Text
                        style={{
                          numberOfLines: 1,
                          fontSize: 14,
                          lineHeight: 14,
                          fontWeight: '500',
                          color: fg(),
                        }}
                      >
                        {lastSeg(root())}
                      </Text>
                      <Text
                        style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}
                      >
                        {root()}
                      </Text>
                    </View>
                    <IconButton
                      name="close"
                      size={14}
                      label={t('welcome.remove')}
                      tint={mutedFg()}
                      onPress={() => {
                        const r = untracked(root)
                        Library.removeRoot(r)
                        props.message.set(t('welcome.removed', { path: r }))
                        scan()
                      }}
                    />
                  </View>
                )}
              </Each>
            </View>
          </Scroll>
        </If>
      </View>
      <View style={{ flexDirection: 'row', opacity: props.picking() ? 0.5 : 1 }}>
        <OutlineButton glyph="plus" label={t('welcome.addFolder')} onPress={pick} />
      </View>
      <If when={props.message() !== ''}>
        <Text style={{ fontSize: 12, color: mutedFg() }}>{props.message()}</Text>
      </If>
      <Text style={{ fontSize: 12, color: faint() }}>{t('welcome.foldersHint')}</Text>
    </View>
  )
}

function AccentStep() {
  return (
    <View style={{ gap: 24 }}>
      <StepHeader title={t('welcome.accentTitle')} desc={t('welcome.accentDesc')} />
      <AccentSection />
    </View>
  )
}

/** Single feature card: icon tile on top, title and description below. */
function Card(props: { glyph: IconName; title: string; desc: string }) {
  return (
    <View
      style={{
        flex: 1,
        minWidth: CARD_MIN_W,
        gap: 12,
        padding: 16,
        borderRadius: 12,
        borderWidth: 1,
        borderColor: border(),
      }}
    >
      <View
        style={{
          width: 36,
          height: 36,
          borderRadius: 9,
          backgroundColor: alpha(primary(), 0.08),
          alignItems: 'center',
          justifyContent: 'center',
          flexShrink: 0,
        }}
      >
        <Icon name={props.glyph} size={18} color={primary()} />
      </View>
      <View style={{ gap: 6 }}>
        <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: '500', color: fg() }}>
          {props.title}
        </Text>
        <Text style={{ fontSize: 12, color: mutedFg() }}>{props.desc}</Text>
      </View>
    </View>
  )
}

function FeaturesStep() {
  const palette = () => {
    const key = keyLabelOf('palette')
    return key === '' ? t('welcome.paletteUnbound') : t('welcome.paletteBound', { key })
  }
  return (
    <View style={{ gap: 24 }}>
      <StepHeader title={t('welcome.featuresTitle')} desc={t('welcome.featuresDesc')} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12 }}>
        <Card glyph="search" title={t('palette.label')} desc={palette()} />
        <Card glyph="expand" title={t('welcome.card3Title')} desc={t('welcome.card3Desc')} />
        <Card glyph="edit" title={t('welcome.card2Title')} desc={t('welcome.card2Desc')} />
        <Card glyph="smart" title={t('welcome.card1Title')} desc={t('welcome.card1Desc')} />
        <Card glyph="wave" title={t('welcome.card5Title')} desc={t('welcome.card5Desc')} />
        <Card glyph="keyboard" title={t('welcome.card4Title')} desc={t('welcome.card4Desc')} />
      </View>
    </View>
  )
}

/** Welcome page (Esc or top-right "Skip" both dismiss). */
export function WelcomePage() {
  const step = signal(0)
  const message = signal('')
  const picking = signal(false)
  const fade = createAnimatedValue(untracked(reduceMotion) ? 1 : 0)
  if (!untracked(reduceMotion)) {
    void fade.timing(1, { duration: IN_MS, easing: 'easeOut' })
  }
  let leaving = false
  const leave = () => {
    if (leaving) {
      return
    }
    leaving = true
    if (untracked(reduceMotion)) {
      finishWelcome()
      return
    }
    void fade.timing(0, { duration: OUT_MS, easing: 'easeIn' }).then(() => finishWelcome())
  }
  // This page's binding takes precedence over other Esc handlers; other window shortcuts are disabled while welcome is open.
  keymap.bind('escape', leave)
  const label = () => {
    const n = step()
    if (n === 0) {
      return t('welcome.start')
    }
    if (n === 1 && !hasRoots()) {
      return t('welcome.later')
    }
    if (n === 1 || n === 2) {
      return t('welcome.next')
    }
    return t('welcome.finish')
  }
  return (
    <View
      testID="welcome"
      style={{
        position: 'absolute',
        top: 0,
        right: 0,
        bottom: 0,
        left: 0,
        zIndex: 60,
        backgroundColor: bg(),
        opacity: fade,
      }}
    >
      <View style={{ height: topInset(), flexShrink: 0 }} />
      {/* Content column: vertically centered when window is tall enough, otherwise scrolls as a whole. */}
      <Scroll style={{ flex: 1 }}>
        <View
          style={{
            minHeight: Math.max(0, windowSize().height - topInset() - FOOTER_H),
            alignItems: 'center',
            justifyContent: 'center',
            paddingHorizontal: PAGE_X,
            paddingVertical: 24,
          }}
        >
          <View style={{ width: '100%', maxWidth: COLUMN_W }}>
            <Each of={[step()]}>
              {(n) =>
                n() === 0 ? (
                  <WelcomeStep />
                ) : n() === 1 ? (
                  <FoldersStep message={message} picking={picking} />
                ) : n() === 2 ? (
                  <AccentStep />
                ) : (
                  <FeaturesStep />
                )
              }
            </Each>
          </View>
        </View>
      </Scroll>
      <View
        style={{ height: FOOTER_H, flexShrink: 0, alignItems: 'center', paddingHorizontal: PAGE_X }}
      >
        <View
          style={{
            width: '100%',
            maxWidth: COLUMN_W,
            height: '100%',
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <View style={{ width: SLOT_W, flexDirection: 'row' }}>
            <If when={step() > 0}>
              <TextButton
                variant="outline"
                size="default"
                label={t('welcome.prev')}
                onPress={() => step.update((n) => Math.max(0, n - 1))}
              />
            </If>
          </View>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
            {Array.from({ length: STEPS }, (_, i) => (
              <View
                class="transition-colors duration-300"
                style={{
                  height: 8,
                  width: step() === i ? 24 : 8,
                  borderRadius: 9999,
                  backgroundColor: step() === i ? primary() : border(),
                }}
              />
            ))}
          </View>
          <View style={{ width: SLOT_W, flexDirection: 'row', justifyContent: 'flex-end' }}>
            <TextButton
              variant="default"
              size="default"
              label={label()}
              onPress={() => {
                const n = untracked(step)
                if (n + 1 >= STEPS) {
                  leave()
                } else {
                  step.set(n + 1)
                }
              }}
            />
          </View>
        </View>
      </View>
      {/* Top drag bar (same height as title bar); "Skip" sits vertically centered on the right. */}
      <View
        desktop={{ windowDrag: true }}
        style={{ position: 'absolute', top: 0, left: 0, right: 0, height: topInset() }}
      />
      <View
        desktop={{ windowDrag: false }}
        style={{ position: 'absolute', top: (topInset() - 32) / 2, right: controlsRight() + 12 }}
      >
        <TextButton variant="ghost" size="sm" label={t('welcome.skip')} onPress={leave} />
      </View>
    </View>
  )
}
