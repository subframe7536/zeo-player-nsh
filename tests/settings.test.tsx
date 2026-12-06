// 设置弹窗（原 tests/ui/settings.rs）。
//
// 原 Rust 用例轮询数据目录里的 library.json 等后台落盘；TS 测试运行时没有
// `capabilities.fs.read`（读数据目录被拒），落盘的配置经
// `TestKit.readDataFile` 读、内存里的配置经 `TestKit.config()` 读；另以界面上
// 可见的值（输入框当前值、勾选态）补一道检查。
import { expect, test, type App } from "nsh/test";
import { TestKit } from "zeo-native";
import {
  doublePress,
  gotoFolders,
  has,
  hasCorpus,
  start,
  texts,
  withPlayLock,
} from "./support";

/** 弹层触发器按压偶发打不开（抬起触摸落在刚挂上的弹层上算作外部按压又把
 * 它关掉）：按到 `target` 出现为止。 */
async function pressUntil(app: App, trigger: string, target: string): Promise<boolean> {
  for (let i = 0; i < 10; i++) {
    await app.press(trigger);
    const ok = await app
      .waitFor(target, { timeout: 500 })
      .then(() => true)
      .catch(() => false);
    if (ok) return true;
  }
  return false;
}

/** 数据目录里的 library.json（保存在后台线程，调用方轮询）；读不到时为 `{}`。 */
function savedConfig(): any {
  return JSON.parse(TestKit.readDataFile("library.json") ?? "{}");
}

/** 轮询 `cond` 到成立（40 × 50ms，同原用例）。 */
async function poll(app: App, cond: () => boolean): Promise<boolean> {
  for (let i = 0; i < 40; i++) {
    if (cond()) return true;
    await app.wait(50);
  }
  return cond();
}

test("侧栏在曲库各视图间导航", async () => {
  const app = await start();
  for (const label of ["首页", "音乐库", "艺术家", "专辑"]) {
    expect(has(app, label)).toBe(true);
  }
  await app.press("音乐库");
  await app.waitFor("text:音乐库");
  await app.press("艺术家");
  await app.waitFor("text:艺术家");
  await app.press("专辑");
  // 播放条在（共享播放器可能已被别的用例装上曲目，不断言「未在播放」）。
  await app.waitFor("label:播放队列");
  // 设置弹窗：左栏分类 + 右栏选项，默认「外观」。
  await app.press("设置");
  await app.waitFor("id:settings-content >> label:外观");
  for (const label of ["曲库", "播放", "歌词", "封面", "窗口", "其他", "通用", "元数据"]) {
    if (!has(app, label)) throw new Error(`${label}: ${texts(app)}`);
  }
  for (const [pane, section] of [
    ["曲库", "音乐文件夹"],
    ["其他", "分号"],
    ["播放", "淡入淡出"],
    ["窗口", "关闭窗口时"],
    ["歌词", "歌词对齐"],
    ["封面", "本地图片优先"],
  ]) {
    await app.press(`id:settings-nav >> role:button[${pane}]`);
    await app.waitFor(section);
  }
  await app.press("id:settings-nav >> role:button[其他]");
  await app.waitFor("艺术家分隔符");
  await app.waitFor("标签分隔符");
  // 其他页不应包含预览部分。
  expect(app.texts().some((t) => t.startsWith("预览 ·"))).toBe(false);
  await app.press("id:settings-nav >> role:button[曲库]");
  await app.waitFor("音乐文件夹");
  for (const label of ["添加文件夹…", "重建曲库", "监视文件夹变化"]) {
    if (!has(app, label)) throw new Error(`${label}: ${texts(app)}`);
  }
  await app.press("label:关闭设置");
  await app.waitFor("音乐文件夹", { state: "gone", timeout: 2000 });
});

