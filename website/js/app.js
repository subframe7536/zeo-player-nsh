/**
 * Zeo Player 交互式界面装配器：
 * 组织侧栏、主内容区（首页 / 音乐库 / 元数据）、底部浮动播放条、
 * 全屏播放浮层与轻量提示气泡，响应状态更新并做局部 patch。
 */

import {
  bindPlayerBarEvents,
  patchPlayerBarTime,
  patchPlayerBarVolume,
  renderPlayerBar,
} from "./components/player-bar.js";
import { bindSidebarEvents, renderSidebar } from "./components/sidebar.js";
import { onLangChange } from "./i18n.js";
import { closeFullPlayer, emit, navigate, openFullPlayer, state, subscribe } from "./state.js";
import { bindHomeEvents, renderHomeView } from "./views/home.js";
import { bindLibraryEvents, renderLibraryView } from "./views/library.js";
import { bindMetadataEvents, renderMetadataView } from "./views/metadata.js";
import { bindNowPlayingEvents, syncNowPlayingOverlay } from "./views/now-playing.js";

function renderCurrentPage() {
  if (state.nav === "library") return renderLibraryView();
  if (state.nav === "metadata") return renderMetadataView();
  return renderHomeView();
}

export function mountZeoApp(container, quickTabsEl) {
  container.innerHTML = `
    <div class="zeo-app" data-zeo-app>
      <div class="z-shell" data-z-shell>
        <div class="z-sidebar-slot" data-z-sidebar></div>
        <div class="z-main-col">
          <div class="z-main-top-inset"></div>
          <div class="z-page-slot" data-z-page></div>
          <div class="z-bar-slot" data-z-bar></div>
        </div>
      </div>
      <div class="z-np-overlay" data-z-np hidden></div>
      <div class="z-toast" data-z-toast hidden></div>
    </div>
  `;

  const sidebarSlot = container.querySelector("[data-z-sidebar]");
  const pageSlot = container.querySelector("[data-z-page]");
  const barSlot = container.querySelector("[data-z-bar]");
  const npOverlay = container.querySelector("[data-z-np]");
  const toastEl = container.querySelector("[data-z-toast]");

  const renderSidebarSlot = () => {
    sidebarSlot.innerHTML = renderSidebar();
  };

  const renderPageSlot = () => {
    pageSlot.innerHTML = renderCurrentPage();
  };

  const renderBarSlot = () => {
    barSlot.innerHTML = renderPlayerBar();
  };

  const renderToast = () => {
    if (state.metaToast) {
      toastEl.textContent = state.metaToast;
      toastEl.hidden = false;
    } else {
      toastEl.hidden = true;
    }
  };

  const syncQuickTabs = () => {
    if (!quickTabsEl) return;
    quickTabsEl.querySelectorAll("[data-quick-view]").forEach((btn) => {
      const target = btn.dataset.quickView;
      const active =
        target === "now-playing"
          ? state.fullOpen && !state.fullClosing
          : !state.fullOpen && state.nav === target;
      btn.classList.toggle("is-active", active);
      btn.setAttribute("aria-pressed", String(active));
    });
  };

  // 初始渲染
  renderSidebarSlot();
  renderPageSlot();
  renderBarSlot();
  syncQuickTabs();

  // 事件委托（只绑定一次）
  bindSidebarEvents(sidebarSlot);
  bindPlayerBarEvents(barSlot);
  bindNowPlayingEvents(npOverlay);
  bindHomeEvents(pageSlot);
  bindLibraryEvents(pageSlot);
  bindMetadataEvents(pageSlot);

  // 快捷切换栏事件
  if (quickTabsEl) {
    quickTabsEl.addEventListener("click", (e) => {
      const btn = e.target.closest("[data-quick-view]");
      if (!btn) return;
      const target = btn.dataset.quickView;
      if (target === "now-playing") {
        if (state.fullOpen && !state.fullClosing) closeFullPlayer();
        else openFullPlayer();
      } else {
        if (state.fullOpen) closeFullPlayer();
        navigate(target);
      }
    });
  }

  // Esc 收起全屏播放或队列弹层
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && state.fullOpen && !state.fullClosing) {
      closeFullPlayer();
    }
  });

  // 语言切换时整页局部重绘
  onLangChange(() => emit("all"));

  // 订阅状态变更，按事件粒度做最小化刷新
  subscribe((reason) => {
    if (reason === "time") {
      patchPlayerBarTime(barSlot);
      if (state.fullOpen) syncNowPlayingOverlay(npOverlay, "time");
      return;
    }

    if (reason === "toast") {
      renderToast();
      return;
    }

    if (reason === "full-open" || reason === "full-close" || reason === "full-closed") {
      syncNowPlayingOverlay(npOverlay, reason);
      syncQuickTabs();
      return;
    }

    if (reason === "lyrics-offset") {
      if (state.fullOpen) syncNowPlayingOverlay(npOverlay, "lyrics-offset");
      return;
    }

    if (reason === "nav") {
      renderSidebarSlot();
      renderPageSlot();
      syncQuickTabs();
      return;
    }

    if (reason === "featured" && state.nav === "home") {
      renderPageSlot();
      return;
    }

    if (
      reason === "meta-filter" ||
      reason === "meta-sort" ||
      reason === "meta-sel" ||
      reason === "meta-cols" ||
      reason === "meta-saved"
    ) {
      if (state.nav === "metadata") renderPageSlot();
      if (reason === "meta-saved") {
        renderBarSlot();
        if (state.fullOpen) syncNowPlayingOverlay(npOverlay, "meta-saved");
      }
      return;
    }

    if (reason === "volume") {
      patchPlayerBarVolume(barSlot);
      if (state.fullOpen) syncNowPlayingOverlay(npOverlay, reason);
      return;
    }

    if (reason === "queue") {
      renderBarSlot();
      if (state.fullOpen) syncNowPlayingOverlay(npOverlay, reason);
      return;
    }

    // playback / track / like / all
    renderBarSlot();
    renderPageSlot();
    if (state.fullOpen) syncNowPlayingOverlay(npOverlay, reason);
    syncQuickTabs();
  });
}
