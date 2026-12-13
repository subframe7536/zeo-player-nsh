// Layout regression tests (formerly tests/layout_probe.rs + layout_probe/{dialogs,probes}.rs):
// Control positions and backgrounds in "Edit Metadata" dialog and "New Smart Playlist"
// condition editor — genre input immediately follows last chip (same row); input uses
// card background (not tinted by cover); file card cover preview is 96x96 using sidecar
// image directly. Condition row "Value" trigger height should be h-8 (flex_1 in select
// column container would otherwise collapse it); reopening popover covers the trigger
// with the selected row.
//
// The Rust version reconstructed the whole tree via mount batches (`observe`); the TS
// driver lacks that entry point, so we query the relevant views individually with
// `app.layout(selector)` (test id / label / text).
import { expect, test } from 'nsh/test'
import type { App } from 'nsh/test'
import { Boot } from 'zeo-desktop'

import { CORPUS, gotoFolders, hasCorpus, rootName, start, texts } from './support'

// Data dir and second root folder: the Rust version creates an empty `zz_empty_folder`
// inside its own data dir as a second root (the sidebar alignment probe needs a root
// with no subdirectories). The test process has no fs write permission, so we piggyback
// on `Boot.init`'s `create_dir_all`: set data dir to `<base>/zz_empty_folder/../data`,
// creating empty `zz_empty_folder` along the way (Unix mkdir creates step by step;
// Windows resolves `..` lexically first and won't create it, in which case the sidebar
// probe skips). This file runs in its own process: `Boot.init` only honors the first
// call, making the call inside `start()` a no-op.
const BASE = `.nsh/test-data/probe-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`
const EMPTY = `${BASE}/zz_empty_folder`
Boot.init({
  dataDir: `${EMPTY}/../data`,
  mute: true,
  roots: [CORPUS, EMPTY],
  // Disable "remember window size and position": library store is process-global, and
  // parallel tests would overwrite/restore each other's window positions.
  libraryJson: JSON.stringify({
    min_duration_secs: 0,
    min_size_kb: 0,
    remember_frame: false,
    welcome_done: true,
  }),
})

interface Box {
  x: number
  y: number
  width: number
  height: number
}

/** Layout of `selector`; throws if not on screen. */
function box(app: App, selector: string): Box {
  const layout = app.layout(selector)
  if (!layout) {
    throw new Error(`Missing ${selector}: ${texts(app)}`)
  }
  return layout
}

/** Layout of every view matching `selector`. */
function boxes(app: App, selector: string): Array<Box> {
  const out: Array<Box> = []
  const n = app.count(selector)
  for (let i = 0; i < n; i++) {
    const layout = app.layout(`${selector} >> nth=${i}`)
    if (layout) {
      out.push(layout)
    }
  }
  return out
}

/** Exact text match (ignoring leading/trailing whitespace): regex avoids prefix or `/…/` ambiguity. */
function textIs(text: string): string {
  const escaped = text.trim().replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)
  return `text:/^\\s*${escaped}\\s*$/`
}

