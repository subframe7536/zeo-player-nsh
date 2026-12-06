// 侧栏、右键菜单、编辑元数据、曲目表列、全屏播放、命令面板、歌单与音乐库
// （原 tests/ui/views.rs）。
import { expect, test, type App } from "nsh/test";
import { TestKit } from "zeo-native";
import {
  doublePress,
  gotoFolders,
  has,
  hasCorpus,
  rootName,
  start,
  texts,
  withPlayLock,
} from "./support";

/** `wait_for_within(sel, d).is_ok()`：限时内出现与否，不抛。 */
async function appears(app: App, selector: string, timeout: number): Promise<boolean> {
  return app.waitFor(selector, { timeout }).then(
    () => true,
    () => false,
  );
}

/** 视图的布局，没有就失败（Rust 的 `bounds`）。 */
function bounds(app: App, selector: string) {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`没有 ${selector}: ${texts(app)}`);
  return layout;
}

/** 视图顶边 y，不在列表里就失败。 */
function y(app: App, selector: string): number {
  const layout = app.layout(selector);
  if (!layout) throw new Error(`${selector} 应在列表里: ${texts(app)}`);
  return layout.y;
}

// 侧栏下半部可切换视图（歌单 / 标签 / 文件夹）与主视图联动：
// 1. 默认展示歌单；
// 2. 主视图切至「文件夹」，侧栏自动联动为文件树；
// 3. 主视图切至「标签」，侧栏自动联动为标签列表，默认选中首个标签直达曲目；
// 4. 侧栏下拉菜单可手动切换视图。
test("侧栏可切换视图并与主视图联动", async () => {
  const app = await start();
  if (!hasCorpus()) return;
  if (!(await appears(app, "label:我喜欢", 50))) {
    await app.press("label:切换视图");
    await app.waitFor("role:option[歌单]");
    await app.press("role:option[歌单]");
  }
  await app.waitFor("label:我喜欢");

  // 1. 手动切换：通过下拉切到「标签」
  await app.press("label:切换视图");
  await app.waitFor("role:option[标签]");
  await app.press("role:option[标签]");
  await app.waitFor("text:Rock");

  // 2. 切到「文件夹」：主视图联动为文件夹页，侧栏联动为文件树
  await app.press("label:切换视图");
  await app.waitFor("role:option[文件夹]");
  await app.press("role:option[文件夹]");
  const root = rootName();
  await app.waitFor(`label:展开 ${root}`, { timeout: 20000 });
  await app.waitFor("label:切换视图 >> text:文件夹");
  await app.waitFor("text:测试歌曲");

  // 3. 切到「标签」：主视图联动为标签页，侧栏联动为标签列表
  await app.press("label:切换视图");
  await app.waitFor("role:option[标签]");
  await app.press("role:option[标签]");
  await app.waitFor("label:切换视图 >> text:标签");
  await app.waitFor("text:/^# /");
  await app.waitFor("text:测试歌曲");
}, 60000);

// 右键菜单互斥：再开一个菜单时旧的关掉（上游 0.5.0 起次级点击纳入
// PressOutside，菜单互斥由平台接管）；点到没有菜单的地方，开着的菜单也要关掉。
test("右键菜单互相替换", async () => {
  const app = await start();
  if (!hasCorpus()) return;
  await gotoFolders(app);
  const root = rootName();
  await app.waitFor(`label:展开 ${root}`, { timeout: 20000 });
  await app.press(`label:展开 ${root}`);
  await app.waitFor("text:sub");
  await app.press("sub");
  await app.waitFor("text:mono");

  // 开树行的菜单。
  await app.rightClick("label:sub");
  await app.waitFor("role:menuitem[新建子文件夹…]");
  expect(app.count("role:menu")).toBe(1);

  // 再开曲目行的：树菜单关掉，曲目菜单开——仍只有一个。
  await app.rightClick("label:mono");
  await app.waitFor("role:menuitem[重命名文件…]");
  await app.waitFor("role:menuitem[新建子文件夹…]", { state: "gone", timeout: 2000 });
  expect(app.count("role:menu")).toBe(1);

  // 点在没有菜单的地方（页头）：PressOutside 把菜单关掉。无头驱动的右键
  // 没有次级按压（见 upstream.md），这里用主按压覆盖同一条关闭路径。
  await app.press("text:文件夹 >> nth=0");
  await app.waitFor("role:menuitem[重命名文件…]", { state: "gone", timeout: 2000 });
  expect(app.count("role:menu")).toBe(0);
}, 60000);

