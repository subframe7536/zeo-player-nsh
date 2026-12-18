// Metadata page and folder tree (formerly tests/ui/metadata.rs).
import { expect, test } from 'nsh/test'
import { TestKit } from 'zeo-desktop'

import { corpusPath, gotoFolders, hasCorpus, rootName, start, texts } from './support'

/** Separator error message for batch rename / header inline rename in corpus. */
const SEPARATOR_ERROR = String.raw`仅支持重命名文件名，不能包含目录分隔符（/ 或 \）`
/** Description text in the tag history dialog. */
const HISTORY_HINT =
  '保留最近 30 次写回的旧值（含封面）。展开批次可查看字段旧值并多选曲目按子集还原，还原同样记入历史。'

// Even when a subfolder is currently selected, clicking the parent folder's collapse
// button must collapse it (hiding child items in the tree).
test('Parent folder collapses even when subfolder is selected', async () => {
  const app = await start({ width: 1200, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await gotoFolders(app)
  const root = rootName()
  await app.waitFor(`label:展开 ${root}`, { timeout: 20_000 })
  await app.press(`label:展开 ${root}`)
  await app.waitFor('text:sub')
  // Select subfolder `sub`; main view shows tracks inside `sub`.
  await app.press('sub')
  await app.waitFor('text:mono')

  const collapseBtn = `label:收起 ${root}`
  const expandBtn = `label:展开 ${root}`

  // Click parent folder's collapse button.
  await app.press(collapseBtn)
  // After collapsing: `sub` row disappears from tree, button becomes "展开 ...".
  await app.waitFor(expandBtn)
  await app.waitFor('role:link[sub]', { state: 'gone', timeout: 2000 })

  // Click expand again: `sub` reappears in tree.
  await app.press(expandBtn)
  await app.waitFor(collapseBtn)
  await app.waitFor('role:link[sub]')
}, 60_000)

test('Windows metadata body scrolls horizontally with Shift + wheel', async () => {
  const app = await start({ width: 1100, height: 800, platform: 'windows' })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  const file = 'text:sine.flac'
  const title = 'text:测试歌曲'
  await app.waitFor(file)
  const x = app.layout(title)!.x
  const y = app.layout(file)!.y
  await app.keyboard.down('shift')
  try {
    await app.hover(file)
    await app.wheel(file, { y: 36 })
    await app.waitUntil(() => (app.layout(title)?.x ?? 0) < x)
    expect(app.layout(file)!.y).toBe(y)
    await app.wheel(file, { y: -36 })
    await app.waitUntil(() => app.layout(title)?.x === x)
    await app.press(file)
    await app.waitFor('label:标题')
    expect(app.value('label:标题')).toBe('测试歌曲')
  } finally {
    await app.keyboard.up('shift')
  }
})

// Metadata page: entering via sidebar shows track table; header "全选" checkbox opens
// batch edit panel, pressing again deselects and hides panel.
test('Metadata Select All toggles batch panel', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('label:全选')
  await app.waitFor('text:测试歌曲')
  await app.press('label:全选')
  await app.waitFor('text:批量修改')
  await app.press('label:全选')
  await app.waitFor('text:批量修改', { state: 'gone', timeout: 5000 })
})

// Pressing a row body selects it once: selection column shows accent checkmark, right side
// opens single-select panel, and "标题" input prefills the track's current title.
test('Metadata row press opens single-select panel', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('text:sine.flac')
  await app.press('text:sine.flac')
  await app.waitFor('label:标题')
  expect(app.value('label:标题')).toBe('测试歌曲')
})

// Toolbar "重命名文件": disabled when nothing selected, enabled after Select All, opens
// template dialog (presets + placeholder reference); directory separator in template shows
// red error and disables "重命名 N 首"; clicking a preset applies immediately. "乱码修复"
// is likewise enabled by selection count.
test('Batch rename rejects directory separators', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('label:全选')
  await app.waitFor('text:测试歌曲')
  // Nothing selected: both batch tool buttons are disabled.
  expect(app.enabled('label:重命名文件')).toBe(false)
  expect(app.enabled('label:乱码修复')).toBe(false)
  await app.press('label:全选')
  await app.press('label:重命名文件')
  await app.waitFor('label:模板')
  await app.waitFor('text:{filename}')
  await app.type('label:模板', 'a/b')
  await app.waitFor(`text:${SEPARATOR_ERROR}`)
  expect(app.enabled('label:执行重命名')).toBe(false)
  // Click preset: replaces whole template, error clears, apply button re-enables (once background count finishes).
  await app.press('text:{artist} - {title}')
  await app.waitFor(`text:${SEPARATOR_ERROR}`, { state: 'gone', timeout: 5000 })
  await app.waitUntil(() => app.enabled('label:执行重命名'), { timeout: 5000 })
  expect(app.value('label:模板')).toBe('{artist} - {title}')
})