test('Edit Metadata dialog layout', async () => {
  const app = await start({ width: 1200, height: 800 })
  if (!hasCorpus()) {
    return
  }

  await app.press('label:切换视图')
  await app.waitFor('role:option[文件夹]')
  await app.press('role:option[文件夹]')
  await app.waitFor('text:测试歌曲', { timeout: 20_000 })
  await app.rightClick('label:测试歌曲')
  await app.waitFor('role:menuitem[编辑元数据…]')
  await app.press('role:menuitem[编辑元数据…]')
  await app.waitFor('text:编辑元数据')
  await app.wait(300)

  // Genre input (inner input of combobox, placeholder "回车添加").
  const input = box(app, 'role:dialog >> text:回车添加')

  // Right edge of last chip: × button (label "移除流派") right edge + chip right padding 4
  // ≈ right edge of chips block.
  let chipRight = 0
  let chipY = 0
  for (const b of boxes(app, 'role:dialog >> label:移除流派')) {
    if (b.x + b.width > chipRight) {
      chipRight = b.x + b.width
      chipY = b.y
    }
  }
  // Test track should have genre chips.
  expect(chipRight).toBeGreaterThan(0)
  const expectX = chipRight + 4 + 6 // chip pr(4) + root row gap(6)
  if (Math.abs(input.x - expectX) > 4) {
    throw new Error(
      `Input should immediately follow last chip (expected x≈${expectX}, actual ${input.x})`,
    )
  }
  if (Math.abs(input.y - chipY) > 8) {
    throw new Error(`Input should be on same row as chips (iy=${input.y}, chip_y=${chipY})`)
  }

  // Background color (test theme is light): title input = card white (not tinted by cover).
  const inputStyle = app.viewStyle('role:dialog >> label:标题')
  if (!inputStyle) {
    throw new Error('Missing style for 标题')
  }
  expect(inputStyle.backgroundColor).toBe('#ffffffff')

  // --- File card -----------------------------------------------------------
  // Card row: cover box + info column (action row with "更换封面…" is inside info column).
  // Rust version walked up the parent chain from the button to find the other child; TS has
  // no parent chain, so verify the cover box (`id:cover`) in the dialog is to the left of
  // the button, spans it vertically (same card row), and is 96x96.
  // Corpus has sidecar sine.png -> defaults to "同名图片" target, preview source is the sidecar itself.
  const btn = box(app, 'role:dialog >> label:更换封面…')
  const cover = box(app, 'role:dialog >> id:cover')
  if (
    !(cover.x + cover.width <= btn.x) ||
    !(btn.y >= cover.y - 0.5) ||
    !(btn.y + btn.height <= cover.y + cover.height + 0.5)
  ) {
    throw new Error(
      `Other child of card row should be cover box: cover ${JSON.stringify(cover)} vs button ${JSON.stringify(btn)}`,
    )
  }
  if (Math.abs(cover.width - 96) > 2 || Math.abs(cover.height - 96) > 2) {
    throw new Error(`Cover preview should be 96x96, actual ${cover.width}x${cover.height}`)
  }

  // Preview image source: image in cover box should load sidecar (sine.png) directly.
  // TS driver cannot read image source (Rust checked `Image { source }` in mount batch):
  // can only check that cover box has a preview image (`cover-img`, not placeholder glyph);
  // whether source is sine.png is indirectly evidenced by "Save to" defaulting to "同名图片" below.
  // TODO: restore `src.contains("sine.png")` assertion once driver can read image source.
  expect(app.count('role:dialog >> id:cover >> id:cover-img')).toBe(1)

  // "Save to" dropdown exists and shows "同名图片" (default when sidecar exists);
  // "Delete cover" button is also in the card.
  if (!app.shows('role:dialog >> label:封面保存位置')) {
    throw new Error('File card should have Save To dropdown')
  }
  if (!app.shows('role:dialog >> text:同名图片')) {
    throw new Error('Save To should default to 同名图片 when sidecar exists')
  }
  if (!app.shows('role:dialog >> label:删除封面')) {
    throw new Error('File card should have Delete Cover button')
  }

  // "Save to" popover matches trigger width: open dropdown, option row width + popover
  // padding (p(4)*2 = 8) ≈ trigger width (110; old min 140 differed by ~30).
  await app.press('label:封面保存位置')
  await app.waitFor('role:option[内嵌标签]')
  await app.wait(150)
  const trigW = Math.max(0, ...boxes(app, 'label:封面保存位置').map((b) => b.width))
  const itemW = Math.max(0, ...boxes(app, 'label:内嵌标签').map((b) => b.width))
  // Trigger / option should have a frame.
  expect(trigW > 0 && itemW > 0).toBe(true)
  if (Math.abs(itemW + 8 - trigW) > 4) {
    throw new Error(`Popover should match trigger width: option ${itemW}+8 vs trigger ${trigW}`)
  }
}, 60_000)

