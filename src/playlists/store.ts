// 歌单表的整理（原 `zeo-playlists` 的 store.rs 里的纯逻辑）。存取不在这里：
// 歌单存进 SQLite，走 Rust 模块 `Playlists`（`all()` / `create` / …）。
import { FAVORITES_NAME, type Playlist, isSmart } from "./model";

/** 新歌单的 id：比现有的都大。 */
export function nextId(playlists: readonly Playlist[]): number {
  let max = 0;
  for (const p of playlists) if (p.id > max) max = p.id;
  return max + 1;
}

/** 去掉 `favorite` 标记（为假时不带这个键，同 serde 不写）。 */
function withoutFavorite(p: Playlist): Playlist {
  const { favorite: _, ...rest } = p;
  return rest;
}

/** 保证有且只有一个「我喜欢」歌单，并排在最前（没有时新建一个空的）。
 * 返回新数组，不改入参；标记没变的歌单原样复用。 */
export function ensureFavorites(playlists: readonly Playlist[]): Playlist[] {
  let found = false;
  const out = playlists.map((p) => {
    // 只认第一个；其余的（手改文件才会有）降为普通歌单。
    const favorite = p.favorite === true && !found && !isSmart(p);
    found ||= favorite;
    if (favorite) return p;
    return p.favorite === undefined ? p : withoutFavorite(p);
  });
  const at = out.findIndex((p) => p.favorite === true);
  if (at >= 0) {
    const [favorites] = out.splice(at, 1);
    out.unshift(favorites);
  } else {
    out.unshift({
      id: nextId(out),
      name: FAVORITES_NAME,
      kind: "manual",
      tracks: [],
      favorite: true,
    });
  }
  return out;
}

/** 去掉重复的路径，保留第一次出现的位置。 */
export function dedup(paths: readonly string[]): string[] {
  return [...new Set(paths)];
}
