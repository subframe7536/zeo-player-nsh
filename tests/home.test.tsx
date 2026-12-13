// Home page and track rows (formerly tests/ui/home.rs).
import { expect, test } from 'nsh/test'
import { TestKit } from 'zeo-desktop'

import {
  doublePress,
  gotoFolders,
  has,
  hasCorpus,
  selected,
  start,
  texts,
  withPlayLock,
} from './support'

// Track rows: double-click to play (single-click does not); favorite column; context menu
// delete items and "Delete file..." confirmation dialog.
test('Track row: double-click to play, favorite, and context menu', () =>
  withPlayLock(async () => {
    const app = await start()
    if (!hasCorpus()) {
      return
    }
    await gotoFolders(app)
    await app.press('zeo-player-test-music')
    await app.waitFor('text:测试歌曲')
    const row = 'role:button[测试歌曲]'
    // Single click selects the row without playing; double click plays.
    const wasPlaying = TestKit.isPlaying()
    await app.press(row)
    expect(selected(app, row)).toBe(true)
    expect(TestKit.isPlaying()).toBe(wasPlaying)
    await doublePress(app, row)
    TestKit.pause()

    // Favorite column: inline heart button switches to "取消喜欢" when clicked.
    await app.press('role:button[测试歌曲] >> role:button[喜欢]')
    await app.waitFor('role:button[测试歌曲] >> role:button[取消喜欢]')

    // Context menu: both delete items are present; "Delete file..." opens confirmation dialog
    // (cancel without actually deleting).
    await app.rightClick(row)
    await app.waitFor('role:menuitem[从曲库中删除]')
    for (const item of ['播放', '添加到歌单', '删除文件…']) {
      await app.waitFor(`role:menuitem[${item}]`)
    }
    await app.press('role:menuitem[删除文件…]')
    await app.waitFor('移到回收站')
    await app.press('取消')
    await app.waitFor('移到回收站', { state: 'gone', timeout: 2000 })

    // Restore: unfavorite so favorite state does not leak to other tests.
    await app.press('role:button[测试歌曲] >> role:button[取消喜欢]')

    // Artist link: inline artist name is clickable separately, navigating to artist details
    // without triggering row selection/playback.
    await app.press('role:button[测试歌曲] >> role:button[测试艺术家 A]')
    await app.waitFor('label:返回')
    expect(selected(app, 'role:link[艺术家]')).toBe(true)
  }))

// Home is the default page: sidebar "首页" is selected; when corpus is present, random
// recommendation and library/playback stats labels are shown. When empty, shows empty state.
test('Home is the default page and displays stats', async () => {
  const app = await start()
  expect(selected(app, 'role:link[首页]')).toBe(true)
  if (!hasCorpus()) {
    expect(has(app, '还没有音乐文件夹')).toBe(true)
    return
  }
  // Content appears after library scan finishes (empty state during scan).
  await app.waitFor('label:立即播放', { timeout: 20_000 })
  // Track name in "随机翻到了「X」" is dynamic; match by prefix.
  expect(app.texts().some((t) => t.startsWith('随机翻到了「'))).toBe(true)
  // Header: one of five time-of-day greetings + three weekly metrics.
  const greetings = ['早上好', '中午好', '下午好', '晚上好', '夜深了']
  expect(greetings.some((g) => has(app, g))).toBe(true)
  for (const label of ['本周时长', '新增收藏', '连续收听']) {
    expect(app.texts()).toContain(label)
    expect(app.layout(`text:${label}`)?.height).toBe(18)
  }
  const badge = app.layout('text:本地曲库')
  const reroll = app.layout('label:换一批')
  const play = app.layout('label:立即播放')
  if (!badge || !reroll || !play) {
    throw new Error(`Featured card controls missing: ${texts(app)}`)
  }
  expect(reroll.x >= badge.x + badge.width).toBe(true)
  expect(reroll.y + reroll.height <= play.y).toBe(true)
  // "新添加" appears after the added table reconciles (async + 2s poll).
  await app.waitFor('新添加')
  // Refresh recommendation: card and button remain present.
  await app.press('label:换一批')
  expect(app.texts().some((t) => t.startsWith('随机翻到了「'))).toBe(true)
}, 60_000)