// Filter input also matches tags (genres), case-insensitively.
test('Metadata filter matches tags', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('label:筛选')
  // Only sine.flac in corpus has the "Dream Pop" tag (case-insensitive).
  await app.type('label:筛选', 'dream pop')
  await app.waitFor('text:sine.flac')
  await app.waitFor('text:sine.wav', { state: 'gone', timeout: 2000 })
})

// Library index refresh (`s.tracks` change) does not rebuild the whole page: filter input
// and single-select panel stay intact. Triggered via "扫描更新" (read-only, no corpus writes).
test('Metadata page preserves state across library refresh', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('label:筛选')
  await app.type('label:筛选', 'sine')
  await app.waitFor('text:sine.flac')
  await app.press('text:sine.flac')
  await app.waitFor('label:标题')
  // Trigger a read-only library refresh (`s.tracks` swaps Arc): Settings -> Library -> "扫描更新".
  await app.press('设置')
  await app.press('id:settings-nav >> role:button[曲库]')
  await app.waitFor('扫描更新')
  await app.press('label:扫描更新')
  await app.press('label:关闭设置')
  await app.wait(1200)
  if (app.value('label:筛选') !== 'sine') {
    throw new Error(`Filter input lost text on rebuild: ${texts(app)}`)
  }
  if (app.value('label:标题') !== '测试歌曲') {
    throw new Error(`Single-select panel lost: ${texts(app)}`)
  }
})

// Row press after filtering still binds the right path: filter `sine.w` (matches only
// sine.wav), press it -> panel header title is sine.wav and "文件夹" row points to corpus
// dir; header pencil enters rename mode with stem prefilled.
test('Row press after filtering binds correct path', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('label:筛选')
  await app.type('label:筛选', 'sine.w')
  await app.waitFor('text:sine.wav')
  await app.press('text:sine.wav')
  await app.waitFor('label:标题')
  // Header title = filename (sine.wav), "文件夹" row = corpus root dir.
  const dir = corpusPath()
  await app.waitUntil(
    () =>
      app.texts().some((t) => t.endsWith('sine.wav')) && app.texts().some((t) => t.endsWith(dir)),
    { timeout: 5000 },
  )
  if (app.texts().some((t) => t.endsWith('sine.flac'))) {
    throw new Error(`Selected wrong file: ${texts(app)}`)
  }
  // Pencil enters rename mode: stem input prefills stem (extension shown separately), ✕ cancels.
  await app.press('label:重命名')
  expect(app.value('label:文件名')).toBe('sine')
  await app.press('label:取消重命名')
  await app.waitFor('label:文件名', { state: 'gone', timeout: 5000 })
})

// Header rename mode: separator triggers `plan_name` hard-rule error, disabling ✓; ✕ exits rename mode.
test('Header rename mode validates separators', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('text:sine.flac')
  await app.press('text:sine.flac')
  await app.waitFor('label:标题')
  await app.press('label:重命名')
  await app.waitFor('label:文件名')
  await app.type('label:文件名', 'a/b')
  // Error appears on the red alert icon before ✓ (reason in hover tooltip), not as status text.
  await app.waitFor('label:重命名失败')
  expect(app.shows(`text:${SEPARATOR_ERROR}`)).toBe(false)
  expect(app.enabled('label:完成重命名')).toBe(false)
  await app.press('label:取消重命名')
  await app.waitFor('label:文件名', { state: 'gone', timeout: 5000 })
})

// Single-select panel header ✕: clears selection (and range anchor), panel and "标题" input disappear.
test('Closing single-select panel clears selection', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('text:sine.flac')
  await app.press('text:sine.flac')
  await app.waitFor('label:标题')
  await app.press('label:关闭')
  await app.waitFor('label:标题', { state: 'gone', timeout: 5000 })
})

test('Pressing same row again deselects it', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('text:sine.flac')
  // Row body press (Title column): selects sine.flac, panel opens.
  await app.press('text:测试歌曲')
  await app.waitFor('label:标题')
  // Pressing same row again: deselects, panel closes.
  await app.press('text:测试歌曲')
  await app.waitFor('label:标题', { state: 'gone', timeout: 5000 })
})

