import { View } from 'nsh'
import { t } from 'nsh/i18n'

import { useWindowUi } from '../../hooks/useWindowUi'
import { EmptyState } from '../layout/Page'
import { PillButton } from '../ui/Button'

/** Shown when the library is empty: directs user to Settings to add folders. */
export function NoLibrary() {
  const { openSettings } = useWindowUi()
  return (
    <EmptyState
      icon="folder"
      title={t('trackList.noLibraryTitle')}
      body={t('trackList.noLibraryBody')}
    >
      <View style={{ marginTop: 12 }}>
        <PillButton
          glyph="plus"
          label={t('trackList.addFolder')}
          onPress={() => openSettings('library')}
        />
      </View>
    </EmptyState>
  )
}
