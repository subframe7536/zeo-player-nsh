import { cleanup, View } from 'nsh'
import type { Signal } from 'nsh'

import { AppDialogs } from '../../components/dialogs/AppDialogs'
import { Router } from '../../components/layout/Router'
import { createFolderDrag } from '../../features/folders/drag'
import { useFolders } from '../../features/folders/model'
import { FullPlayerHost } from '../../features/now-playing/FullPlayer'
import { createNowPlaying } from '../../features/now-playing/useNowPlaying'
import { PlayerBar } from '../../features/player/PlayerBar'
import { useApp } from '../../hooks/useApp'
import { VisibleLayoutContext } from '../../hooks/useVisibleLayoutContext'
import { useWindowUi } from '../../hooks/useWindowUi'
import { alpha, bg, topInset } from '../../styles/theme'

import { Sidebar } from './Sidebar'
import { TitleBar } from './TitleBar'

/** Main chrome and resources released together when the window is hidden. */
export function MainLayout(props: { queueOpen: Signal<boolean> }) {
  const app = useApp()
  const { backdropActive, backdropTint, macBackdrop } = app.appearance
  const { fullScreen, setFullScreen } = useWindowUi()
  const nowPlaying = createNowPlaying(app.player, app.settings)
  const { fullCovered } = nowPlaying
  const folderDrag = createFolderDrag(useFolders())
  cleanup(folderDrag.cancelDrag)
  const models = { folderDrag, nowPlaying }

  return (
    <VisibleLayoutContext.Provider value={models}>
      <View style={{ flex: 1 }}>
        {/* Hide the underlying main UI once full-screen player fade-in completes: Windows repaints
              dirty regions without occlusion culling, so every lyrics scroll frame would redraw it. */}
        <View
          style={{
            flex: 1,
            flexDirection: 'row',
            visibility: fullScreen() && fullCovered() ? 'hidden' : 'visible',
          }}
        >
          <Sidebar />
          <View
            macos={macBackdrop().content ? { backdrop: macBackdrop().content } : undefined}
            style={{
              flex: 1,
              minWidth: 0,
              backgroundColor: backdropActive() ? alpha(bg(), backdropTint().content) : undefined,
            }}
          >
            <View style={{ height: topInset(), flexShrink: 0 }} />
            <View style={{ flex: 1 }}>
              <Router />
            </View>
            <PlayerBar onExpand={() => setFullScreen(true)} queueOpen={props.queueOpen} />
          </View>
        </View>
        <TitleBar />
        <FullPlayerHost />
      </View>
      <AppDialogs />
    </VisibleLayoutContext.Provider>
  )
}
