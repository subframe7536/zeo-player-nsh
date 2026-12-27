// Sidebar, context menus, edit metadata, track table columns, fullscreen player,
// command palette, playlists, and library (formerly tests/ui/views.rs).
import { expect, test } from 'nsh/test'
import type { App } from 'nsh/test'
import { Player } from 'zeo-core'
import { TestKit } from 'zeo-desktop'

import {
  doublePress,
  gotoFolders,
  has,
  hasCorpus,
  rootName,
  start,
  texts,
  withPlayLock,
} from './support'

/** `wait_for_within(sel, d).is_ok()`: whether `selector` appears within timeout, without throwing. */
async function appears(app: App, selector: string, timeout: number): Promise<boolean> {
  return app.waitFor(selector, { timeout }).then(
    () => true,
    () => false,
  )
}

/** Layout of the view; throws if missing (Rust's `bounds`). */
function bounds(app: App, selector: string) {
  const layout = app.layout(selector)
  if (!layout) {
    throw new Error(`Missing ${selector}: ${texts(app)}`)
  }
  return layout
}

/** Top edge y of the view; throws if not in list. */
function y(app: App, selector: string): number {
  const layout = app.layout(selector)
  if (!layout) {
    throw new Error(`${selector} should be in list: ${texts(app)}`)
  }
  return layout.y
}

// Lower sidebar section switcher (Playlists / Tags / Folders) linked with main view:
// 1. Defaults to playlists;
// 2. Switching main view to "Folders" syncs sidebar to file tree;
// 3. Switching main view to "Tags" syncs sidebar to tag list and selects first tag's tracks;
// 4. Sidebar dropdown manually switches views.
test('Sidebar section switches and syncs with main view', async () => {
  const app = await start()
  if (!hasCorpus()) {
    return
  }
  if (!(await appears(app, 'label:我喜欢', 50))) {
    await app.press('label:切换视图')
    await app.waitFor('role:option[歌单]')
    await app.press('role:option[歌单]')
  }
  await app.waitFor('label:我喜欢')

  // 1. Manual switch: switch to "Tags" via dropdown
  await app.press('label:切换视图')
  await app.waitFor('role:option[标签]')
  await app.press('role:option[标签]')
  await app.waitFor('text:Rock')

  // 2. Switch to "Folders": main view becomes Folders page, sidebar becomes file tree
  await app.press('label:切换视图')
  await app.waitFor('role:option[文件夹]')
  await app.press('role:option[文件夹]')
  const root = rootName()
  await app.waitFor(`label:展开 ${root}`, { timeout: 20_000 })
  await app.waitFor('label:切换视图 >> text:文件夹')
  await app.waitFor('text:测试歌曲')

  // 3. Switch to "Tags": main view becomes Tags page, sidebar becomes tag list
  await app.press('label:切换视图')
  await app.waitFor('role:option[标签]')
  await app.press('role:option[标签]')
  await app.waitFor('label:切换视图 >> text:标签')
  await app.waitFor('text:/^# /')
  await app.waitFor('text:测试歌曲')
}, 60_000)

// Context menu mutual exclusion: since NSH 0.9.0 a secondary click outside an open menu only
// closes it (`nsh_core::input::context_menu_target` → `Dismiss`, the same on every desktop) and
// opens no new menu; the next right-click opens the new one. A primary click outside also closes it.
test('Context menus never stack', async () => {
  const app = await start()
  if (!hasCorpus()) {
    return
  }
  await gotoFolders(app)
  const root = rootName()
  await app.waitFor(`label:展开 ${root}`, { timeout: 20_000 })
  await app.press(`label:展开 ${root}`)
  await app.waitFor('text:sub')
  await app.press('sub')
  await app.waitFor('text:mono')

  // Open tree row menu.
  await app.rightClick('label:sub')
  await app.waitFor('role:menuitem[新建子文件夹…]')
  expect(app.count('role:menu')).toBe(1)

  // Right-click a track row: only closes the tree menu, opens nothing.
  await app.rightClick('label:mono')
  await app.waitFor('role:menuitem[新建子文件夹…]', { state: 'gone', timeout: 2000 })
  expect(app.count('role:menu')).toBe(0)

  // Right-click again: track menu opens — still only one.
  await app.rightClick('label:mono')
  await app.waitFor('role:menuitem[重命名文件…]')
  expect(app.count('role:menu')).toBe(1)

  // Click outside any menu (page header): PressOutside closes the menu.
  await app.press('text:文件夹 >> nth=0')
  await app.waitFor('role:menuitem[重命名文件…]', { state: 'gone', timeout: 2000 })
  expect(app.count('role:menu')).toBe(0)
}, 60_000)