// 「编辑元数据…」：曲目行右键菜单打开弹窗，单个滚动表单的各输入框预填当前
// 标签值，流派渲染成标签 chip；文件卡片有封面操作与「保存到」目标，歌词区
// 预填 .lrc 内容。只开不保存（不动共享语料）。
test("编辑元数据弹窗预填当前标签", async () => {
  const app = await start();
  if (!hasCorpus()) return;
  await gotoFolders(app);
  await app.waitFor("text:测试歌曲", { timeout: 20000 });
  await app.rightClick("label:测试歌曲");
  await app.waitFor("role:menuitem[编辑元数据…]");
  await app.press("role:menuitem[编辑元数据…]");
  // 弹窗打开：标题行与预填的标签值（语料 sine.flac 的已知标签）。
  await app.waitFor("text:编辑元数据");
  for (const [label, want] of [
    ["标题", "测试歌曲"],
    ["艺术家", "测试艺术家 A; 测试艺术家 B"],
    ["专辑", "测试专辑"],
    ["音轨号", "1"],
  ]) {
    // {label} 应预填当前标签值
    expect(app.value(`label:${label}`)).toBe(want);
  }
  // 流派是标签输入器：语料的三个流派各成一个 chip。
  await app.waitFor("text:标签");
  await app.waitFor("text:流派：Rock; Indie; Dream Pop");
  for (const chip of ["Rock", "Indie", "Dream Pop"]) {
    // 流派 chip 应预填
    expect(app.count(`text:${chip}`)).toBeGreaterThanOrEqual(1);
  }
  // 下拉：输入即过滤，首项「添加“…”」自由新增，回车收下成一个 chip。
  await app.type("label:标签", "r");
  await app.waitFor("role:option");
  await app.waitFor("text:添加“r”");
  expect(app.count("role:option")).toBeGreaterThanOrEqual(2);
  // 回车走 keymap（listbox 的 enter 绑定收高亮项）。
  await app.keyboard.press("enter");
  await app.waitFor("text:r");
  await app.waitFor("text:流派：Rock; Indie; Dream Pop; r");
  // 新增后查询清空，并验证「添加“r”」消失。
  await app.waitFor("text:添加“r”", { state: "gone", timeout: 2000 });
  // 新增后 combobox 查询串应清空。TS 驱动没有 Rust `input_field_text`（原生
  // 输入框原文）：`app.value` 同 Rust `input_text`，先读无障碍值。改用两处
  // 只在原文为空时成立的现象：占位符「回车添加」上屏（`text:` 也匹配输入框
  // 占位符，有查询时不显示），下拉不再按「r」过滤（不含 r 的 Indie 回到选项里）。
  expect(app.shows("text:回车添加")).toBe(true);
  expect(app.shows("role:option[Indie]")).toBe(true);
  // combobox 的无障碍值应报已选标题（新增的 r 不在 items 里被略过）
  expect(app.value("label:标签")).toBe("Rock, Indie, Dream Pop");
  // 改过的字段标「已修改」，徽章尾部的还原按钮把这一项退回原值。
  await app.waitFor("text:已修改");
  await app.press("label:还原标签");
  await app.waitFor("text:流派：Rock; Indie; Dream Pop");
  await app.waitFor("text:已修改", { state: "gone", timeout: 2000 });
  await app.type("label:专辑", "改");
  await app.waitFor("label:还原专辑");
  await app.press("label:还原专辑");
  await app.waitFor("label:还原专辑", { state: "gone", timeout: 2000 });
  // 还原后专辑应回到原值
  expect(app.value("label:专辑")).toBe("测试专辑");
  // 文件卡片：更换 / 删除封面按钮与「保存到」目标下拉都在（语料有 sine.png
  // 同名图片，默认写它）；歌词默认写同名 .lrc（语料有 sine.lrc），多行输入
  // 预填文件内容——都在同一个滚动表单里，不用切栏。
  await app.waitFor("label:更换封面…");
  await app.waitFor("label:删除封面");
  await app.waitFor("text:保存到");
  const lyrics = app.value("label:歌词");
  // 歌词应预填 .lrc 内容
  expect(lyrics ?? "").toContain("第一句歌词");
  await app.press("label:取消");
  await app.waitFor("text:编辑元数据", { state: "gone", timeout: 2000 });
}, 60000);