// 设置弹窗的搜索框：命中节的标题 / 关键词时左栏给结果行，右栏只显示命中的
// 节；分类名命中时整节都算命中。
test("设置搜索过滤各节", async () => {
  const app = await start();
  await app.press("设置");
  await app.waitFor("id:settings-content >> label:外观");
  await app.type("label:搜索设置", "字体");
  // 只有「字体」一节命中：左栏一行结果，右栏是它的内容（「外观」节被滤掉）。
  await app.waitFor("id:settings-nav >> role:button[字体]");
  // 字体 combobox 的输入框显示当前值（不是文本节点，看 input 的文本）。
  expect(app.value("id:settings-content >> label:字体")).toBe("系统字体");
  expect(has(app, "或为界面固定一种")).toBe(false);
  // 空曲库时主窗口空状态里也有「添加文件夹…」（没语料的平台），只看设置
  // 内容区里它被滤掉。
  await app.waitFor("id:settings-content >> text:添加文件夹…", { state: "gone", timeout: 2000 });
  // 没有命中：右栏空状态。
  await app.type("label:搜索设置", "zzz");
  await app.waitFor("没有匹配的设置");
  // 清空：分类列表与各节都回来。
  await app.press("id:settings-nav >> label:清除搜索");
  await app.waitFor("id:settings-content >> label:外观");
  expect(has(app, "播放")).toBe(true);
});

// 设置弹窗 →「播放」分类 →「淡入淡出」数字输入：正常值、超上限钳到 5000、
// 非法输入不改值。
test("淡入淡出时长输入保存钳制后的值", async () => {
  const app = await start();
  await app.press("设置");
  await app.press("id:settings-nav >> role:button[播放]");
  await app.waitFor("label:淡入淡出时长");
  const field = "label:淡入淡出时长";
  const savedFadeMs = () => savedConfig().fade_ms;
  const saved = (ms: number) => app.waitUntil(() => savedFadeMs() === ms, { timeout: 2000 });
  // 另看输入框的值。
  const shows = (v: string) => poll(app, () => app.value(field) === v);
  await app.clear(field);
  await app.type(field, "750\n");
  // fade_ms 应为 750。
  await saved(750);
  expect(await shows("750")).toBe(true);
  await app.clear(field);
  await app.type(field, "99999\n");
  // fade_ms 应钳到 5000。
  await saved(5000);
  expect(await shows("5000")).toBe(true);
  await app.clear(field);
  await app.type(field, "abc\n");
  await app.wait(200);
  // 非法输入不应改值。
  expect(savedFadeMs()).toBe(5000);
  expect(await shows("5000")).toBe(true);
  // 共享全局配置，用例结束前恢复默认 200。
  await app.clear(field);
  await app.type(field, "200\n");
  await saved(200);
  expect(await shows("200")).toBe(true);
});

// 设置弹窗 →「播放」分类 →「均衡器」：开开关、选「低音增强」预设，频段值
// 立即显示并落盘；结束时关掉开关恢复默认。均衡器配置属于进程全局单例：进入
// 与退出（含失败）时恢复默认关闭（原 EqResetGuard）。
test("均衡器预设生效并保存", () =>
  withPlayLock(async () => {
    TestKit.resetEq();
    try {
      const app = await start();
      await app.press("设置");
      await app.press("id:settings-nav >> role:button[播放]");
      await app.waitFor("role:switch[均衡器]");
      await app.press("role:switch[均衡器]");
      // 开关打开后 9 段竖推子出现（各段当前值显示 +0.0 dB）。
      await app.waitFor("+0.0 dB");
      // 触发器按压偶发打不开弹层：按到菜单出现为止。
      expect(await pressUntil(app, "label:预设", "role:option[低音增强]")).toBe(true);
      await app.press("role:option[低音增强]");
      // 低音增强的第一段（31 Hz）是 +6.0 dB，立即显示。
      await app.waitFor("+6.0 dB");
      // 数据目录里 library.json 的 eq 段（防抖 400ms 后在后台线程写盘）。
      const saved = (want: boolean) =>
        app.waitUntil(
          () => {
            const eq = savedConfig().eq;
            return eq?.enabled === want && eq?.bands?.[0] === (want ? 6.0 : 0.0);
          },
          { timeout: 2000 },
        );
      // eq 应落盘为 enabled+低音增强。
      await saved(true);
      // 共享全局配置，用例结束前恢复：回平直、关开关。
      await app.press("label:重置");
      await app.press("role:switch[均衡器]");
      // 结束时恢复关闭；开关关掉后推子收起。
      await saved(false);
      await app.waitFor("+0.0 dB", { state: "gone", timeout: 2000 });
    } finally {
      TestKit.resetEq();
    }
  }), 60000);

