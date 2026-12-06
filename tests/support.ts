// 界面测试的共用启动与小工具。
//
// 曲库存储、播放器与数据库是进程级单例，各测试文件的引擎跑在同一进程里：
// - 数据目录：每个进程一个（`{pid}`），`Boot.init` 只认第一次——测试文件
//   先直接调它，`App.tsx` 里的那次就成了空操作；
// - 播放敏感的用例经 `TestKit.lock()` 排队（`withPlayLock`）；
// - 有 `.nsh/tmp/zeo-player-test-music` 语料（`scripts/make-test-music.sh`）
//   时把它设为根文件夹，没有时只跑不依赖曲目的部分（`hasCorpus()`）。
import { open, type App } from "nsh/test";
import { Boot, TestKit } from "zeo-native";

/** 测试语料（相对仓库根）。 */
export const CORPUS = ".nsh/tmp/zeo-player-test-music";

const PARAMS = {
  dataDir: ".nsh/test-data/ui-{pid}",
  fresh: true,
  mute: true,
  roots: [CORPUS],
  // 语料只有 1–3 秒、几十 KB：过滤阈值写成 0；关掉「记住窗口大小和位置」
  // （并行用例会互相写 / 恢复）；跳过欢迎指南（否则空曲库首次启动会弹出
  // 来，盖住别的用例要点的界面）。
  libraryJson: JSON.stringify({
    language: "zh-cn",
    min_duration_secs: 0,
    min_size_kb: 0,
    remember_frame: false,
    welcome_done: true,
  }),
};

/** 进程级初始化（幂等）：隔离的数据目录、静音。 */
export function isolate(): void {
  Boot.init(PARAMS);
}

// 导入即隔离：测试文件里任何 `TestKit` 调用都会碰曲库存储（进程级单例，第一次
// 访问时按 `ZEO_PLAYER_DATA_DIR` 打开），必须先把数据目录设好，不能碰到仓库的
// `.nsh/dev-data`。
isolate();

/** 有没有测试语料。 */
export function hasCorpus(): boolean {
  return Boot.dirExists(CORPUS);
}

/** 语料根文件夹的绝对路径。 */
export function corpusPath(): string {
  return Boot.absolutePath(CORPUS);
}

/** 语料根文件夹在文件夹页里的名字。 */
export function rootName(): string {
  const path = corpusPath();
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

export interface StartOptions {
  width?: number;
  height?: number;
  platform?: "macos" | "windows" | "linux";
  /** 不等首页（欢迎页之类盖着首页的场景）。 */
  noWait?: boolean;
}

/** 桌面尺寸（宽 × 高，点）启动应用，等首页出来。 */
export async function start(options: StartOptions = {}): Promise<App> {
  isolate();
  // 侧栏视图是全局持久化状态：同进程跑过的用例可能把它留在「文件夹」/
  // 「标签」——每个实例起前统一收回歌单。
  TestKit.setSidebarSection("playlists");
  const app = await open("../App.tsx", {
    width: options.width ?? 1200,
    height: options.height ?? 800,
    platform: options.platform ?? "macos",
    host: { params: PARAMS },
  });
  if (!options.noWait) await app.waitFor("首页", { timeout: 15000 });
  return app;
}

/** 持播放锁跑 `body`（播放器是进程内单例）；结束时暂停并放锁。 */
export async function withPlayLock<T>(body: () => Promise<T>): Promise<T> {
  isolate();
  await TestKit.lock();
  try {
    return await body();
  } finally {
    TestKit.pause();
    TestKit.unlock();
  }
}

/** 视图是否选中（无障碍树的 `selected`）。 */
export function selected(app: App, selector: string): boolean {
  return app.accessibility(selector)?.selected === true;
}

/** 屏上有没有这段文字（整段相等）。 */
export function has(app: App, text: string): boolean {
  return app.texts().includes(text);
}

/** 屏上文字，失败信息用。 */
export function texts(app: App): string {
  return JSON.stringify(app.texts());
}

/** 侧栏下半部切到「文件夹」视图。 */
export async function gotoFolders(app: App): Promise<void> {
  await app.press("label:切换视图");
  await app.waitFor("role:option[文件夹]");
  await app.press("role:option[文件夹]");
}

/** 双击播放 `selector`：行的双击窗口是 450ms，负载下两次 `press` 可能退化
 * 成两次单击——连按到「选中且在播」为止（有上界）。 */
export async function doublePress(app: App, selector: string): Promise<void> {
  for (let i = 0; i < 12; i++) {
    if (selected(app, selector) && TestKit.isPlaying()) return;
    await app.press(selector);
    await app.wait(40);
  }
  throw new Error(`双击 ${selector} 未播放: ${texts(app)}`);
}