test("窄窗口收起专辑与大小列", async () => {
  const app = await start();
  if (!hasCorpus()) return;
  await gotoFolders(app);
  await app.waitFor("大小", { timeout: 20000 });
  // 展开时「专辑」至少有两处：侧栏导航行与曲目表的列头。
  const expanded = app.count("text:专辑");
  expect(expanded).toBeGreaterThanOrEqual(2);

  // 窗口收窄到 640 pt（低于运行时的最小宽，仅无头测试可达），内容区 408 pt：
  // 大小与专辑列收起——「专辑」只剩侧栏导航一处。
  await app.setViewport(640, 800);
  expect(has(app, "大小")).toBe(false);
  // 专辑列应收起（只剩侧栏导航）
  expect(app.count("text:专辑")).toBeLessThan(expanded);
  expect(has(app, "时长")).toBe(true);
}, 60000);

// 宽窗口里标题列最多占列头一半宽，多出来的宽度给专辑列；收起专辑列后标题列
// 不受这个上限。
test("标题列最多占一半宽", async () => {
  const app = await start({ width: 1600, height: 800 });
  if (!hasCorpus()) return;
  await gotoFolders(app);
  await app.waitFor("id:track-head-album", { timeout: 20000 });
  let head = bounds(app, "id:track-head");
  let title = bounds(app, "id:track-head-title");
  const album = bounds(app, "id:track-head-album");
  // 列头左右各 12pt 内边距：标题最多占内容宽的一半。
  const content = head.width - 24;
  expect(title.width).toBeLessThanOrEqual(content * 0.5 + 0.5);
  // 专辑列应吃掉多余宽度
  expect(album.width).toBeGreaterThan(220);

  // 收窄到专辑列收起：标题列不再封顶。
  await app.setViewport(700, 800);
  await app.waitFor("id:track-head-album", { state: "gone", timeout: 5000 });
  head = bounds(app, "id:track-head");
  title = bounds(app, "id:track-head-title");
  // 专辑列收起后标题列应占满余宽
  expect(title.width).toBeGreaterThan((head.width - 24) * 0.5);
}, 60000);

// 序号列（`#`）：音乐库与艺术家详情显示列表位置，专辑详情显示标签曲目号；
// 文件夹页的曲目表没有这一列。专辑详情与其它列表一样有大小列。
test("序号列显示列表位置或曲目号", async () => {
  const app = await start();
  if (!hasCorpus()) return;
  await gotoFolders(app);
  // 等扫描完（根目录出现即曲库就绪）。
  const root = rootName();
  await app.waitFor(`label:展开 ${root}`, { timeout: 20000 });
  // 文件夹页：没有 `#` 列头。
  expect(has(app, "#")).toBe(false);
  // 艺术家详情：有 `#` 列头（行内是列表位置，同音乐库）。
  await app.press("label:艺术家");
  // 艺术家名同时是行内 / 播放条的链接钮，限定在艺术家网格里点卡片。
  await app.waitFor("id:artist-grid >> role:button[测试艺术家 A]");
  await app.press("id:artist-grid >> role:button[测试艺术家 A]");
  await app.waitFor("label:返回");
  expect(has(app, "#")).toBe(true);
  await app.press("label:返回");
  // 专辑详情：有 `#` 列头（sine.flac 若正是共享播放器的当前曲目，格子里是
  // 播放图标而不是「1」，不断言数字本身）。
  await app.press("label:专辑");
  await app.waitFor("role:button[测试专辑]");
  await app.press("role:button[测试专辑]");
  await app.waitFor("#");
  expect(has(app, "大小")).toBe(true);
  await app.press("label:返回");
}, 60000);

