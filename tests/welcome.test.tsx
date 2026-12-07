// Welcome guide (formerly tests/ui/welcome.rs).
//
// `welcome_done` is set to true in test config (see `PARAMS` in support.ts); tests
// temporarily set it to false to verify persistence and always restore it in cleanup
// (even on failure) — config is process-global, so other tests without corpus
// (empty library) would otherwise be covered by the welcome page on startup.
//
// The test process lacks `capabilities.fs.read`: persisted library.json is read via
// `TestKit.readDataFile`.
import { expect, test, type App } from "nsh/test";
import { TestKit } from "zeo-native";
import { has, hasCorpus, selected, start, withPlayLock } from "./support";

/** Temporarily set `welcome_done` to false while running `body`, restoring to true on exit. */
async function withWelcomeReset<T>(body: () => Promise<T>): Promise<T> {
  try {
    return await body();
  } finally {
    TestKit.setWelcomeDone(true);
  }
}

/** Theme color is process-global and modified by other tests: pin to "cover" before
 * asserting the factory default on the welcome page, and restore on exit. */
async function withThemeColorCover<T>(body: () => Promise<T>): Promise<T> {
  const prev = TestKit.themeColor();
  TestKit.setThemeColor("cover");
  try {
    return await body();
  } finally {
    TestKit.setThemeColor(prev);
  }
}

/** `welcome_done` in data dir's library.json (saved on a background thread; callers poll). */
function savedWelcomeDone(): boolean | undefined {
  return JSON.parse(TestKit.readDataFile("library.json") ?? "{}").welcome_done;
}

/** Wait for `welcome_done` in library.json to persist as true (background disk write). */
async function waitSavedWelcomeDone(app: App): Promise<void> {
  await app.waitUntil(() => savedWelcomeDone() === true, { timeout: 2000 });
}

/** Settings -> "About" -> "Welcome Guide" -> "View Again": closes settings, opens welcome page. */
async function reopenWelcome(app: App): Promise<void> {
  await app.press("设置");
  await app.press("id:settings-nav >> role:button[关于]");
  await app.waitFor("id:settings-content >> role:button[重新查看]");
  await app.press("id:settings-content >> role:button[重新查看]");
  await app.waitFor("id:welcome >> text:欢迎使用 Zeo Player");
  await app.waitFor("id:settings-content", { state: "gone", timeout: 2000 });
}

// Step through: Welcome -> Add Music Folders -> Theme Color (default "Cover") -> Features,
// then "Get Started" closes it and persists `welcome_done`. Hold lock throughout: while
// `welcome_done` is false, other tests' `start()` must wait for it to be restored.
test("Welcome guide steps through and persists", () =>
  withPlayLock(async () => {
    const corpus = hasCorpus();
    const app = await start();
    await withWelcomeReset(() =>
      withThemeColorCover(async () => {
        TestKit.setWelcomeDone(false);
        // On launch `welcome_done` is true in config: should not auto-open.
        expect(has(app, "欢迎使用 Zeo Player")).toBe(false);
        await reopenWelcome(app);

        // 1 Welcome
        await app.press("id:welcome >> role:button[开始]");
        // 2 Add music folders: "稍后添加" when empty, "下一步" when corpus is present.
        await app.waitFor("id:welcome >> text:添加音乐文件夹");
        await app.waitFor("id:welcome >> role:button[添加文件夹…]");
        await app.waitFor(
          "id:welcome >> text:也可以稍后在 设置 › 曲库 中添加，或把文件夹拖到「文件夹」页。",
        );
        const next = `id:welcome >> role:button[${corpus ? "下一步" : "稍后添加"}]`;
        await app.waitFor(next);
        await app.press(next);
        // 3 Theme color: defaults to follow cover. Wait a bit longer in case another test
        // briefly changed the global theme color before restoring it.
        await app.waitFor("id:welcome >> role:radio[封面]");
        await app.waitUntil(() => selected(app, "id:welcome >> role:radio[封面]"), {
          timeout: 5000,
        });
        // Can go back to previous step, then forward again.
        await app.press("id:welcome >> role:button[上一步]");
        await app.waitFor("id:welcome >> text:添加音乐文件夹");
        await app.press(next);
        await app.waitFor("id:welcome >> role:radio[封面]");
        await app.press("id:welcome >> role:button[下一步]");
        // 4 Features overview.
        for (const title of ["命令面板", "智能歌单", "托盘与全局快捷键"]) {
          await app.waitFor(`id:welcome >> text:${title}`);
        }
        await app.press("id:welcome >> role:button[开始使用]");
        await app.waitFor("id:welcome", { state: "gone", timeout: 2000 });
        await waitSavedWelcomeDone(app);
      }),
    );
  }));

// Top-right "Skip" button: also closes and persists.
test("Welcome guide Skip button", () =>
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

// Esc also skips.
test("Welcome guide Esc to skip", () =>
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

// Welcome page covers the whole window: window shortcuts (e.g. Cmd+K command palette)
// are disabled while open and restored after skipping.
// Command palette footer has a "导航" hint, used to detect whether it's open.
test("Window shortcuts are disabled while welcome page is open", () =>
  withPlayLock(async () => {
    const app = await start();
    await withWelcomeReset(async () => {
      TestKit.setWelcomeDone(false);
      await reopenWelcome(app);
      await app.keyboard.press("mod+k");
      await app.wait(400);
      // Command palette should not open while welcome page is visible
      expect(has(app, "导航")).toBe(false);
      await app.keyboard.press("escape");
      await app.waitFor("id:welcome", { state: "gone", timeout: 2000 });
      // Shortcuts rebind after the welcome page closes (dynamic owner change); give it a moment.
      await app.wait(300);
      await app.keyboard.press("mod+k");
      await app.waitFor("导航");
      await app.keyboard.press("escape");
      await waitSavedWelcomeDone(app);
    });
  }));

// Users who already have folders added do not see the welcome page on launch
// (even if `welcome_done` defaults to false).
test("Welcome page does not open when library already has folders", () =>
  withPlayLock(async () => {
    if (!hasCorpus()) return;
    await withWelcomeReset(async () => {
      TestKit.setWelcomeDone(false);
      const app = await start();
      expect(has(app, "欢迎使用 Zeo Player")).toBe(false);
    });
  }));
