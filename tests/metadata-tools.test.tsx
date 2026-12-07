// Batch panel and tool dialogs on the Metadata page (formerly ui-view-metadata panel/tests.rs).
// Tests interaction only without writing to disk (corpus is shared).
import { expect, test } from "nsh/test";
import { hasCorpus, start } from "./support";

async function openMetadata(width = 1400, height = 900) {
  const app = await start({ width, height });
  await app.press("元数据");
  await app.waitFor("label:全选");
  await app.waitFor("text:测试歌曲");
  return app;
}

// Batch panel: "应用" is disabled when draft is untouched; switching field to "用已有值"
// turns it into an existing-values dropdown and enables "应用"; "全部设为" switches all
// fields at once; selecting "移除" for cover also counts as a change.
test("Batch panel tri-state and Apply All", async () => {
  if (!hasCorpus()) return;
  const app = await openMetadata();
  await app.press("label:全选");
  await app.waitFor("text:批量修改");
  await app.waitFor("label:标题输入");
  expect(app.enabled("label:应用批量修改")).toBe(false);

  // Sidebar also has "艺术家": pick the mode dropdown in the panel.
  await app.press("label:艺术家 >> nth=1");
  await app.press("role:option[用已有值]");
  await app.waitFor("label:艺术家已有值");
  expect(app.enabled("label:应用批量修改")).toBe(true);

  await app.press("label:全部设为");
  await app.press("role:option[用已有值]");
  await app.waitFor("label:标题已有值");
  await app.press("label:全部设为");
  await app.press("role:option[保持原值]");
  await app.waitFor("label:标题已有值", { state: "gone", timeout: 3000 });
  expect(app.enabled("label:应用批量修改")).toBe(false);

  await app.press("text:移除");
  expect(app.enabled("label:应用批量修改")).toBe(true);
  await app.press("撤销");
  expect(app.enabled("label:应用批量修改")).toBe(false);
}, 60000);

// "Rename Template": disabled when template is empty; preset replaces whole template,
// placeholder appends; ✕ closes dialog. "Fix Encoding" opens preview and "取消" closes.
test("Rename template and fix encoding dialogs", async () => {
  if (!hasCorpus()) return;
  const app = await openMetadata();
  await app.press("label:全选");
  await app.press("label:批量重命名");
  await app.waitFor("text:{filename}");
  expect(app.enabled("label:执行重命名")).toBe(false);
  await app.press("text:{artist} - {title}");
  expect(app.value("label:模板")).toBe("{artist} - {title}");
  await app.press("label:插入 {year}");
  expect(app.value("label:模板")).toBe("{artist} - {title}{year}");
  await app.waitUntil(() => app.enabled("label:执行重命名"), { timeout: 5000 });
  // Original filename template: nothing changes after rendering — nothing to rename, button disabled.
  await app.clear("label:模板");
  await app.type("label:模板", "{filename}");
  await app.waitFor("text:重命名 0 首");
  expect(app.enabled("label:执行重命名")).toBe(false);
  await app.press("label:关闭重命名模板");
  await app.waitFor("label:模板", { state: "gone", timeout: 5000 });

  await app.press("label:乱码修复");
  await app.waitFor("text:尽力识别 GBK / Big5 / Shift-JIS 等被误读的标签文本（含歌词、注释），认不准的保持原样。");
  await app.press("取消");
  await app.waitFor("label:关闭乱码修复", { state: "gone", timeout: 5000 });
}, 60000);

// "Convert Format": defaults to FLAC same-dir, preview marks identical source as skipped,
// lossless shows bit depth; switching to WAV updates extension; cannot start when target
// folder is unset.
test("Convert Format dialog preview", async () => {
  if (!hasCorpus()) return;
  const app = await openMetadata();
  await app.type("label:筛选", "sine.flac");
  await app.waitFor("text:sine.wav", { state: "gone", timeout: 3000 });
  await app.press("label:全选");
  await app.press("label:转换格式");
  await app.waitFor("text:转换 1 首");
  await app.waitFor("text:sine.flac → 与源文件相同，将跳过");
  await app.waitFor("text:位深");
  await app.press("label:目标格式");
  await app.press("role:option[WAV]");
  await app.waitFor("text:sine.flac → sine.wav");
  await app.press("label:输出位置");
  await app.press("role:option[另存到文件夹]");
  await app.waitFor("text:请先选择输出文件夹");
  expect(app.enabled("label:开始转换")).toBe(false);
  // Options are page-scoped: restore defaults so they don't affect other tests.
  await app.press("label:输出位置");
  await app.press("role:option[与源文件同目录]");
  await app.press("label:目标格式");
  await app.press("role:option[FLAC]");
  await app.press("完成");
  await app.waitFor("text:转换 1 首", { state: "gone", timeout: 5000 });
}, 60000);

// Batch panel "File" section: Export Lyrics / Cover each open their own dialog;
// filename template appears only in "Save to folder" mode.
test("Export dialogs", async () => {
  if (!hasCorpus()) return;
  const app = await openMetadata();
  await app.press("label:全选");
  await app.waitFor("text:字段");
  await app.press("导出歌词…");
  await app.waitFor("text:把内嵌歌词写成外部文本文件（UTF-8，无 BOM），不改动标签。");
  expect(app.shows("label:导出文件名模板")).toBe(false);
  await app.press("label:去除时间戳");
  await app.press("label:导出位置");
  await app.press("role:option[另存到文件夹]");
  await app.waitFor("label:导出文件名模板");
  await app.press("label:导出位置");
  await app.press("role:option[与音频同目录（同名）]");
  await app.press("label:去除时间戳");
  await app.press("完成");
  await app.waitFor("text:把内嵌歌词写成外部文本文件（UTF-8，无 BOM），不改动标签。", {
    state: "gone",
    timeout: 5000,
  });
  await app.press("导出封面…");
  await app.waitFor("text:把内嵌封面保存成图片文件，不改动标签。");
  await app.press("完成");
}, 60000);

// "Batch Auto-Match": enabled only when tracks are selected; opens with config and
// empty state, "取消" closes.
test("Batch Auto-Match dialog", async () => {
  if (!hasCorpus()) return;
  const app = await openMetadata();
  expect(app.enabled("label:批量自动匹配")).toBe(false);
  await app.press("label:全选");
  await app.press("label:批量自动匹配");
  await app.waitFor("text:批量自动匹配元数据");
  await app.waitFor("text:配置上方数据源后点击「开始匹配」开始在线检索");
  await app.waitFor("text:写入字段");
  await app.press("label:关闭批量自动匹配");
  await app.waitFor("text:批量自动匹配元数据", { state: "gone", timeout: 5000 });
}, 60000);

// "Edit Metadata" dialog: opens via context menu, fields prefilled, edits show "已修改"
// and disappear on revert; Cancel closes.
test("Edit Metadata dialog", async () => {
  if (!hasCorpus()) return;
  const app = await start({ width: 1400, height: 900 });
  await app.press("音乐库");
  await app.rightClick("label:测试歌曲");
  await app.press("role:menuitem[编辑元数据…]");
  await app.waitFor("text:在线搜索");
  expect(app.value("label:标题")).toBe("测试歌曲");
  await app.type("label:标题", "X");
  await app.waitFor("label:还原标题");
  await app.press("label:还原标题");
  await app.waitFor("label:还原标题", { state: "gone", timeout: 3000 });
  expect(app.value("label:标题")).toBe("测试歌曲");
  await app.press("取消");
  await app.waitFor("text:在线搜索", { state: "gone", timeout: 5000 });
}, 60000);
