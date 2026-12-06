// 布局回归（原 tests/layout_probe.rs + layout_probe/{dialogs,probes}.rs）：
// 「编辑元数据」弹窗与「新建智能歌单」条件编辑器的控件位置与底色——流派输入框
// 紧跟最后一个 chip（同一行）；输入框用不随封面染色的 card 底色，文件卡片的封面
// 预览 96×96、预览源直接取同名图片。条件行里的「值」触发器高度应是 h-8（select
// 列容器里 flex_1 长纵轴会把它压没）；弹层重开时选中行盖在触发器上。
//
// Rust 版靠挂载批次（`observe`）还原整棵树；TS 驱动没有这个入口，这里逐个用
// `app.layout(selector)` 查 Rust 探针看的那几个视图（test id / 标签 / 文字）。
import { expect, test, type App } from "nsh/test";
import { Boot } from "zeo-native";
import { CORPUS, gotoFolders, hasCorpus, rootName, start, texts } from "./support";

// 数据目录与第二个根文件夹：Rust 版在自己的数据目录里建一个空的
// `zz_empty_folder` 当第二个根（侧栏对齐探针要一个没有子目录的根）。测试进程
// 没有 fs 写权限，借 `Boot.init` 建数据目录时的 `create_dir_all`：数据目录写成
// `<base>/zz_empty_folder/../data`，建它时顺带建出空的 `zz_empty_folder`（Unix
// 逐级 mkdir；Windows 会先按字面消掉 `..`、建不出来，那时侧栏探针跳过）。
// 这个文件自成一个进程：`Boot.init` 只认第一次，`start()` 里的那次就成了空操作。
const BASE = `.nsh/test-data/probe-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6)}`;
const EMPTY = `${BASE}/zz_empty_folder`;
Boot.init({
  dataDir: `${EMPTY}/../data`,
  mute: true,
  roots: [CORPUS, EMPTY],
  // 关掉「记住窗口大小和位置」：曲库存储进程全局，并行用例的窗口位置会
  // 互相写 / 互相恢复。
  libraryJson: JSON.stringify({
    min_duration_secs: 0,
    min_size_kb: 0,
    remember_frame: false,
    welcome_done: true,
  }),
});

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** `selector` 的布局；不在屏上就报错。 */
function box(app: App, selector: string): Box {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`找不到 ${selector}: ${texts(app)}`);
  return layout;
}

/** `selector` 匹配到的每一个视图的布局。 */
function boxes(app: App, selector: string): Box[] {
  const out: Box[] = [];
  const n = app.count(selector);
  for (let i = 0; i < n; i++) {
    const layout = app.layout(`${selector} >> nth=${i}`);
    if (layout) out.push(layout);
  }
  return out;
}

/** 整段等于 `text` 的文字（两端空白不计）：写成正则，免得文字本身像前缀或 `/…/`。 */
function textIs(text: string): string {
  const escaped = text.trim().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return `text:/^\\s*${escaped}\\s*$/`;
}

