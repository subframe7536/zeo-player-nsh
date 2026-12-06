// 导航深链：艺术家详情。
import { openArtistIn } from "./ui";

/** 打开「艺术家」页并选中 `name`（首页热门艺术家卡、艺术家链接、命令面板共用）。
 * 先退出全屏：全屏播放页里的艺术家链接也能直接用。 */
export function openArtist(name: string): void {
  openArtistIn(name);
}
