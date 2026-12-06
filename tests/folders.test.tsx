// 文件夹页、封面列与侧栏视图切换（原 tests/ui/folders.rs）。
//
// 测试进程没有 `capabilities.fs.read` / `fs.write`：落盘的配置经
// `TestKit.readDataFile` 读，「我喜欢」歌单经 `TestKit.favorites()` 读，删
// 残局目录经 `TestKit.removeDir`；目录存在与否用 `Boot.dirExists`。
import { expect, test } from "nsh/test";
import { Boot, TestKit } from "zeo-native";
import {
  corpusPath,
  doublePress,
  gotoFolders,
  has,
  hasCorpus,
  rootName,
  selected,
  start,
  withPlayLock,
} from "./support";

// 「在列表中显示封面」关掉：曲目表的封面列整列移除——行内封面框与首字占位
// 都不画，开关切回整列恢复；播放条的当前曲目封面不受影响一直显示。设置是
// 全局持久化的，测完开回来。
test("封面关掉时列表行去掉封面列", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    await gotoFolders(app);
    await app.press("zeo-player-test-music");
    await app.waitFor("text:测试歌曲");
    const frame = "role:button[测试歌曲] >> id:cover";
    const img = "role:button[测试歌曲] >> id:cover-img";
    const letter = "role:button[测试歌曲] >> text:测";
    const barImg = "role:button[展开播放页] >> id:cover-img";
    // 默认开：语料曲目带内嵌封面，图片元素在；首字占位垫在底下。
    await app.waitUntil(() => app.count(img) === 1, { timeout: 10000 });
    expect(app.count(letter)).toBe(1);
    // 播起来：播放条的封面不受列表开关影响，断言它一直有图。
    await doublePress(app, "role:button[测试歌曲]");
    await app.waitUntil(() => app.count(barImg) === 1, { timeout: 10000 });
    // 设置 → 封面 → 关掉「在列表中显示封面」：整列没了——图与首字占位都不
    // 画；播放条封面还在。
    await app.press("设置");
    await app.press("id:settings-nav >> role:button[封面]");
    await app.waitFor("role:switch[在列表中显示封面]");
    expect(app.shows("立即重启")).toBe(false);
    await app.press("role:switch[在列表中显示封面]");
    await app.waitFor("立即重启");
    await app.press("label:关闭设置");
    await app.waitUntil(() => app.count(frame) === 0, { timeout: 5000 });
    expect(app.count(img)).toBe(0);
    expect(app.count(letter)).toBe(0);
    // 播放条封面应一直显示。
    expect(app.count(barImg)).toBe(1);
    // 队列弹层的行也没有封面位了（行在，封面槽被移除）。
    await app.press("label:播放队列");
    await app.waitFor("label:关闭播放队列");
    // 列表行 + 队列行。
    expect(app.count("role:button[测试歌曲]")).toBe(2);
    expect(app.count(frame)).toBe(0);
    await app.press("label:关闭播放队列");
    // 开回来（别把关闭状态留给同进程的其他用例）。
    await app.press("设置");
    await app.press("id:settings-nav >> role:button[封面]");
    await app.press("role:switch[在列表中显示封面]");
    await app.waitFor("立即重启", { state: "gone", timeout: 3000 });
    await app.press("label:关闭设置");
    await app.waitUntil(() => app.count(img) === 1, { timeout: 10000 });
    TestKit.pause();
  }), 60000);

// 设置弹窗 →「外观」分类 →「字体」下拉：触发器即当前字体；弹层里有搜索框与
// 预览行，选「系统字体」立即生效并关弹层。
test("字体下拉是可搜索的弹层", async () => {
  const app = await start();
  await app.press("设置");
  await app.press("id:settings-nav >> role:button[外观]");
  await app.waitFor("id:settings-content >> label:字体");
  // 弹层未开时预览行不在屏上。
  expect(has(app, "系统字体 · 歌词 Aa あ")).toBe(false);
  // combobox：在输入框里输入即开并过滤（选中名先被整词替换）。
  await app.type("id:settings-content >> label:字体", "系统");
  expect(has(app, "系统字体 · 歌词 Aa あ")).toBe(true);
  await app.press("label:系统字体");
  // 选完弹层应关闭。
  expect(has(app, "系统字体 · 歌词 Aa あ")).toBe(false);
});