// 全屏歌词区右缘的每曲偏移栏：±0.5s 步进、显示，重置在数值点开的弹层里。
test("歌词偏移步进与重置", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    await gotoFolders(app);
    await app.press("zeo-player-test-music");
    await app.waitFor("text:测试歌曲");
    await doublePress(app, "role:button[测试歌曲]");
    await app.press("label:全屏播放");
    await app.waitFor("label:歌词提前");
    // 暂停：测试曲只有 10 秒，播完自动切到无歌词的曲目会把偏移栏收掉。
    TestKit.pause();
    await app.press("label:歌词提前");
    await app.press("label:歌词提前");
    await app.waitFor("+1.0s");
    // 「重置」在偏移数值点开的滑条弹层里；触发器按压偶发打不开弹层，按到
    // 出现为止（同「预设」菜单）。
    expect(await pressUntil(app, "label:调整歌词时间偏移", "label:重置歌词偏移")).toBe(true);
    await app.press("label:重置歌词偏移");
    await app.waitFor("0s");
    // 共享播放器：别让它放着歌去影响别的用例。
    TestKit.pause();
  }), 60000);

// 均衡器竖推子在设置滚动区里拖得动（responder 的 claim 要挡下滚动视图抢拖）：
// 上拖 1/4 行程（148pt）从 0 到 +6.0 dB。
test("均衡器推子在设置滚动区里可拖", () =>
  withPlayLock(async () => {
    TestKit.resetEq();
    try {
      const app = await start();
      if (!hasCorpus()) return;
      await app.press("设置");
      await app.press("id:settings-nav >> role:button[播放]");
      await app.waitFor("role:switch[均衡器]");
      await app.press("role:switch[均衡器]");
      await app.waitFor("+0.0 dB");
      await app.drag("label:均衡器 1k", { x: 0, y: -37 });
      await app.waitFor("+6.0 dB");
      // 共享全局配置，用例结束前恢复：回平直、关开关。
      await app.press("label:重置");
      await app.press("role:switch[均衡器]");
    } finally {
      TestKit.resetEq();
    }
  }), 60000);

// 设置 →「歌词」分类的「全局歌词偏移」数字输入：正常值、钳到 ±30000、非法
// 回退；设好后全屏歌词区偏移弹层里的「全局」小字出现（每曲那份不受影响）。
test("全局歌词偏移保存", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    await app.press("设置");
    await app.press("id:settings-nav >> role:button[歌词]");
    await app.waitFor("label:全局歌词偏移");
    const field = "label:全局歌词偏移";
    const savedGlobalOffset = () => savedConfig().global_lyrics_offset_ms;
    const saved = (ms: number) =>
      app.waitUntil(() => savedGlobalOffset() === ms, { timeout: 2000 });
    // 另看输入框的值。
    const shows = (v: string) => poll(app, () => app.value(field) === v);
    await app.clear(field);
    await app.type(field, "300\n");
    // 应为 300。
    await saved(300);
    expect(await shows("300")).toBe(true);
    await app.clear(field);
    await app.type(field, "99999\n");
    // 应钳到 30000。
    await saved(30000);
    expect(await shows("30000")).toBe(true);
    await app.clear(field);
    await app.type(field, "abc\n");
    await app.wait(200);
    // 非法输入不应改值。
    expect(savedGlobalOffset()).toBe(30000);
    expect(await shows("30000")).toBe(true);
    // 设回 300 后去全屏看小字提示。
    await app.clear(field);
    await app.type(field, "300\n");
    // 改回 300。
    await saved(300);
    expect(await shows("300")).toBe(true);
    await app.press("label:关闭设置");
    await gotoFolders(app);
    await app.press("zeo-player-test-music");
    await app.waitFor("text:测试歌曲");
    await doublePress(app, "role:button[测试歌曲]");
    await app.press("label:全屏播放");
    await app.waitFor("label:歌词提前");
    // 暂停：测试曲只有 10 秒，播完自动切到无歌词的曲目会把偏移栏收掉。
    TestKit.pause();
    // 「全局」「+0.3s」两行小字在偏移数值点开的弹层里；触发器按压偶发落空，
    // 重试。
    expect(await pressUntil(app, "label:调整歌词时间偏移", "全局")).toBe(true);
    // 应显示全局偏移值；每曲偏移不应受影响。
    expect(has(app, "+0.3s")).toBe(true);
    expect(has(app, "0s")).toBe(true);
    // 共享全局配置，用例结束前恢复 0。等全屏淡出完再点侧栏（淡出中的覆盖层
    // 仍画在「设置」上，会判遮挡）。
    await app.press("label:收起");
    await app.waitFor("label:收起", { state: "gone", timeout: 2000 });
    await app.press("设置");
    await app.press("id:settings-nav >> role:button[歌词]");
    await app.waitFor("label:全局歌词偏移");
    await app.clear(field);
    await app.type(field, "0\n");
    // 结束时恢复 0。
    await saved(0);
    expect(await shows("0")).toBe(true);
    TestKit.pause();
  }), 90000);

