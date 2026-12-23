import { FileDialog } from 'nsh/desktop'
import type { FileFilter } from 'nsh/desktop'
import { t } from 'nsh/i18n'

/** Opens a single-file picker; returns `null` when cancelled or unavailable on the platform. */
export async function pickFile(
  title: string,
  filters?: Array<FileFilter>,
): Promise<string | null> {
  try {
    return await FileDialog.openFile({ title, filters })
  } catch {
    return null
  }
}

/** Opens a single-folder picker; returns `null` when cancelled or unavailable on the platform. */
export async function pickFolder(title: string): Promise<string | null> {
  try {
    return await FileDialog.openFolder({ title })
  } catch {
    return null
  }
}

/** Opens a cover image picker; returns `null` when cancelled or unavailable on the platform. */
export function pickCoverFile(): Promise<string | null> {
  return pickFile(t('meta.single.pickCoverTitle'), [
    {
      name: t('meta.single.pickCoverFilter'),
      extensions: ['png', 'jpg', 'jpeg', 'webp', 'bmp', 'gif'],
    },
  ])
}