// "Edit Metadata...": track row context menu opens dialog; single scrollable form prefills
// current tag values, genres render as tag chips; file card has cover actions and "Save to"
// target, lyrics area prefills .lrc content. Opens without saving (leaves shared corpus intact).
test('Edit Metadata dialog prefills current tags', async () => {
  const app = await start()
  if (!hasCorpus()) {
    return
  }
  await gotoFolders(app)
  await app.waitFor('text:测试歌曲', { timeout: 20_000 })
  await app.rightClick('label:测试歌曲')
  await app.waitFor('role:menuitem[编辑元数据…]')
  await app.press('role:menuitem[编辑元数据…]')
  // Dialog opens: title row and prefilled tag values (known tags from corpus sine.flac).
  await app.waitFor('text:编辑元数据')
  for (const [label, want] of [
    ['标题', '测试歌曲'],
    ['艺术家', '测试艺术家 A; 测试艺术家 B'],
    ['专辑', '测试专辑'],
    ['音轨号', '1'],
  ]) {
    // {label} should prefill current tag value
    expect(app.value(`label:${label}`)).toBe(want)
  }
  // Genres use a tag input: the corpus's three genres each become a chip.
  await app.waitFor('text:标签')
  await app.waitFor('text:流派：Rock; Indie; Dream Pop')
  for (const chip of ['Rock', 'Indie', 'Dream Pop']) {
    // Genre chip should be prefilled
    expect(app.count(`text:${chip}`)).toBeGreaterThanOrEqual(1)
  }
  // Dropdown: typing filters, first item "添加“…”" allows free-form add, Enter commits a chip.
  await app.type('label:标签', 'r')
  await app.waitFor('role:option')
  await app.waitFor('text:添加“r”')
  expect(app.count('role:option')).toBeGreaterThanOrEqual(2)
  // Enter goes through keymap (listbox enter binding commits the highlighted item).
  await app.keyboard.press('enter')
  await app.waitFor('text:r')
  await app.waitFor('text:流派：Rock; Indie; Dream Pop; r')
  // Query clears after adding, and "添加“r”" disappears.
  await app.waitFor('text:添加“r”', { state: 'gone', timeout: 2000 })
  // Combobox query should be cleared after adding. TS driver lacks Rust `input_field_text`
  // (raw input text): `app.value` matches Rust `input_text` (reads accessibility value).
  // Instead assert two behaviors that only hold when raw text is empty: placeholder
  // "回车添加" appears (`text:` matches placeholder when query is empty), and dropdown
  // is no longer filtered by "r" (Indie without r returns to options).
  expect(app.shows('text:回车添加')).toBe(true)
  expect(app.shows('role:option[Indie]')).toBe(true)
  // Combobox accessibility value reports selected titles (newly added r is not in items and skipped)
  expect(app.value('label:标签')).toBe('Rock, Indie, Dream Pop')
  // Modified fields are marked "已修改"; the revert button at the badge tail restores the original value.
  await app.waitFor('text:已修改')
  await app.press('label:还原标签')
  await app.waitFor('text:流派：Rock; Indie; Dream Pop')
  await app.waitFor('text:已修改', { state: 'gone', timeout: 2000 })
  await app.type('label:专辑', '改')
  await app.waitFor('label:还原专辑')
  await app.press('label:还原专辑')
  await app.waitFor('label:还原专辑', { state: 'gone', timeout: 2000 })
  // Album should return to original value after revert
  expect(app.value('label:专辑')).toBe('测试专辑')
  // File card: change/delete cover buttons and "Save to" target dropdown are present (corpus
  // has sidecar sine.png, defaulted as target); lyrics default to sidecar .lrc (corpus has
  // sine.lrc), multiline input prefills file content — all in one scrollable form without tabs.
  await app.waitFor('label:更换封面…')
  await app.waitFor('label:删除封面')
  await app.waitFor('text:保存到')
  const lyrics = app.value('label:歌词')
  // Lyrics should prefill .lrc content
  expect(lyrics ?? '').toContain('第一句歌词')
  await app.press('label:取消')
  await app.waitFor('text:编辑元数据', { state: 'gone', timeout: 2000 })
}, 60_000)

