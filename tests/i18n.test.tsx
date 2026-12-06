// 界面语言切换端到端测试：在设置 → 外观中切换为 English，确认侧栏与设置页
// 实时更新为英文，再切回简体中文。
import { expect, test } from "nsh/test";
import { Library, TestKit } from "zeo-native";
import { start, withPlayLock } from "./support";

test("在设置 → 外观切换语言后界面实时响应", () =>
  withPlayLock(async () => {
    const app = await start();
    expect(app.texts()).toContain("首页");

    try {
      await app.press("设置");
      await app.waitFor("外观");
      await app.press("外观 >> nth=0");
      await app.waitFor("语言");

      // 打开语言下拉框并选择 English
      await app.press("简体中文");
      await app.waitFor("English");
      await app.press("English");

      await app.waitFor("Home");
      expect(app.texts()).toContain("Settings");
      expect(app.texts()).toContain("Appearance");
      expect(app.texts()).toContain("Language");
      expect(JSON.parse(TestKit.config()).language).toBe("en");

      // 切回简体中文
      await app.press("English");
      await app.waitFor("简体中文");
      await app.press("简体中文");

      await app.waitFor("首页");
      expect(app.texts()).toContain("设置");
      expect(JSON.parse(TestKit.config()).language).toBe("zh-cn");
    } finally {
      Library.set("language", JSON.stringify("zh-cn"));
    }
  }));