// 文件夹页：左侧目录树只列文件夹（根与子文件夹），右侧默认显示第一个根（含
// 子文件夹）的全部曲目；点子文件夹后右侧换成它子树的文件。
test("文件夹页显示目录树与文件", async () => {
  const app = await start();
  if (!hasCorpus()) return;
  await gotoFolders(app);
  const root = rootName();
  // 默认不打开：根文件夹处于折叠状态，子文件夹 sub 初始不显示
  await app.waitFor(`label:展开 ${root}`, { timeout: 20000 });
  expect(app.texts()).not.toContain("sub");

  // 点击展开根文件夹，子文件夹 sub 出现
  await app.press(`label:展开 ${root}`);
  await app.waitFor("text:sub");

  const t = app.texts();
  expect(t).toContain(rootName());
  for (const label of ["大小", "时长", "格式"]) {
    expect(t).toContain(label);
  }
  // 默认选中根：右侧是它（含子文件夹）的全部曲目。
  await app.waitFor("text:测试歌曲");
  await app.waitFor("text:mono");
  await app.press("sub");
  await app.waitFor("text:mono");
  await app.waitFor("text:short");

  // 头部字段筛选（点「筛选」后展开，布局与智能歌单一致；按钮变为「清除筛选」）
  await app.waitFor("text:筛选");
  expect(app.texts()).not.toContain("符合以下");
  await app.press("筛选");
  await app.waitFor("text:符合以下");
  await app.waitFor("text:匹配 2 首");
  await app.waitFor("text:清除筛选");

  await app.press("label:字段");
  await app.press("role:option[文件名]");
  await app.type("label:值", "mono");
  await app.waitFor("text:mono");
  await app.waitFor("text:匹配 1 首");
  expect(app.texts()).not.toContain("short");

  // 单规则删除按钮：不删行，重置到默认（字段变回艺术家，值清空，匹配数恢复为 2）
  await app.press("label:删除条件");
  await app.waitFor("text:short");
  await app.waitFor("text:匹配 2 首");
  await app.waitFor("text:艺术家");

  await app.type("label:值", "nonexistent");
  await app.waitFor("text:没有符合条件的曲目");
  await app.waitFor("text:匹配 0 首");

  // 点「清除筛选」：重置过滤条件并收起筛选面板，按钮变回「筛选」
  await app.press("清除筛选");
  await app.waitFor("text:short");
  await app.waitFor("text:筛选");
  expect(app.texts()).not.toContain("符合以下");

  // 重新开启筛选，测添加条件与模式切换
  await app.press("筛选");
  await app.waitFor("text:符合以下");
  await app.press("添加条件");
  await app.press("任一");
  await app.press("全部");
  // 多条规则时点删除按钮：删除对应行
  await app.press("label:删除条件 >> nth=0");
  await app.press("清除筛选");
  await app.waitFor("text:筛选");
}, 60000);