// Welcome page is a full-window page: root fills viewport; content column is horizontally
// centered and <= 640 wide; text in each step stays inside the column (except "跳过",
// which sits in the top-right titlebar row) and doesn't overlap the titlebar row;
// Features overview has 6 cards, 3 per row.
test('Welcome page layout', async () => {
  const W = 1200
  const H = 800
  const COLUMN = 640
  const app = await start({ width: W, height: H })
  if (!hasCorpus()) {
    return
  }
  await app.press('设置')
  await app.press('id:settings-nav >> role:button[关于]')
  await app.waitFor('id:settings-content >> role:button[重新查看]')
  await app.press('id:settings-content >> role:button[重新查看]')
  await app.waitFor('id:welcome >> text:欢迎使用 Zeo Player')

  // Page fills viewport; text in this step stays inside content column. Rust version
  // iterated all text nodes under the page; here we query each on-screen text inside `id:welcome`.
  const check = async (step: string) => {
    // Let fade-in (240ms) and indicator dot transitions settle.
    await app.wait(500)
    const page = app.layout('id:welcome')
    if (!page) {
      throw new Error('Missing welcome page')
    }
    if (
      !(Math.abs(page.x) <= 0.5) ||
      !(Math.abs(page.y) <= 0.5) ||
      !(Math.abs(page.width - W) <= 0.5) ||
      !(Math.abs(page.height - H) <= 0.5)
    ) {
      throw new Error(`${step}: Welcome page should fill viewport: ${JSON.stringify(page)}`)
    }
    const colLeft = (W - COLUMN) / 2
    let checked = 0
    for (const text of new Set(app.texts())) {
      for (const { x, y, width, height } of boxes(app, `id:welcome >> ${textIs(text)}`)) {
        if (!(y >= 40 - 0.5) && text !== '跳过') {
          throw new Error(`${step}: Text "${text}" overlaps titlebar row (y=${y})`)
        }
        if (!(y + height <= H + 0.5)) {
          throw new Error(`${step}: Text "${text}" overflows window bottom (y=${y} h=${height})`)
        }
        if (text === '跳过') {
          // Top-right corner, flush with window right edge (no window buttons on macOS).
          if (!(x > W - 120)) {
            throw new Error(`Skip button should be at top-right (x=${x})`)
          }
          continue
        }
        checked += 1
        if (!(x >= colLeft - 0.5) || !(x + width <= colLeft + COLUMN + 0.5)) {
          throw new Error(
            `${step}: Text "${text}" overflows content column: x=${x} w=${width} (col ${colLeft}..${colLeft + COLUMN})`,
          )
        }
      }
    }
    if (checked < 3) {
      throw new Error(`${step}: Expected text nodes on page (actual ${checked})`)
    }
  }

  await check('Welcome')
  // Step 1: title is centered in content column.
  {
    const title = boxes(app, 'id:welcome >> text:欢迎使用 Zeo Player')[0]
    if (!title) {
      throw new Error('Missing title')
    }
    const mid = title.x + title.width / 2
    if (Math.abs(mid - W / 2) > 2) {
      throw new Error(`Title should be horizontally centered: mid ${mid}`)
    }
  }
  await app.press('id:welcome >> role:button[开始]')
  await app.waitFor('id:welcome >> text:添加音乐文件夹')
  await check('Add music folders')
  await app.press('id:welcome >> role:button[下一步]')
  await app.waitFor('id:welcome >> role:radio[封面]')
  await check('Theme color')
  await app.press('id:welcome >> role:button[下一步]')
  await app.waitFor('id:welcome >> text:智能歌单')
  await check('Features overview')

  const titlePos = (title: string): [number, number] => {
    const b = boxes(app, `id:welcome >> ${textIs(title)}`)[0]
    if (!b) {
      throw new Error(`Missing card ${title}`)
    }
    return [b.x, b.y]
  }
  const titles = [
    '命令面板',
    '全屏播放与歌词',
    '元数据表与批量改名',
    '智能歌单',
    '十段均衡器与 ReplayGain',
    '托盘与全局快捷键',
  ]
  for (const row of [titles.slice(0, 3), titles.slice(3, 6)]) {
    const pos = row.map(titlePos)
    for (let i = 0; i + 1 < pos.length; i++) {
      const a = pos[i]!
      const b = pos[i + 1]!
      if (!(Math.abs(a[1] - b[1]) <= 1) || !(b[0] > a[0] + 100)) {
        throw new Error(
          `${JSON.stringify(row)} should be side by side on same row: ${JSON.stringify(pos)}`,
        )
      }
    }
  }
  if (!(titlePos(titles[3]!)[1] > titlePos(titles[0]!)[1] + 40)) {
    throw new Error('Second row should be below first row')
  }
}, 60_000)

