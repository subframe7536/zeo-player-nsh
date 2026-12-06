// 设置 →「关于」各节（原 ui-view-settings 的 about.rs）：应用信息、应用更新（检查 /
// 下载 / 安装 / 重启，`nsh/updater`）、更新地址镜像、代理服务器、欢迎指南；以及启动
// 自动检查到新版本时弹的「发现新版本」。
import { appInfo, computed, effect, openUrl, Scroll, signal, Text, untracked, View } from "nsh";
import { Progress } from "nsh/base";
import { Updater } from "zeo-native";
import { TextButton } from "../../ui/components/Button";
import { DialogContent, DialogFooter, DialogHeader, Modal, Select, Switch } from "../../ui/components/Form";
import { TextInput } from "../../ui/components/TextInput";
import { fg, likeRed, muted, mutedFg, primary } from "../../ui/theme";
import {
  checkUpdate,
  config,
  downloadAndInstall,
  openWelcome,
  restartToUpdate,
  setConfig,
  setSettingsOpen,
  update,
  updatePrompt,
  updatesSupported,
  type UpdateState,
} from "../../store";
import { PrefRow, SettingSection } from "./widgets";

/** 项目主页（`nsh.json` 的 `updater.github` 同源）。 */
const REPO = "https://github.com/subframe7536/zeo-player-nsh";

/** 字节数的人读写法。 */
function bytes(n: number): string {
  return n >= 1 << 20 ? `${(n / 1048576).toFixed(1)} MB` : `${(n / 1024).toFixed(0)} KB`;
}

function statusText(u: UpdateState): string {
  switch (u.kind) {
    case "idle":
      return "尚未检查";
    case "checking":
      return "检查更新中…";
    case "current":
      return "已是最新版本";
    case "available":
      return `发现新版本 v${u.version}`;
    case "downloading":
      return u.total != null && u.total > 0
        ? `正在下载 ${Math.min(100, (u.received / u.total) * 100).toFixed(0)}% · ${bytes(u.total)}`
        : `正在下载 ${bytes(u.received)}`;
    case "ready":
      return `v${u.version} 已安装，重启后生效`;
    case "error":
      return `更新失败：${u.message}`;
  }
}

/** 「应用信息」：名称、版本、bundle id、项目地址。 */
export function AppSection() {
  const info = appInfo();
  return (
    <SettingSection
      title="应用信息"
      body="本地音乐播放器。"
      action={<TextButton variant="outline" size="sm" label="项目主页" onPress={() => void openUrl(REPO)} />}
    >
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 15, lineHeight: 15, fontWeight: "600", color: fg() }}>
          {`${info.name ?? "ZeoPlayer"}  v${info.version ?? ""}`}
        </Text>
        <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>{`构建 ${info.version ?? ""} · ${info.id ?? ""}`}</Text>
      </View>
    </SettingSection>
  );
}

/** 「应用更新」的操作按钮（随状态变）。 */
function UpdateAction() {
  return (
    <Each of={[update().kind]}>
      {() => {
        const u = untracked(update);
        switch (u.kind) {
          case "checking":
            return <TextButton variant="outline" size="sm" label="检查中…" disabled onPress={() => {}} />;
          case "downloading":
            return (
              <TextButton
                variant="outline"
                size="sm"
                label={
                  u.total != null && u.total > 0 ? `下载中 ${((update() as { received: number }).received / u.total * 100).toFixed(0)}%` : "下载中…"
                }
                disabled
                onPress={() => {}}
              />
            );
          case "available":
            return u.canInstall ? (
              <TextButton variant="default" size="sm" label="下载并安装" onPress={downloadAndInstall} />
            ) : (
              <TextButton variant="outline" size="sm" label="打开下载页" onPress={() => void openUrl(u.url)} />
            );
          case "ready":
            return <TextButton variant="default" size="sm" label="重启并更新" onPress={restartToUpdate} />;
          default:
            return <TextButton variant="outline" size="sm" label="检查更新" onPress={() => checkUpdate()} />;
        }
      }}
    </Each>
  );
}

