// Folders page, cover column, and sidebar view switching (formerly tests/ui/folders.rs).
//
// The test process lacks `capabilities.fs.read` / `fs.write`: persisted config is read
// via `TestKit.readDataFile`, the "Favorites" playlist via `TestKit.favorites()`, leftover
// directories removed via `TestKit.removeDir`, and directory existence checked via `Boot.dirExists`.
import { expect, test } from 'nsh/test'
import { Boot, TestKit } from 'zeo-desktop'

import {
  corpusPath,
  doublePress,
  gotoFolders,
  has,
  hasCorpus,
  rootName,
  selected,
  start,
  withPlayLock,
} from './support'

// Turning off "Show cover in list" keeps the cover column as a unified placeholder icon
// (no image, no initial letter) so rows and headers stay aligned; toggling back restores it.
// Player bar cover is unaffected and always shown. Setting is globally persisted; re-enable at end.
test(
  'Track list keeps cover placeholder when covers disabled',
  () =>
    withPlayLock(async () => {
      const app = await start()
      if (!hasCorpus()) {
        return
      }
      await gotoFolders(app)
      await app.press('zeo-player-test-music')
      await app.waitFor('text:测试歌曲')
      const frame = 'role:button[测试歌曲] >> id:cover'
      const img = 'role:button[测试歌曲] >> id:cover-img'
      const letter = 'role:button[测试歌曲] >> text:测'
      const barImg = 'role:button[展开播放页] >> id:cover-img'
      // Default on: corpus track has embedded cover, image element is present; initial placeholder underneath.
      await app.waitUntil(() => app.count(img) === 1, { timeout: 10_000 })
      expect(app.count(letter)).toBe(1)
      // Play: player bar cover is unaffected by list toggle and always has an image.
      await doublePress(app, 'role:button[测试歌曲]')
      await app.waitUntil(() => app.count(barImg) === 1, { timeout: 10_000 })
      // Settings -> Covers -> toggle off "在列表中显示封面": the cover slot stays (layout is
      // stable) but only the unified placeholder icon is drawn (no image, no initial letter);
      // player bar cover remains.
      await app.press('设置')
      await app.press('id:settings-nav >> role:button[封面]')
      await app.waitFor('role:switch[在列表中显示封面]')
      expect(app.shows('立即重启')).toBe(false)
      await app.press('role:switch[在列表中显示封面]')
      await app.waitFor('立即重启')
      await app.press('label:关闭设置')
      await app.waitUntil(() => app.count(img) === 0, { timeout: 5000 })
      expect(app.count(frame)).toBe(1)
      expect(app.count(letter)).toBe(0)
      // Player bar cover should always be shown.
      expect(app.count(barImg)).toBe(1)
      // Queue popover rows keep their cover slot as a placeholder too.
      await app.press('label:播放队列')
      await app.waitFor('label:关闭播放队列')
      // List row + queue row, both with a placeholder cover slot and no image.
      expect(app.count('role:button[测试歌曲]')).toBe(2)
      expect(app.count(frame)).toBe(2)
      expect(app.count(img)).toBe(0)
      await app.press('label:关闭播放队列')
      // Re-enable so disabled state does not leak to other tests in the same process.
      await app.press('设置')
      await app.press('id:settings-nav >> role:button[封面]')
      await app.press('role:switch[在列表中显示封面]')
      await app.waitFor('立即重启', { state: 'gone', timeout: 3000 })
      await app.press('label:关闭设置')
      await app.waitUntil(() => app.count(img) === 1, { timeout: 10_000 })
      TestKit.pause()
    }),
  60_000,
)