test("编辑元数据弹窗布局", async () => {
  const app = await start({ width: 1200, height: 800 });
  if (!hasCorpus()) return;

  await app.press("label:切换视图");
  await app.waitFor("role:option[文件夹]");
  await app.press("role:option[文件夹]");
  await app.waitFor("text:测试歌曲", { timeout: 20000 });
  await app.rightClick("label:测试歌曲");
  await app.waitFor("role:menuitem[编辑元数据…]");
  await app.press("role:menuitem[编辑元数据…]");
  await app.waitFor("text:编辑元数据");
  await app.wait(300);

  // 流派输入框（combobox 内部 input，placeholder「回车添加」）。
  const input = box(app, "role:dialog >> text:回车添加");

  // 最后一个 chip 的右缘：× 按钮（label「移除流派」）右缘 + chip 右内边距 4
  // ≈ chips 块右缘。
  let chipRight = 0;
  let chipY = 0;
  for (const b of boxes(app, "role:dialog >> label:移除流派")) {
    if (b.x + b.width > chipRight) {
      chipRight = b.x + b.width;
      chipY = b.y;
    }
  }
  // 测试曲目应带流派 chip。
  expect(chipRight).toBeGreaterThan(0);
  const expectX = chipRight + 4 + 6; // chip pr(4) + 根行 gap(6)
  if (Math.abs(input.x - expectX) > 4) {
    throw new Error(`输入框应紧跟最后一个 chip（期望 x≈${expectX}，实际 ${input.x}）`);
  }
  if (Math.abs(input.y - chipY) > 8) {
    throw new Error(`输入框应与 chips 同一行（iy=${input.y}, chip_y=${chipY}）`);
  }

  // 底色（测试主题为浅色）：标题输入框 = card 白（不随封面染色）。
  const inputStyle = app.viewStyle("role:dialog >> label:标题");
  if (!inputStyle) throw new Error("找不到 标题 的样式");
  expect(inputStyle.backgroundColor).toBe("#ffffffff");

  // --- 文件卡片 ----------------------------------------------------------
  // 卡片行：封面框 + 信息列（「更换封面…」所在的操作行在信息列里）。Rust 版
  // 沿父链从按钮找卡片行里的另一个孩子；TS 没有父链，改看弹窗里的封面框
  // （`id:cover`）就在按钮左边、纵向跨过按钮——即同一卡片行——且 96×96。
  // 语料有 sine.png 同名图片 → 默认「同名图片」目标，预览源就是同名文件本身。
  const btn = box(app, "role:dialog >> label:更换封面…");
  const cover = box(app, "role:dialog >> id:cover");
  if (
    !(
      cover.x + cover.width <= btn.x &&
      btn.y >= cover.y - 0.5 &&
      btn.y + btn.height <= cover.y + cover.height + 0.5
    )
  ) {
    throw new Error(
      `卡片行的另一个孩子应是封面框：封面 ${JSON.stringify(cover)} vs 按钮 ${JSON.stringify(btn)}`,
    );
  }
  if (Math.abs(cover.width - 96) > 2 || Math.abs(cover.height - 96) > 2) {
    throw new Error(`封面预览应为 96×96，实际 ${cover.width}×${cover.height}`);
  }

  // 预览图源：封面框里的 image 应直接取同名文件（sine.png）。TS 驱动读不到
  // 图片的源（Rust 版看挂载批次里的 `Image { source }`）：只能查到封面框里
  // 确有预览图（`cover-img`，不是占位字形），源是不是 sine.png 由下面
  // 「保存到」默认「同名图片」间接佐证。
  // TODO: 驱动能读图片源后补回 `src.contains("sine.png")` 的断言。
  expect(app.count("role:dialog >> id:cover >> id:cover-img")).toBe(1);

  // 「保存到」下拉存在且显示「同名图片」（同名文件已有时默认写它）；「删除
  // 封面」按钮也在卡片里。
  if (!app.shows("role:dialog >> label:封面保存位置")) throw new Error("文件卡片应有「保存到」下拉");
  if (!app.shows("role:dialog >> text:同名图片")) {
    throw new Error("已有同名图片时「保存到」应默认同名图片");
  }
  if (!app.shows("role:dialog >> label:删除封面")) throw new Error("文件卡片应有「删除封面」按钮");

  // 「保存到」弹层与 trigger 同宽：打开下拉，选项行宽 + 弹层内边距
  // （p(4)×2 = 8）≈ trigger 宽（110；旧行为下限 140 会差 ~30）。
  await app.press("label:封面保存位置");
  await app.waitFor("role:option[内嵌标签]");
  await app.wait(150);
  const trigW = Math.max(0, ...boxes(app, "label:封面保存位置").map((b) => b.width));
  const itemW = Math.max(0, ...boxes(app, "label:内嵌标签").map((b) => b.width));
  // trigger / 选项应有 frame。
  expect(trigW > 0 && itemW > 0).toBe(true);
  if (Math.abs(itemW + 8 - trigW) > 4) {
    throw new Error(`弹层应与 trigger 同宽：选项 ${itemW}+8 vs trigger ${trigW}`);
  }
}, 60000);

