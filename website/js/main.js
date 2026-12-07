/**
 * Website entry point: handles site-wide light/dark theme switching (driving
 * the Zeo Player interactive demo theme in sync) and mounts the interactive UI.
 */

import { mountZeoApp } from "./app.js";
import { applyPageTranslations, getLang, onLangChange, setLang, t } from "./i18n.js";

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
    const label = isDark ? t("nav.themeLight") : t("nav.themeDark");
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
    onLangChange(syncToggleLabel);
  }
}

function initLangToggle() {
  const langBtn = document.getElementById("langToggle");
  if (!langBtn) return;
  langBtn.addEventListener("click", () => {
    setLang(getLang() === "zh-CN" ? "en" : "zh-CN");
  });
}

document.addEventListener("DOMContentLoaded", () => {
  applyPageTranslations();
  initLangToggle();
  initThemeToggle();
  const appMount = document.getElementById("zeoDemoApp");
  const quickTabs = document.getElementById("zeoQuickTabs");
  if (appMount) {
    mountZeoApp(appMount, quickTabs);
  }
});