test('Narrow window collapses Album and Size columns', async () => {
  const app = await start()
  if (!hasCorpus()) {
    return
  }
  await gotoFolders(app)
  await app.waitFor('文件大小', { timeout: 20_000 })
  // When expanded, "专辑" appears at least twice: sidebar nav item and track table header.
  const expanded = app.count('text:专辑')
  expect(expanded).toBeGreaterThanOrEqual(2)

  // Shrink window to 640 pt (below runtime min width, reachable in headless tests), content 408 pt:
  // Size and Album columns collapse — "专辑" remains only in sidebar nav.
  await app.setViewport(640, 800)
  expect(has(app, '文件大小')).toBe(false)
  // Album column should collapse (only sidebar nav remains)
  expect(app.count('text:专辑')).toBeLessThan(expanded)
  expect(has(app, '时长')).toBe(true)
}, 60_000)

test('Title takes priority over album and stays within 60% of the row', async () => {
  const app = await start({ width: 1600, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await gotoFolders(app)
  await app.waitFor('id:track-head-album', { timeout: 20_000 })
  let head = bounds(app, 'id:track-head')
  let title = bounds(app, 'id:track-head-title')
  const album = bounds(app, 'id:track-head-album')
  // Header has 12pt padding on each side.
  const content = head.width - 24
  expect(title.width).toBeLessThanOrEqual(content * 0.6 + 0.5)
  expect(title.width).toBeGreaterThan(album.width)
  expect(album.width).toBeGreaterThanOrEqual(140)

  // The cap remains after Album collapses.
  await app.setViewport(700, 800)
  await app.waitFor('id:track-head-album', { state: 'gone', timeout: 5000 })
  head = bounds(app, 'id:track-head')
  title = bounds(app, 'id:track-head-title')
  expect(title.width).toBeLessThanOrEqual((head.width - 24) * 0.6 + 0.5)
  expect(title.width).toBeGreaterThan((head.width - 24) * 0.5)
}, 60_000)

// Index column (`#`): Library and Artist details show list position, Album details show tag
// track number; Folders page track table omits this column. Album details has Size column like other lists.
test('Index column shows list position or track number', async () => {
  const app = await start()
  if (!hasCorpus()) {
    return
  }
  await gotoFolders(app)
  // Wait for scan to finish (root folder appearing means library is ready).
  const root = rootName()
  await app.waitFor(`label:展开 ${root}`, { timeout: 20_000 })
  // Folders page: no `#` column header.
  expect(has(app, '#')).toBe(false)
  // Artist details: has `#` column header (rows show list position, same as Library).
  await app.press('label:艺术家')
  // Artist name is also an inline/player-bar link button; scope click to the artist grid card.
  await app.waitFor('id:artist-grid >> role:button[测试艺术家 A]')
  await app.press('id:artist-grid >> role:button[测试艺术家 A]')
  await app.waitFor('label:返回')
  expect(has(app, '#')).toBe(true)
  await app.waitFor('id:track-head-quality', { timeout: 5000 })
  await app.press('label:返回')
  // Album details: has `#` column header (if sine.flac happens to be the shared player's
  // current track, the cell shows a play icon instead of "1", so don't assert the digit itself).
  await app.press('label:专辑')
  await app.waitFor('role:button[测试专辑]')
  await app.press('role:button[测试专辑]')
  await app.waitFor('#')
  expect(has(app, '文件大小')).toBe(true)
  await app.waitFor('id:track-head-quality', { timeout: 5000 })
  await app.waitFor('id:track-head-album-artist', { timeout: 5000 })
  await app.waitFor('id:track-head-codec >> text:音频编码')
  await app.waitFor('id:track-head-channels >> text:声道数')
  expect(has(app, 'FLAC')).toBe(true)
  await app.setViewport(1000, 800)
  await app.waitFor('text:文件大小', { state: 'gone' })
  await app.waitFor('id:track-head-quality')
  await app.press('label:返回')
}, 60_000)

test('Artist albums open in place and Back returns to the artist album tab', async () => {
  const app = await start()
  if (!hasCorpus()) {
    return
  }
  await app.press('label:艺术家')
  const artist = 'id:artist-grid >> role:button[测试艺术家 B]'
  await app.waitFor(artist)
  await app.press(artist)
  await app.waitFor('id:track-head-quality')
  await app.press('role:tab[专辑]')
  const album = 'id:artist-albums >> role:button[测试专辑]'
  await app.waitFor(album)
  await app.press(album)
  await app.waitFor('id:track-head-album-artist')
  expect(has(app, '音频版本')).toBe(false)
  await app.wait(350)
  await app.press('label:返回')
  await app.waitFor('id:track-head-album-artist', { state: 'gone' })
  await app.waitFor(album)
  await app.press('role:tab[全部歌曲]')
  await app.waitFor('id:track-head-quality')
})

test('Fullscreen album link opens the playing track’s album', () =>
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
    await app.waitFor('id:now-playing-album >> text:测试专辑')
    await app.wait(450)
    await app.press('id:now-playing-album')
    await app.waitFor('label:收起', { state: 'gone' })
    await app.waitFor('id:track-head-album-artist')
    expect(has(app, '测试专辑')).toBe(true)
  }))