test('Column visibility popover', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('label:列显示设置')
  expect(app.texts()).toContain('显示列 (15/24)')

  // Open column settings dropdown.
  await app.press('label:列显示设置')
  await app.waitFor('text:选择显示列')
  await app.waitFor('text:基本信息')
  await app.waitFor('text:人员与版权')
  await app.waitFor('text:封面与歌词')
  await app.waitFor('text:ReplayGain')

  // Check unchecked "作曲".
  await app.press('text:作曲')
  await app.waitFor('text:显示列 (16/24)')
  // Hide earlier "艺术家": subsequent headers shift left to new columns without stale titles
  // (upstream custom header didn't re-run on column set change, causing misaligned/duplicate titles).
  await app.waitFor('id:resize:artist')
  await app.press('role:checkbox[艺术家]')
  await app.waitFor('text:显示列 (15/24)')
  await app.waitFor('id:resize:artist', { state: 'gone', timeout: 2000 })
  await app.waitFor('id:resize:album')

  // Click "默认" to restore 15 columns.
  await app.press('text:默认')
  await app.waitFor('text:显示列 (15/24)')

  // Verify backdrop exists and clicking it closes the popover.
  await app.waitFor('id:column_selector_overlay')
  await app.press('id:column_selector_overlay')
  await app.waitFor('text:选择显示列', { state: 'gone', timeout: 1000 })
})

// History button next to "显示列" in toolbar: clickable with nothing selected to view all
// history; "完成" closes.
test('Tag history button opens dialog', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('label:标签历史')
  await app.press('label:标签历史')
  await app.waitFor(`text:${HISTORY_HINT}`)
  await app.press('完成')
  await app.waitFor(`text:${HISTORY_HINT}`, { state: 'gone', timeout: 5000 })
})

test('Dragging table header resizes column', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('id:resize:title')
  await app.drag('id:resize:title', { x: 50, y: 0 })
})

// Narrow window metadata view: at 720pt min width, toolbar buttons and filter input adapt
// without clipping; selecting a track narrows right panel (280pt) while keeping table usable.
test('Narrow window metadata layout', async () => {
  const app = await start({ width: 720, height: 720 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('label:筛选')
  await app.waitFor('label:全选')
  await app.waitFor('text:sine.flac')
  // Select one row.
  await app.press('text:sine.flac')
  await app.waitFor('label:标题')
  // Verify toolbar action buttons remain present and clickable (no clipping loss).
  await app.waitFor('label:取消选择')
  // Click deselect.
  await app.press('label:取消选择')
  await app.waitFor('label:标题', { state: 'gone', timeout: 2000 })
})

// Window close button: platform reports press to `<Window>` `onClosePress` (does not close
// directly under `closeOnPress={false}`), goes through `close_requested` — under "ask",
// an alert-style choice pops up while window stays put: no Cancel, Esc cannot dismiss it,
// must pick an option. "记住选择" writes choice to config only when checked.
test('Close window prompt is an alert and remembers only when checked', async () => {
  try {
    // Checked (default): picking "最小化到托盘" remembers it; UI unmounts while window and engine stay alive.
    TestKit.setCloseAction('ask')
    const app = await start({ width: 1440, height: 900 })
    await app.window('main').pressClose()
    await app.waitFor('关闭窗口')
    // Window content remains intact while prompting.
    expect(app.shows('首页')).toBe(true)
    // Alert has no Cancel: Esc cannot close it.
    await app.keyboard.press('escape')
    await app.waitFor('关闭窗口')
    await app.press('最小化到托盘')
    await app.waitFor('首页', { state: 'gone', timeout: 5000 })
    // Checked: remembers this choice.
    expect(TestKit.closeAction()).toBe('tray')
    // Minimizing to tray keeps the window alive.
    expect(app.window('main').state()).not.toBeNull()

    // Uncheck "记住选择": one-time only, config stays "ask".
    TestKit.setCloseAction('ask')
    const app2 = await start({ width: 1440, height: 900 })
    await app2.window('main').pressClose()
    await app2.waitFor('关闭窗口')
    await app2.press('text:记住选择')
    await app2.press('最小化到托盘')
    await app2.waitFor('首页', { state: 'gone', timeout: 5000 })
    // Unchecked: does not write config.
    expect(TestKit.closeAction()).toBe('ask')
  } finally {
    TestKit.setCloseAction('ask')
  }
}, 60_000)

// Opening Fix Encoding dialog after clicking a row closes on a single Esc: clicking a row
// gives keyboard focus to data_table (whose Esc layer clears built-in selection before
// releasing, which used to eat two presses); modal relies on `over_focused` pass_through
// binding (`on_key_with("escape")`) to route to `on_cancel` in one press (regression: once took 3 Escs).
test('Fix Encoding dialog closes with single Esc after row click', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('text:sine.flac')
  // Click row body to select -> single-select panel mounts, data_table's Esc keymap layer activates.
  await app.press('text:sine.flac')
  await app.wait(200)
  await app.press('label:乱码修复')
  await app.waitFor('role:dialog')
  await app.keyboard.press('escape')
  // Dialog should close on a single Esc.
  expect(app.count('role:dialog')).toBe(0)
})
