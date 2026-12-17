// Appearance and theme color (formerly tests/ui/appearance.rs).
import { expect, test } from 'nsh/test'
import type { App } from 'nsh/test'
import { TestKit } from 'zeo-desktop'

import {
  corpusPath,
  doublePress,
  gotoFolders,
  hasCorpus,
  selected,
  start,
  withPlayLock,
} from './support'

// Settings dialog -> "Appearance" -> "Appearance" dropdown: selecting Dark / Light
// switches the palette immediately (text color changes), then back to "System".
test('Appearance dropdown switches color scheme', async () => {
  const app = await start()
  await app.press('设置')
  await app.press('id:settings-nav >> role:button[外观]')
  await app.waitFor('id:settings-content >> label:外观')
  // Description text uses muted_fg, which differs between light and dark; "外观" appears
  // in multiple places, so match the full phrase for uniqueness.
  const fg = () => app.spanStyle('text:或为界面固定一种').color
  const light = fg()
  await app.press('id:settings-content >> label:外观')
  await app.press('label:深色')
  // Switching to dark should switch to the dark palette.
  expect(fg()).not.toBe(light)
  await app.press('id:settings-content >> label:外观')
  await app.press('label:浅色')
  // Switching to light should restore the light palette.
  expect(fg()).toBe(light)
  await app.press('id:settings-content >> label:外观')
  await app.press('label:系统')
})

// Settings dialog -> "Appearance" -> "Theme color": supports neutral, cover, and custom.
test(
  'Theme color cards switch and persist',
  () =>
    // Writes global theme color: hold lock for the whole test (welcome tests assert the default).
    withPlayLock(async () => {
      const app = await start({ platform: 'windows' })
      await app.press('设置')
      await app.press('id:settings-nav >> role:button[外观]')
      await app.waitFor('id:settings-content >> text:主题色')
      const radio = (label: string) => `id:settings-content >> role:radio[${label}]`
      // Config is written to disk on a background thread: wait for it before asserting
      // (reads library.json in the data dir via TestKit.readDataFile).
      const saved = (color: string) =>
        app.waitUntil(
          () => JSON.parse(TestKit.readDataFile('library.json') ?? '{}').theme_color === color,
          { timeout: 2000 },
        )
      // Custom card: initial custom color is blue (0x2563eb, persisted as "blue").
      await app.press(radio('自定义'))
      await app.waitUntil(() => selected(app, radio('自定义')), { timeout: 2000 })
      // theme_color should be "blue"; in-memory config is also 0x2563eb.
      await saved('blue')
      expect(TestKit.themeColor()).toBe('#2563eb')
      // Selecting "Custom" reveals a swatch trigger in the section header: clicking opens
      // the color picker popover (HSB area + hue bar + hex code).
      await app.waitFor('id:settings-content >> label:自定义颜色')
      await app.press('id:settings-content >> label:自定义颜色')
      await app.waitFor('label:色相')
      // Click outside the popover (on the next radio card) to dismiss it and switch to "Neutral".
      await app.press(radio('黑白'))
      await app.waitFor('label:色相', { state: 'gone', timeout: 2000 })
      // theme_color should be "neutral".
      await saved('neutral')
      expect(TestKit.themeColor()).toBe('neutral')
      await app.press(radio('封面'))
      // theme_color should be "cover".
      await saved('cover')
      expect(TestKit.themeColor()).toBe('cover')
      // Tab back from the font input to the selected card, then move both ways.
      await app.press('id:settings-content >> label:字体')
      await app.keyboard.press('escape')
      await app.keyboard.press('shift+tab')
      await app.keyboard.press('left')
      await app.waitUntil(() => selected(app, radio('黑白')), { timeout: 2000 })
      await app.keyboard.press('right')
      await app.waitUntil(() => selected(app, radio('封面')), { timeout: 2000 })
    }),
  60_000,
)

/** Max channel difference of `#rrggbbaa` (neutral text has equal RGB channels). */
function chroma(color: string): number {
  const [r = 0, g = 0, b = 0] = [1, 3, 5].map((i) => Number.parseInt(color.slice(i, i + 2), 16))
  return Math.max(r, g, b) - Math.min(r, g, b)
}

/** Color of the track row title; null if not yet rendered. */
function rowTitleColor(app: App): string | null {
  try {
    // Player bar also has the same title (neutral color): inspect only the track row's.
    return app.spanStyle('role:button[测试歌曲] >> text:测试歌曲').color
  } catch {
    return null
  }
}

// "Follow cover" (factory default): playing a track with cover art updates the accent color
// to the cover's dominant hue — the track title changes from neutral to colored (chroma > 0).
test(
  'Follow-cover mode tints the playing track title',
  () =>
    withPlayLock(async () => {
      const app = await start()
      if (!hasCorpus()) {
        return
      }
      // The first playback requests the dominant hue on demand.
      const root = corpusPath()
      const sine = `${root}${root.includes('\\') ? '\\' : '/'}sine.flac`
      // Folders view -> click into the root folder so track rows appear. Double-press to play.
      await gotoFolders(app)
      await app.press('zeo-player-test-music')
      await app.waitFor('text:测试歌曲')
      await doublePress(app, 'role:button[测试歌曲]')
      await app.waitUntil(() => TestKit.artHue(sine), { timeout: 10_000 })
      // Track title tinted to the cover color: cover accent has noticeable chroma.
      await app.waitUntil(
        () => {
          const color = rowTitleColor(app)
          return color !== null && chroma(color) > 40
        },
        { timeout: 5000 },
      )
      // Shared player: don't leave playback running for other tests.
      TestKit.pause()
    }),
  60_000,
)

for (const platform of ['macos', 'windows'] as const) {
  test(
    `Window material cards switch and persist on ${platform}`,
    () =>
      withPlayLock(async () => {
        const app = await start({ platform })
        try {
          await app.press('设置')
          await app.press('id:settings-nav >> role:button[外观]')
          await app.waitFor('id:settings-content >> text:窗口材质')
          const radio = (label: string) => `id:settings-content >> role:radio[${label}]`
          const saved = (backdrop: string) =>
            app.waitUntil(
              () =>
                JSON.parse(TestKit.readDataFile('library.json') ?? '{}').window_backdrop ===
                backdrop,
              { timeout: 2000 },
            )

          await app.press(radio('Acrylic'))
          await app.waitUntil(() => selected(app, radio('Acrylic')), { timeout: 2000 })
          await saved('acrylic')

          if (platform === 'windows') {
            await app.press(radio('Mica Alt'))
            await app.waitUntil(() => selected(app, radio('Mica Alt')), { timeout: 2000 })
            await saved('mica_alt')
          } else {
            expect(app.layout(radio('Mica Alt'))).toBeNull()
          }
          const mica = platform === 'windows' ? 'Mica' : '毛玻璃'
          await app.press(radio(mica))
          await app.waitUntil(() => selected(app, radio(mica)), { timeout: 2000 })
          await saved('mica')

          await app.press(radio('无'))
          await app.waitUntil(() => selected(app, radio('无')), { timeout: 2000 })
          await saved('none')
        } finally {
          await app.press('id:settings-content >> role:radio[无]').catch(() => {})
        }
      }),
    60_000,
  )
}
