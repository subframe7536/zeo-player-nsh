import { expect, test } from "nsh/test";
import { start } from "./support";

test("启动后显示首页与主窗口", async () => {
  const app = await start();
  expect(app.texts()).toContain("首页");
  expect(app.windowIds()).toContain("main");
});