test('Fullscreen player opens and collapses', async () => {
  const app = await start()
  await app.press('label:全屏播放')
  await app.waitFor('label:收起')
  const t = app.texts()
  expect(t).toContain('Zeo Player')
  // Lyrics area is absent only when nothing is playing; player is shared, so another test may have loaded a track.
  if (has(app, '未在播放')) {
    expect(t.some((s) => s === '暂无歌词' || s === '正在载入歌词…')).toBe(false)
  }
  await app.press('label:收起')
  await app.waitFor('label:收起', { state: 'gone', timeout: 2000 })
})

// After manual lyrics scroll: stays put while pointer is inside lyrics area; snaps back to
// highlighted line 3s after pointer leaves.
test(
  'Lyrics auto-scroll resumes after pointer leaves lyrics area',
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
      await app.waitFor('text:第一句歌词')
      expect(app.texts()).toContain('Dì yī jù gē cí\nFirst line')
      // Pause on "第一句歌词" (1s; 0.5s early display won't reach the 5s next line),
      // keeping the highlighted line constant during the test.
      TestKit.pause()
      TestKit.seek(1.2)
      await app.wait(800)

      const lineY = () => {
        const l = app.layout('text:第一句歌词')
        if (!l) {
          throw new Error(`第一句歌词 should be in lyrics area: ${texts(app)}`)
        }
        return l.y
      }
      const anchoredY = lineY()
      await app.hover('text:第一句歌词')
      await app.scroll('text:第一句歌词', 220)
      const scrolledY = lineY()
      // Manual scroll should move away from highlighted line
      expect(scrolledY).toBeLessThan(anchoredY - 100)

      // Pointer still inside lyrics area: does not snap back even after 3s.
      await app.wait(3200)
      const hoveredY = lineY()
      // Should not resume following while pointer is still inside
      expect(hoveredY).toBeLessThan(anchoredY - 100)

      // 3s timer after leaving lyrics area, scroll animation ~0.3s.
      await app.hover('label:收起')
      await app.wait(3100)
      // Lyrics scroll back to highlighted line
      await app.waitUntil(
        () => {
          const l = app.layout('text:第一句歌词')
          return !!l && Math.abs(l.y - anchoredY) < 30
        },
        { timeout: 2000 },
      )
      TestKit.pause()
    }),
  60_000,
)

