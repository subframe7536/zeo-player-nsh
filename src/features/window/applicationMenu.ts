import { cleanup, effect, locale, openUrl, platform } from 'nsh'
import { Menu } from 'nsh/desktop'
import { t } from 'nsh/i18n'

import type { AppStore } from '../../hooks/useApp'
import type { WindowUi } from '../../hooks/useWindowUi'
import { REPO } from '../../lib/project'
import type { Shortcuts } from '../shortcuts/bindings'
import { updatesSupported } from '../updater/model'

import { playbackMenu } from './tray'

export function setupApplicationMenu(app: AppStore, ui: WindowUi, shortcuts: Shortcuts): void {
  if (platform.os !== 'macos') {
    return
  }
  const separator = { type: 'separator' } as const
  const check = () => {
    app.window.showWindow()
    ui.setSearchOpen(false)
    ui.openSettings('about')
    app.update.checkUpdate()
  }
  effect(() => {
    locale()
    const disabled = ui.welcome() || ui.keysSuspended()
    Menu.setApplicationMenu([
      {
        label: 'Zeo Player',
        submenu: [
          { role: 'about' },
          {
            label: `${t('settings.about.checkUpdate')}…`,
            disabled: disabled || !updatesSupported(),
            onSelect: check,
          },
          separator,
          {
            label: `${t('nav.settings')}…`,
            disabled,
            shortcut: shortcuts.settingsMenuShortcut(),
            onSelect: () => shortcuts.runKeybind('settings_open'),
          },
          separator,
          { role: 'hide' },
          { role: 'hideOthers' },
          { role: 'showAll' },
          separator,
          { role: 'quit' },
        ],
      },
      { label: t('appMenu.playback'), submenu: playbackMenu(app.player) },
      {
        label: t('appMenu.window'),
        submenu: [{ role: 'minimize' }, { role: 'zoom' }, { role: 'toggleFullScreen' }],
      },
      {
        label: t('appMenu.help'),
        submenu: [
          { label: 'GitHub', onSelect: () => void openUrl(REPO) },
          {
            label: t('settings.about.changelog'),
            onSelect: () => void openUrl(`${REPO}/releases`),
          },
          { label: t('appMenu.feedback'), onSelect: () => void openUrl(`${REPO}/issues/new`) },
        ],
      },
    ])
  })
  cleanup(() => Menu.setApplicationMenu(null))
}
