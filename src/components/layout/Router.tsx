import { reduceMotion, untracked } from 'nsh'

import { useWindowUi } from '../../hooks/useWindowUi'
import type { Page } from '../../hooks/useWindowUi'
import { AlbumsPage } from '../../pages/albums/AlbumsPage'
import { ArtistsPage } from '../../pages/artists/ArtistsPage'
import { FoldersPage } from '../../pages/folders/FoldersPage'
import { GenresPage } from '../../pages/genres/GenresPage'
import { HomePage } from '../../pages/home/HomePage'
import { LibraryPage } from '../../pages/library/LibraryPage'
import { MetadataPage } from '../../pages/metadata/MetadataPage'
import { PlaylistPage } from '../../pages/playlist/PlaylistPage'

import { PageTransition } from './PageTransition'

function PageView(props: { page: Page; playlistId: number | null }) {
  switch (props.page) {
    case 'home':
      return <HomePage />
    case 'library':
      return <LibraryPage />
    case 'artists':
      return <ArtistsPage />
    case 'albums':
      return <AlbumsPage />
    case 'genres':
      return <GenresPage />
    case 'metadata':
      return <MetadataPage />
    case 'folders':
      return <FoldersPage />
    default:
      return <PlaylistPage id={props.playlistId ?? 0} />
  }
}

/** Main content area: switches pages by navigation (rebuilds the page on switch). */
export function Router() {
  const { nav } = useWindowUi()
  const key = () => `${nav().page}:${nav().playlistId ?? ''}`
  let mounted = false
  return (
    <Each of={[key()]}>
      {() => {
        const { page, playlistId } = untracked(nav)
        const animate = mounted && !untracked(reduceMotion)
        mounted = true
        return (
          <PageTransition animate={animate}>
            <PageView page={page} playlistId={playlistId} />
          </PageTransition>
        )
      }}
    </Each>
  )
}
