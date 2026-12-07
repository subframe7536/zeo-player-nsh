import { expect, test } from "nsh/test";
import { start } from "./support";

test("Shows home page and main window on launch", async () => {
  const app = await start();
  expect(app.texts()).toContain("首页");
  expect(app.windowIds()).toContain("main");
});