// Playback stats: a play is counted once the listen threshold is reached. Set threshold
// to "1s actual play", play the tagged fixture, then verify "最近播放" appears on Home; restore default
// 60% / 30s afterward.
test(
  'Home records a play',
  () =>
    withPlayLock(async () => {
      const app = await start()
      if (!hasCorpus()) {
        return
      }
      // Settings -> Playback -> Playback stats: set percentage to 0, seconds to 1 (either suffices).
      await app.press('设置')
      await app.press('id:settings-nav >> role:button[播放]')
      await app.waitFor('label:最少播放时长')
      await app.clear('label:最少播放时长')
      await app.type('label:最少播放时长', '1\n')
      await app.clear('label:最少播放百分比')
      await app.type('label:最少播放百分比', '0\n')
      await app.press('label:关闭设置')

      // The engine records the play after emitting one second of audio.
      const before = TestKit.playsGeneration()
      await gotoFolders(app)
      await app.press('zeo-player-test-music')
      await app.waitFor('text:测试歌曲')
      await doublePress(app, 'role:button[测试歌曲]')
      await app.waitUntil(() => TestKit.playsGeneration() > before, { timeout: 10_000 })
      TestKit.pause()

      // Back to Home: after stats reload, "最近播放" card and "热门艺术家" are present.
      await app.press('role:link[首页]')
      await app.waitFor('最近播放')
      expect(app.texts()).toContain('热门艺术家')
      expect(app.texts()).toContain('测试歌曲')

      // "热门艺术家" deep link: clicking an artist card goes straight to artist details.
      // Scroll down the long home page to avoid the floating bottom player bar.
      await app.scroll('text:热门艺术家', 480).catch(() => {})
      await app.press('id:home-artists-grid >> role:button[测试艺术家 A]')
      await app.waitFor('label:返回')
      await app.press('label:返回')

      // Restore thresholds (60% / 30s) so they don't leak to other tests.
      await app.press('设置')
      await app.press('id:settings-nav >> role:button[播放]')
      await app.waitFor('label:最少播放百分比')
      await app.clear('label:最少播放百分比')
      await app.type('label:最少播放百分比', '60\n')
      await app.clear('label:最少播放时长')
      await app.type('label:最少播放时长', '30\n')
      await app.press('label:关闭设置')
    }),
  60_000,
)

// "最近播放" and "热门艺术家" are responsive grids: no pagination buttons, grids don't
// overflow the window, and card width changes with window width / column count.
test('Home grids adapt to window width', async () => {
  const app = await start({ width: 760, height: 600 })
  if (!hasCorpus()) {
    return
  }
  await app.waitFor('label:立即播放', { timeout: 20_000 })
  await app.waitFor('最近播放')
  expect(app.count('label:往后翻')).toBe(0)
  // (grid right edge, first cover side length).
  const measure = () => {
    const grid = app.layout('id:home-recent-grid')
    const cover = app.layout('id:home-recent-grid >> id:cover >> nth=0')
    if (!grid || !cover) {
      throw new Error(`Grid / cover not on page: ${texts(app)}`)
    }
    return [grid.x + grid.width, cover.width] as const
  }
  const [right, narrow] = measure()
  expect(right <= 760).toBe(true)
  await app.setViewport(1600, 900)
  await app.waitUntil(() => {
    const cover = app.layout('id:home-recent-grid >> id:cover >> nth=0')
    return !!cover && Math.abs(cover.width - narrow) > 4
  })
  const [wide] = measure()
  expect(wide <= 1600).toBe(true)
}, 60_000)