/** 「应用更新」：状态、版本说明、自动检查开关、更新地址。 */
export function UpdateSection() {
  const supported = updatesSupported();
  return (
    <SettingSection
      title="应用更新"
      body="从 GitHub Releases 检查与下载，校验后原地替换。"
      action={supported ? <UpdateAction /> : undefined}
    >
      {supported ? (
        <>
          <Text class="tabular-nums" style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
            {statusText(update())}
          </Text>
          <If when={update().kind === "available" && (update() as { notes: string | null }).notes != null}>
            <Text style={{ numberOfLines: 3, fontSize: 12, color: mutedFg() }}>
              {(update() as { notes: string | null }).notes ?? ""}
            </Text>
          </If>
          <PrefRow
            title="自动检查更新"
            desc="启动时后台检查一次。"
            checked={config().auto_check_updates}
            onChange={(v) => setConfig("auto_check_updates", v)}
          />
        </>
      ) : (
        <Text style={{ fontSize: 13, color: mutedFg() }}>开发运行没有更新渠道；打包构建从 GitHub Releases 检查新版本。</Text>
      )}
      <MirrorBlock />
    </SettingSection>
  );
}

/** 自定义更新地址（完整 GitHub 镜像前缀）；下方实时预览拼出的完整地址。 */
function MirrorBlock() {
  const current = () => (config().update_mirror as string | null | undefined) ?? "";
  const draft = signal(untracked(current));
  const saved = computed(current);
  effect(() => draft.set(saved()));
  const error = signal<string | null>(null);
  const commit = () => {
    const raw = untracked(draft);
    try {
      const norm = Updater.validateMirror(raw);
      error.set(null);
      const normalized = norm ?? "";
      if (normalized !== raw) draft.set(normalized);
      if (normalized !== untracked(current)) setConfig("update_mirror", norm);
    } catch (e) {
      error.set(String(e instanceof Error ? e.message : e));
    }
  };
  const reset = () => {
    error.set(null);
    draft.set("");
    if (untracked(current) !== "") setConfig("update_mirror", null);
  };
  const preview = computed(() => Updater.mirrorPreview(draft()));
  return (
    <View style={{ gap: 8 }}>
      <View style={{ gap: 4 }}>
        <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: "500", color: fg() }}>更新地址</Text>
        <Text style={{ fontSize: 12, color: mutedFg() }}>
          留空使用官方 GitHub；自定义镜像请填写完整前缀（末尾的 / 会自动去掉），请求时拼成 &lt;前缀&gt;/&lt;user&gt;/&lt;repo&gt;/...。
        </Text>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
        <TextInput
          small
          accessibilityLabel="更新地址"
          placeholder="https://github.com"
          value={draft()}
          style={{ flex: 1, minWidth: 200 }}
          onChange={(e) => {
            draft.set(e.value);
            if (untracked(error) != null) error.set(null);
          }}
          onSubmit={commit}
          onBlur={commit}
        />
        <TextButton
          variant="outline"
          size="sm"
          label="恢复默认"
          disabled={draft().trim() === "" && current() === ""}
          onPress={reset}
        />
      </View>
      <If
        when={error() != null}
        else={
          <If when={preview() != null}>
            <Text style={{ numberOfLines: 1, fontSize: 12, lineHeight: 12, color: mutedFg() }}>{`示例：${preview() ?? ""}`}</Text>
          </If>
        }
      >
        <Text style={{ fontSize: 12, lineHeight: 12, color: likeRed() }}>{error() ?? ""}</Text>
      </If>
    </View>
  );
}

const PROXY_MODES: [string, string][] = [
  ["system", "系统代理"],
  ["custom", "自定义"],
  ["direct", "直连"],
];