test("全屏播放打开与收起", async () => {
  const app = await start();
  await app.press("label:全屏播放");
  await app.waitFor("label:收起");
  const t = app.texts();
  expect(t).toContain("Zeo Player");
  // 没在播放时才没有歌词区；播放器是共享的，别的用例可能已装上曲目。
  if (has(app, "未在播放")) {
    expect(t.some((s) => s === "暂无歌词" || s === "正在载入歌词…")).toBe(false);
  }
  await app.press("label:收起");
  await app.waitFor("label:收起", { state: "gone", timeout: 2000 });
});

// 歌词手动滚动后：鼠标还在歌词区内不恢复跟随；移出 3 秒后滚回高亮行。
test("鼠标移出歌词区后恢复跟随", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    await gotoFolders(app);
    await app.press("zeo-player-test-music");
    await app.waitFor("text:测试歌曲");
    await doublePress(app, "role:button[测试歌曲]");
    await app.press("label:全屏播放");
    await app.waitFor("text:第一句歌词");
    // 停在「第一句歌词」（1s；0.5s 的提前显示也不会到 5s 的下一行），
    // 让高亮行在测试期间保持不变。
    TestKit.pause();
    TestKit.seek(1.2);
    await app.wait(800);

    const lineY = () => {
      const l = app.layout("text:第一句歌词");
      if (!l) throw new Error(`第一句歌词应在歌词区: ${texts(app)}`);
      return l.y;
    };
    const anchoredY = lineY();
    await app.hover("text:第一句歌词");
    await app.scroll("text:第一句歌词", 220);
    const scrolledY = lineY();
    // 手动滚动应离开高亮行
    expect(scrolledY).toBeLessThan(anchoredY - 100);

    // 鼠标还在歌词区：超过 3 秒也不自动回去。
    await app.wait(3200);
    const hoveredY = lineY();
    // 鼠标未移出时不应恢复跟随
    expect(hoveredY).toBeLessThan(anchoredY - 100);

    // 移出歌词区后 3 秒计时，滚动动画约 0.3 秒。
    await app.hover("label:收起");
    await app.wait(3100);
    // 歌词滚回高亮行
    await app.waitUntil(
      () => {
        const l = app.layout("text:第一句歌词");
        return !!l && Math.abs(l.y - anchoredY) < 30;
      },
      { timeout: 2000 },
    );
    TestKit.pause();
  }), 60000);

// 侧栏搜索按钮：点击直接打开 command palette，支持搜索曲目与页面导航。
test("侧栏搜索打开命令面板", async () => {
  const app = await start();
  await app.press("label:搜索");
  await app.waitFor("label:命令面板");
  const t = app.texts();
  expect(t.some((s) => s === "页面" || s === "首页")).toBe(true);
  // 搜索曲目
  await app.type("label:命令面板", "short");
  await app.wait(50);
  expect(app.texts()).toContain("short");

  // 选择曲目播放并关闭面板
  await app.press("short.flac");
  await app.waitFor("label:命令面板", { state: "gone", timeout: 2000 });

  // 再次点击打开，搜索并导航至元数据页面
  await app.press("label:搜索");
  await app.waitFor("label:命令面板");
  await app.type("label:命令面板", "元数据");
  await app.wait(50);
  await app.press("role:option[元数据]");
  await app.waitFor("label:命令面板", { state: "gone", timeout: 2000 });
  await app.waitFor("label:列显示设置");
});

test("侧栏不显示曲目总数", async () => {
  const app = await start();
  // 侧栏底部不再有 "首曲目" 文本
  const t = app.texts();
  // 侧栏底部不应再出现曲目总数统计
  expect(t.some((s) => s.includes("首曲目"))).toBe(false);

  // 能看到「曲库」小标题
  expect(has(app, "曲库")).toBe(true);

  // 搜索按钮可以点击
  await app.press("label:搜索");
  await app.waitFor("label:命令面板");
});

test("播放条打开播放队列", async () => {
  const app = await start();
  await app.press("label:播放队列");
  await app.waitFor("label:关闭播放队列");
  const t = app.texts();
  expect(t.some((s) => s === "没有曲目" || s.startsWith("第 "))).toBe(true);
  await app.press("label:关闭播放队列");
});

