# 待上游（NSH）

Workarounds live in the app; don't patch NSH crates locally. When a limitation is fixed upstream, remove the workaround and the entry. New limitations go here (not `AGENTS.md`); code comments point here as `upstream.md`. (0.11.0 复核：已移除 `Menu` 关闭时信号写入告警及 `PlaylistSidebar.tsx` 绕过；Windows `DataTable` 表体 Shift + 滚轮已由 `controller::wheel_points` 修复。)

## 测试驱动（nsh-testing）

- **无头 `press_key` 只在 Linux 环境把硬件按键递给聚焦视图。** `on_key_down` / `capture_keys` / `KeyCapture`（#1590）上游已支持：设置页录键是一个聚焦的隐形视图经 `onKeyDown` 收键（`src/features/shortcuts/ShortcutsSection.tsx` 的 `KeyRecorder`）。但 `headless/keyboard.rs` 的 `delivers_raw_input` 只认 `Os::Linux`（非终端）——录键用例要 `start({ platform: "linux" })`（`tests/settings.test.tsx`），macOS / Windows 环境下聚焦视图收不到原始按键、只能走键位表派发。
- **滑块的 `label:` 要落在响应件本身，且零尺寸视图不上屏。** 无头测试的 `drag` / `press` 把手势送进「命中视图自身 + 祖先」的链——`label:` 标在滑块外面的包裹视图时，盖在里面的 nsh/base `Slider` 是**子级**不在链里、收不到手势（EQ 推子曾因此拖不动）；`accessibilityLabel` 要标给原生件（落在 thumb 上，见 `src/components/ui/Slider.tsx`）。另外零尺寸视图不进场景树，`thumb` 不能 `size(0)`——隐形也要留命中区（24pt），否则无障碍角色与 `label:` 匹配一起没。

## 引擎与控件（nsh-core / nsh-base）

- **`DataTable` 表头不响应横向滚轮（0.11.0 复核）。** #6653
- **平台保留键录不到。** `on_key` 对平台保留键（macOS 的 `mod+q` / `cmd+alt+h` / `ctrl+cmd+f`，Windows 的 Ctrl+Q / Alt+F4 / F11）注册即 panic，`ViewKeys` 是 `pub(crate)` 无法绕过校验（0.10.0 复核：`on_key_with` 仍经 `Keystroke::reserved` 拒绑）。⌘Q / Ctrl+Q / 退出菜单已由 `on_quit_request`（#1768，上游已支持）并入「关闭窗口」设置——窗口在时按设置询问 / 最小化到托盘 / 退出，已在托盘时直退（`src/features/window/index.ts` 的 `requestQuit`）；其余保留键（`cmd+alt+h` / `ctrl+cmd+f` / Alt+F4 / F11）仍不可观察、不可绑定。希望上游让 `KeyOptions` 能显式声明 `capture_reserved` 的绑定。
- **媒体控制键走不了全局快捷键 API。** 0.5.0 起已接入 `element::desktop::register_global_shortcut`（#1489 已由 #1562 关闭）：`GLOBAL_ACTIONS` 列出的动作在设置 →「快捷键」→「全局快捷键」可绑，默认全不绑，窗口外 / 隐藏到托盘也生效（`src/features/shortcuts/bindings.ts` 的 effect 按 `globalKeybinds()` 全撤重绑；捕获改绑期间联动 `keyCapture` 先注销，不然按到自己注册过的键会先触发动作而不是被捕获）。但上游 `keymap` 的 `Key` 没有媒体键变体——播放 / 暂停、上一首、下一首的**媒体键**走不了这个 API：Windows 仍靠自有低级键盘钩子（`crates/shell/src/windows.rs` 的 `media_hook_thread`，与 AIMP 等在同一层争抢，`RegisterHotKey` 语义不同；窗口 `onFocusChange` 经 `Shell.rehookMediaKeys` 把钩子挪回链首），macOS 靠系统媒体会话。想绑「键盘上没有媒体键时的全局播放控制」的用户可以给播放动作绑普通全局组合键。

## macOS

- **隐藏到托盘后从 Dock 重开会多出白窗（NSH 0.11.0）。** `nsh-platform-macos/src/app.rs` 的 `dock_reopen` 在 `hasVisibleWindows` 为假时会显示 `running.window`（宿主窗口），而 `reopen` 监听器又会显示 `<Window id="main">`。两者是不同的原生窗口。`src/features/window/index.ts` 在 macOS 用 `Menu.perform('hide')` 隐藏应用，让 AppKit 在重开回调之前恢复主窗口；`src/App.tsx` 在重新聚焦时也恢复 UI，覆盖 ⌘Tab 切回。待上游对显式窗口仅派发 `reopen` 后可恢复 `WindowRef.hide()`。

