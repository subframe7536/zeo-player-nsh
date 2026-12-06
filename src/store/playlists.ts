// 歌单状态：从 SQLite（Rust `Playlists`）读出，存储版本变了重读；「我喜欢」
// 置顶补建、喜欢 / 取消喜欢、加入 / 移除（原 ui-store 的 playlists.rs）。
import { computed, signal, untracked } from "nsh";
import { t } from "nsh/i18n";
import { AlertDialog } from "nsh/base";
import { Playlists, type PlaylistJs } from "zeo-native";
import { dedup, defaultRule, ensureFavorites, FAVORITES_NAME, type Playlist, type Rule, ruleFromJson, ruleToJson } from "../playlists";
import { currentPath } from "./engine";
import { mirror } from "./mirror";
import { nav, navigate } from "./ui";

const version = mirror(Playlists.versionNow(), Playlists.version());

function fromJs(p: PlaylistJs): Playlist {
  const base = { id: p.id, name: p.name, ...(p.favorite ? { favorite: true } : {}) };
  if (p.kind === "smart") {
    return { ...base, kind: "smart", rule: ruleFromJson(JSON.parse(p.rule ?? "{}")) };
  }
  return { ...base, kind: "manual", tracks: p.tracks };
}

function toJs(p: Playlist): PlaylistJs {
  return {
    id: p.id,
    name: p.name,
    kind: p.kind,
    favorite: p.favorite === true,
    rule: p.kind === "smart" ? JSON.stringify(p.rule) : null,
    tracks: p.kind === "manual" ? p.tracks : [],
  };
}

/** 读出全部歌单，保证「我喜欢」在最前（补建了就写回）。 */
function load(): Playlist[] {
  const lists = Playlists.all().map(fromJs);
  const fixed = ensureFavorites(lists);
  if (JSON.stringify(fixed) !== JSON.stringify(lists)) {
    Playlists.replaceAll(fixed.map(toJs));
  }
  return fixed;
}

/** 全部歌单（侧栏顺序；存储版本变了重读）。 */
export const playlists = computed<Playlist[]>(() => {
  version();
  return untracked(load);
});

/** 「我喜欢」歌单当前的曲目路径集合（O(1) 查找）。 */
export const likedSet = computed<ReadonlySet<string>>(() => {
  const fav = playlists().find((p) => p.favorite);
  return new Set(fav && fav.kind === "manual" ? fav.tracks : []);
});

/** 按 id 取歌单。 */
export function playlist(id: number): Playlist | undefined {
  return untracked(playlists).find((p) => p.id === id);
}

/** `path` 在「我喜欢」里（读取即订阅）。 */
export function isLiked(path: string): boolean {
  return likedSet().has(path);
}

/** 喜欢 / 取消喜欢 `path`：加到「我喜欢」最前面，或从中移除。 */
export function toggleLike(path: string): void {
  Playlists.toggleLike(path);
}

/** 当前曲目在「我喜欢」里（读取即订阅）。 */
export function currentLiked(): boolean {
  const path = currentPath();
  return path != null && isLiked(path);
}

/** 喜欢 / 取消喜欢当前曲目（没有曲目时什么也不做）。 */
export function toggleLikeCurrent(): void {
  const path = untracked(currentPath);
  if (path != null) toggleLike(path);
}

/** 把曲目加到手动歌单末尾（已在里面的不重复加）。 */
export function addToPlaylist(id: number, paths: string[]): void {
  Playlists.addTracks(id, paths);
}

/** 从手动歌单里移除一首。 */
export function removeFromPlaylist(id: number, path: string): void {
  Playlists.removeTracks(id, [path]);
}

/** 歌单弹窗的草稿。 */
export interface Draft {
  /** 编辑的歌单（新建为 `null`）。 */
  id: number | null;
  name: string;
  /** 智能歌单的规则（手动歌单为 `null`）。 */
  rule: Rule | null;
  /** 新建手动歌单时加入的曲目。 */
  add: string[];
}

/** 新建 / 编辑歌单弹窗的草稿（有草稿时弹窗显示）。 */
export const editor = signal<Draft | null>(null);

/** 打开新建弹窗（`smart`：智能歌单；`add`：建好后加入的曲目）。 */
export function newPlaylist(smart: boolean, add: string[] = []): void {
  editor.set({ id: null, name: smart ? t("playlists.newSmart") : t("playlists.newManual"), rule: smart ? defaultRule() : null, add });
}

/** 打开编辑弹窗（「我喜欢」不能改名）。 */
export function editPlaylist(id: number): void {
  const p = playlist(id);
  if (!p || p.favorite) return;
  editor.set({ id, name: p.name, rule: p.kind === "smart" ? p.rule : null, add: [] });
}

/** 保存弹窗里的草稿；新建的歌单会打开。返回歌单 id。 */
export function saveDraft(draft: Draft): number {
  const trimmed = draft.name.trim();
  const name = trimmed !== "" ? trimmed : draft.rule ? t("playlists.newSmart") : t("playlists.newManual");
  let id: number;
  if (draft.id != null && playlist(draft.id)) {
    id = draft.id;
    Playlists.rename(id, name);
    if (draft.rule && playlist(id)?.kind === "smart") Playlists.setRule(id, JSON.stringify(ruleToJson(draft.rule)));
  } else {
    id = Playlists.create(
      name,
      draft.rule ? "smart" : "manual",
      draft.rule ? JSON.stringify(ruleToJson(draft.rule)) : null,
      dedup(draft.add),
    );
  }
  editor.set(null);
  if (draft.id == null) navigate("playlist", id);
  return id;
}

/** 删除歌单（正看着它时回到首页）。「我喜欢」不能删除。 */
export function deletePlaylist(id: number): void {
  const p = playlist(id);
  if (!p || p.favorite) return;
  Playlists.delete(id);
  const now = untracked(nav);
  if (now.page === "playlist" && now.playlistId === id) navigate("home");
}

/** 删除前确认（系统对话框）。 */
export function confirmDelete(id: number): void {
  const p = playlist(id);
  if (!p) return;
  void AlertDialog.show({
    title: t("playlists.deleteTitle", { name: p.name }),
    description: p.kind === "smart" ? t("playlists.deleteSmartDesc") : t("playlists.deleteManualDesc"),
    actions: [
      { id: "cancel", label: t("common.cancel"), role: "cancel" },
      { id: "delete", label: t("common.delete"), role: "destructive" },
    ],
  }).then((r) => {
    if (r.action === "delete") deletePlaylist(id);
  });
}

export { FAVORITES_NAME };