test('Smart playlist condition dropdown layout', async () => {
  const app = await start({ width: 1200, height: 800 })
  if (!hasCorpus()) {
    return
  }

  // "New Smart Playlist" dialog.
  await app.press('label:添加歌单')
  await app.press('role:menuitem[新建智能歌单]')
  await app.waitFor('label:歌单名称')
  await app.wait(200)

  // Switch field to "标签": value input becomes tag selector (tag_select).
  await app.press('label:字段')
  await app.waitFor('role:option[标签]')
  await app.press('role:option[标签]')
  await app.wait(200)

  // Value trigger (label "值"): flexible width, height should still be h-8 (32).
  {
    const hs = boxes(app, 'label:值').map((b) => b.height)
    if (hs.length === 0) {
      throw new Error('Missing value trigger')
    }
    if (!hs.every((h) => h >= 30)) {
      throw new Error(`Value trigger height should be ≈32, actual ${JSON.stringify(hs)}`)
    }
  }

  // Switch field to "文件大小": list has no height cap, unfolds without scrolling — last row "修改时间"
  // should also be immediately visible.
  await app.press('label:字段')
  await app.waitFor('role:option[修改时间]')
  await app.press('role:option[文件大小]')
  await app.wait(200)

  // Reopen popover: still unfolds completely; when list is taller than space above trigger,
  // popover hugs window edge (same as native menus) — whole list visible, popover covers trigger.
  await app.press('label:字段')
  await app.waitFor('role:option[文件大小]')
  await app.waitFor('role:option[修改时间]')
  await app.wait(300)
  const trig = app.layout('label:字段')
  if (!trig) {
    throw new Error('Missing field trigger')
  }
  const option = (title: string) => {
    const b = app.layout(`role:option[${title}]`)
    if (!b) {
      throw new Error(`Option ${title} has no frame`)
    }
    return b
  }
  const trigMid = trig.y + trig.height / 2
  const first = option('标题')
  const last = option('修改时间')
  const sel = option('文件大小')
  const lastBottom = last.y + last.height
  if (!(first.y >= 4)) {
    throw new Error(`Popover top should stay inside window: first y=${first.y}`)
  }
  if (!(lastBottom <= 800)) {
    throw new Error(`Last row should be inside window: bottom=${lastBottom}`)
  }
  if (!(first.y <= trigMid) || !(lastBottom >= trigMid)) {
    throw new Error(
      `Popover should cover trigger: range ${first.y}..${lastBottom} vs trigger mid ${trigMid}`,
    )
  }
  if (!(sel.y >= first.y) || !(sel.y + sel.height <= lastBottom)) {
    throw new Error('Selected row should be within list')
  }
}, 60_000)

