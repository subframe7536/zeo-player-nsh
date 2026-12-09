/**
 * Zeo Player interactive UI assembler:
 * coordinates the sidebar, main content area (Home / Library / Metadata),
 * bottom floating player bar, full-screen Now Playing overlay, and toast
 * notifications; responds to state updates with targeted DOM patches.
 */

import {
  bindPlayerBarEvents,
  patchPlayerBarTime,
  patchPlayerBarVolume,
  renderPlayerBar,
} from './components/player-bar.js'
import { bindSidebarEvents, renderSidebar } from './components/sidebar.js'
import { onLangChange } from './i18n.js'
import { closeFullPlayer, emit, navigate, openFullPlayer, state, subscribe } from './state.js'
import { bindHomeEvents, renderHomeView } from './views/home.js'
import { bindLibraryEvents, renderLibraryView } from './views/library.js'
import { bindMetadataEvents, renderMetadataView } from './views/metadata.js'
import { bindNowPlayingEvents, syncNowPlayingOverlay } from './views/now-playing.js'

function renderCurrentPage() {
  if (state.nav === 'library') {
    return renderLibraryView()
  }
  if (state.nav === 'metadata') {
    return renderMetadataView()
  }
  return renderHomeView()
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
  `

  const sidebarSlot = container.querySelector('[data-z-sidebar]')
  const pageSlot = container.querySelector('[data-z-page]')
  const barSlot = container.querySelector('[data-z-bar]')
  const npOverlay = container.querySelector('[data-z-np]')
  const toastEl = container.querySelector('[data-z-toast]')

  const renderSidebarSlot = () => {
    sidebarSlot.innerHTML = renderSidebar()
  }

  const renderPageSlot = () => {
    pageSlot.innerHTML = renderCurrentPage()
  }

  const renderBarSlot = () => {
    barSlot.innerHTML = renderPlayerBar()
  }

  const renderToast = () => {
    if (state.metaToast) {
      toastEl.textContent = state.metaToast
      toastEl.hidden = false
    } else {
      toastEl.hidden = true
    }
  }

  const syncQuickTabs = () => {
    if (!quickTabsEl) {
      return
    }
    quickTabsEl.querySelectorAll('[data-quick-view]').forEach((btn) => {
      const target = btn.dataset.quickView
      const active =
        target === 'now-playing'
          ? state.fullOpen && !state.fullClosing
          : !state.fullOpen && state.nav === target
      btn.classList.toggle('is-active', active)
      btn.setAttribute('aria-pressed', String(active))
    })
  }

  // Initial render
  renderSidebarSlot()
  renderPageSlot()
  renderBarSlot()
  syncQuickTabs()

  // Event delegation (bound once)
  bindSidebarEvents(sidebarSlot)
  bindPlayerBarEvents(barSlot)
  bindNowPlayingEvents(npOverlay)
  bindHomeEvents(pageSlot)
  bindLibraryEvents(pageSlot)
  bindMetadataEvents(pageSlot)

  // Quick-switch bar events
  if (quickTabsEl) {
    quickTabsEl.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-quick-view]')
      if (!btn) {
        return
      }
      const target = btn.dataset.quickView
      if (target === 'now-playing') {
        if (state.fullOpen && !state.fullClosing) {
          closeFullPlayer()
        } else {
          openFullPlayer()
        }
      } else {
        if (state.fullOpen) {
          closeFullPlayer()
        }
        navigate(target)
      }
    })
  }

  // Esc closes full-screen Now Playing or the queue popover
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && state.fullOpen && !state.fullClosing) {
      closeFullPlayer()
    }
  })

  // Re-render page on locale switch
  onLangChange(() => emit('all'))

  // Subscribe to state changes and perform minimal per-event updates
  subscribe((reason) => {
    if (reason === 'time') {
      patchPlayerBarTime(barSlot)
      if (state.fullOpen) {
        syncNowPlayingOverlay(npOverlay, 'time')
      }
      return
    }

    if (reason === 'toast') {
      renderToast()
      return
    }

    if (reason === 'full-open' || reason === 'full-close' || reason === 'full-closed') {
      syncNowPlayingOverlay(npOverlay, reason)
      syncQuickTabs()
      return
    }

    if (reason === 'lyrics-offset') {
      if (state.fullOpen) {
        syncNowPlayingOverlay(npOverlay, 'lyrics-offset')
      }
      return
    }

    if (reason === 'nav') {
      renderSidebarSlot()
      renderPageSlot()
      syncQuickTabs()
      return
    }

    if (reason === 'featured' && state.nav === 'home') {
      renderPageSlot()
      return
    }

    if (
      reason === 'meta-filter' ||
      reason === 'meta-sort' ||
      reason === 'meta-sel' ||
      reason === 'meta-cols' ||
      reason === 'meta-saved'
    ) {
      if (state.nav === 'metadata') {
        renderPageSlot()
      }
      if (reason === 'meta-saved') {
        renderBarSlot()
        if (state.fullOpen) {
          syncNowPlayingOverlay(npOverlay, 'meta-saved')
        }
      }
      return
    }

    if (reason === 'volume') {
      patchPlayerBarVolume(barSlot)
      if (state.fullOpen) {
        syncNowPlayingOverlay(npOverlay, reason)
      }
      return
    }

    if (reason === 'queue') {
      renderBarSlot()
      if (state.fullOpen) {
        syncNowPlayingOverlay(npOverlay, reason)
      }
      return
    }

    // playback / track / like / all
    renderBarSlot()
    renderPageSlot()
    if (state.fullOpen) {
      syncNowPlayingOverlay(npOverlay, reason)
    }
    syncQuickTabs()
  })
}