// 文件夹页：列表支持单选与多选（Cmd/Ctrl+单击切换、Shift+单击范围选择）。
// 也改共享的 playlists.json：全程持锁串行。
test("文件夹页单选与多选", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    await gotoFolders(app);
    const root = rootName();
    await app.waitFor(`label:展开 ${root}`, { timeout: 20000 });
    await app.press(`label:展开 ${root}`);
    await app.waitFor("text:sub");

    // 切到 sub 目录（内含 mono 与 short 两个曲目）
    await app.press("sub");
    await app.waitFor("text:mono");
    await app.waitFor("text:short");

    const mono = "role:button[mono]";
    const short = "role:button[short]";

    // 初始状态：未选中任何行
    expect(selected(app, mono)).toBe(false);
    expect(selected(app, short)).toBe(false);

    // 单击 mono：单选 mono
    await app.press(mono);
    expect(selected(app, mono)).toBe(true);
    expect(selected(app, short)).toBe(false);
    await app.waitFor("text:已选 1 首（共 2 首）");

    // 单击 short：单选 short（mono 取消选中）
    await app.press(short);
    expect(selected(app, mono)).toBe(false);
    expect(selected(app, short)).toBe(true);
    await app.waitFor("text:已选 1 首（共 2 首）");

    // Cmd / Ctrl + 单击 mono：多选（同时选中 mono 和 short）
    await app.keyboard.down("mod");
    await app.press(mono);
    await app.keyboard.up("mod");
    expect(selected(app, mono)).toBe(true);
    expect(selected(app, short)).toBe(true);
    await app.waitFor("text:已选 2 首（共 2 首）");

    // Cmd / Ctrl + 单击 mono：取消选中 mono，保留 short
    await app.keyboard.down("mod");
    await app.press(mono);
    await app.keyboard.up("mod");
    expect(selected(app, mono)).toBe(false);
    expect(selected(app, short)).toBe(true);
    await app.waitFor("text:已选 1 首（共 2 首）");

    // 单击 mono（设为锚点），然后 Shift + 单击 short：范围选择
    await app.press(mono);
    expect(selected(app, mono)).toBe(true);
    expect(selected(app, short)).toBe(false);
    await app.keyboard.down("shift");
    await app.press(short);
    await app.keyboard.up("shift");
    expect(selected(app, mono)).toBe(true);
    expect(selected(app, short)).toBe(true);
    await app.waitFor("text:已选 2 首（共 2 首）");

    // 多选状态下右键其中一项：保持多选，菜单精简（隐藏单文件专有项）
    await app.rightClick("label:mono");
    await app.waitFor("role:menuitem[播放]");
    await app.waitFor("label:添加到歌单");
    await app.waitFor("role:menuitem[从曲库中删除]");
    await app.waitFor("role:menuitem[删除文件…]");
    // 多选时右键菜单不应出现「编辑元数据…」「重命名文件…」与显示文件项
    expect(app.texts()).not.toContain("编辑元数据…");
    expect(app.texts()).not.toContain("重命名文件…");
    expect(
      app.texts().some((t) => t.startsWith("在访达中显示") || t.startsWith("在资源管理器中显示")),
    ).toBe(false);
    await app.press("label:添加到歌单");
    await app.press("role:menuitem[我喜欢]");
    // 多选添加到歌单应将选中的全部曲目加入歌单。
    await app.waitUntil(
      () => {
        const tracks = TestKit.favorites();
        return tracks.some((p) => p.includes("mono")) && tracks.some((p) => p.includes("short"));
      },
      { timeout: 2000 },
    );

    // 切换文件夹时清空选择状态
    await app.press(rootName());
    await app.waitFor("text:测试歌曲");
    expect(selected(app, "role:button[测试歌曲]")).toBe(false);

    // 单文件右键菜单包含单文件项
    await app.rightClick("label:测试歌曲");
    await app.waitFor("role:menuitem[编辑元数据…]");
    await app.waitFor("role:menuitem[重命名文件…]");
    // 单选时右键菜单应出现显示文件项
    expect(
      app.texts().some((t) => t.startsWith("在访达中显示") || t.startsWith("在资源管理器中显示")),
    ).toBe(true);
    await app.press("role:menuitem[播放]");

    TestKit.pause();
  }), 60000);

