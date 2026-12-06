// 首页与曲目行（原 tests/ui/home.rs）。
import { expect, test } from "nsh/test";
import { TestKit } from "zeo-native";
import {
  doublePress,
  gotoFolders,
  has,
  hasCorpus,
  selected,
  start,
  texts,
  withPlayLock,
} from "./support";

// 曲目行：双击才播放（单击不动）；喜欢列；右键菜单的删除项与「删除文件…」
// 确认弹窗。
test("曲目行：双击播放、喜欢与右键菜单", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    await gotoFolders(app);
    await app.press("zeo-player-test-music");
    await app.waitFor("text:测试歌曲");
    const row = "role:button[测试歌曲]";
    // 单击选中行但不播放，双击才播放。
    const wasPlaying = TestKit.isPlaying();
    await app.press(row);
    expect(selected(app, row)).toBe(true);
    expect(TestKit.isPlaying()).toBe(wasPlaying);
    await doublePress(app, row);
    TestKit.pause();

    // 喜欢列：行内爱心按钮，点了变「取消喜欢」。
    await app.press("role:button[测试歌曲] >> role:button[喜欢]");
    await app.waitFor("role:button[测试歌曲] >> role:button[取消喜欢]");

    // 右键菜单：删除两项都在；「删除文件…」只开确认弹窗（取消，不真删）。
    await app.rightClick(row);
    await app.waitFor("role:menuitem[从曲库中删除]");
    for (const item of ["播放", "添加到歌单", "删除文件…"]) {
      await app.waitFor(`role:menuitem[${item}]`);
    }
    await app.press("role:menuitem[删除文件…]");
    await app.waitFor("移到回收站");
    await app.press("取消");
    await app.waitFor("移到回收站", { state: "gone", timeout: 2000 });

    // 还原：取消喜欢，别让喜欢状态漏给别的用例。
    await app.press("role:button[测试歌曲] >> role:button[取消喜欢]");

    // 艺术家链接：行内艺术家名单独可点，进艺术家详情而不触发行选中/播放。
    await app.press("role:button[测试歌曲] >> role:button[测试艺术家 A]");
    await app.waitFor("label:返回");
    expect(selected(app, "role:link[艺术家]")).toBe(true);
  }));

// 首页是默认页：侧栏「首页」选中；有语料时随机推荐与曲库 / 播放统计标签都
// 在。没语料时是曲库为空的空状态。
test("首页是默认页并显示统计", async () => {
  const app = await start();
  expect(selected(app, "role:link[首页]")).toBe(true);
  if (!hasCorpus()) {
    expect(has(app, "还没有音乐文件夹")).toBe(true);
    return;
  }
  // 曲库扫描完才出内容（扫描期间首页是空状态）。
  await app.waitFor("label:立即播放", { timeout: 20000 });
  // 「随机翻到了「X」」的曲名是动态的，按前缀查。
  expect(app.texts().some((t) => t.startsWith("随机翻到了「"))).toBe(true);
  // 头部：五档时段问候之一 + 三个本周指标。
  const greetings = ["早上好", "中午好", "下午好", "晚上好", "夜深了"];
  expect(greetings.some((g) => has(app, g))).toBe(true);
  for (const label of ["本周时长", "新增收藏", "连续收听"]) {
    expect(app.texts()).toContain(label);
  }
  // 「新添加」等 added 表对账完（异步 + 2 秒轮询重读）才出现。
  await app.waitFor("新添加");
  // 换一批重抽：卡还在、按钮还在。
  await app.press("label:换一批");
  expect(app.texts().some((t) => t.startsWith("随机翻到了「"))).toBe(true);
}, 60000);

// 播放统计：听过阈值那一刻就计一次。把阈值改成「实际播 1 秒即计」后播 sine，
// 回首页应出现「最常播放」一节；测完把阈值恢复成默认 60% / 30 秒。
test("首页记一次播放", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    // 设置 → 播放 → 播放统计：百分比改 0、秒数改 1（任一满足即计）。
    await app.press("设置");
    await app.press("id:settings-nav >> role:button[播放]");
    await app.waitFor("label:最少播放时长");
    await app.clear("label:最少播放时长");
    await app.type("label:最少播放时长", "1\n");
    await app.clear("label:最少播放百分比");
    await app.type("label:最少播放百分比", "0\n");
    await app.press("label:关闭设置");

    // 播三秒：阈值一过引擎即记播放（播放记录代次 +1）。
    const before = TestKit.playsGeneration();
    await gotoFolders(app);
    await app.press("zeo-player-test-music");
    await app.waitFor("text:测试歌曲");
    await doublePress(app, "role:button[测试歌曲]");
    await app.waitUntil(() => TestKit.playsGeneration() > before, { timeout: 10000 });
    TestKit.pause();

    // 回首页：统计重读后「最近播放」卡在，「热门艺术家」同时在。
    await app.press("role:link[首页]");
    await app.waitFor("最近播放");
    expect(app.texts()).toContain("热门艺术家");
    expect(app.texts()).toContain("测试歌曲");

    // 「热门艺术家」深链：点艺术家卡直接落进「艺术家」详情。首页长页面下滚
    // 一段，避开底部浮动播放条。
    await app.scroll("text:热门艺术家", 480).catch(() => {});
    await app.press("id:home-artists-grid >> role:button[测试艺术家 A]");
    await app.waitFor("label:返回");
    await app.press("label:返回");

    // 还原阈值（60% / 30 秒），别漏给别的用例。
    await app.press("设置");
    await app.press("id:settings-nav >> role:button[播放]");
    await app.waitFor("label:最少播放百分比");
    await app.clear("label:最少播放百分比");
    await app.type("label:最少播放百分比", "60\n");
    await app.clear("label:最少播放时长");
    await app.type("label:最少播放时长", "30\n");
    await app.press("label:关闭设置");
  }), 60000);

// 「最近播放」「热门艺术家」是响应式网格：没有翻页钮，网格不撑出窗口，卡宽
// 随窗口宽度换列数而变。
test("首页网格随窗口宽度变化", async () => {
  const app = await start({ width: 760, height: 600 });
  if (!hasCorpus()) return;
  await app.waitFor("label:立即播放", { timeout: 20000 });
  await app.waitFor("最近播放");
  expect(app.count("label:往后翻")).toBe(0);
  // (网格右缘, 第一张封面边长)。
  const measure = () => {
    const grid = app.layout("id:home-recent-grid");
    const cover = app.layout("id:home-recent-grid >> id:cover >> nth=0");
    if (!grid || !cover) throw new Error(`网格 / 封面不在页面里: ${texts(app)}`);
    return [grid.x + grid.width, cover.width] as const;
  };
  const [right, narrow] = measure();
  expect(right <= 760).toBe(true);
  await app.setViewport(1600, 900);
  await app.waitUntil(() => {
    const cover = app.layout("id:home-recent-grid >> id:cover >> nth=0");
    return !!cover && Math.abs(cover.width - narrow) > 4;
  });
  const [wide] = measure();
  expect(wide <= 1600).toBe(true);
}, 60000);
