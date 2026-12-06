// 欢迎指南（原 tests/ui/welcome.rs）。
//
// 测试配置里 `welcome_done` 写成真（见 support 的 `PARAMS`）；用例临时改成假
// 来验证落盘，收尾（含失败）一律还原——配置是进程全局的，别的用例在没语料时
// （空曲库）一起来就会被欢迎页盖住。
//
// 测试进程没有 `capabilities.fs.read`：落盘的 library.json 经
// `TestKit.readDataFile` 读。
import { expect, test, type App } from "nsh/test";
import { TestKit } from "zeo-native";
import { has, hasCorpus, selected, start, withPlayLock } from "./support";

/** 临时把 `welcome_done` 改成假跑 `body`，结束（含失败）还原成真。 */
async function withWelcomeReset<T>(body: () => Promise<T>): Promise<T> {
  try {
    return await body();
  } finally {
    TestKit.setWelcomeDone(true);
  }
}

/** 主题色是进程全局配置，别的用例会改它：欢迎页断言出厂选中项前钉成「封面」，
 * 结束时还原。 */
async function withThemeColorCover<T>(body: () => Promise<T>): Promise<T> {
  const prev = TestKit.themeColor();
  TestKit.setThemeColor("cover");
  try {
    return await body();
  } finally {
    TestKit.setThemeColor(prev);
  }
}

/** 数据目录里 library.json 的 `welcome_done`（保存在后台线程，调用方轮询）。 */
function savedWelcomeDone(): boolean | undefined {
  return JSON.parse(TestKit.readDataFile("library.json") ?? "{}").welcome_done;
}

/** 等 library.json 里的 `welcome_done` 落成真（后台线程写盘）。 */
async function waitSavedWelcomeDone(app: App): Promise<void> {
  await app.waitUntil(() => savedWelcomeDone() === true, { timeout: 2000 });
}

/** 设置 →「关于」→「欢迎指南」→「重新查看」：设置关掉，欢迎页盖上来。 */
async function reopenWelcome(app: App): Promise<void> {
  await app.press("设置");
  await app.press("id:settings-nav >> role:button[关于]");
  await app.waitFor("id:settings-content >> role:button[重新查看]");
  await app.press("id:settings-content >> role:button[重新查看]");
  await app.waitFor("id:welcome >> text:欢迎使用 Zeo Player");
  await app.waitFor("id:settings-content", { state: "gone", timeout: 2000 });
}

// 逐步走完：欢迎 → 添加音乐文件夹 → 主题色（默认「封面」）→ 功能一览，
// 「开始使用」关掉并把 `welcome_done` 落盘。持锁跑全程：期间 `welcome_done`
// 是假，别的用例的 `start` 要等到还原。
test("欢迎指南逐步走完并记住", () =>
  withPlayLock(async () => {
    const corpus = hasCorpus();
    const app = await start();
    await withWelcomeReset(() =>
      withThemeColorCover(async () => {
        TestKit.setWelcomeDone(false);
        // 启动时配置里 `welcome_done` 为真：不自动弹。
        expect(has(app, "欢迎使用 Zeo Player")).toBe(false);
        await reopenWelcome(app);

        // 1 欢迎
        await app.press("id:welcome >> role:button[开始]");
        // 2 添加音乐文件夹：没有文件夹时下一步叫「稍后添加」，有语料就是「下一步」。
        await app.waitFor("id:welcome >> text:添加音乐文件夹");
        await app.waitFor("id:welcome >> role:button[添加文件夹…]");
        await app.waitFor(
          "id:welcome >> text:也可以稍后在 设置 › 曲库 中添加，或把文件夹拖到「文件夹」页。",
        );
        const next = `id:welcome >> role:button[${corpus ? "下一步" : "稍后添加"}]`;
        await app.waitFor(next);
        await app.press(next);
        // 3 主题色：默认跟随封面。别的用例会短暂改全局主题色再还原，多等一会儿。
        await app.waitFor("id:welcome >> role:radio[封面]");
        await app.waitUntil(() => selected(app, "id:welcome >> role:radio[封面]"), {
          timeout: 5000,
        });
        // 上一步回得去，再前进。
        await app.press("id:welcome >> role:button[上一步]");
        await app.waitFor("id:welcome >> text:添加音乐文件夹");
        await app.press(next);
        await app.waitFor("id:welcome >> role:radio[封面]");
        await app.press("id:welcome >> role:button[下一步]");
        // 4 功能一览。
        for (const title of ["命令面板", "智能歌单", "托盘与全局快捷键"]) {
          await app.waitFor(`id:welcome >> text:${title}`);
        }
        await app.press("id:welcome >> role:button[开始使用]");
        await app.waitFor("id:welcome", { state: "gone", timeout: 2000 });
        await waitSavedWelcomeDone(app);
      }),
    );
  }));

// 右上角「跳过」：同样关掉并记下。
test("欢迎指南「跳过」按钮", () =>
  withPlayLock(async () => {
    const app = await start();
    await withWelcomeReset(async () => {
      TestKit.setWelcomeDone(false);
      await reopenWelcome(app);
      await app.press("id:welcome >> role:button[跳过]");
      await app.waitFor("id:welcome", { state: "gone", timeout: 2000 });
      await waitSavedWelcomeDone(app);
    });
  }));

// Esc 同样算跳过。
test("欢迎指南 Esc 跳过", () =>
  withPlayLock(async () => {
    const app = await start();
    await withWelcomeReset(async () => {
      TestKit.setWelcomeDone(false);
      await reopenWelcome(app);
      await app.keyboard.press("escape");
      await app.waitFor("id:welcome", { state: "gone", timeout: 2000 });
      await waitSavedWelcomeDone(app);
    });
  }));

// 欢迎页盖着整个窗口：期间窗口内快捷键（如 ⌘K 命令面板）停用，跳过后恢复。
// 命令面板的页脚有「导航」提示，以它判断面板开没开。
test("欢迎页打开时停用窗口快捷键", () =>
  withPlayLock(async () => {
    const app = await start();
    await withWelcomeReset(async () => {
      TestKit.setWelcomeDone(false);
      await reopenWelcome(app);
      await app.keyboard.press("mod+k");
      await app.wait(400);
      // 欢迎页打开时不该弹命令面板
      expect(has(app, "导航")).toBe(false);
      await app.keyboard.press("escape");
      await app.waitFor("id:welcome", { state: "gone", timeout: 2000 });
      // 快捷键在欢迎页关掉后重绑（dynamic 换 owner），给它一点时间。
      await app.wait(300);
      await app.keyboard.press("mod+k");
      await app.waitFor("导航");
      await app.keyboard.press("escape");
      await waitSavedWelcomeDone(app);
    });
  }));

// 已经添加过文件夹的用户（即使 `welcome_done` 缺省为假）启动时不弹。
test("曲库已有文件夹时不弹欢迎页", () =>
  withPlayLock(async () => {
    if (!hasCorpus()) return;
    await withWelcomeReset(async () => {
      TestKit.setWelcomeDone(false);
      const app = await start();
      expect(has(app, "欢迎使用 Zeo Player")).toBe(false);
    });
  }));