/** 内存里的快捷键覆盖（`library_store().keybinds()`）。 */
function savedKeybind(action: string): string | undefined {
  return JSON.parse(TestKit.config()).keybinds?.[action];
}

/** 等后台写入的快捷键覆盖落到 `want`。 */
async function waitKeybind(app: App, action: string, want: string | undefined): Promise<void> {
  if (!(await poll(app, () => savedKeybind(action) === want))) {
    expect(savedKeybind(action)).toBe(want);
  }
}

/** 录键视图挂上后下一帧才取得焦点（`shortcuts.rs` 的 `key_recorder`）。 */
const settleFocus = (app: App) => app.wait(100);

// 设置 →「快捷键」：点键位胶囊进入捕获，下一个按键经录键视图的 `on_key_down`
// 录成新键位——录键期间窗口快捷键整体停用，按 ⌘K / Ctrl+K 不弹命令面板而是
// 被录下；Esc 取消不改、单按 Backspace 解绑。「按键搜索」录下的键以带引号的
// 平台标签写回搜索框。
test("快捷键录制经 key down 录下按键", () =>
  withPlayLock(async () => {
    // 无头驱动只在 Linux 环境递送 `on_key_down`；`mod` 在那里是 Ctrl。
    const app = await start({ platform: "linux" });
    TestKit.clearKeybind("nav_metadata");
    try {
      await app.press("设置");
      await app.waitFor("id:settings-content >> label:外观");
      await app.press("id:settings-nav >> role:button[快捷键]");
      // 同名动作也在「全局快捷键」组里，窗口内的排在前面。
      const pill = "label:重绑「页面：元数据」 >> nth=0";
      await app.waitFor(pill);

      // 已绑给命令面板的键也被录下，而不是触发命令面板。
      await app.press(pill);
      await app.waitFor("按下新快捷键…");
      await settleFocus(app);
      await app.keyboard.press("mod+k");
      await app.waitFor("按下新快捷键…", { state: "gone", timeout: 2000 });
      // 录键时不该弹命令面板。
      expect(has(app, "导航")).toBe(false);
      await waitKeybind(app, "nav_metadata", "mod+k");
      // 胶囊显示的键位标签（Linux 下 `mod` 是 Ctrl）。
      const label = (s: string) => app.waitFor(`${pill} >> text:${s}`, { timeout: 2000 });
      await label("Ctrl+K");

      // Esc 取消：不改。
      await app.press(pill);
      await app.waitFor("按下新快捷键…");
      await settleFocus(app);
      await app.keyboard.press("escape");
      await app.waitFor("按下新快捷键…", { state: "gone", timeout: 2000 });
      // Esc 只取消录键，不关设置。
      expect(has(app, "还原默认")).toBe(true);
      await app.wait(200);
      expect(savedKeybind("nav_metadata")).toBe("mod+k");
      // 胶囊仍显示 Ctrl+K。
      expect(app.count(`${pill} >> text:Ctrl+K`)).toBe(1);

      // 单按 Backspace：解绑。
      await app.press(pill);
      await app.waitFor("按下新快捷键…");
      await settleFocus(app);
      await app.keyboard.press("backspace");
      await app.waitFor("按下新快捷键…", { state: "gone", timeout: 2000 });
      await waitKeybind(app, "nav_metadata", "");
      // 胶囊显示「未绑定」。
      await label("未绑定");

      // 「按键搜索」：录下的组合键写回搜索框。
      await app.press("label:按键搜索");
      await settleFocus(app);
      await app.keyboard.press("mod+shift+y");
      await app.wait(200);
      const query = app.value("id:settings-content >> label:搜索设置") ?? "";
      if (!(query.startsWith('"') && query.endsWith('"') && query.toLowerCase().includes("y"))) {
        throw new Error(`搜索框应为带引号的按键标签: ${JSON.stringify(query)}`);
      }

      // 录完快捷键恢复：⌘K / Ctrl+K 又能开命令面板（设置关掉后）。
      await app.press("label:关闭设置");
      await app.waitFor("label:关闭设置", { state: "gone", timeout: 2000 });
      await app.wait(300);
      await app.keyboard.press("mod+k");
      await app.waitFor("导航");
      await app.keyboard.press("escape");
    } finally {
      TestKit.clearKeybind("nav_metadata");
    }
  }), 60000);