// Sidebar search button: clicking opens command palette directly, supporting track search and page navigation.
// Plays a track: hold the play lock so playback is paused afterwards (a running player keeps
// later tests' `clear` from settling).
test('Sidebar search opens command palette', () =>
  withPlayLock(async () => {
    const app = await start()
    if (!hasCorpus()) {
      return
    }
    await app.press('label:搜索')
    await app.waitFor('label:命令面板')
    const t = app.texts()
    expect(t.some((s) => s === '页面' || s === '首页')).toBe(true)
    // Search tracks
    await app.type('label:命令面板', 'short')
    await app.wait(50)
    expect(app.texts()).toContain('short')

    // Select track to play and close palette
    await app.press('short.flac')
    await app.waitFor('label:命令面板', { state: 'gone', timeout: 2000 })

    // Open again, search and navigate to Metadata page
    await app.press('label:搜索')
    await app.waitFor('label:命令面板')
    await app.type('label:命令面板', '元数据')
    await app.wait(50)
    await app.press('role:option[元数据]')
    await app.waitFor('label:命令面板', { state: 'gone', timeout: 2000 })
    await app.waitFor('label:列显示设置')
  }))

test('Sidebar does not show total track count', async () => {
  const app = await start()
  // Sidebar bottom no longer has "首曲目" text
  const t = app.texts()
  // Sidebar bottom should no longer show total track count
  expect(t.some((s) => s.includes('首曲目'))).toBe(false)

  // "曲库" section heading is visible
  expect(has(app, '曲库')).toBe(true)

  // Search button is clickable
  await app.press('label:搜索')
  await app.waitFor('label:命令面板')
})

test('Player bar opens play queue', async () => {
  const app = await start()
  await app.press('label:播放队列')
  await app.waitFor('label:关闭播放队列')
  expect(app.layout('text:播放队列')?.height).toBe(20)
  const t = app.texts()
  expect(t.some((s) => s === '没有曲目' || s.startsWith('第 '))).toBe(true)
  await app.press('label:关闭播放队列')
})

test(
  'Shuffle mode can refresh the queue without restarting the current track',
  () =>
    withPlayLock(async () => {
      const app = await start()
      if (!hasCorpus()) {
        return
      }
      const originalMode = Player.snapshot().loopMode
      try {
        Player.setLoopMode('list')
        await app.press('音乐库')
        await app.waitFor('label:测试歌曲', { timeout: 20_000 })
        await app.hover('label:测试歌曲')
        await app.press('label:播放「测试歌曲」')
        await app.waitUntil(
          () => Player.snapshot().title === '测试歌曲' && Player.queueNow().length > 1,
        )
        Player.pause()
        Player.seek(2.5)
        await app.waitUntil(() => !Player.snapshot().playing && Player.currentTime() > 2)

        await app.press('label:播放队列')
        await app.waitFor('label:关闭播放队列')
        const refresh = 'label:重新随机排序'
        expect(app.count(refresh)).toBe(0)
        Player.setLoopMode('random')
        await app.waitFor(refresh)

        const order = Player.queueNow()
        const before = Player.snapshot()
        const position = Player.currentTime()
        await app.press(refresh)
        await app.waitUntil(() => Player.queueNow().join(',') !== order.join(','))
        const shuffled = Player.queueNow()
        const after = Player.snapshot()
        expect(shuffled.toSorted((a, b) => a - b)).toEqual(order.toSorted((a, b) => a - b))
        expect(shuffled[after.index]).toBe(order[before.index])
        expect(after.path).toBe(before.path)
        expect(after.playing).toBe(false)
        expect(Player.currentTime()).toBe(position)
        expect(after.loopMode).toBe('random')
      } finally {
        Player.setLoopMode(originalMode)
      }
    }),
  60_000,
)

