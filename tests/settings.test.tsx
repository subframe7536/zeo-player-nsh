// Settings dialog (formerly tests/ui/settings.rs).
//
// Original Rust tests polled library.json in the data dir for background persistence;
// TS test runtime lacks `capabilities.fs.read`, so persisted config is read via
// `TestKit.readDataFile` and in-memory config via `TestKit.config()`, supplemented by
// checking visible UI values (input values, checked states).
import { expect, test } from 'nsh/test'
import type { App } from 'nsh/test'
import { TestKit } from 'zeo-desktop'

import { doublePress, gotoFolders, has, hasCorpus, start, texts, withPlayLock } from './support'

/** Popover trigger press occasionally fails to open (release touch lands on newly
 * mounted popover and counts as outside press, closing it): retry until `target` appears. */
async function pressUntil(app: App, trigger: string, target: string): Promise<boolean> {
  for (let i = 0; i < 10; i++) {
    await app.press(trigger)
    const ok = await app
      .waitFor(target, { timeout: 500 })
      .then(() => true)
      .catch(() => false)
    if (ok) {
      return true
    }
  }
  return false
}

/** library.json in data dir (saved on background thread, callers poll); `{}` if unreadable. */
function savedConfig(): any {
  return JSON.parse(TestKit.readDataFile('library.json') ?? '{}')
}

/** Poll `cond` until true (40 x 50ms, matching original test). */
async function poll(app: App, cond: () => boolean): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    if (cond()) {
      return true
    }
    await app.wait(50)
  }
  return cond()
}

test('Sidebar navigates across library views', async () => {
  const app = await start()
  for (const label of ['首页', '音乐库', '艺术家', '专辑']) {
    expect(has(app, label)).toBe(true)
  }
  await app.press('音乐库')
  await app.waitFor('text:音乐库')
  await app.press('艺术家')
  await app.waitFor('text:艺术家')
  await app.press('专辑')
  // Player bar is present (shared player may already have a track loaded by another test, so don't assert "未在播放").
  await app.waitFor('label:播放队列')
  // Settings dialog: left nav categories + right options, defaults to "Appearance".
  expect(app.layout('role:link[设置] >> text:设置')?.height).toBe(18)
  await app.press('设置')
  await app.waitFor('id:settings-content >> label:外观')
  expect(app.layout('id:settings-content >> text:外观 >> nth=0')?.height).toBe(20)
  for (const label of ['曲库', '播放', '歌词', '封面', '窗口', '其他', '通用', '元数据']) {
    if (!has(app, label)) {
      throw new Error(`${label}: ${texts(app)}`)
    }
  }
  for (const [pane, section] of [
    ['曲库', '音乐文件夹'],
    ['其他', '分号'],
    ['播放', '淡入淡出'],
    ['窗口', '关闭窗口时'],
    ['歌词', '歌词对齐'],
    ['封面', '本地图片优先'],
  ] as const) {
    await app.press(`id:settings-nav >> role:button[${pane}]`)
    await app.waitFor(section)
  }
  await app.press('id:settings-nav >> role:button[其他]')
  await app.waitFor('艺术家分隔符')
  await app.waitFor('标签分隔符')
  // Misc page should not contain a preview section.
  expect(app.texts().some((t) => t.startsWith('预览 ·'))).toBe(false)
  await app.press('id:settings-nav >> role:button[曲库]')
  await app.waitFor('音乐文件夹')
  expect(app.layout('id:settings-content >> text:音乐文件夹')?.height).toBe(20)
  for (const label of ['添加文件夹…', '重建曲库', '监视文件夹变化']) {
    if (!has(app, label)) {
      throw new Error(`${label}: ${texts(app)}`)
    }
  }
  await app.press('label:关闭设置')
  await app.waitFor('音乐文件夹', { state: 'gone', timeout: 2000 })
})