// 侧栏下半部：切换视图（歌单/标签/文件夹）选择项保存在全局状态。
test("侧栏视图切换并持久化", () =>
  withPlayLock(async () => {
    const app = await start();
    // 数据目录里 library.json 的 `sidebar_section`（后台写盘，轮询）。
    const saved = (section: string) =>
      JSON.parse(TestKit.readDataFile("library.json") ?? "{}").sidebar_section === section;
    // 打开切换视图下拉
    await app.press("label:切换视图");
    await app.waitFor("role:option[标签]");
    await app.waitFor("role:option[文件夹]");
    // 切到文件夹
    await app.press("role:option[文件夹]");
    await app.waitFor("label:切换视图 >> text:文件夹");
    await app.waitUntil(() => saved("folders"), { timeout: 2000 });

    // 换回歌单（避免影响后续测试环境）
    await app.press("label:切换视图");
    await app.waitFor("role:option[歌单]");
    await app.press("role:option[歌单]");
    await app.waitFor("label:切换视图 >> text:歌单");
    await app.waitUntil(() => saved("playlists"), { timeout: 2000 });
  }));

// 目录树增删改：右键新建 → 磁盘上真建出来并进树（空文件夹也显示）；重命名
// → 路径换名；删除走「移到回收站」确认（先取消后确认）。曲目行右键里有「重
// 命名文件…」。语料是共享的，只动自己建的文件夹。删除 / 改名会整表重写共享
// 的 playlists.json——全程持锁串行。
test("文件夹页目录树增删改", () =>
  withPlayLock(async () => {
    const app = await start();
    if (!hasCorpus()) return;
    await gotoFolders(app);
    const root = rootName();
    await app.waitFor(`label:展开 ${root}`, { timeout: 20000 });
    await app.press(`label:展开 ${root}`);
    await app.waitFor("text:sub");
    const sub = `${corpusPath()}/sub`;
    const made = `${sub}/临时文件夹`;
    const renamed = `${sub}/改名后`;
    for (const p of [made, renamed]) {
      if (Boot.dirExists(p)) {
        // 上次跑挂了的残局先清掉。
        try {
          TestKit.removeDir(p);
        } catch {}
      }
    }

    // 右键树里的 sub：增删改三项都在；「新建子文件夹」开输入弹窗。
    await app.rightClick("label:sub");
    for (const item of ["新建子文件夹…", "重命名…", "删除文件夹…"]) {
      await app.waitFor(`role:menuitem[${item}]`);
    }
    await app.press("role:menuitem[新建子文件夹…]");
    await app.waitFor("label:名称");
    await app.type("label:名称", "临时文件夹");
    await app.press("label:创建");
    await app.waitFor("text:临时文件夹");
    // 新建应在磁盘上建出目录
    expect(Boot.dirExists(made)).toBe(true);

    // 重命名：树行右键 → 重命名… → 输入新名 → 确定；后台改完树刷新。
    await app.rightClick("label:临时文件夹");
    await app.press("role:menuitem[重命名…]");
    await app.waitFor("label:名称");
    await app.clear("label:名称");
    await app.type("label:名称", "改名后");
    await app.press("role:button[重命名]");
    await app.waitFor("text:改名后");
    // 重命名应改磁盘上的目录名
    expect(Boot.dirExists(renamed) && !Boot.dirExists(made)).toBe(true);

    // 删除：确认弹窗先取消（目录还在），再确认（没了）。
    await app.rightClick("label:改名后");
    await app.press("role:menuitem[删除文件夹…]");
    await app.waitFor("role:button[移到回收站]");
    await app.press("label:取消");
    await app.waitFor("role:button[移到回收站]", { state: "gone", timeout: 2000 });
    expect(Boot.dirExists(renamed)).toBe(true);
    await app.rightClick("label:改名后");
    await app.press("role:menuitem[删除文件夹…]");
    await app.press("role:button[移到回收站]");
    await app.waitFor("text:改名后", { state: "gone", timeout: 5000 });
    // 确认删除后目录应没了
    expect(Boot.dirExists(renamed)).toBe(false);

    // 曲目行右键菜单里有「重命名文件…」，弹窗能开能取消（不动共享文件）。
    await app.waitFor("text:mono");
    await app.rightClick("label:mono");
    await app.press("role:menuitem[重命名文件…]");
    await app.waitFor("label:名称");
    await app.press("label:取消");
  }), 60000);