// 设置 →「其他」→「在线匹配」：勾掉数据源、打开「覆盖已有字段」即落盘（与
// 元数据页批量匹配弹窗同一份配置）；结束时恢复出厂值。
test("在线匹配偏好保存修改", async () => {
  const app = await start();
  await app.press("设置");
  await app.press("id:settings-nav >> role:button[其他]");
  await app.waitFor("text:在线匹配");
  // 数据目录里 library.json 的 match_prefs。
  const saved = (check: (v: any) => boolean) =>
    app.waitUntil(
      () => {
        const v = savedConfig().match_prefs;
        return v != null && check(v);
      },
      { timeout: 2000 },
    );
  const hasKuwo = (v: any) =>
    Array.isArray(v.batch_sources) && v.batch_sources.some((s: unknown) => s === "kuwo");
  // 另看勾选态。
  const checked = (sel: string) => app.accessibility(sel)?.checked;
  const kwm = checked("label:KWM");
  const overwrite = checked("label:覆盖已有字段");
  await app.press("label:KWM");
  // 应去掉 KWM。
  await saved((v) => !hasKuwo(v));
  expect(await poll(app, () => checked("label:KWM") !== kwm)).toBe(true);
  await app.press("label:覆盖已有字段");
  // 应改为覆盖。
  await saved((v) => v.write_policy === "overwrite");
  expect(await poll(app, () => checked("label:覆盖已有字段") !== overwrite)).toBe(true);
  // 共享全局配置：恢复出厂值。
  await app.press("label:KWM");
  await app.press("label:覆盖已有字段");
  // 应恢复。
  await saved((v) => hasKuwo(v) && v.write_policy === "fill_empty");
  expect(
    await poll(
      app,
      () => checked("label:KWM") === kwm && checked("label:覆盖已有字段") === overwrite,
    ),
  ).toBe(true);
});

// 设置弹窗 →「其他」→「标签分隔符」多选框：输入符号点「添加」新增成 chip 并
// 落盘，点 chip 的 × 移除；结束时回到出厂的 `;`。
test("标签分隔符多选框增删", async () => {
  const app = await start();
  await app.press("设置");
  await app.press("id:settings-nav >> role:button[其他]");
  await app.waitFor("label:标签分隔符");
  // 数据目录里 library.json 的 genre_separators。
  const saved = (want: string[]) =>
    app.waitUntil(
      () => {
        const v = savedConfig().genre_separators;
        return (
          Array.isArray(v) && v.length === want.length && v.every((s, i) => s === want[i])
        );
      },
      { timeout: 2000 },
    );
  // 输入的符号不在列表里：最上面出现「添加“・”」项，点它新增。
  await app.type("label:标签分隔符", "・");
  await app.waitFor("role:option[添加“・”]");
  await app.press("role:option[添加“・”]");
  await app.waitFor("label:移除「・」");
  // 应新增「・」。
  await saved([";", "・"]);
  // 共享全局配置：移除后回到出厂值。
  await app.press("label:移除「・」");
  await app.waitFor("label:移除「・」", { state: "gone", timeout: 2000 });
  // 应移除「・」。
  await saved([";"]);
});