// Playlists: create manual playlist, add track via context menu, remove from playlist;
// create smart playlist and check live match count; confirm before deleting. (Playlists
// file lives in shared data dir and folders test also writes it — hold lock to serialize
// and avoid full-table overwrites.)
test(
  'Manual and smart playlists',
  () =>
    withPlayLock(async () => {
      const app = await start()
      const corpus = hasCorpus()
      expect(has(app, '歌单')).toBe(true)

      if (!(await appears(app, 'label:添加歌单', 50))) {
        await app.press('label:切换视图')
        await app.waitFor('role:option[歌单]')
        await app.press('role:option[歌单]')
      }
      // Create manual playlist: opens page in empty state.
      await app.press('label:添加歌单')
      await app.press('role:menuitem[新建歌单]')
      await app.waitFor('label:歌单名称')
      await app.clear('label:歌单名称')
      await app.type('label:歌单名称', '测试歌单')
      await app.press('label:创建')
      await app.waitFor('label:歌单名称', { state: 'gone', timeout: 2000 })
      await app.waitFor('歌单是空的')
      expect(has(app, '测试歌单')).toBe(true)

      if (corpus) {
        // Folders page: right-click first track -> Add to playlist -> 测试歌单.
        await gotoFolders(app)
        await app.waitFor('文件大小', { timeout: 20_000 })
        await app.press(`text:${rootName()}`)
        await app.waitFor('label:测试歌曲', { timeout: 5000 })
        await app.rightClick('label:测试歌曲')
        await app.press('label:添加到歌单')
        await app.press('role:menuitem[测试歌单]')
        await app.press('label:切换视图')
        await app.press('role:option[歌单]')
        await app.press('role:link[测试歌单]')
        await app.waitFor('label:测试歌曲')
        expect(has(app, '歌单是空的')).toBe(false)
        // Remove from playlist.
        await app.rightClick('label:测试歌曲')
        await app.press('role:menuitem[从歌单中移除]')
        await app.waitFor('歌单是空的')
      }

      // Create smart playlist: empty condition matches whole library, impossible value matches 0.
      await app.press('label:添加歌单')
      await app.press('role:menuitem[新建智能歌单]')
      await app.waitFor('编辑智能歌单').catch(() => app.waitFor('新建智能歌单'))
      await app.waitFor(String.raw`text:/^匹配 \d+ 首$/`)
      if (corpus) {
        // Switching field to "标签" turns value into a selector: lists library tags; Indie matches 1.
        await app.press('label:字段')
        await app.press('role:option[标签]')
        await app.press('label:值')
        await app.press('role:option[Indie]')
        await app.waitFor('匹配 1 首')
        await app.press('label:字段')
        await app.press('role:option[艺术家]')
        await app.clear('label:值')
      }
      await app.type('label:值', '不存在的艺术家-zz')
      await app.waitFor('匹配 0 首')
      await app.press('label:创建')
      await app.waitFor('没有符合条件的曲目')
      expect(has(app, '智能歌单')).toBe(true)

      // Delete: after confirmation returns to Folders page and disappears from sidebar.
      app.onDialog(() => '删除')
      await app.press('label:删除歌单')
      await app.waitFor('没有符合条件的曲目', { state: 'gone', timeout: 2000 })
      expect(has(app, '智能歌单')).toBe(false)
      expect(has(app, '测试歌单')).toBe(true)
    }),
  60_000,
)

// Library: list position `#` column + Size column; index cell is an always-pressable play
// button (shows play/pause icon on hover, single-click plays directly without using row
// double-click window); album name links to Album details; when playing track scrolls out
// of view, floating "定位到当前播放" button appears at bottom-right and scrolls back
// ("测试歌曲" sorts last by artist in corpus, so shrinking window height puts it offscreen).
test(
  'Library row playback, album link, and locate button',
  () =>
    withPlayLock(async () => {
      const app = await start()
      if (!hasCorpus()) {
        return
      }
      await app.press('音乐库')
      await app.waitFor('label:测试歌曲', { timeout: 20_000 })
      // Column headers: list position `#` and "文件大小".
      expect(has(app, '#')).toBe(true)
      expect(has(app, '文件大小')).toBe(true)

      // Index cell: hover row then press "播放…" to start playback directly.
      await app.hover('label:测试歌曲')
      await app.press('label:播放「测试歌曲」')
      // 测试歌曲 starts playing
      await app.waitUntil(() => TestKit.isPlaying() && TestKit.currentTitle() === '测试歌曲', {
        timeout: 10_000,
      })
      // After playback starts, the same cell's label becomes "暂停…" (current track row).
      // Then pause shared player: corpus tracks are only a few seconds long, so letting it
      // play on would advance to another track and break the locate button assertion.
      await app.waitFor('label:暂停「测试歌曲」')
      TestKit.pause()

      // Album name links to Album details ("播放全部" is specific to Library header).
      await app.press('role:button[测试专辑]')
      await app.waitFor('label:返回')
      expect(has(app, '测试专辑')).toBe(true)
      expect(has(app, '播放全部')).toBe(false)
      await app.press('label:返回')
      await app.press('音乐库')
      await app.waitFor('label:测试歌曲')

      // Current row in view: locate button is hidden.
      await app.waitFor('label:定位到当前播放', { state: 'gone', timeout: 2000 })
      // "测试歌曲" sorts last: shrinking window puts it outside the viewable range (virtual
      // list preloaded rows may still be mounted, so assert the button driven by viewable range).
      await app.setViewport(1200, 300)
      if (await appears(app, 'label:定位到当前播放', 2000)) {
        // Row scrolled out of view -> floating button appears; press to center current row
        // (after pausing, cell label is "播放…").
        await app.press('label:定位到当前播放')
        await app.waitFor('label:定位到当前播放', { state: 'gone', timeout: 2000 })
        await app.waitFor('label:播放「测试歌曲」')
      } else {
        // Corpus too short, row still in view: button should stay hidden (no fake offscreen).
        await app.waitFor('label:定位到当前播放', { state: 'gone', timeout: 2000 })
      }
      TestKit.pause()
    }),
  60_000,
)

