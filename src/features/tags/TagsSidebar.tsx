import { View, Text, computed, Scroll } from 'nsh'
import { Browse } from 'zeo-core'

import { Icon } from '../../components/icons/Icon'
import { useApp } from '../../hooks/useApp'
import { useWindowUi } from '../../hooks/useWindowUi'
import { alpha, primary, sidebarFg, fg, faint } from '../../styles/theme'

/** Single sidebar tag (genre) row. */
export function TagSidebarRow(props: {
  label: string
  count: number
  selected: boolean
  onPress: () => void
}) {
  return (
    <View
      role="link"
      accessibilityLabel={props.label}
      accessibilityState={{ selected: props.selected }}
      onPress={() => props.onPress()}
      hoverStyle={{ backgroundColor: alpha(primary(), 0.08) }}
      style={{
        width: '100%',
        height: 34,
        flexDirection: 'row',
        alignItems: 'center',
        paddingLeft: 10,
        paddingRight: 10,
        gap: 10,
        borderRadius: 8,
        overflow: 'hidden',
        cursor: 'pointer',
        backgroundColor: props.selected ? alpha(primary(), 0.12) : undefined,
      }}
    >
      <View
        style={{
          width: 20,
          height: 20,
          flexShrink: 0,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Icon name="tag" size={16} color={props.selected ? primary() : sidebarFg()} />
      </View>
      <View
        style={{
          flex: 1,
          minWidth: 0,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'space-between',
        }}
      >
        <Text
          style={{
            numberOfLines: 1,
            fontSize: 14,
            lineHeight: 14,
            fontWeight: '500',
            color: props.selected ? fg() : sidebarFg(),
          }}
        >
          {props.label}
        </Text>
        <Text class="tabular-nums" style={{ fontSize: 11, lineHeight: 11, color: faint() }}>
          {String(props.count)}
        </Text>
      </View>
    </View>
  )
}

/** Sidebar tags (genres) list. */
export function TagsSidebarList() {
  const app = useApp()
  const { libraryVersion } = app.library
  const { nav, genreSel, setGenreSel, navigate } = useWindowUi()
  const groups = computed(() => {
    libraryVersion()
    return Browse.groups('genres')
  })
  const activeKey = computed(() => {
    const list = groups()
    const sel = genreSel()
    return list.find((g) => g.key === sel)?.key ?? list[0]?.key ?? null
  })
  return (
    <Scroll style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 10, paddingBottom: 8, gap: 2 }}>
        <If
          when={groups().length > 0}
          else={
            <Text
              style={{
                fontSize: 12,
                lineHeight: 18,
                color: faint(),
                paddingHorizontal: 10,
                paddingVertical: 4,
              }}
            >
              No tags
            </Text>
          }
        >
          <Each of={groups()} key={(g) => g.key}>
            {(g) => (
              <TagSidebarRow
                label={g().title}
                count={g().count}
                selected={nav().page === 'genres' && activeKey() === g().key}
                onPress={() => {
                  setGenreSel(g().key)
                  navigate('genres')
                }}
              />
            )}
          </Each>
        </If>
      </View>
    </Scroll>
  )
}