// 歌单：新建手动歌单、右键把曲目加进去、从歌单移除；新建智能歌单并看实时
// 匹配数；删除前确认。（歌单文件在共享的数据目录里，folders 用例也写它——
// 持锁与它会合，避免整表保存互相覆盖。）
test("手动歌单与智能歌单", () =>
  withPlayLock(async () => {
    const app = await start();
    const corpus = hasCorpus();
    expect(has(app, "歌单")).toBe(true);

    if (!(await appears(app, "label:添加歌单", 50))) {
      await app.press("label:切换视图");
      await app.waitFor("role:option[歌单]");
      await app.press("role:option[歌单]");
    }
    // 新建手动歌单：打开页面，空状态。
    await app.press("label:添加歌单");
    await app.press("role:menuitem[新建歌单]");
    await app.waitFor("label:歌单名称");
    await app.clear("label:歌单名称");
    await app.type("label:歌单名称", "测试歌单");
    await app.press("label:创建");
    await app.waitFor("label:歌单名称", { state: "gone", timeout: 2000 });
    await app.waitFor("歌单是空的");
    expect(has(app, "测试歌单")).toBe(true);

    if (corpus) {
      // 文件夹页右键第一首 → 添加到歌单 → 测试歌单。
      await gotoFolders(app);
      await app.waitFor("大小", { timeout: 20000 });
      await app.press(`text:${rootName()}`);
      await app.waitFor("label:测试歌曲", { timeout: 5000 });
      await app.rightClick("label:测试歌曲");
      await app.press("label:添加到歌单");
      await app.press("role:menuitem[测试歌单]");
      await app.press("label:切换视图");
      await app.press("role:option[歌单]");
      await app.press("role:link[测试歌单]");
      await app.waitFor("label:测试歌曲");
      expect(has(app, "歌单是空的")).toBe(false);
      // 从歌单移除。
      await app.rightClick("label:测试歌曲");
      await app.press("role:menuitem[从歌单中移除]");
      await app.waitFor("歌单是空的");
    }

    // 新建智能歌单：条件为空时匹配整个曲库，填了不可能的值后为 0。
    await app.press("label:添加歌单");
    await app.press("role:menuitem[新建智能歌单]");
    await app.waitFor("编辑智能歌单").catch(() => app.waitFor("新建智能歌单"));
    await app.waitFor("text:/^匹配 \\d+ 首$/");
    if (corpus) {
      // 字段换「标签」后值变成选择器：列出曲库的标签，选 Indie 命中 1 首。
      await app.press("label:字段");
      await app.press("role:option[标签]");
      await app.press("label:值");
      await app.press("role:option[Indie]");
      await app.waitFor("匹配 1 首");
      await app.press("label:字段");
      await app.press("role:option[艺术家]");
      await app.clear("label:值");
    }
    await app.type("label:值", "不存在的艺术家-zz");
    await app.waitFor("匹配 0 首");
    await app.press("label:创建");
    await app.waitFor("没有符合条件的曲目");
    expect(has(app, "智能歌单")).toBe(true);

    // 删除：确认后回到文件夹页，侧栏里没有了。
    app.onDialog(() => "删除");
    await app.press("label:删除歌单");
    await app.waitFor("没有符合条件的曲目", { state: "gone", timeout: 2000 });
    expect(has(app, "智能歌单")).toBe(false);
    expect(has(app, "测试歌单")).toBe(true);
  }), 60000);