/** 代理服务器：仅用于应用更新——系统代理 / 自定义 / 直连。 */
export function ProxySection() {
  const proxy = () => config().proxy;
  const draft = signal(untracked(proxy).url ?? "");
  const savedUrl = computed(() => proxy().url ?? "");
  effect(() => draft.set(savedUrl()));
  const error = signal<string | null>(null);
  // 系统代理探测：undefined = 检测中。
  const detected = signal<string | null | undefined>(undefined);
  const detect = () => {
    detected.set(undefined);
    void Updater.detectSystemProxy().then((r) => detected.set(r));
  };
  detect();
  const commitUrl = () => {
    const raw = untracked(draft);
    const t = raw.trim();
    if (t === "") {
      error.set(null);
      if (raw !== "") draft.set("");
      if ((untracked(proxy).url ?? "") !== "") setConfig("proxy", { mode: "custom", url: "" });
      return;
    }
    try {
      const normalized = Updater.validateProxy(t);
      error.set(null);
      if (normalized !== raw) draft.set(normalized);
      if (normalized !== (untracked(proxy).url ?? "") || untracked(proxy).mode !== "custom") {
        setConfig("proxy", { mode: "custom", url: normalized });
      }
    } catch (e) {
      error.set(String(e instanceof Error ? e.message : e));
    }
  };
  return (
    <SettingSection
      title="代理服务器"
      body="仅用于应用更新的检查与下载。支持跟随系统代理、自定义代理或直连。"
      action={
        <Select
          current={PROXY_MODES.find(([m]) => m === proxy().mode)?.[1] ?? "系统代理"}
          label="代理模式"
          width={120}
          options={PROXY_MODES.map(([mode, label]) => ({
            label,
            pick: () => {
              error.set(null);
              const cfg = untracked(proxy);
              if (cfg.mode !== mode) {
                setConfig("proxy", { ...cfg, mode });
                if (mode === "system") detect();
              }
            },
          }))}
        />
      }
    >
      <Each of={[proxy().mode]}>
        {(mode) =>
          mode() === "system" ? (
            <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 12, color: mutedFg() }}>
                  {detected() === undefined
                    ? "正在检测系统代理…"
                    : detected() != null
                      ? `当前系统代理：${detected()}`
                      : "未检测到系统代理，将直接连接。"}
                </Text>
              </View>
              <TextButton variant="outline" size="sm" label="重新检测" onPress={detect} />
            </View>
          ) : mode() === "custom" ? (
            <View style={{ gap: 6 }}>
              <TextInput
                small
                accessibilityLabel="代理服务器地址"
                placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:7891"
                value={draft()}
                style={{ width: "100%" }}
                onChange={(e) => {
                  draft.set(e.value);
                  if (untracked(error) != null) error.set(null);
                }}
                onSubmit={commitUrl}
                onBlur={commitUrl}
              />
              <If
                when={error() != null}
                else={
                  <Text style={{ fontSize: 12, color: mutedFg() }}>
                    支持 http://、https://、socks5://；省略协议时默认按 http:// 处理，留空则直连。
                  </Text>
                }
              >
                <Text style={{ fontSize: 12, lineHeight: 12, color: likeRed() }}>{error() ?? ""}</Text>
              </If>
            </View>
          ) : (
            <Text style={{ fontSize: 12, color: mutedFg() }}>应用更新不使用代理，直接连接。</Text>
          )
        }
      </Each>
    </SettingSection>
  );
}

/** 「欢迎指南」：关掉设置，重新打开首次启动的引导页。 */
export function WelcomeSection() {
  return (
    <SettingSection
      title="欢迎指南"
      body="重新查看首次启动的引导页。"
      action={
        <TextButton
          variant="outline"
          size="sm"
          label="重新查看"
          onPress={() => {
            setSettingsOpen(false);
            openWelcome();
          }}
        />
      }
    />
  );
}

