// 应用更新（原 ui-store 的 update.rs）：检查 / 下载 / 安装走 NSH 的 `nsh/updater`，
// 请求经 Rust 的 `set_updater_transport` 按「更新地址」镜像与「代理服务器」发出。
// 打包运行才有更新渠道（开发运行 `shellInfo().version` 为空）。
//
// 先查 OTA 代码包（`checkForPackage`，`nsh.json` 的 `updater.packages.roots` 信任的签名
// 包，只含界面 TSX，下载几百 KB、重启即生效）；没有代码包更新、或这个壳不收代码包时，
// 再查整包更新（原生壳 / 运行时也变了：`checkForUpdate`）。
import { signal, untracked } from "nsh";
import {
  checkForPackage,
  checkForUpdate,
  downloadPackage,
  downloadUpdate,
  installAndRestart,
  restartToPackage,
  shellInfo,
} from "nsh/updater";
import { config } from "./library";

export type UpdateState =
  | { kind: "idle" }
  | { kind: "checking" }
  | { kind: "current" }
  | { kind: "available"; version: string; notes: string | null; url: string; canInstall: boolean; ota: boolean }
  | { kind: "downloading"; received: number; total: number | null }
  | { kind: "ready"; version: string; ota: boolean }
  | { kind: "error"; message: string };

/** 更新状态。 */
export const update = signal<UpdateState>({ kind: "idle" });
/** 「发现新版本」弹窗开着（只有启动的自动检查会弹）。 */
export const updatePrompt = signal(false);

/** 打包运行才有更新渠道。 */
export function updatesSupported(): boolean {
  return shellInfo().version != null;
}

const errText = (e: unknown) => String(e instanceof Error ? e.message : e);

/** 检查更新；`prompt`：发现新版本时弹「发现新版本」。检查 / 下载中、已就绪都不再查。 */
export function checkUpdate(prompt = false): void {
  const st = untracked(update).kind;
  if (!updatesSupported() || st === "checking" || st === "downloading" || st === "ready") return;
  update.set({ kind: "checking" });
  const found = (next: UpdateState) => {
    update.set(next);
    if (prompt && next.kind === "available") updatePrompt.set(true);
  };
  const full = () =>
    checkForUpdate().then(
      (u) =>
        u == null
          ? update.set({ kind: "current" })
          : found({ kind: "available", version: u.version, notes: u.notes ?? null, url: u.url, canInstall: u.canInstall, ota: false }),
    );
  const ota = shellInfo().packages
    ? checkForPackage().catch(() => null)
    : Promise.resolve(null);
  ota
    .then((p) =>
      p != null
        ? found({ kind: "available", version: p.version, notes: p.notes ?? null, url: "", canInstall: true, ota: true })
        : full(),
    )
    .catch((e) => update.set({ kind: "error", message: errText(e) }));
}

/** 下载并安装检查到的更新（代码包或整包），完成后状态是「已就绪」。 */
export function downloadAndInstall(): void {
  const st = untracked(update);
  if (st.kind !== "available") return;
  const { version, ota } = st;
  update.set({ kind: "downloading", received: 0, total: null });
  const progress = (p: { received: number; total?: number | null }) =>
    update.set({ kind: "downloading", received: p.received, total: p.total ?? null });
  (ota ? downloadPackage(progress) : downloadUpdate(progress)).then(
    () => update.set({ kind: "ready", version, ota }),
    (e) => update.set({ kind: "error", message: errText(e) }),
  );
}

/** 安装好的版本重启生效：代码包只重启加载新代码，整包替换应用后重启。 */
export function restartToUpdate(): void {
  const st = untracked(update);
  const restart = st.kind === "ready" && st.ota ? restartToPackage : installAndRestart;
  restart().catch((e) => update.set({ kind: "error", message: errText(e) }));
}

/** 启动时的自动检查（「自动检查更新」开着才跑；发现新版本时弹窗）。 */
export function autoCheckUpdates(): void {
  if (untracked(config).auto_check_updates) checkUpdate(true);
}