// Settings dialog search box: matching section title/keywords shows result rows on left
// and only matching sections on right; matching category name includes the whole section.
test('Settings search filters sections', async () => {
  const app = await start()
  await app.press('设置')
  await app.waitFor('id:settings-content >> label:外观')
  await app.type('label:搜索设置', '字体')
  // Only "字体" section matches: one result row on left, its content on right ("外观" filtered out).
  await app.waitFor('id:settings-nav >> role:button[字体]')
  // Font combobox input displays current value (not a text node, check input value).
  expect(app.value('id:settings-content >> label:字体')).toBe('系统字体')
  expect(has(app, '或为界面固定一种')).toBe(false)
  // Empty library main window also has "添加文件夹…" (on platforms without corpus);
  // verify it is filtered out inside settings content.
  await app.waitFor('id:settings-content >> text:添加文件夹…', { state: 'gone', timeout: 2000 })
  // No matches: empty state on right.
  await app.type('label:搜索设置', 'zzz')
  await app.waitFor('没有匹配的设置')
  // Clear: category list and sections return.
  await app.press('id:settings-nav >> label:清除搜索')
  await app.waitFor('id:settings-content >> label:外观')
  expect(has(app, '播放')).toBe(true)
})

// Settings dialog -> "Playback" -> "Fade" numeric input: valid value, clamped at 5000,
// invalid input leaves value unchanged.
test('Fade duration input saves clamped value', async () => {
  const app = await start()
  await app.press('设置')
  await app.press('id:settings-nav >> role:button[播放]')
  await app.waitFor('label:淡入淡出时长')
  const field = 'label:淡入淡出时长'
  const savedFadeMs = () => savedConfig().fade_ms
  const saved = (ms: number) => app.waitUntil(() => savedFadeMs() === ms, { timeout: 2000 })
  // Also check input field value.
  const shows = (v: string) => poll(app, () => app.value(field) === v)
  await app.clear(field)
  await app.type(field, '750\n')
  // fade_ms should be 750.
  await saved(750)
  expect(await shows('750')).toBe(true)
  await app.clear(field)
  await app.type(field, '99999\n')
  // fade_ms should clamp to 5000.
  await saved(5000)
  expect(await shows('5000')).toBe(true)
  await app.clear(field)
  await app.type(field, 'abc\n')
  await app.wait(200)
  // Invalid input should not change value.
  expect(savedFadeMs()).toBe(5000)
  expect(await shows('5000')).toBe(true)
  // Shared global config: restore default 200 before exiting.
  await app.clear(field)
  await app.type(field, '200\n')
  await saved(200)
  expect(await shows('200')).toBe(true)
})

// Settings dialog -> "Playback" -> "Equalizer": toggle on, select "低音增强" preset,
// band values display immediately and persist; toggle off on exit to restore default.
// Equalizer config is a process-global singleton: reset on entry and exit (even on failure).
test(
  'Equalizer preset applies and persists',
  () =>
    withPlayLock(async () => {
      TestKit.resetEq()
      try {
        const app = await start()
        await app.press('设置')
        await app.press('id:settings-nav >> role:button[播放]')
        await app.waitFor('role:switch[均衡器]')
        await app.press('role:switch[均衡器]')
        // After toggling on, 9 vertical sliders appear (each band displays +0.0 dB).
        await app.waitFor('+0.0 dB')
        // Trigger press occasionally fails to open popover: retry until menu appears.
        expect(await pressUntil(app, 'label:预设', 'role:option[低音增强]')).toBe(true)
        await app.press('role:option[低音增强]')
        // First band (31 Hz) of Bass Boost is +6.0 dB, shown immediately.
        await app.waitFor('+6.0 dB')
        // eq section of library.json in data dir (background write after 400ms debounce).
        const saved = (want: boolean) =>
          app.waitUntil(
            () => {
              const eq = savedConfig().eq
              return eq?.enabled === want && eq?.bands?.[0] === (want ? 6.0 : 0.0)
            },
            { timeout: 2000 },
          )
        // eq should persist as enabled + Bass Boost.
        await saved(true)
        // Shared global config, restore before exit: reset flat, toggle off.
        await app.press('label:重置')
        await app.press('role:switch[均衡器]')
        // Restore disabled on exit; sliders collapse when toggled off.
        await saved(false)
        await app.waitFor('+0.0 dB', { state: 'gone', timeout: 2000 })
      } finally {
        TestKit.resetEq()
      }
    }),
  60_000,
)

