// 元数据页的批量面板与工具弹窗（原 ui-view-metadata 的 panel/tests.rs 组件测试）。
// 只验交互，不写盘（语料是共享的）。
import { expect, test } from "nsh/test";
import { hasCorpus, start } from "./support";

async function openMetadata(width = 1400, height = 900) {
  const app = await start({ width, height });
  await app.press("元数据");
  await app.waitFor("label:全选");
  await app.waitFor("text:测试歌曲");
  return app;
}

// 批量面板：草稿没动时「应用」不可按；字段切「用已有值」换成已有值下拉、可按；
// 「全部设为」一次切换所有字段；封面选「移除」也算改动。
test("批量面板三态与全部设为", async () => {
  if (!hasCorpus()) return;
  const app = await openMetadata();
  await app.press("label:全选");
  await app.waitFor("text:批量修改");
  await app.waitFor("label:标题输入");
  expect(app.enabled("label:应用批量修改")).toBe(false);

  // 侧栏也有「艺术家」：取面板里那个模式下拉。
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

// 「重命名模板」：空模板不可按；点预设整个替换、点占位符追加；✕ 收弹窗。
// 「乱码修复」点开预览、「取消」收掉。
test("重命名模板与乱码修复弹窗", async () => {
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
  // 原文件名模板：渲染后都不变——没有可改的，按钮禁用。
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

// 「转换格式」：默认 FLAC 同目录，预览标出与源相同的会跳过、无损显示位深；换成 WAV
// 后改写扩展名；另存到文件夹未选时不能开始。
test("转换格式弹窗预览", async () => {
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
  // 选项是页面级的：还原成默认，别影响别的用例。
  await app.press("label:输出位置");
  await app.press("role:option[与源文件同目录]");
  await app.press("label:目标格式");
  await app.press("role:option[FLAC]");
  await app.press("完成");
  await app.waitFor("text:转换 1 首", { state: "gone", timeout: 5000 });
}, 60000);

// 批量面板「文件」节：导出歌词 / 封面各开自己的弹窗；另存模式才出现文件名模板。
test("导出弹窗", async () => {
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

// 「批量自动匹配」：选中才可点；打开后列出配置与空态，「取消」关掉。
test("批量自动匹配弹窗", async () => {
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

// 「编辑元数据」弹窗：右键打开，字段预填，改了出「已修改」，还原后消失；取消关掉。
test("编辑元数据弹窗", async () => {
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