// 欢迎页是整窗页面：根节点铺满视口；内容列水平居中、不超 640 宽；每一步的文字
// 都在列内（「跳过」除外，它在右上角的标题栏一行里）、不压到标题栏一行；功能
// 一览的六张卡片一行三张。
test("欢迎页布局", async () => {
  const W = 1200;
  const H = 800;
  const COLUMN = 640;
  const app = await start({ width: W, height: H });
  await app.press("设置");
  await app.press("id:settings-nav >> role:button[关于]");
  await app.waitFor("id:settings-content >> role:button[重新查看]");
  await app.press("id:settings-content >> role:button[重新查看]");
  await app.waitFor("id:welcome >> text:欢迎使用 Zeo Player");

  // 页面铺满视口；该步的文字都在内容列里。Rust 版遍历页面下所有文字节点；
  // 这里按屏上每段文字查它在 `id:welcome` 里的各个实例。
  const check = async (step: string) => {
    // 淡入（240ms）与指示点的过渡落定。
    await app.wait(500);
    const page = app.layout("id:welcome");
    if (!page) throw new Error("找不到欢迎页");
    if (
      !(
        Math.abs(page.x) <= 0.5 &&
        Math.abs(page.y) <= 0.5 &&
        Math.abs(page.width - W) <= 0.5 &&
        Math.abs(page.height - H) <= 0.5
      )
    ) {
      throw new Error(`${step}: 欢迎页应铺满视口：${JSON.stringify(page)}`);
    }
    const colLeft = (W - COLUMN) / 2;
    let checked = 0;
    for (const text of new Set(app.texts())) {
      for (const { x, y, width, height } of boxes(app, `id:welcome >> ${textIs(text)}`)) {
        if (!(y >= 40 - 0.5 || text === "跳过")) {
          throw new Error(`${step}: 文字「${text}」压到标题栏一行（y=${y}）`);
        }
        if (!(y + height <= H + 0.5)) {
          throw new Error(`${step}: 文字「${text}」超出窗口底（y=${y} h=${height}）`);
        }
        if (text === "跳过") {
          // 右上角，贴窗口右缘（macOS 没有窗口按钮）。
          if (!(x > W - 120)) throw new Error(`跳过应在右上角（x=${x}）`);
          continue;
        }
        checked += 1;
        if (!(x >= colLeft - 0.5 && x + width <= colLeft + COLUMN + 0.5)) {
          throw new Error(
            `${step}: 文字「${text}」越出内容列：x=${x} w=${width}（列 ${colLeft}..${colLeft + COLUMN}）`,
          );
        }
      }
    }
    if (checked < 3) throw new Error(`${step}: 页面里应探到文字节点（实际 ${checked}）`);
  };

  await check("欢迎");
  // 第 1 步：标题在内容列正中。
  {
    const title = boxes(app, "id:welcome >> text:欢迎使用 Zeo Player")[0];
    if (!title) throw new Error("找不到标题");
    const mid = title.x + title.width / 2;
    if (Math.abs(mid - W / 2) > 2) throw new Error(`标题应水平居中：中心 ${mid}`);
  }
  await app.press("id:welcome >> role:button[开始]");
  await app.waitFor("id:welcome >> text:添加音乐文件夹");
  await check("添加音乐文件夹");
  await app.press("id:welcome >> role:button[下一步]");
  await app.waitFor("id:welcome >> role:radio[封面]");
  await check("主题色");
  await app.press("id:welcome >> role:button[下一步]");
  await app.waitFor("id:welcome >> text:智能歌单");
  await check("功能一览");

  const titlePos = (title: string): [number, number] => {
    const b = boxes(app, `id:welcome >> ${textIs(title)}`)[0];
    if (!b) throw new Error(`找不到卡片 ${title}`);
    return [b.x, b.y];
  };
  const titles = [
    "命令面板",
    "全屏播放与歌词",
    "元数据表与批量改名",
    "智能歌单",
    "十段均衡器与 ReplayGain",
    "托盘与全局快捷键",
  ];
  for (const row of [titles.slice(0, 3), titles.slice(3, 6)]) {
    const pos = row.map(titlePos);
    for (let i = 0; i + 1 < pos.length; i++) {
      const [a, b] = [pos[i], pos[i + 1]];
      if (!(Math.abs(a[1] - b[1]) <= 1 && b[0] > a[0] + 100)) {
        throw new Error(`${JSON.stringify(row)} 应同一行并排：${JSON.stringify(pos)}`);
      }
    }
  }
  if (!(titlePos(titles[3])[1] > titlePos(titles[0])[1] + 40)) {
    throw new Error("第二行应在第一行下方");
  }
}, 60000);