// Per-track offset bar on right edge of fullscreen lyrics: ±0.5s steps, display, reset in value popover.
test(
  'Lyrics offset step and reset',
  () =>
    withPlayLock(async () => {
      const app = await start()
      if (!hasCorpus()) {
        return
      }
      await gotoFolders(app)
      await app.press('zeo-player-test-music')
      await app.waitFor('text:测试歌曲')
      await doublePress(app, 'role:button[测试歌曲]')
      await app.press('label:全屏播放')
      await app.waitFor('label:歌词提前')
      // Pause: test track is only 10s, advancing to a lyric-less track would hide the offset bar.
      TestKit.pause()
      await app.press('label:歌词提前')
      await app.press('label:歌词提前')
      await app.waitFor('+1.0s')
      // "Reset" is inside the slider popover opened from the offset value; trigger press
      // occasionally fails to open, so retry until it appears (same as Preset menu).
      expect(await pressUntil(app, 'label:调整歌词时间偏移', 'label:重置歌词偏移')).toBe(true)
      await app.press('label:重置歌词偏移')
      await app.waitFor('0s')
      // Shared player: don't leave playback running for other tests.
      TestKit.pause()
    }),
  60_000,
)

// Equalizer vertical sliders are draggable inside settings scroll area (responder claim
// must block scroll view from stealing the drag): dragging up 1/4 travel (148pt) goes from 0 to +6.0 dB.
test(
  'Equalizer slider is draggable inside settings scroll area',
  () =>
    withPlayLock(async () => {
      TestKit.resetEq()
      try {
        const app = await start()
        if (!hasCorpus()) {
          return
        }
        await app.press('设置')
        await app.press('id:settings-nav >> role:button[播放]')
        await app.waitFor('role:switch[均衡器]')
        await app.press('role:switch[均衡器]')
        await app.waitFor('+0.0 dB')
        await app.drag('label:均衡器 1k', { x: 0, y: -37 })
        await app.waitFor('+6.0 dB')
        // Shared global config, restore before exit: reset flat, toggle off.
        await app.press('label:重置')
        await app.press('role:switch[均衡器]')
      } finally {
        TestKit.resetEq()
      }
    }),
  60_000,
)

// Settings -> "Lyrics" -> "Global lyrics offset" numeric input: valid value, clamped to ±30000,
// invalid reverts; once set, "全局" label appears in fullscreen lyrics offset popover (per-track unaffected).
test(
  'Global lyrics offset persists',
  () =>
    withPlayLock(async () => {
      const app = await start()
      if (!hasCorpus()) {
        return
      }
      await app.press('设置')
      await app.press('id:settings-nav >> role:button[歌词]')
      await app.waitFor('label:全局歌词偏移')
      const field = 'label:全局歌词偏移'
      const savedGlobalOffset = () => savedConfig().global_lyrics_offset_ms
      const saved = (ms: number) =>
        app.waitUntil(() => savedGlobalOffset() === ms, { timeout: 2000 })
      // Also check input field value.
      const shows = (v: string) => poll(app, () => app.value(field) === v)
      await app.clear(field)
      await app.type(field, '300\n')
      // Should be 300.
      await saved(300)
      expect(await shows('300')).toBe(true)
      await app.clear(field)
      await app.type(field, '99999\n')
      // Should clamp to 30000.
      await saved(30_000)
      expect(await shows('30000')).toBe(true)
      await app.clear(field)
      await app.type(field, 'abc\n')
      await app.wait(200)
      // Invalid input should not change value.
      expect(savedGlobalOffset()).toBe(30_000)
      expect(await shows('30000')).toBe(true)
      // Set back to 300 then check hint in fullscreen.
      await app.clear(field)
      await app.type(field, '300\n')
      // Back to 300.
      await saved(300)
      expect(await shows('300')).toBe(true)
      await app.press('label:关闭设置')
      await gotoFolders(app)
      await app.press('zeo-player-test-music')
      await app.waitFor('text:测试歌曲')
      await doublePress(app, 'role:button[测试歌曲]')
      await app.press('label:全屏播放')
      await app.waitFor('label:歌词提前')
      // Pause: test track is only 10s, advancing to a lyric-less track would hide the offset bar.
      TestKit.pause()
      // "全局" and "+0.3s" small labels are inside the offset value popover; trigger press
      // occasionally misses, so retry.
      expect(await pressUntil(app, 'label:调整歌词时间偏移', '全局')).toBe(true)
      // Should show global offset; per-track offset should be unaffected.
      expect(has(app, '+0.3s')).toBe(true)
      expect(has(app, '0s')).toBe(true)
      // Shared global config, restore 0 before exit. Wait for fullscreen fade-out before clicking
      // sidebar (fading overlay still covers "设置" and blocks clicks).
      await app.press('label:收起')
      await app.waitFor('label:收起', { state: 'gone', timeout: 2000 })
      await app.press('设置')
      await app.press('id:settings-nav >> role:button[歌词]')
      await app.waitFor('label:全局歌词偏移')
      await app.clear(field)
      await app.type(field, '0\n')
      // Restore 0 on exit.
      await saved(0)
      expect(await shows('0')).toBe(true)
      TestKit.pause()
    }),
  90_000,
)

