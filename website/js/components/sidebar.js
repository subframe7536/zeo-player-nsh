/**
 * 左侧边栏：参照 crates/ui-frame/src/sidebar.rs 与 crates/ui-components/src/nav.rs。
 * 固定 232px 宽，顶部 40px 留给 macOS 交通灯，含搜索胶囊、曲库导航、歌单区与底部设置。
 */

import { PLAYLISTS } from "../data.js";
import { iconSvg } from "../icons.js";
import { navigate, showToast, state } from "../state.js";

const LIBRARY_NAV = [
  { id: "home", label: "首页", icon: "home", active: true },
  { id: "library", label: "音乐库", icon: "note", active: true },
  { id: "artists", label: "艺术家", icon: "mic", active: false },
  { id: "albums", label: "专辑", icon: "disc", active: false },
  { id: "metadata", label: "元数据", icon: "edit", active: true },
];

export function renderSidebar() {
  const navRows = LIBRARY_NAV.map((item) => {
    const selected = state.nav === item.id;
    return `
      <button type="button"
        class="z-nav-row${selected ? " is-selected" : ""}"
        data-nav="${item.id}"
        aria-current="${selected ? "page" : "false"}">
        <span class="z-nav-icon">${iconSvg(item.icon, 17)}</span>
        <span class="z-nav-label">${item.label}</span>
      </button>
    `;
  }).join("");

  const playlistRows = PLAYLISTS.map((pl) => {
    return `
      <button type="button" class="z-nav-row z-playlist-row" data-playlist="${pl.id}">
        <span class="z-nav-icon">${iconSvg(pl.icon, 16)}</span>
        <span class="z-nav-label">${pl.name}</span>
      </button>
    `;
  }).join("");

  return `
    <aside class="z-sidebar" aria-label="应用侧栏">
      <div class="z-titlebar-inset">
        <div class="z-traffic-lights" aria-hidden="true">
          <span class="z-tl z-tl-close"></span>
          <span class="z-tl z-tl-min"></span>
          <span class="z-tl z-tl-max"></span>
        </div>
      </div>

      <div class="z-sidebar-body">
        <div class="z-search-wrap">
          <button type="button" class="z-search-btn" data-action="sidebar-search" aria-label="搜索">
            <span class="z-search-icon">${iconSvg("search", 14)}</span>
            <span class="z-search-placeholder">搜索...</span>
            <span class="z-kbd">⌘K</span>
          </button>
        </div>

        <div class="z-sidebar-group">
          <div class="z-sidebar-heading">曲库</div>
          <div class="z-nav-list">${navRows}</div>
        </div>

        <div class="z-sidebar-lower">
          <div class="z-sidebar-lower-head">
            <button type="button" class="z-section-switch" data-action="sidebar-section">
              <span>歌单</span>
              ${iconSvg("chevronDown", 10)}
            </button>
            <button type="button" class="z-mini-icon-btn" data-action="new-playlist" title="新建歌单" aria-label="新建歌单">
              ${iconSvg("plus", 14)}
            </button>
          </div>
          <div class="z-nav-list">${playlistRows}</div>
        </div>

        <div class="z-sidebar-footer">
          <button type="button" class="z-nav-row" data-action="open-settings">
            <span class="z-nav-icon">${iconSvg("settings", 17)}</span>
            <span class="z-nav-label">设置</span>
          </button>
        </div>
      </div>
    </aside>
  `;
}

export function bindSidebarEvents(rootEl) {
  rootEl.addEventListener("click", (e) => {
    const navBtn = e.target.closest("[data-nav]");
    if (navBtn) {
      const target = navBtn.dataset.nav;
      if (target === "home" || target === "library" || target === "metadata") {
        navigate(target);
      } else {
        navigate("library");
        showToast("交互预览重点展示首页、音乐库、元数据与全屏播放");
      }
      return;
    }

    const plBtn = e.target.closest("[data-playlist]");
    if (plBtn) {
      navigate("library");
      showToast("已切换到曲库列表");
      return;
    }

    const actionEl = e.target.closest("[data-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    if (action === "sidebar-search") {
      navigate("metadata");
      setTimeout(() => {
        const input = document.querySelector(".z-meta-filter-input");
        if (input) input.focus();
      }, 30);
    } else if (action === "open-settings") {
      showToast("点击页面右上角主题按钮可实时切换应用深浅色模式");
    } else if (action === "new-playlist" || action === "sidebar-section") {
      showToast("支持本地歌单、智能筛选歌单、标签与文件夹目录树");
    }
  });
}