- **Dock 重开会在 JS 收到 `reopen` 之前先将隐藏窗口直接显示出来（0.11.0 引入）。** `nsh-platform-macos` 0.11.0 的 `applicationShouldHandleReopen:hasVisibleWindows:`（`app.rs`）在没有可见窗口时会同步调用 `window.makeKeyAndOrderFront(None)`，随后才异步向引擎投递 `WindowEvent::Reopen`。应用在隐藏到托盘时会卸载 `<MainLayout />` 以释放内存；若同时启用 `<Window transparent>`（`isOpaque = false`、`clearColor`、无子视图），macOS 15 生产构建下从 Dock 重开会先显示一个完全透明的空窗口再挂载 `NSVisualEffectView` 与阴影视图，导致窗体外出现偏离位置的黑色色块（而最小化恢复不卸载 UI、托盘双击会在同一事务内先挂载再显示，因此不触发）。应用侧改用不透明的 `<Window backdrop>`（`nsh-platform-macos` 0.11.0 的 `window_look` 已支持在 `isOpaque = true` 下透过 `NSVisualEffectView` 混合背景），并把 `NSVisualEffectView` 留在窗口容器层不随托盘卸载（`src/features/appearance/useAppearance.ts`）。希望上游在 `applicationShouldHandleReopen:` 交付 `reopen` 时给应用留出不提前 `makeKeyAndOrderFront` 的选项。

## Windows

- **透明窗口的 `backdropFilter` 会透出未模糊的文字。** NSH 0.10.0 的 `decor.rs::draw_backdrop` 用 `D2D1_COMPOSITE_MODE_SOURCE_OVER` 将模糊结果叠回原图。Mica / 亚克力下页面背景半透明，模糊结果也带透明度，原图字形仍可见。`src/features/player/PlayerBar.tsx` 在播放栏底色之上、控件之下再做一次局部背景模糊。上游支持在裁剪区内替换原图后可移除第二层。
- **Rust 侧拿不到窗口的原生句柄（HWND / NSView）。** `nsh_core` 的 `WindowRef` 只有 NSH 自己的状态与请求，没有暴露底层窗口句柄；而 playwire 的 Windows 媒体会话必须 `PlayerConfig::hwnd(...)` + `GetForWindow(hwnd)` 才能挂到窗口上（见下面 playwire 一条）。应用侧 `crates/shell/src/windows.rs` 用 `EnumWindows` 找本进程的顶层 `NshWindow` 窗口，把 HWND 交给 `zeo_engine::set_hwnd`——不子类化、不改窗口行为。希望上游给 `WindowRef` 一个原生句柄入口，或让媒体会话能自带窗口句柄。
- **Windows `<Window backdrop>` 只在窗口初次创建时建立合成交换链。** `nsh-platform-windows` 0.10.0（`app_window::open`）仅在窗口以 `backdrop != Backdrop::None`（且 Windows 11 22H2+）打开时才附带 `WS_EX_NOREDIRECTIONBITMAP` 并创建 `Composition` 交换链，后续通过 `SetAttributes` 从 `none` 切到 `window` / `popover` 无法补建 `composition`。应用侧（`src/features/appearance/useAppearance.ts`）记录启动时的初始材质，Windows 上从 `none` 开启材质时保持不透明并在设置页提示重启生效（`Application.restart()`）。希望上游支持在运行时动态切换进出透明/材质合成模式。

## 第三方依赖

- **lofty 经通用 `Tag` 读写 APE 标签（.ape / .wv / .mpc）时不处理图片（非 NSH，lofty 0.26.0 复核）。** 读：`ApeTag::split_tag` 只把有 `ItemKey` 的条目转进通用 `Tag`，`Cover Art (…)` 二进制条目留在私有的格式专属余项（`companion_tag`）里，`Tag::pictures()` 恒空；写：0.26 起通用保存会带上余项（lofty#793），纯文本编辑不再抹掉原有封面与专属条目，但 `as_tag_ref` 仍不写 `Tag::pictures()`——新封面写不进去，旧封面随余项原样写回。应用在 `zeo_metadata` 里绕开：读用 `read::tag_pictures`（转回 `ApeTag` 按 `APE_PICTURE_TYPES` 取），仅在改封面时于通用保存后用 `ApeTag::from(tag)` 清掉全部图片键、写入通用 `Tag` 的图片再存一遍（`write/atomic.rs` 的 `save_ape_cover`）。上游读取时把图片条目转进 `pictures`、通用写入带上 `pictures` 后可删。
- **playwire 的 Windows SMTC 缩略图只收远程 URI，不收本地文件（非 NSH，playwire 2.2.0 复核未变）。** `SmtcBackend::apply_metadata` 走 `RandomAccessStreamReference::CreateFromUri`，WinRT 只收 http(s) / ms-appx / ms-appdata——`file://` 进去缩略图恒空；若 `CreateFromUri` 对 `file:` 抛错，`apply_metadata` 还会在 `Update()` 之前退出、标题 / 艺术家也不提交。应用在媒体线程绕开它（`crates/engine/src/media.rs` 的 `smtc_thumbnail`）：`GetForWindow(hwnd)` 拿同一 SMTC 单例的 `DisplayUpdater`，`StorageFile` + `CreateFromFile` 直投缓存封面并替它 `Update()`（顺带把没提交的元数据落盘）。上游若给出本地文件 / 流式缩略图入口（`CreateFromFile` 或 `CreateFromStream`），撤掉这块。