/** In-memory keybind overrides (`library_store().keybinds()`). */
function savedKeybind(action: string): string | undefined {
  return JSON.parse(TestKit.config()).keybinds?.[action]
}

/** Wait for background-persisted keybind override to reach `want`. */
async function waitKeybind(app: App, action: string, want: string | undefined): Promise<void> {
  if (!(await poll(app, () => savedKeybind(action) === want))) {
    expect(savedKeybind(action)).toBe(want)
  }
}

/** Key recorder view gains focus on the frame after mount (`key_recorder` in `shortcuts.rs`). */
const settleFocus = (app: App) => app.wait(100)

// Settings -> "Shortcuts": click keybind pill to enter capture, next keypress is recorded
// via key recorder's `on_key_down` — window shortcuts are disabled during capture so
// Cmd+K / Ctrl+K is recorded instead of opening command palette; Esc cancels without
// changing, bare Backspace unbinds. "按键搜索" writes the recorded key as a quoted
// platform label into the search box.
test(
  'Shortcut recorder captures keypress via key down',
  () =>
    withPlayLock(async () => {
      // Headless driver delivers `on_key_down` only on Linux; `mod` there is Ctrl.
      const app = await start({ platform: 'linux' })
      TestKit.clearKeybind('nav_metadata')
      try {
        await app.press('设置')
        await app.waitFor('id:settings-content >> label:外观')
        await app.press('id:settings-nav >> role:button[快捷键]')
        // Same action is also in "全局快捷键" group; window-scoped comes first.
        const pill = 'label:重绑「页面：元数据」 >> nth=0'
        await app.waitFor(pill)

        // Keys already bound to command palette are recorded rather than triggering it.
        await app.press(pill)
        await app.waitFor('按下新快捷键…')
        await settleFocus(app)
        await app.keyboard.press('mod+k')
        await app.waitFor('按下新快捷键…', { state: 'gone', timeout: 2000 })
        // Command palette should not open while recording.
        expect(has(app, '导航')).toBe(false)
        await waitKeybind(app, 'nav_metadata', 'mod+k')
        // Key label shown in pill (`mod` is Ctrl on Linux).
        const label = (s: string) => app.waitFor(`${pill} >> text:${s}`, { timeout: 2000 })
        await label('Ctrl+K')

        // Esc cancels without changing.
        await app.press(pill)
        await app.waitFor('按下新快捷键…')
        await settleFocus(app)
        await app.keyboard.press('escape')
        await app.waitFor('按下新快捷键…', { state: 'gone', timeout: 2000 })
        // Esc only cancels recording, does not close Settings.
        expect(has(app, '还原默认')).toBe(true)
        await app.wait(200)
        expect(savedKeybind('nav_metadata')).toBe('mod+k')
        // Pill still shows Ctrl+K.
        expect(app.count(`${pill} >> text:Ctrl+K`)).toBe(1)

        // Bare Backspace: unbind.
        await app.press(pill)
        await app.waitFor('按下新快捷键…')
        await settleFocus(app)
        await app.keyboard.press('backspace')
        await app.waitFor('按下新快捷键…', { state: 'gone', timeout: 2000 })
        await waitKeybind(app, 'nav_metadata', '')
        // Pill shows "未绑定".
        await label('未绑定')

        // Switching rows while recording must transfer keyboard focus to the global row.
        const globalPill = 'label:重绑「页面：元数据」 >> nth=1'
        await app.press(pill)
        await settleFocus(app)
        await app.press(globalPill)
        await app.waitFor(`${globalPill} >> text:按下新快捷键…`)
        await settleFocus(app)
        await app.keyboard.press('escape')
        await app.waitFor(`${globalPill} >> text:未绑定`, { timeout: 2000 })

        // "按键搜索": writes recorded shortcut back to search box.
        await app.press('label:按键搜索')
        await settleFocus(app)
        await app.keyboard.press('mod+shift+y')
        await app.wait(200)
        const query = app.value('id:settings-content >> label:搜索设置') ?? ''
        if (!query.startsWith('"') || !query.endsWith('"') || !query.toLowerCase().includes('y')) {
          throw new Error(`Search box should contain quoted key label: ${JSON.stringify(query)}`)
        }

        // Shortcuts resume after recording: Cmd+K / Ctrl+K opens command palette again (after closing Settings).
        await app.press('label:关闭设置')
        await app.waitFor('label:关闭设置', { state: 'gone', timeout: 2000 })
        await app.wait(300)
        await app.keyboard.press('mod+k')
        await app.waitFor('导航')
        await app.keyboard.press('escape')
      } finally {
        TestKit.clearKeybind('nav_metadata')
      }
    }),
  60_000,
)