// Header sorting: click "时长" ascending (longest "测试歌曲" after mono), click again
// descending (before mono), third click restores original order; arrow shows only on active column.
test('Library sorts by column headers', async () => {
  const app = await start()
  if (!hasCorpus()) {
    return
  }
  await app.press('音乐库')
  await app.waitFor('label:测试歌曲', { timeout: 20_000 })
  await app.waitFor('label:mono')
  const song = 'role:button[测试歌曲]'
  const mono = 'role:button[mono]'
  const original = y(app, song) < y(app, mono)

  await app.press('label:按时长排序')
  // Ascending by duration
  await app.waitUntil(() => y(app, song) > y(app, mono), { timeout: 2000 })
  await app.press('label:按时长排序')
  // Descending by duration
  await app.waitUntil(() => y(app, song) < y(app, mono), { timeout: 2000 })
  await app.press('label:按时长排序')
  // Restore original order
  await app.waitUntil(() => y(app, song) < y(app, mono) === original, { timeout: 2000 })

  // Switch column: sorting by title puts "mono" (Latin) before "测试歌曲".
  await app.press('label:按标题排序')
  // Ascending by title
  await app.waitUntil(() => y(app, mono) < y(app, song), { timeout: 2000 })
}, 60_000)

// Context menu "标签" submenu: lists existing library tags, checked for tags on selected
// track; "新建标签…" opens naming dialog (opens without writing to preserve shared corpus).
test('Context menu Tags submenu lists and can create tags', async () => {
  const app = await start()
  if (!hasCorpus()) {
    return
  }
  await gotoFolders(app)
  await app.waitFor('label:测试歌曲', { timeout: 20_000 })
  await app.rightClick('label:测试歌曲')
  const trigger = 'role:menuitem[标签]'
  await app.waitFor(trigger)
  const closedBg = app.viewStyle(trigger)?.backgroundColor
  await app.press(trigger)
  await app.waitFor('role:menuitem[新建标签…]')
  const menu = app.layout('role:menu >> nth=0')
  const submenu = app.layout('role:menu >> nth=1')
  if (!menu || !submenu) {
    throw new Error('Expected the track context menu and its Tags submenu')
  }
  expect(Math.round(submenu.x - (menu.x + menu.width))).toBe(-2)
  await app.hover('role:menuitem[新建标签…]')
  expect(app.viewStyle(trigger)?.backgroundColor).not.toBe(closedBg)
  for (const tag of ['Rock', 'Indie', 'Dream Pop']) {
    await app.waitFor(`role:menuitemcheckbox[${tag}]`)
  }
  await app.press('role:menuitem[新建标签…]')
  await app.waitFor('text:新建标签')
  expect(app.enabled('label:添加')).toBe(false)
  await app.type('label:标签名称', '新标签')
  expect(app.enabled('label:添加')).toBe(true)
  await app.press('label:取消')
  await app.waitFor('text:新建标签', { state: 'gone', timeout: 2000 })
}, 60_000)
