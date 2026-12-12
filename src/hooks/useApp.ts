import { context } from 'nsh'

import { setupLocale } from '../features/appearance/locale'
import { createAppearanceStore } from '../features/appearance/useAppearance'
import { createUpdateStore } from '../features/updater/model'
import { createWindowStore } from '../features/window'
import { setupTray } from '../features/window/tray'
import { createConversion } from '../services/conversion'
import { createCoversStore } from '../services/covers'
import { createLibraryStore } from '../stores/library'
import { createPlayerStore } from '../stores/player'
import { createPlaylistsStore } from '../stores/playlists'
import { createSettingsStore } from '../stores/settings'

/** Called once by the NSH app root, which owns these reactive stores. */
export function createApp() {
  const settings = createSettingsStore()
  setupLocale(settings)
  const library = createLibraryStore()
  const player = createPlayerStore()
  const covers = createCoversStore(settings)
  const window = createWindowStore(covers, settings)
  setupTray(player, settings, window.showWindow)
  const appearance = createAppearanceStore(player, settings)
  const playlists = createPlaylistsStore(player)
  const update = createUpdateStore(settings)
  return {
    appearance,
    covers,
    conversion: createConversion(),
    library,
    player,
    playlists,
    settings,
    update,
    window,
  }
}

export type AppStore = ReturnType<typeof createApp>

export const AppContext = context<AppStore | null>(null)

/** Read once during component setup; callbacks capture the store they need. */
export function useApp(): AppStore {
  const app = AppContext()
  if (!app) {
    throw new Error('Missing ZeoPlayer app context')
  }
  return app
}