// Settings dialog -> "Appearance" -> "Font" dropdown: trigger shows current font;
// popover has search box and preview rows; selecting "系统字体" applies and closes popover.
test('Font dropdown is a searchable popover', async () => {
  const app = await start()
  await app.press('设置')
  await app.press('id:settings-nav >> role:button[外观]')
  await app.waitFor('id:settings-content >> label:字体')
  // Preview row is not on screen when popover is closed.
  expect(has(app, '系统字体 · 歌词 Aa あ')).toBe(false)
  // Combobox: typing in the input opens and filters (selected name is replaced as a whole).
  await app.type('id:settings-content >> label:字体', '系统')
  expect(has(app, '系统字体 · 歌词 Aa あ')).toBe(true)
  await app.press('label:系统字体')
  // Popover should close after selection.
  expect(has(app, '系统字体 · 歌词 Aa あ')).toBe(false)
})

// Folders page: left directory tree lists only folders (roots and subfolders), right side
// defaults to all tracks under first root (including subfolders); clicking a subfolder shows its subtree.
test('Folders page shows directory tree and files', async () => {
  const app = await start()
  if (!hasCorpus()) {
    return
  }
  await gotoFolders(app)
  const root = rootName()
  // Collapsed by default: root folder is collapsed, subfolder `sub` is initially hidden
  await app.waitFor(`label:展开 ${root}`, { timeout: 20_000 })
  expect(app.texts()).not.toContain('sub')

  // Click to expand root folder, subfolder `sub` appears
  await app.press(`label:展开 ${root}`)
  await app.waitFor('text:sub')

  const t = app.texts()
  expect(t).toContain(rootName())
  for (const label of ['文件大小', '时长', '格式']) {
    expect(t).toContain(label)
  }
  // Root selected by default: right side shows all its tracks (including subfolders).
  await app.waitFor('text:测试歌曲')
  await app.waitFor('text:mono')
  await app.press('sub')
  await app.waitFor('text:mono')
  await app.waitFor('text:short')

  // Header field filter (click "筛选" to expand, same layout as smart playlist; button becomes "清除筛选")
  await app.waitFor('text:筛选')
  expect(app.texts()).not.toContain('符合以下')
  await app.press('筛选')
  await app.waitFor('text:符合以下')
  await app.waitFor('text:匹配 2 首')
  await app.waitFor('text:清除筛选')

  await app.press('label:字段')
  await app.press('role:option[文件名]')
  await app.type('label:值', 'mono')
  await app.waitFor('text:mono')
  await app.waitFor('text:匹配 1 首')
  expect(app.texts()).not.toContain('short')

  // Single-rule delete button: does not delete row, resets to default (field back to Artist, value cleared, matches 2)
  await app.press('label:删除条件')
  await app.waitFor('text:short')
  await app.waitFor('text:匹配 2 首')
  await app.waitFor('text:艺术家')

  await app.type('label:值', 'nonexistent')
  await app.waitFor('text:没有符合条件的曲目')
  await app.waitFor('text:匹配 0 首')

  // Click "清除筛选": resets filter and collapses panel, button returns to "筛选"
  await app.press('清除筛选')
  await app.waitFor('text:short')
  await app.waitFor('text:筛选')
  expect(app.texts()).not.toContain('符合以下')

  // Re-open filter, test adding condition and switching match mode
  await app.press('筛选')
  await app.waitFor('text:符合以下')
  await app.press('添加条件')
  await app.press('任一')
  await app.press('全部')
  // Delete button with multiple rules: removes the corresponding row
  await app.press('label:删除条件 >> nth=0')
  await app.press('清除筛选')
  await app.waitFor('text:筛选')
}, 60_000)