test("智能歌单条件下拉布局", async () => {
  const app = await start({ width: 1200, height: 800 });
  if (!hasCorpus()) return;

  // 「新建智能歌单」对话框。
  await app.press("label:添加歌单");
  await app.press("role:menuitem[新建智能歌单]");
  await app.waitFor("label:歌单名称");
  await app.wait(200);

  // 字段换成「标签」：值框变成标签选择器（tag_select）。
  await app.press("label:字段");
  await app.waitFor("role:option[标签]");
  await app.press("role:option[标签]");
  await app.wait(200);

  // 值 trigger（label「值」）：弹性宽度，高度应仍是 h-8（32）。
  {
    const hs = boxes(app, "label:值").map((b) => b.height);
    if (hs.length === 0) throw new Error("找不到值 trigger");
    if (!hs.every((h) => h >= 30)) throw new Error(`值 trigger 高度应≈32，实际 ${JSON.stringify(hs)}`);
  }

  // 字段换成「文件大小」：列表不限高，整列一次铺开不滚动——末行「修改时间」
  // 也应立即可见。
  await app.press("label:字段");
  await app.waitFor("role:option[修改时间]");
  await app.press("role:option[文件大小]");
  await app.wait(200);

  // 再开弹层：仍整列铺开；列表比触发器上方空间高时弹层贴窗口边（cover 对齐
  // 放不下就贴边，与原生菜单一致）——整列可见、弹层盖着 trigger 即可。
  await app.press("label:字段");
  await app.waitFor("role:option[文件大小]");
  await app.waitFor("role:option[修改时间]");
  await app.wait(300);
  const trig = app.layout("label:字段");
  if (!trig) throw new Error("找不到字段 trigger");
  const option = (title: string) => {
    const b = app.layout(`role:option[${title}]`);
    if (!b) throw new Error(`选项 ${title} 没有 frame`);
    return b;
  };
  const trigMid = trig.y + trig.height / 2;
  const first = option("标题");
  const last = option("修改时间");
  const sel = option("文件大小");
  const lastBottom = last.y + last.height;
  if (!(first.y >= 4)) throw new Error(`弹层顶应贴窗口内：首行 y=${first.y}`);
  if (!(lastBottom <= 800)) throw new Error(`末行应在窗口内：底=${lastBottom}`);
  if (!(first.y <= trigMid && lastBottom >= trigMid)) {
    throw new Error(`弹层应覆盖 trigger：行区间 ${first.y}..${lastBottom} vs trigger 中 ${trigMid}`);
  }
  if (!(sel.y >= first.y && sel.y + sel.height <= lastBottom)) throw new Error("选中行应在列表内");
}, 60000);

