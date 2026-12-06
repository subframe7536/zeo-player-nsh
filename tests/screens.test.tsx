// 迁移的视觉回归：在真实平台上逐页截图到 `.nsh/screens/latest/`，与迁移前
// 的基线（`.nsh/screens/baseline/`，手动改名保存）逐张比对。只在
// `nsh test tests/screens.test.tsx --target macos`（或 windows）时有意义；
// 无头运行没有画面，第一次截图就失败，整个用例直接跳过。
import { open, test, type App } from "nsh/test";

// 真机运行时测试进程里没有应用的原生模块（`zeo-native`）：不能用 support.ts，
// 数据目录经 `host.params` 交给应用自己的 `Boot.init`。
async function start(size: { width: number; height: number }): Promise<App> {
  const app = await open("../App.tsx", {
    ...size,
    platform: "macos",
    host: {
      params: {
        dataDir: ".nsh/test-data/screens",
        fresh: true,
        mute: true,
        roots: [".nsh/tmp/zeo-player-test-music"],
        libraryJson: JSON.stringify({ language: "zh-cn", min_duration_secs: 0, min_size_kb: 0, remember_frame: false, welcome_done: true }),
      },
    },
  });
  await app.waitFor("首页", { timeout: 15000 });
  return app;
}

const DIR = ".nsh/screens/latest";

async function shot(app: App, name: string): Promise<boolean> {
  try {
    await app.wait(400);
    await app.screenshot(`${DIR}/${name}.png`);
    return true;
  } catch (error) {
    console.log(`截图跳过（${name}）：${String(error)}`);
    return false;
  }
}

const PAGES = ["首页", "音乐库", "艺术家", "专辑", "元数据"];
const PANES = ["外观", "曲库", "播放", "快捷键", "窗口", "歌词", "封面", "其他", "关于"];

for (const scheme of ["light", "dark"] as const) {
  for (const [width, height] of [
    [1000, 720],
    [1440, 900],
  ]) {
    test(`页面截图 ${scheme} ${width}x${height}`, async () => {
      const app = await start({ width, height });
      await app.setColorScheme(scheme);
      const tag = `${scheme}-${width}x${height}`;
      if (!(await shot(app, `home-${tag}`))) return;
      for (const page of PAGES.slice(1)) {
        await app.press(`text:${page}`);
        await shot(app, `${page}-${tag}`);
      }
      // 元数据页的单选 / 批量面板。
      await app.press("text:sine.flac");
      await shot(app, `元数据-单选-${tag}`);
      await app.press("label:全选");
      await shot(app, `元数据-批量-${tag}`);
      await app.press("label:全选");
      // 「编辑元数据」弹窗（音乐库右键）。
      await app.press("text:音乐库");
      await app.rightClick("label:测试歌曲");
      await app.press("role:menuitem[编辑元数据…]");
      await app.waitFor("text:在线搜索");
      await shot(app, `编辑元数据-${tag}`);
      await app.press("label:关闭");
      // 侧栏下半部的三种视图。
      for (const section of ["标签", "文件夹", "歌单"]) {
        await app.press("label:切换视图");
        await app.press(`role:option[${section}]`);
        await shot(app, `sidebar-${section}-${tag}`);
      }
      await app.press("text:设置");
      for (const pane of PANES) {
        await app.press(`id:settings-nav >> role:button[${pane}]`);
        await shot(app, `settings-${pane}-${tag}`);
      }
      await app.press("label:关闭设置");
      await app.press("label:搜索");
      await shot(app, `palette-${tag}`);
    }, 120000);
  }
}
