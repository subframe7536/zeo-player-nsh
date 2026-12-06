// 外观与主题色（原 tests/ui/appearance.rs）。
import { expect, test, type App } from "nsh/test";
import { TestKit } from "zeo-native";
import {
  corpusPath,
  doublePress,
  gotoFolders,
  hasCorpus,
  selected,
  start,
  withPlayLock,
} from "./support";

// 设置弹窗 →「外观」分类 →「外观」下拉：选深色 / 浅色立即换色板（文字颜色
// 即变），回到「系统」。
test("外观下拉切换配色", async () => {
  const app = await start();
  await app.press("设置");
  await app.press("id:settings-nav >> role:button[外观]");
  await app.waitFor("id:settings-content >> label:外观");
  // 说明文字是 muted_fg，浅色 / 深色下不同；「外观」本身在多处出现，用整句取唯一。
  const fg = () => app.spanStyle("text:或为界面固定一种").color;
  const light = fg();
  await app.press("id:settings-content >> label:外观");
  await app.press("label:深色");
  // 切到深色后界面应换深色色板。
  expect(fg()).not.toBe(light);
  await app.press("id:settings-content >> label:外观");
  await app.press("label:浅色");
  // 切到浅色后界面回到浅色色板。
  expect(fg()).toBe(light);
  await app.press("id:settings-content >> label:外观");
  await app.press("label:系统");
});

// 设置弹窗 →「外观」分类 →「主题色」：支持配置黑白、封面、自定义。
test("主题色卡切换并保存", () =>
  // 写全局主题色：持锁跑全程（欢迎页用例会断言出厂选中项）。
  withPlayLock(async () => {
    const app = await start();
    await app.press("设置");
    await app.press("id:settings-nav >> role:button[外观]");
    await app.waitFor("id:settings-content >> text:主题色");
    const radio = (label: string) => `id:settings-content >> role:radio[${label}]`;
    // 配置在线程里落盘：等它写完再断言（经 TestKit.readDataFile 读数据目录
    // 的 library.json）。
    const saved = (color: string) =>
      app.waitUntil(
        () => JSON.parse(TestKit.readDataFile("library.json") ?? "{}").theme_color === color,
        { timeout: 2000 },
      );
    // 自定义卡：首次的自定义色是蓝（0x2563eb，落盘 "blue"）。
    await app.press(radio("自定义"));
    await app.waitUntil(() => selected(app, radio("自定义")), { timeout: 2000 });
    // theme_color 应为 blue；内存里的配置同为 0x2563eb。
    await saved("blue");
    expect(TestKit.themeColor()).toBe("#2563eb");
    // 选中「自定义」后节头出现色块触发器：点开是取色弹层（HSB 区域 + 色相条 +
    // 颜色代码）。
    await app.waitFor("id:settings-content >> label:自定义颜色");
    await app.press("id:settings-content >> label:自定义颜色");
    await app.waitFor("label:色相");
    // 点弹层外（下一张单选卡）收掉弹层，也顺手切到「黑白」。
    await app.press(radio("黑白"));
    await app.waitFor("label:色相", { state: "gone", timeout: 2000 });
    // theme_color 应为 neutral。
    await saved("neutral");
    expect(TestKit.themeColor()).toBe("neutral");
    await app.press(radio("封面"));
    // theme_color 应为 cover。
    await saved("cover");
    expect(TestKit.themeColor()).toBe("cover");
  }), 60000);

/** `#rrggbbaa` 三通道的最大差（黑白文字三通道相等）。 */
function chroma(color: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16));
  return Math.max(r, g, b) - Math.min(r, g, b);
}

/** 曲目行里标题的颜色；还没渲染出来时为 null。 */
function rowTitleColor(app: App): string | null {
  try {
    // 播放条也有同名标题（中性色）：只看曲目行里的那一个。
    return app.spanStyle("role:button[测试歌曲] >> text:测试歌曲").color;
  } catch {
    return null;
  }
}

// 「跟随封面」（出厂默认）：播放带封面的曲目后强调色换成封面主色调——曲目
// 标题从黑白染上彩色（饱和度 > 0）。
test("跟随封面模式给在播曲目标题染色", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    // 先等封面线程把主色调算出来（写进全局元数据缓存）：之后播放时
    // request_accent 走同步快路径，不依赖可能被别的用例抢先取走的 drain 通知。
    // 路径分隔符跟语料路径走（原用例 `Path::join`）。
    const root = corpusPath();
    const sine = `${root}${root.includes("\\") ? "\\" : "/"}sine.flac`;
    await app.waitUntil(() => TestKit.artHue(sine), { timeout: 10000 });
    // 文件夹视图 → 点进根文件夹，曲目行才出现。双击才播放。
    await gotoFolders(app);
    await app.press("zeo-player-test-music");
    await app.waitFor("text:测试歌曲");
    await doublePress(app, "role:button[测试歌曲]");
    // 曲目标题染成封面色：封面强调色有明显色差。
    await app.waitUntil(
      () => {
        const color = rowTitleColor(app);
        return color !== null && chroma(color) > 40;
      },
      { timeout: 5000 },
    );
    // 共享播放器：别让它放着歌去影响别的用例。
    TestKit.pause();
  }), 60000);