// 音乐库：列表位置 `#` 列 + 大小列；序号格常是可按的播放钮（悬停显播放 /
// 暂停图标，单击直接播、不占行的双击窗口）；专辑名链接进专辑详情；正在播放
// 的曲目滚出视野时右下角浮出「定位到当前播放」，点它滚回当前行（语料里
// 「测试歌曲」按艺术家排序排最后，窗口收矮后顶部视野里没有它，走的是真路径）。
test("音乐库行播放、专辑链接与定位", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    await app.press("音乐库");
    await app.waitFor("label:测试歌曲", { timeout: 20000 });
    // 列头：列表位置的 `#` 与「大小」。
    expect(has(app, "#")).toBe(true);
    expect(has(app, "大小")).toBe(true);

    // 序号格：悬停行后按「播放…」直接开播。
    await app.hover("label:测试歌曲");
    await app.press("label:播放「测试歌曲」");
    // 测试歌曲开播
    await app.waitUntil(() => TestKit.isPlaying() && TestKit.currentTitle() === "测试歌曲", {
      timeout: 10000,
    });
    // 开播后同一格标签换成「暂停…」（当前曲目行）。随后暂停住共享播放器：
    // 语料单曲只有几秒，一路播下去当前曲目会顺到别首，定位钮断言就花了。
    await app.waitFor("label:暂停「测试歌曲」");
    TestKit.pause();

    // 专辑名链接进专辑详情（「播放全部」是音乐库页头特有）。
    await app.press("role:button[测试专辑]");
    await app.waitFor("label:返回");
    expect(has(app, "测试专辑")).toBe(true);
    expect(has(app, "播放全部")).toBe(false);
    await app.press("label:返回");
    await app.press("音乐库");
    await app.waitFor("label:测试歌曲");

    // 当前行在视野内：定位钮不显示。
    await app.waitFor("label:定位到当前播放", { state: "gone", timeout: 2000 });
    // 「测试歌曲」排序在最后：窗口收矮后它在视野区间之外（虚拟列表的预载行
    // 可能还挂着，断言走 viewable 区间判定的按钮本身，不造假）。
    await app.setViewport(1200, 300);
    if (await appears(app, "label:定位到当前播放", 2000)) {
      // 行滚出视野 → 浮钮出现；点它把当前行滚回视口中央（暂停后该格标签
      // 是「播放…」）。
      await app.press("label:定位到当前播放");
      await app.waitFor("label:定位到当前播放", { state: "gone", timeout: 2000 });
      await app.waitFor("label:播放「测试歌曲」");
    } else {
      // 语料太短、行仍在视野内：按钮应该一直不显示（不造假离屏）。
      await app.waitFor("label:定位到当前播放", { state: "gone", timeout: 2000 });
    }
    TestKit.pause();
  }), 60000);

// 列头排序：点「时长」升序（最长的「测试歌曲」排到 mono 之后），再点降序
// （排到前面），第三次恢复原顺序；箭头只在当前排序列显示。
test("音乐库按列头排序", async () => {
  const app = await start();
  if (!hasCorpus()) return;
  await app.press("音乐库");
  await app.waitFor("label:测试歌曲", { timeout: 20000 });
  await app.waitFor("label:mono");
  const song = "role:button[测试歌曲]";
  const mono = "role:button[mono]";
  const original = y(app, song) < y(app, mono);

  await app.press("label:按时长排序");
  // 按时长升序
  await app.waitUntil(() => y(app, song) > y(app, mono), { timeout: 2000 });
  await app.press("label:按时长排序");
  // 按时长降序
  await app.waitUntil(() => y(app, song) < y(app, mono), { timeout: 2000 });
  await app.press("label:按时长排序");
  // 恢复原顺序
  await app.waitUntil(() => (y(app, song) < y(app, mono)) === original, { timeout: 2000 });

  // 换一列：按标题排序时「mono」（拉丁字母）排在「测试歌曲」前。
  await app.press("label:按标题排序");
  // 按标题升序
  await app.waitUntil(() => y(app, mono) < y(app, song), { timeout: 2000 });
}, 60000);

// 右键「标签」子菜单：列出曲库已有标签，选中曲目已有的带勾（可勾选项）；
// 「新建标签…」打开命名弹窗（只开不写，不动共享语料）。
test("右键标签子菜单列出标签并可新建", async () => {
  const app = await start();
  if (!hasCorpus()) return;
  await gotoFolders(app);
  await app.waitFor("label:测试歌曲", { timeout: 20000 });
  await app.rightClick("label:测试歌曲");
  await app.press("role:menuitem[标签]");
  await app.waitFor("role:menuitem[新建标签…]");
  for (const tag of ["Rock", "Indie", "Dream Pop"]) {
    await app.waitFor(`role:menuitemcheckbox[${tag}]`);
  }
  await app.press("role:menuitem[新建标签…]");
  await app.waitFor("text:新建标签");
  expect(app.enabled("label:添加")).toBe(false);
  await app.type("label:标签名称", "新标签");
  expect(app.enabled("label:添加")).toBe(true);
  await app.press("label:取消");
  await app.waitFor("text:新建标签", { state: "gone", timeout: 2000 });
}, 60000);
