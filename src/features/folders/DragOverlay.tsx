import { View, Text } from 'nsh'
import { t } from 'nsh/i18n'

import { Icon } from '../../components/icons/Icon'
import { bar, primary, fg, alpha, bg, mutedFg } from '../../styles/theme'

import { useFolderDrag } from './drag'

/** Global drag ghost: small pill following the pointer. */
export function DragGhost() {
  const { dragActive, dragPointer } = useFolderDrag()
  return (
    <If
      when={
        dragActive() !== null &&
        dragActive() !== undefined &&
        dragPointer() !== null &&
        dragPointer() !== undefined
      }
    >
      <View
        class="shadow-lg backdrop-blur-[24px]"
        style={{
          position: 'absolute',
          left: (dragPointer()?.x ?? 0) + 10,
          top: (dragPointer()?.y ?? 0) + 12,
          pointerEvents: 'none',
          height: 28,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 6,
          paddingLeft: 8,
          paddingRight: 12,
          borderRadius: 8,
          backgroundColor: bar(),
        }}
      >
        <Icon name={dragActive()?.dir ? 'folder' : 'note'} size={13} color={primary()} />
        <Text style={{ numberOfLines: 1, fontSize: 13, lineHeight: 13, color: fg() }}>
          {dragActive()?.name ?? ''}
        </Text>
      </View>
    </If>
  )
}

/** Drop overlay: dashed border covering the window while dragging external files over a drop target (pointer-events none). */
export function DropOverlay() {
  const { fileDragging } = useFolderDrag()
  return (
    <If when={fileDragging()}>
      <View
        style={{
          position: 'absolute',
          top: 0,
          right: 0,
          bottom: 0,
          left: 0,
          pointerEvents: 'none',
          alignItems: 'center',
          justifyContent: 'center',
          backgroundColor: alpha(bg(), 0.72),
        }}
      >
        <View
          style={{
            position: 'absolute',
            top: 12,
            right: 12,
            bottom: 12,
            left: 12,
            borderRadius: 16,
            borderWidth: 2,
            borderStyle: 'dashed',
            borderColor: primary(),
          }}
        />
        <View style={{ alignItems: 'center', gap: 10 }}>
          <Icon name="folderOpen" size={40} color={primary()} />
          <Text style={{ fontSize: 17, lineHeight: 17, fontWeight: '600', color: fg() }}>
            {t('folders.dropTitle')}
          </Text>
          <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
            {t('folders.dropHint')}
          </Text>
        </View>
      </View>
    </If>
  )
}