// Folders page: list supports single and multi-select (Cmd/Ctrl+click toggle, Shift+click range).
// Also writes shared playlists.json: hold lock throughout to serialize.
test(
  'Folders page single and multi-select',
  () =>
    withPlayLock(async () => {
      const app = await start()
      if (!hasCorpus()) {
        return
      }
      await gotoFolders(app)
      const root = rootName()
      await app.waitFor(`label:展开 ${root}`, { timeout: 20_000 })
      await app.press(`label:展开 ${root}`)
      await app.waitFor('text:sub')

      // Switch to `sub` directory (contains `mono` and `short`)
      await app.press('sub')
      await app.waitFor('text:mono')
      await app.waitFor('text:short')

      const mono = 'role:button[mono]'
      const short = 'role:button[short]'

      // Initial state: no rows selected
      expect(selected(app, mono)).toBe(false)
      expect(selected(app, short)).toBe(false)

      // Click mono: single-select mono
      await app.press(mono)
      expect(selected(app, mono)).toBe(true)
      expect(selected(app, short)).toBe(false)
      await app.waitFor('text:已选 1 首（共 2 首）')

      // Click short: single-select short (mono deselected)
      await app.press(short)
      expect(selected(app, mono)).toBe(false)
      expect(selected(app, short)).toBe(true)
      await app.waitFor('text:已选 1 首（共 2 首）')

      // Cmd/Ctrl + click mono: multi-select (both mono and short selected)
      await app.keyboard.down('mod')
      await app.press(mono)
      await app.keyboard.up('mod')
      expect(selected(app, mono)).toBe(true)
      expect(selected(app, short)).toBe(true)
      await app.waitFor('text:已选 2 首（共 2 首）')

      // Cmd/Ctrl + click mono: deselect mono, keep short
      await app.keyboard.down('mod')
      await app.press(mono)
      await app.keyboard.up('mod')
      expect(selected(app, mono)).toBe(false)
      expect(selected(app, short)).toBe(true)
      await app.waitFor('text:已选 1 首（共 2 首）')

      // Click mono (set anchor), then Shift + click short: range select
      await app.press(mono)
      expect(selected(app, mono)).toBe(true)
      expect(selected(app, short)).toBe(false)
      await app.keyboard.down('shift')
      await app.press(short)
      await app.keyboard.up('shift')
      expect(selected(app, mono)).toBe(true)
      expect(selected(app, short)).toBe(true)
      await app.waitFor('text:已选 2 首（共 2 首）')

      // Right-click one item while multi-selected: keeps multi-select, trimmed menu (hides single-file items)
      await app.rightClick('label:mono')
      await app.waitFor('role:menuitem[播放]')
      await app.waitFor('label:添加到歌单')
      await app.waitFor('role:menuitem[从曲库中删除]')
      await app.waitFor('role:menuitem[删除文件…]')
      // Multi-select context menu should omit "编辑元数据…", "重命名文件…", and reveal-file item
      expect(app.texts()).not.toContain('编辑元数据…')
      expect(app.texts()).not.toContain('重命名文件…')
      expect(
        app.texts().some((t) => t.startsWith('在访达中显示') || t.startsWith('在资源管理器中显示')),
      ).toBe(false)
      await app.press('label:添加到歌单')
      await app.press('role:menuitem[我喜欢]')
      // Multi-select add to playlist should add all selected tracks to the playlist.
      await app.waitUntil(
        () => {
          const tracks = TestKit.favorites()
          return tracks.some((p) => p.includes('mono')) && tracks.some((p) => p.includes('short'))
        },
        { timeout: 2000 },
      )

      // Clear selection when switching folders
      await app.press(rootName())
      await app.waitFor('text:测试歌曲')
      expect(selected(app, 'role:button[测试歌曲]')).toBe(false)

      // Single-file context menu includes single-file items
      await app.rightClick('label:测试歌曲')
      await app.waitFor('role:menuitem[编辑元数据…]')
      await app.waitFor('role:menuitem[重命名文件…]')
      // Single-select context menu should include reveal-file item
      expect(
        app.texts().some((t) => t.startsWith('在访达中显示') || t.startsWith('在资源管理器中显示')),
      ).toBe(true)
      await app.press('role:menuitem[播放]')

      TestKit.pause()
    }),
  60_000,
)

