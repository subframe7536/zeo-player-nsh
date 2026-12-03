/**
 * 官网入口：处理整站深浅色主题切换（同步驱动 Zeo Player 交互演示的明暗主题）
 * 并挂载交互式 Zeo Player 界面。
 */

import { mountZeoApp } from "./app.js";

function initThemeToggle() {
  const root = document.documentElement;
  const toggleBtn = document.getElementById("themeToggle");
  const media = window.matchMedia("(prefers-color-scheme: dark)");

  const currentTheme = () => {
    if (root.dataset.theme === "dark" || root.dataset.theme === "light") {
      return root.dataset.theme;
    }
    return media.matches ? "dark" : "light";
  };

  const syncToggleLabel = () => {
    if (!toggleBtn) return;
    const isDark = currentTheme() === "dark";
    const label = isDark ? "切换到浅色模式" : "切换到深色模式";
    toggleBtn.setAttribute("title", label);
    toggleBtn.setAttribute("aria-label", label);
  };

  if (toggleBtn) {
    syncToggleLabel();
    toggleBtn.addEventListener("click", () => {
      const next = currentTheme() === "dark" ? "light" : "dark";
      root.dataset.theme = next;
      try {
        localStorage.setItem("zeo-theme", next);
      } catch (_) {}
      syncToggleLabel();
    });
    media.addEventListener("change", syncToggleLabel);
  }
}

document.addEventListener("DOMContentLoaded", () => {
  initThemeToggle();
  const appMount = document.getElementById("zeoDemoApp");
  const quickTabs = document.getElementById("zeoQuickTabs");
  if (appMount) {
    mountZeoApp(appMount, quickTabs);
  }
});
