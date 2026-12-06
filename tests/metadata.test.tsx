// 元数据页与文件夹树（原 tests/ui/metadata.rs）。
import { expect, test } from "nsh/test";
import { TestKit } from "zeo-native";
import { corpusPath, gotoFolders, hasCorpus, rootName, start, texts } from "./support";

/** 语料里批量重命名 / 顶栏改名的分隔符报错。 */
const SEPARATOR_ERROR = "仅支持重命名文件名，不能包含目录分隔符（/ 或 \\）";
/** 标签历史弹窗的说明文字。 */
const HISTORY_HINT =
  "保留最近 30 次写回的旧值（含封面）。展开批次可查看字段旧值并多选曲目按子集还原，还原同样记入历史。";

// 即使子文件夹当前正处于选中状态，点击父文件夹的收起按钮也必须能够成功收起
// （子项在树中隐藏）。
test("子文件夹选中时父文件夹仍能收起", async () => {
  const app = await start({ width: 1200, height: 800 });
  if (!hasCorpus()) return;
  await gotoFolders(app);
  const root = rootName();
  await app.waitFor(`label:展开 ${root}`, { timeout: 20000 });
  await app.press(`label:展开 ${root}`);
  await app.waitFor("text:sub");
  // 选中子文件夹 sub，主视图展示 sub 里的曲目。
  await app.press("sub");
  await app.waitFor("text:mono");

  const collapseBtn = `label:收起 ${root}`;
  const expandBtn = `label:展开 ${root}`;

  // 点击父目录的收起按钮。
  await app.press(collapseBtn);
  // 收起后：树中的 sub 行消失，按钮变成「展开 ...」。
  await app.waitFor(expandBtn);
  await app.waitFor("role:link[sub]", { state: "gone", timeout: 2000 });

  // 再次点击展开按钮：sub 重新在树中出现。
  await app.press(expandBtn);
  await app.waitFor(collapseBtn);
  await app.waitFor("role:link[sub]");
}, 60000);

// 「元数据」页：侧栏进入见到曲目表；表头「全选」复选框勾出批量修改面板，
// 再按一次取消选择、面板消失。
test("元数据全选切换批量面板", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("label:全选");
  await app.waitFor("text:测试歌曲");
  await app.press("label:全选");
  await app.waitFor("text:批量修改");
  await app.press("label:全选");
  await app.waitFor("text:批量修改", { state: "gone", timeout: 5000 });
});

// 行体按一次：选中且只选中一次——选择列出主色「✓」字形，右侧出单选编辑面板，
// 「标题」输入框预填曲目现有标题。
test("元数据行按压打开单选面板", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("text:sine.flac");
  await app.press("text:sine.flac");
  await app.waitFor("label:标题");
  expect(app.value("label:标题")).toBe("测试歌曲");
});

// 工具栏「批量重命名」：未选中时禁用，全选后可点，点开模板弹窗（预设 + 占位符
// 速查）；模板含目录分隔符时弹窗里标红报错、「重命名 N 首」禁用；预设一点即
// 生效。工具栏「乱码修复」同样按选中数启用。
test("批量重命名拒绝目录分隔符", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("label:全选");
  await app.waitFor("text:测试歌曲");
  // 没选中：两颗批量工具钮都禁用。
  expect(app.enabled("label:批量重命名")).toBe(false);
  expect(app.enabled("label:乱码修复")).toBe(false);
  await app.press("label:全选");
  await app.press("label:批量重命名");
  await app.waitFor("label:模板");
  await app.waitFor("text:{filename}");
  await app.type("label:模板", "a/b");
  await app.waitFor(`text:${SEPARATOR_ERROR}`);
  expect(app.enabled("label:执行重命名")).toBe(false);
  // 点预设：整个替换，报错消失、应用钮恢复可按（计数在后台算完才可按）。
  await app.press("text:{artist} - {title}");
  await app.waitFor(`text:${SEPARATOR_ERROR}`, { state: "gone", timeout: 5000 });
  await app.waitUntil(() => app.enabled("label:执行重命名"), { timeout: 5000 });
  expect(app.value("label:模板")).toBe("{artist} - {title}");
});

// 筛选框也匹配标签（流派），不分大小写。
test("元数据筛选匹配标签", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("label:筛选");
  // 语料里只有 sine.flac 带「Dream Pop」标签（不分大小写）。
  await app.type("label:筛选", "dream pop");
  await app.waitFor("text:sine.flac");
  await app.waitFor("text:sine.wav", { state: "gone", timeout: 2000 });
});