/** 下载进度：百分比 + 进度条。 */
function ProgressBar(props: { received: number; total: number | null }) {
  const fraction = () => (props.total != null && props.total > 0 ? props.received / props.total : 0);
  return (
    <View style={{ gap: 8 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
        <Text class="tabular-nums" style={{ fontSize: 13, lineHeight: 13, fontWeight: "500", color: fg() }}>
          {props.total != null && props.total > 0
            ? `下载中 ${bytes(props.received)} / ${bytes(props.total)}`
            : `下载中 ${bytes(props.received)}`}
        </Text>
        <View style={{ flex: 1 }} />
        <Text class="tabular-nums" style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>
          {`${(fraction() * 100).toFixed(0)}%`}
        </Text>
      </View>
      <Progress
        accessibilityLabel="下载进度"
        value={fraction() * 100}
        trackStyle={{ height: 6, width: "100%", borderRadius: 9999, backgroundColor: muted(), overflow: "hidden" }}
        indicatorClass="transition-all duration-150"
        indicatorStyle={{ height: "100%", borderRadius: 9999, backgroundColor: primary() }}
      />
    </View>
  );
}

/** 「发现新版本」弹窗：启动自动检查到更新时弹出；关掉只是不再打扰，「关于」页能继续。 */
export function UpdateDialog() {
  const close = () => updatePrompt.set(false);
  const btn = (label: string, primaryBtn: boolean, onPress: () => void) => (
    <TextButton variant={primaryBtn ? "default" : "outline"} size="default" label={label} onPress={onPress} />
  );
  return (
    <Modal onClose={close}>
      <DialogContent width={460}>
        <Each of={[update().kind]}>
          {() => {
            const u = untracked(update);
            switch (u.kind) {
              case "available":
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title="发现新版本" />
                    <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
                      {`v${appInfo().version ?? ""} → v${u.version}`}
                    </Text>
                    {u.notes != null && u.notes.trim() !== "" ? (
                      <View style={{ maxHeight: 180, padding: 12, borderRadius: 8, backgroundColor: muted() }}>
                        <Scroll>
                          <Text style={{ fontSize: 13, color: fg() }}>{u.notes}</Text>
                        </Scroll>
                      </View>
                    ) : null}
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 12 }}>
                      <View style={{ flex: 1, gap: 4 }}>
                        <Text style={{ fontSize: 14, lineHeight: 14, fontWeight: "500", color: fg() }}>自动检查更新</Text>
                        <Text style={{ fontSize: 12, lineHeight: 12, color: mutedFg() }}>启动时在后台检查新版本</Text>
                      </View>
                      <Switch
                        checked={config().auto_check_updates}
                        label="自动检查更新"
                        onChange={(v) => setConfig("auto_check_updates", v)}
                      />
                    </View>
                    <DialogFooter>
                      {btn("稍后", false, close)}
                      {u.canInstall
                        ? btn("下载并安装", true, downloadAndInstall)
                        : btn("打开下载页", true, () => {
                            void openUrl(u.url);
                            close();
                          })}
                    </DialogFooter>
                  </View>
                );
              case "downloading":
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title="正在下载更新" />
                    <ProgressBar
                      received={(update() as { received: number }).received}
                      total={(update() as { total: number | null }).total}
                    />
                    <DialogFooter>{btn("后台下载", false, close)}</DialogFooter>
                  </View>
                );
              case "ready":
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title="更新已就绪" />
                    <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{`v${u.version} 已安装，重启后生效`}</Text>
                    <DialogFooter>
                      {btn("稍后重启", false, close)}
                      {btn("重启并更新", true, restartToUpdate)}
                    </DialogFooter>
                  </View>
                );
              case "error":
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title="更新失败" />
                    <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{u.message}</Text>
                    <DialogFooter>
                      {btn("关闭", false, close)}
                      {btn("重新检查", true, () => checkUpdate())}
                    </DialogFooter>
                  </View>
                );
              default:
                return (
                  <View style={{ gap: 16 }}>
                    <DialogHeader title="应用更新" />
                    <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>{statusText(u)}</Text>
                    <DialogFooter>{btn("关闭", false, close)}</DialogFooter>
                  </View>
                );
            }
          }}
        </Each>
      </DialogContent>
    </Modal>
  );
}
