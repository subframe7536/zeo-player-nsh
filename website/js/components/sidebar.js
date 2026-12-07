/**
 * Left sidebar: fixed 232px width, 40px top inset for macOS traffic lights,
 * containing the search pill, library navigation, playlists, and bottom settings.
 */

import { PLAYLISTS } from "../data.js";
import { t } from "../i18n.js";
import { iconSvg } from "../icons.js";
import { navigate, showToast, state } from "../state.js";

const LIBRARY_NAV = [
  { id: "home", labelKey: "demo.sidebar.home", icon: "home", active: true },
  { id: "library", labelKey: "demo.sidebar.library", icon: "note", active: true },
  { id: "artists", labelKey: "demo.sidebar.artists", icon: "mic", active: false },
  { id: "albums", labelKey: "demo.sidebar.albums", icon: "disc", active: false },
  { id: "metadata", labelKey: "demo.sidebar.metadata", icon: "edit", active: true },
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
        <span class="z-nav-label">${t(item.labelKey)}</span>
      </button>
    `;
  }).join("");

  const playlistRows = PLAYLISTS.map((pl) => {
    return `
      <button type="button" class="z-nav-row z-playlist-row" data-playlist="${pl.id}">
        <span class="z-nav-icon">${iconSvg(pl.icon, 16)}</span>
        <span class="z-nav-label">${t(pl.nameKey)}</span>
      </button>
    `;
  }).join("");

  return `
    <aside class="z-sidebar" aria-label="${t("demo.sidebar.aria")}">
      <div class="z-titlebar-inset">
        <div class="z-traffic-lights" aria-hidden="true">
          <span class="z-tl z-tl-close"></span>
          <span class="z-tl z-tl-min"></span>
          <span class="z-tl z-tl-max"></span>
        </div>
      </div>

      <div class="z-sidebar-body">
        <div class="z-search-wrap">
          <button type="button" class="z-search-btn" data-action="sidebar-search" aria-label="${t("demo.sidebar.searchAria")}">
            <span class="z-search-icon">${iconSvg("search", 14)}</span>
            <span class="z-search-placeholder">${t("demo.sidebar.searchPlaceholder")}</span>
            <span class="z-kbd">⌘K</span>
          </button>
        </div>

        <div class="z-sidebar-group">
          <div class="z-sidebar-heading">${t("demo.sidebar.libraryGroup")}</div>
          <div class="z-nav-list">${navRows}</div>
        </div>

        <div class="z-sidebar-lower">
          <div class="z-sidebar-lower-head">
            <button type="button" class="z-section-switch" data-action="sidebar-section">
              <span>${t("demo.sidebar.playlistsHeading")}</span>
              ${iconSvg("chevronDown", 10)}
            </button>
            <button type="button" class="z-mini-icon-btn" data-action="new-playlist" title="${t("demo.sidebar.newPlaylist")}" aria-label="${t("demo.sidebar.newPlaylist")}">
              ${iconSvg("plus", 14)}
            </button>
          </div>
          <div class="z-nav-list">${playlistRows}</div>
        </div>

        <div class="z-sidebar-footer">
          <button type="button" class="z-nav-row" data-action="open-settings">
            <span class="z-nav-icon">${iconSvg("settings", 17)}</span>
            <span class="z-nav-label">${t("demo.sidebar.settings")}</span>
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
        showToast(t("demo.sidebar.toastPreview"));
      }
      return;
    }

    const plBtn = e.target.closest("[data-playlist]");
    if (plBtn) {
      navigate("library");
      showToast(t("demo.sidebar.toastSwitchedLib"));
      return;
    }

    const actionEl = e.target.closest("[data-action]");
    if (!actionEl) return;
    const action = actionEl.dataset.action;
    if (action === "sidebar-search") {
      showToast(t("demo.sidebar.toastSearch"));
    } else if (action === "open-settings") {
      showToast(t("demo.sidebar.toastTheme"));
    } else if (action === "new-playlist" || action === "sidebar-section") {
      showToast(t("demo.sidebar.toastPlaylist"));
    }
  });
}