// Lower sidebar: switching view (Playlists / Tags / Folders) persists in global state.
test('Sidebar view switches and persists', () =>
  withPlayLock(async () => {
    const app = await start()
    // `sidebar_section` in data dir's library.json (background disk write, poll).
    const saved = (section: string) =>
      JSON.parse(TestKit.readDataFile('library.json') ?? '{}').sidebar_section === section
    // Open view switcher dropdown
    await app.press('label:切换视图')
    await app.waitFor('role:option[标签]')
    await app.waitFor('role:option[文件夹]')
    // Switch to Folders
    await app.press('role:option[文件夹]')
    await app.waitFor('label:切换视图 >> text:文件夹')
    await app.waitUntil(() => saved('folders'), { timeout: 2000 })

    // Switch back to Playlists (avoid affecting subsequent tests)
    await app.press('label:切换视图')
    await app.waitFor('role:option[歌单]')
    await app.press('role:option[歌单]')
    await app.waitFor('label:切换视图 >> text:歌单')
    await app.waitUntil(() => saved('playlists'), { timeout: 2000 })
  }))

// Directory tree CRUD: context menu New -> created on disk and appears in tree (empty folders shown too);
// Rename -> path renamed; Delete -> "移到回收站" confirmation (cancel then confirm). Track row context
// menu has "重命名文件…". Corpus is shared, so only touch folders we create. Delete/rename rewrites
// shared playlists.json — hold lock throughout.
test(
  'Folders page directory tree CRUD',
  () =>
    withPlayLock(async () => {
      const app = await start()
      if (!hasCorpus()) {
        return
      }
      await gotoFolders(app)
      const root = rootName()
      await app.waitFor(`label:展开 ${root}`, { timeout: 20_000 })
      await app.press(`label:展开 ${root}`)
      await app.waitFor('text:sub')
      const sub = `${corpusPath()}/sub`
      const made = `${sub}/临时文件夹`
      const renamed = `${sub}/改名后`
      for (const p of [made, renamed]) {
        if (Boot.dirExists(p)) {
          // Clean up leftovers from any previously failed run.
          try {
            TestKit.removeDir(p)
          } catch {}
        }
      }

      // Right-click `sub` in tree: all three CRUD items present; "新建子文件夹…" opens input dialog.
      await app.rightClick('label:sub')
      for (const item of ['新建子文件夹…', '重命名…', '删除文件夹…']) {
        await app.waitFor(`role:menuitem[${item}]`)
      }
      await app.press('role:menuitem[新建子文件夹…]')
      await app.waitFor('label:名称')
      await app.type('label:名称', '临时文件夹')
      await app.press('label:创建')
      await app.waitFor('text:临时文件夹')
      // New folder should be created on disk
      expect(Boot.dirExists(made)).toBe(true)

      // Rename: tree row right-click -> Rename... -> enter new name -> confirm; tree refreshes after background rename.
      await app.rightClick('label:临时文件夹')
      await app.press('role:menuitem[重命名…]')
      await app.waitFor('label:名称')
      await app.clear('label:名称')
      await app.type('label:名称', '改名后')
      await app.press('role:button[重命名]')
      await app.waitFor('text:改名后')
      // Rename should update directory name on disk
      expect(Boot.dirExists(renamed) && !Boot.dirExists(made)).toBe(true)

      // Delete: confirmation dialog cancel first (dir remains), then confirm (gone).
      await app.rightClick('label:改名后')
      await app.press('role:menuitem[删除文件夹…]')
      await app.waitFor('role:button[移到回收站]')
      await app.press('label:取消')
      await app.waitFor('role:button[移到回收站]', { state: 'gone', timeout: 2000 })
      expect(Boot.dirExists(renamed)).toBe(true)
      await app.rightClick('label:改名后')
      await app.press('role:menuitem[删除文件夹…]')
      await app.press('role:button[移到回收站]')
      await app.waitFor('text:改名后', { state: 'gone', timeout: 5000 })
      // Directory should be gone after confirming delete
      expect(Boot.dirExists(renamed)).toBe(false)

      // Track row context menu has "重命名文件…", dialog opens and cancels (leaves shared file untouched).
      await app.waitFor('text:mono')
      await app.rightClick('label:mono')
      await app.press('role:menuitem[重命名文件…]')
      await app.waitFor('label:名称')
      await app.press('label:取消')
    }),
  60_000,
)