// 侧栏文件树各行的文件夹图标必须完全水平对齐：折叠标识就是图标本体（有子目录
// 的行点开是 FolderOpen），行内最靠右的图像都是文件夹图标，x 应一致。
test("侧栏文件树图标对齐", async () => {
  const app = await start({ width: 1200, height: 800 });
  if (!hasCorpus()) return;
  if (!Boot.dirExists(EMPTY)) {
    // 见文件头：这个平台上建不出空的第二个根。
    console.log(`跳过：没有空根文件夹 ${EMPTY}`);
    return;
  }

  // 切到「文件夹」。
  await gotoFolders(app);
  await app.waitFor("text:测试歌曲", { timeout: 20000 });

  // 两个根目录行：zeo-player-test-music 有子目录 sub，zz_empty_folder 没有子目录。
  const corpusRoot = rootName();
  const emptyRoot = "zz_empty_folder";
  if (!app.shows(`role:link[${corpusRoot}]`)) throw new Error(`找不到根目录行 ${corpusRoot}`);
  if (!app.shows(`role:link[${emptyRoot}]`)) throw new Error(`找不到空目录行 ${emptyRoot}`);

  // 文件夹图标是行内唯一的图像（固定 20pt 的图标格里居中），后面隔固定 gap
  // 跟着名字。TS 驱动选不到没有 test id / 标签的图像（有子目录的行图标格是
  // 「展开 / 收起」钮，叶子行的没有标签）：改比两行名字的 x——图标格同宽同
  // 位时名字才同 x，图标格错位（比如多出折叠箭头）名字跟着错开。
  const nameX = (row: string) => box(app, `role:link[${row}] >> ${textIs(row)}`).x;
  const x1 = nameX(corpusRoot);
  const x2 = nameX(emptyRoot);
  expect(Number.isFinite(x1) && Number.isFinite(x2)).toBe(true);
  if (x1 !== x2) {
    throw new Error(`有子目录的文件夹 (${x1}) 与无子目录的文件夹 (${x2}) 图标应完全水平对齐`);
  }
}, 60000);

test("表头列宽把手布局", async () => {
  const app = await start({ width: 1400, height: 800 });
  await app.press("元数据");
  await app.waitFor("id:resize:title");
  // 列 key 与表头标题（crates/ui-view-metadata/src/table/cells.rs 的 COLUMNS）。
  const columns: [string, string][] = [
    ["file_name", "文件名"],
    ["title", "标题"],
    ["artist", "艺术家"],
    ["album", "专辑"],
    ["album_artist", "专辑艺术家"],
    ["genre", "流派"],
    ["year", "年份"],
    ["track_number", "音轨号"],
    ["track_total", "音轨总数"],
    ["disc_number", "碟号"],
    ["discs_total", "碟总数"],
    ["composer", "作曲"],
    ["conductor", "指挥"],
    ["lyricist", "作词"],
    ["publisher", "发行商"],
    ["comment", "注释"],
    ["lyrics", "歌词"],
    ["copyright", "版权"],
    ["rating", "评分"],
    ["pictures", "封面状态"],
    ["track_replay_gain", "音轨增益"],
    ["track_replay_peak", "音轨峰值"],
    ["album_replay_gain", "专辑增益"],
    ["album_replay_peak", "专辑峰值"],
  ];
  let found = 0;
  for (const [key, title] of columns) {
    const tid = `resize:${key}`;
    const handle = app.layout(`id:${tid}`);
    if (!handle) continue;
    // 把手贴表头单元格顶（Rust：相对父节点 origin.y == 0）、高 36pt。TS 只有
    // 绝对坐标：表头格高 36、内容纵向居中，格顶 = 该列标题文字中线 - 18。
    if (handle.height !== 36) throw new Error(`${tid} 把手 height 应为 36pt (实际: ${handle.height})`);
    const label = app.layout(`label:元数据表 >> ${textIs(title)} >> nth=0`);
    if (!label) throw new Error(`${tid} 找不到表头标题 ${title}`);
    const cellTop = label.y + label.height / 2 - 18;
    if (Math.abs(handle.y - cellTop) > 0.5) {
      throw new Error(`${tid} 把手 origin.y 应为 0 (实际: ${handle.y - cellTop})`);
    }
    // TODO: 把手里的指示条（2pt 竖线，origin.y 0、高 36）没有 test id / 标签，
    // TS 驱动选不到它；Rust 版沿挂载批次的父子关系查它的 frame。
    found += 1;
  }
  if (found === 0) throw new Error("应检测到表头列宽拖拽把手");
});