// Settings -> "Misc" -> "Online matching": unchecking a source and toggling "覆盖已有字段"
// persists immediately (shared config with Metadata page batch match dialog); restores defaults on exit.
test('Online matching preferences persist changes', async () => {
  const app = await start()
  await app.press('设置')
  await app.press('id:settings-nav >> role:button[其他]')
  await app.waitFor('text:在线匹配')
  // match_prefs in data dir's library.json.
  const saved = (check: (v: any) => boolean) =>
    app.waitUntil(
      () => {
        const v = savedConfig().match_prefs
        return v !== null && v !== undefined && check(v)
      },
      { timeout: 2000 },
    )
  const hasKuwo = (v: any) =>
    Array.isArray(v.batch_sources) && v.batch_sources.some((s: unknown) => s === 'kuwo')
  // Also check checked state.
  const checked = (sel: string) => app.accessibility(sel)?.checked
  const kwm = checked('label:KWM')
  const overwrite = checked('label:覆盖已有字段')
  await app.press('label:KWM')
  // Should remove KWM.
  await saved((v) => !hasKuwo(v))
  expect(await poll(app, () => checked('label:KWM') !== kwm)).toBe(true)
  await app.press('label:覆盖已有字段')
  // Should switch to overwrite.
  await saved((v) => v.write_policy === 'overwrite')
  expect(await poll(app, () => checked('label:覆盖已有字段') !== overwrite)).toBe(true)
  // Shared global config: restore defaults.
  await app.press('label:KWM')
  await app.press('label:覆盖已有字段')
  // Should be restored.
  await saved((v) => hasKuwo(v) && v.write_policy === 'fill_empty')
  expect(
    await poll(
      app,
      () => checked('label:KWM') === kwm && checked('label:覆盖已有字段') === overwrite,
    ),
  ).toBe(true)
})

// Settings dialog -> "Misc" -> "Genre separators" combobox: typing a symbol and clicking
// "Add" creates a chip and persists, clicking × removes it; restores default `;` on exit.
test('Genre separators combobox adds and removes items', async () => {
  const app = await start()
  await app.press('设置')
  await app.press('id:settings-nav >> role:button[其他]')
  await app.waitFor('label:标签分隔符')
  // genre_separators in data dir's library.json.
  const saved = (want: Array<string>) =>
    app.waitUntil(
      () => {
        const v = savedConfig().genre_separators
        return Array.isArray(v) && v.length === want.length && v.every((s, i) => s === want[i])
      },
      { timeout: 2000 },
    )
  // Typed symbol not in list: "添加“・”" appears at top; click to add.
  await app.type('label:标签分隔符', '・')
  await app.waitFor('role:option[添加“・”]')
  await app.press('role:option[添加“・”]')
  await app.waitFor('label:移除「・」')
  // Should add "・".
  await saved([';', '・'])
  // Shared global config: remove to restore default.
  await app.press('label:移除「・」')
  await app.waitFor('label:移除「・」', { state: 'gone', timeout: 2000 })
  // Should remove "・".
  await saved([';'])
})

// Settings dialog -> "Window" -> "Double-click tray icon to show window": toggles and persists.
test(
  'Tray double-click toggle saves and restores',
  () =>
    withPlayLock(async () => {
      const app = await start()
      const sw = 'role:switch[双击托盘图标显示窗口]'
      const saved = (want: boolean) =>
        app.waitUntil(() => savedConfig().tray_double_click === want, { timeout: 2000 })
      try {
        await app.press('设置')
        await app.press('id:settings-nav >> role:button[窗口]')
        await app.waitFor(sw)
        await app.press(sw)
        await saved(true)
        await app.press(sw)
        await saved(false)
      } finally {
        if (savedConfig().tray_double_click === true) {
          await app.press(sw).catch(() => {})
        }
      }
    }),
  60_000,
)
