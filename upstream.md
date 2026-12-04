# 待上游（NSH）

Workarounds live in the app; don't patch NSH crates locally. When a limitation is fixed upstream, remove the workaround and the entry. New limitations go here (not `AGENTS.md`); code comments point here as `upstream.md`.

Removed in 0.8.1: Windows `backdropFilter` partial-repaint bright rectangle (fixed in longbridge/nsh#3986 — `bar` now enables `backdrop_blur` and translucent `theme::bar()` on Windows too); `nsh-testing` `input_text` vs raw input text (resolved via `Screen::input_field_text` added in 0.8.0 — `tests/ui/views.rs` now asserts the cleared query directly).

## 测试驱动（nsh-testing）

- **无头 `press_key` 只在 Linux 环境把硬件按键递给聚焦视图。** `on_key_down` / `capture_keys` / `KeyCapture`（#1590）上游已支持：设置页录键是一个聚焦的隐形视图经 `on_key_down` 收键（`shortcuts.rs` 的 `key_recorder`）。但 `headless/keyboard.rs` 的 `delivers_raw_input` 只认 `Os::Linux`（非终端）——录键用例要 `start_on(Os::Linux)`（`tests/ui/settings.rs`），macOS / Windows 环境下聚焦视图收不到原始按键、只能走键位表派发。
- **无头 `right_click` 只发 `ContextMenu` + `MouseUp`，没有次级按压。** 0.5.0 起真机上次级点击已纳入 PressOutside（#1544），但无头驱动的 `rightClick` 不产生 `MouseDown`——开着的弹层收不到 PressOutside，「右键点空处关菜单」在无头里测不出来；测试用主按压覆盖同一条关闭路径（`tests/ui/views.rs`）。希望无头 `right_click` 补发次级按下 / 抬起，让 PressOutside 的次级路径可测。
- **滑块的 `label:` 要落在响应件本身，且零尺寸视图不上屏。** 无头测试的 `drag` / `press` 把手势送进「命中视图自身 + 祖先」的链——`label:` 标在滑块外面的包裹视图时，盖在里面的 `nsh_base::slider` 是**子级**不在链里、收不到手势（EQ 推子曾因此拖不动）；`accessibility_label` 要标给原生件（落在 thumb 上）。另外零尺寸视图不进场景树，`thumb` 不能 `size(0)`——隐形也要留命中区（24pt），否则无障碍角色与 `label:` 匹配一起没。

## 引擎与控件（nsh-core / nsh-base）

- **自定义表头不随列集变化重渲染。** `data_table/view.rs` 的 `title_content` 在 `dynamic` 里经 `RefCell`（`st.borrow().defs.get(def)`、`title(def)`）取 key / 标题，只订阅渲染器、排序与选中——`columns` 换了一组（显示列增删）后，已有位置的表头格仍是旧 key / 标题，新列插在中间时标题错位、末列重复。应用侧（`ui-view-metadata` 的 `table.rs` `render_head`）按 `cell.column` 从 `visible_cols` 响应式推出当前列、只重建该格。希望上游让 `defs` 变化通知该 `dynamic`。
- **`DataTable` 列宽调整逐像素触发全局重排，且没有全高竖线导轨。** 上游 `data_table::controller.rs` 在 `resize_move` 时每一微小像素位移均直接 `set_width` 并 `bump_layout`，导致当前视口内全部行与列单元格在拖拽期间每帧重新计算 `left`/`w`/`app_class` 并重算文本（数万单元格密集计算导致拖拽卡顿）；此外 `classes.resize_handle` 仅作用于表头单元格内（36pt 高度），在表头溢出裁剪下无法穿透至表体呈现贯穿全表的全高竖线。ZeoPlayer 在应用侧通过 `resizable_columns(false)` 屏蔽上游实时拖拽，改由 `render_header_cell` 在表头单元格右缘挂载手势把手：拖拽期间仅响应式更新跨越全表的绝对定位竖向导轨位置（`guide_line_x`，零表体重排重绘，120 FPS 顺滑无阻），鼠标松开时才统一计算最终列宽并一次性更新 `col_widths`（支持双击把手还原默认宽度，列宽下限 50pt）。导轨位置由把手右缘反推（`e.page + (14 - e.location)`——把手 14pt 宽贴表头单元格右缘即列线，落点在把手内的坐标随抓握点变，须用 location 校正而非直接取指针 x；把手内 2pt 指示条设 `pointer_events(None)` 保证落点 target 恒为把手）。
- **平台保留键录不到。** `on_key` 对平台保留键（macOS 的 `mod+q` / `cmd+alt+h` / `ctrl+cmd+f`，Windows 的 Ctrl+Q / Alt+F4 / F11）注册即 panic，`ViewKeys` 是 `pub(crate)` 无法绕过校验（`00cfb08` 复核：`on_key_with` 仍经 `Keystroke::reserved` 拒绑）。⌘Q / Ctrl+Q / 退出菜单已由 `on_quit_request`（#1768，上游已支持）并入「关闭窗口」设置——窗口在时按设置询问 / 最小化到托盘 / 退出，已在托盘时直退（`zeo_shell::quit_requested`）；其余保留键（`cmd+alt+h` / `ctrl+cmd+f` / Alt+F4 / F11）仍不可观察、不可绑定。希望上游让 `KeyOptions` 能显式声明 `capture_reserved` 的绑定。
- **媒体控制键走不了全局快捷键 API。** 0.5.0 起已接入 `element::desktop::register_global_shortcut`（#1489 已由 #1562 关闭）：`GLOBAL_ACTIONS` 列出的动作在设置 →「快捷键」→「全局快捷键」可绑，默认全不绑，窗口外 / 隐藏到托盘也生效（`install` 的 effect 按 `s.global_keybinds` 全撤重绑；捕获改绑期间联动 `s.key_capture` 先注销，不然按到自己注册过的键会先触发动作而不是被捕获）。但上游 `keymap` 的 `Key` 没有媒体键变体——播放 / 暂停、上一首、下一首的**媒体键**走不了这个 API：Windows 仍靠自有低级键盘钩子（`window/windows.rs` 的 `media_hook_thread`，与 AIMP 等在同一层争抢，`RegisterHotKey` 语义不同），macOS 靠系统媒体会话。想绑「键盘上没有媒体键时的全局播放控制」的用户可以给播放动作绑普通全局组合键。
- **滑块 `step` 把指针位置也吸附到步进格，宽滑条拇指按百分比跳格。** `nsh-base` 的 slider 用同一个 `step` 干两件事：键盘 / 无障碍步进，以及把指针位置换算出的值 `Range::snap` 到步进格——`pending`（thumb 与填充原生跟手的来源）就是吸附后的值。0..1 的滑块步进给 1%（0.01）时，96pt 的播放条音量键每格约 1pt 看不出来，全屏播放页 ~250pt 的音量条与 ~326pt 的波形区每格 2.5–3.3pt，thumb / 波形头在指针连续移动时一格一格跳，观感是「拖拽卡顿」。上游 `step` 给 0（非正数）即关掉吸附、指针走任意位置，键盘步进退到 `FREE_STEP` = 1% 的默认——与本应用要的键盘步长正好一致，故 `ui-components` 的 `slider`（HORIZONTAL / VERTICAL）与 `scrub` 覆盖层统一直接 `.step(0.0)`；EQ 推子的 0.5 dB 是真实语义刻度，保留非零。希望上游把「指针吸附」与「键盘步进」拆成两个 prop。
- **macOS 单行 input 文字在框内观感偏下。** NSTextField 的单元格把文字压得略低于几何中心，行盒居中后整行读上去低约 1pt。应用侧在 `ui-components` 的 `text_input()`（`input.rs`）加 `.pb(2)`（仅 macOS）——底边距收掉内容盒下半 2pt，居中行被抬高约 1pt。Windows 的 RichEdit（`text_input.rs` 的 `inset()` 按行高居中）落位已正，同样抬高反而显得文字偏上，故按平台分流、Windows 不加。上游若按基线 / 字形墨水（而非行盒中心）摆放单行文字，可撤。
- **组件自己的 Esc 键位层盖过弹层的 `on_cancel`。** nsh-base `data_table` 在行按下时 `set_focus(true)`（`controller.rs::press_hit`），`focused` 为真期间 `bind_keys` 注册包括 `escape` 的视图键位：第一下 Esc 清它的内置选中，第二下 `set_focus(false)` 放键盘——都被 keymap 消费，不落到 `back`，模态的 `on_cancel` 直到第三下才收到 Esc（点行选曲后开弹窗按 Esc 要按三次）。`focused` 是组件内部信号、与实际键盘焦点无关，`ElementRef::focus` 把焦点移进弹窗并不能清掉它。应用侧在 `ui-components` 的 `modal` 里 `on_key_with("escape", { pass_through, over_focused: OverFocused::Always }, |_| {})`——`over_focused`（#2755，上游为「应用接管聚焦组件键位」给的正式机制；0.8.0 起是枚举，`Always` 即旧的 `true`，`Pointer` 只管指针聚焦控件的 Enter / Space、对 Esc 无效）把这条绑定排在组件键位之后查找、先命中，组件不再消费 Esc；pass_through 把键放回默认路径（`back` → `on_cancel`），Esc 一次即关，录键等下层消费者也照常收键。覆盖层的 `onCancel` 绑定仍排在所有视图绑定之后，弹层里开着下拉 / 菜单时 Esc 照旧先收弹层。剩余缺口：组件键位层本身仍照常在弹层下方消费别的键——只接管了 Esc；`#2794` 另让弹层内聚焦内容的 `captureKeys` 先于 `onCancel` 拿 Esc，与本条不同向（是弹层内容拿键，不是底下的组件让键）。

## macOS

- **普通 view 的 `filter: blur()` 不绘制。** `nsh-platform-macos`（0.5.0 复核未变）只在 `image` 元素解码位图时烘入滤镜（`src/image.rs` 读 `style.effects.filters` 与 `ImageProp::BlurRadius` 进 `Decoding.blur`）；容器 view 的 `e.filters` 只认 `Opacity` / `Brightness` / `DropShadow`，`Filter::Blur` 被忽略。全屏播放的模糊背景因此在 macOS 用 `image().blur_radius(..)`（`crates/ui-now-playing/src/lib.rs`；层上同时挂的 `st.blur` 在那里被忽略、无副作用）。希望上游让任意 view 的内容模糊生效（或明确文档限定 image）。

## Windows

- **`scrollbar` 传布尔画的是不可拖拽的平台指示条（#2913 后续）。** 平台指示器 `indicator_thumb` 的 `hit() → false`——纯绘制、无抓取路径，按在滑块上等于点文本；要可拖拽的条须传 `scrollbar={theme}`（内置 `Scrollbar` 视图，`press_track`/`drag_by` → `Command::ScrollTo`）。希望上游给平台指示器补抓取路径。

## 第三方依赖

- **lofty 经通用 `Tag` 读写 APE 标签（.ape / .wv / .mpc）时丢图片（非 NSH，lofty 0.25.5）。** 读：`ApeTag::split_tag` 把 `Cover Art (…)` 二进制条目留在格式专属余项里，`Tag::pictures()` 恒空；写：`TaggedFile::save_to_path` 走 `tagitems_into_ape`，只写映射得上的文本条目——新封面写不进去，文件里原有的封面与其它专属条目还会被抹掉。应用在 `zeo_metadata` 里绕开：读用 `read::tag_pictures`（转回 `ApeTag` 按 `APE_PICTURE_TYPES` 取），写完通用保存后再用 `ApeTag::from(tag)`（并回余项）+ `ApeTag::save_to_path` 重写一遍 APE 标签（`write/atomic.rs` 的 `save_ape_tag`）。上游让通用写入走 `merge_tag`（带图片与余项）、读取时把图片条目转进 `pictures` 后可删。
- **playwire 的 Windows SMTC 缩略图只收远程 URI，不收本地文件（非 NSH，playwire 2.1.0 复核未变）。** `SmtcBackend::apply_metadata` 走 `RandomAccessStreamReference::CreateFromUri`，WinRT 只收 http(s) / ms-appx / ms-appdata——`file://` 进去缩略图恒空；若 `CreateFromUri` 对 `file:` 抛错，`apply_metadata` 还会在 `Update()` 之前退出、标题 / 艺术家也不提交。应用在媒体线程绕开它（`crates/engine/src/media.rs` 的 `smtc_thumbnail`）：`GetForWindow(hwnd)` 拿同一 SMTC 单例的 `DisplayUpdater`，`StorageFile` + `CreateFromFile` 直投缓存封面并替它 `Update()`（顺带把没提交的元数据落盘）。上游若给出本地文件 / 流式缩略图入口（`CreateFromFile` 或 `CreateFromStream`），撤掉这块。