// Folder icons in all sidebar file tree rows must align horizontally: the collapse indicator
// is the icon itself (FolderOpen when expanded with subdirs), and the rightmost image in each
// row is the folder icon whose x should match.
test('Sidebar file tree icon alignment', async () => {
  const app = await start({ width: 1200, height: 800 })
  if (!hasCorpus()) {
    return
  }
  if (!Boot.dirExists(EMPTY)) {
    // See file header: empty second root cannot be created on this platform.
    console.log(`Skipped: missing empty root folder ${EMPTY}`)
    return
  }

  // Switch to "Folders".
  await gotoFolders(app)
  await app.waitFor('text:测试歌曲', { timeout: 20_000 })

  // Two root rows: zeo-player-test-music has subfolder `sub`, zz_empty_folder has no subfolders.
  const corpusRoot = rootName()
  const emptyRoot = 'zz_empty_folder'
  if (!app.shows(`role:link[${corpusRoot}]`)) {
    throw new Error(`Missing root row ${corpusRoot}`)
  }
  if (!app.shows(`role:link[${emptyRoot}]`)) {
    throw new Error(`Missing empty root row ${emptyRoot}`)
  }

  // Folder icon is the only image in the row (centered in a fixed 20pt icon slot), followed by
  // a fixed gap and the name. TS driver cannot select images without test id/label (rows with
  // subdirs have an expand/collapse button; leaf rows don't): compare name x across rows — names
  // align iff icon slots have identical width and position.
  const nameX = (row: string) => box(app, `role:link[${row}] >> ${textIs(row)}`).x
  const x1 = nameX(corpusRoot)
  const x2 = nameX(emptyRoot)
  expect(Number.isFinite(x1) && Number.isFinite(x2)).toBe(true)
  if (x1 !== x2) {
    throw new Error(
      `Folder with subdirs (${x1}) and without (${x2}) icons should align horizontally`,
    )
  }
}, 60_000)

test('Table header column resize handle layout', async () => {
  const app = await start({ width: 1400, height: 800 })
  if (!hasCorpus()) {
    return
  }
  await app.press('元数据')
  await app.waitFor('id:resize:title')
  // Column keys and header titles (COLUMNS in crates/ui-view-metadata/src/table/cells.rs).
  const columns: Array<[string, string]> = [
    ['file_name', '文件名'],
    ['title', '标题'],
    ['artist', '艺术家'],
    ['album', '专辑'],
    ['album_artist', '专辑艺术家'],
    ['genre', '流派'],
    ['year', '年份'],
    ['track_number', '音轨号'],
    ['track_total', '音轨总数'],
    ['disc_number', '碟号'],
    ['discs_total', '碟总数'],
    ['composer', '作曲'],
    ['conductor', '指挥'],
    ['lyricist', '作词'],
    ['publisher', '发行商'],
    ['comment', '注释'],
    ['lyrics', '歌词'],
    ['copyright', '版权'],
    ['rating', '评分'],
    ['pictures', '封面状态'],
    ['track_replay_gain', '音轨增益'],
    ['track_replay_peak', '音轨峰值'],
    ['album_replay_gain', '专辑增益'],
    ['album_replay_peak', '专辑峰值'],
  ]
  let found = 0
  for (const [key, title] of columns) {
    const tid = `resize:${key}`
    const handle = app.layout(`id:${tid}`)
    if (!handle) {
      continue
    }
    // Handle sits flush with header cell top (Rust: relative parent origin.y == 0), height 36pt.
    // TS only has absolute coords: header cell height 36, vertically centered content -> cellTop = title mid - 18.
    if (handle.height !== 36) {
      throw new Error(`${tid} handle height should be 36pt (actual: ${handle.height})`)
    }
    const label = app.layout(`label:元数据表 >> ${textIs(title)} >> nth=0`)
    if (!label) {
      throw new Error(`${tid} missing header title ${title}`)
    }
    const cellTop = label.y + label.height / 2 - 18
    if (Math.abs(handle.y - cellTop) > 0.5) {
      throw new Error(`${tid} handle origin.y should be 0 (actual: ${handle.y - cellTop})`)
    }
    const divider = box(app, `id:header-divider:${key}`)
    expect(divider.height).toBe(key === 'file_name' ? handle.height : handle.height / 2)
    expect(divider.y - handle.y).toBe(key === 'file_name' ? 0 : handle.height / 4)
    found += 1
  }
  if (found === 0) {
    throw new Error('Should detect table header column resize handles')
  }
  const title = `label:元数据表 >> ${textIs('标题')} >> nth=0`
  await app.press(title)
  await app.waitFor('id:sort:title:ascending')
  await app.press(title)
  await app.waitFor('id:sort:title:descending')
  await app.press(title)
  await app.waitFor('id:sort:title:descending', { state: 'gone' })
})
