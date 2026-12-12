import { untracked } from 'nsh'

import { useWindowUi } from '../../hooks/useWindowUi'
import { AlbumsPage } from '../../pages/albums/AlbumsPage'
import { ArtistsPage } from '../../pages/artists/ArtistsPage'
import { FoldersPage } from '../../pages/folders/FoldersPage'
import { GenresPage } from '../../pages/genres/GenresPage'
import { HomePage } from '../../pages/home/HomePage'
import { LibraryPage } from '../../pages/library/LibraryPage'
import { MetadataPage } from '../../pages/metadata/MetadataPage'
import { PlaylistPage } from '../../pages/playlist/PlaylistPage'

/** Main content area: switches pages by navigation (rebuilds the page on switch). */
export function Router() {
  const { nav } = useWindowUi()
  const key = () => `${nav().page}:${nav().playlistId ?? ''}`
  return (
    <Each of={[key()]}>
      {() => {
        const { page, playlistId } = untracked(nav)
        switch (page) {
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
            return <PlaylistPage id={playlistId ?? 0} />
        }
      }}
    </Each>
  )
}