// 曲库索引刷新（`s.tracks` 变更）不重建整页：筛选框的输入与单选面板都留住。
// 用「重新扫描」触发——只重读标签，不写语料。
test("元数据页经曲库刷新仍保留状态", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("label:筛选");
  await app.type("label:筛选", "sine");
  await app.waitFor("text:sine.flac");
  await app.press("text:sine.flac");
  await app.waitFor("label:标题");
  // 触发一次只读的曲库刷新（s.tracks 换 Arc）：设置 → 曲库 →「扫描更新」。
  await app.press("设置");
  await app.press("id:settings-nav >> role:button[曲库]");
  await app.waitFor("扫描更新");
  await app.press("label:扫描更新");
  await app.press("label:关闭设置");
  await app.wait(1200);
  if (app.value("label:筛选") !== "sine") {
    throw new Error(`筛选框被重建丢了输入: ${texts(app)}`);
  }
  if (app.value("label:标题") !== "测试歌曲") {
    throw new Error(`单选面板丢了: ${texts(app)}`);
  }
});

// 筛选后行按压仍选对路径：筛出 `sine.w`（只中 sine.wav），按它，单选面板顶栏
// 标题应是 sine.wav、「文件夹」行指向语料目录；顶栏铅笔进改名模式，主干输入
// 预填 stem。
test("筛选后行按压绑定正确路径", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("label:筛选");
  await app.type("label:筛选", "sine.w");
  await app.waitFor("text:sine.wav");
  await app.press("text:sine.wav");
  await app.waitFor("label:标题");
  // 顶栏标题 = 文件名（sine.wav），「文件夹」行 = 语料根目录。
  const dir = corpusPath();
  await app.waitUntil(
    () =>
      app.texts().some((t) => t.endsWith("sine.wav")) &&
      app.texts().some((t) => t.endsWith(dir)),
    { timeout: 5000 },
  );
  if (app.texts().some((t) => t.endsWith("sine.flac"))) {
    throw new Error(`选中了别的文件: ${texts(app)}`);
  }
  // 铅笔进改名模式：主干输入预填 stem（扩展名独立显示），✕ 取消。
  await app.press("label:重命名");
  expect(app.value("label:文件名")).toBe("sine");
  await app.press("label:取消重命名");
  await app.waitFor("label:文件名", { state: "gone", timeout: 5000 });
});

// 顶栏改名模式：分隔符触发 `plan_name` 硬规则报错（状态行即时显示），✓ 随之
// 禁用；✕ 退出改名态。
test("顶栏改名模式校验分隔符", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("text:sine.flac");
  await app.press("text:sine.flac");
  await app.waitFor("label:标题");
  await app.press("label:重命名");
  await app.waitFor("label:文件名");
  await app.type("label:文件名", "a/b");
  // 报错落在 ✓ 前的红色提示图标上（原因在悬停提示里），不出状态行文字。
  await app.waitFor("label:重命名失败");
  expect(app.shows(`text:${SEPARATOR_ERROR}`)).toBe(false);
  expect(app.enabled("label:完成重命名")).toBe(false);
  await app.press("label:取消重命名");
  await app.waitFor("label:文件名", { state: "gone", timeout: 5000 });
});

// 单选面板顶栏的 ✕：清空选中集（与范围锚点），面板连同「标题」输入一起消失。
test("单选面板关闭清空选中", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("text:sine.flac");
  await app.press("text:sine.flac");
  await app.waitFor("label:标题");
  await app.press("label:关闭");
  await app.waitFor("label:标题", { state: "gone", timeout: 5000 });
});

test("再按同一行取消选中", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("text:sine.flac");
  // 行体按压（标题列）：选中 sine.flac，面板打开。
  await app.press("text:测试歌曲");
  await app.waitFor("label:标题");
  // 同一行再按一次：取消选中，面板收起。
  await app.press("text:测试歌曲");
  await app.waitFor("label:标题", { state: "gone", timeout: 5000 });
});

test("列显示设置弹层", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("label:列显示设置");
  expect(app.texts()).toContain("显示列 (15/24)");

  // 打开列设置下拉菜单。
  await app.press("label:列显示设置");
  await app.waitFor("text:选择显示列");
  await app.waitFor("text:基本信息");
  await app.waitFor("text:人员与版权");
  await app.waitFor("text:封面与歌词");
  await app.waitFor("text:ReplayGain");

  // 勾选未选中的「作曲」。
  await app.press("text:作曲");
  await app.waitFor("text:显示列 (16/24)");
  // 隐藏靠前的「艺术家」：其后的表头都要左移换成新列，不留旧标题
  // （上游自定义表头不随列集重跑，曾出现标题错位、重复）。
  await app.waitFor("id:resize:artist");
  await app.press("role:checkbox[艺术家]");
  await app.waitFor("text:显示列 (15/24)");
  await app.waitFor("id:resize:artist", { state: "gone", timeout: 2000 });
  await app.waitFor("id:resize:album");

  // 点击「默认」还原为 15 列。
  await app.press("text:默认");
  await app.waitFor("text:显示列 (15/24)");

  // 验证遮罩层存在并点击遮罩层可关闭弹窗。
  await app.waitFor("id:column_selector_overlay");
  await app.press("id:column_selector_overlay");
  await app.waitFor("text:选择显示列", { state: "gone", timeout: 1000 });
});

// 工具栏「显示列」旁的历史钮：未选中时即可点开查看全部历史，「完成」关闭。
test("标签历史按钮打开弹窗", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("label:标签历史");
  await app.press("label:标签历史");
  await app.waitFor(`text:${HISTORY_HINT}`);
  await app.press("完成");
  await app.waitFor(`text:${HISTORY_HINT}`, { state: "gone", timeout: 5000 });
});

test("拖动表头调整列宽", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("id:resize:title");
  await app.drag("id:resize:title", { x: 50, y: 0 });
});

// 窄窗口元数据视图：在 720pt 最小窗口下，工具栏按钮与输入框自适应不截断，选中
// 曲目后右侧面板自适应收窄（280pt），左侧表格仍然维持可用宽度。
test("窄窗口元数据布局", async () => {
  const app = await start({ width: 720, height: 720 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("label:筛选");
  await app.waitFor("label:全选");
  await app.waitFor("text:sine.flac");
  // 选中一行。
  await app.press("text:sine.flac");
  await app.waitFor("label:标题");
  // 验证工具栏上的操作按钮依然存在且可点击（无截断丢失）。
  await app.waitFor("label:取消选择");
  // 点击取消选择。
  await app.press("label:取消选择");
  await app.waitFor("label:标题", { state: "gone", timeout: 2000 });
});

// 点窗口的关闭按钮：平台把按压报给 `<Window>` 的 `onClosePress`
// （`closeOnPress={false}` 下不直接关），走 `close_requested`——「每次询问」下
// 弹出警报式选择而窗口不动：没有「取消」，Esc 也关不掉，必须选一个。「记住
// 选择」勾着才把选择写进配置（下次关闭不再询问），不勾只做这一次。
test("关闭窗口询问是警报且只在勾选时记住", async () => {
  try {
    // 勾着（默认）：选「最小化到托盘」后记住，界面卸载而窗口对象与引擎都在。
    TestKit.setCloseAction("ask");
    const app = await start({ width: 1440, height: 900 });
    await app.window("main").pressClose();
    await app.waitFor("关闭窗口");
    // 询问时窗口内容原样留着。
    expect(app.shows("首页")).toBe(true);
    // 警报没有「取消」：Esc 关不掉它。
    await app.keyboard.press("escape");
    await app.waitFor("关闭窗口");
    await app.press("最小化到托盘");
    await app.waitFor("首页", { state: "gone", timeout: 5000 });
    // 勾着：记住这次的选择。
    expect(TestKit.closeAction()).toBe("tray");
    // 托盘关闭要留着窗口。
    expect(app.window("main").state()).not.toBeNull();

    // 不勾「记住选择」：只做这一次，配置仍是「每次询问」。
    TestKit.setCloseAction("ask");
    const app2 = await start({ width: 1440, height: 900 });
    await app2.window("main").pressClose();
    await app2.waitFor("关闭窗口");
    await app2.press("text:记住选择");
    await app2.press("最小化到托盘");
    await app2.waitFor("首页", { state: "gone", timeout: 5000 });
    // 不勾：不写配置。
    expect(TestKit.closeAction()).toBe("ask");
  } finally {
    TestKit.setCloseAction("ask");
  }
}, 60000);

// 点行选中后开乱码修复弹窗，一次 Esc 就关掉：点行让 data_table 拿到键盘（它
// 的 Esc 层先清内置选中、再放键盘，会连吃两下），弹层要靠 `over_focused` 的
// pass_through 绑定（`modal` 的 `on_key_with("escape")`）把键放回 `on_cancel`
// 一次关掉——回归：曾要按三次 Esc。
test("行点击后乱码修复弹窗一次 Esc 关闭", async () => {
  const app = await start({ width: 1400, height: 800 });
  if (!hasCorpus()) return;
  await app.press("元数据");
  await app.waitFor("text:sine.flac");
  // 点行体选中 → 单选面板挂载，data_table 的 Esc 键位层激活。
  await app.press("text:sine.flac");
  await app.wait(200);
  await app.press("label:乱码修复");
  await app.waitFor("role:dialog");
  await app.keyboard.press("escape");
  // 弹窗应被一次 Esc 关闭。
  expect(app.count("role:dialog")).toBe(0);
});
