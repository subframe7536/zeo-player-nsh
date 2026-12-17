import { platform, setColorScheme, signal, untracked, View, Text } from 'nsh'
import { Popover, ColorPicker, ColorArea, ColorSlider, ColorField, Combobox } from 'nsh/base'
import { Application } from 'nsh/desktop'
import { t } from 'nsh/i18n'
import { Shell } from 'zeo-desktop'

import { SelectWithTrigger, SelectTrigger, TriggerChevron } from '../../components/forms/Select'
import { SettingSection } from '../../components/forms/SettingSection'
import { Icon } from '../../components/icons/Icon'
import type { IconName } from '../../components/icons/Icon'
import { RADIUS_MD, TextButton } from '../../components/ui/Button'
import { RadioGroupCards, RadioCard } from '../../components/ui/Radio'
import { useApp } from '../../hooks/useApp'
import { setConfig } from '../../stores/settings'
import type { Language, WindowBackdrop } from '../../stores/settings'
import {
  border,
  popover,
  customAccent,
  input,
  card,
  fontClass,
  muted,
  mutedFg,
  alpha,
  primary,
  fg,
} from '../../styles/theme'

const APPEARANCES: Array<[string, IconName, 'system' | 'light' | 'dark']> = [
  ['system', 'monitor', 'system'],
  ['light', 'sun', 'light'],
  ['dark', 'moon', 'dark'],
]

const LANGUAGES: Array<[Language, 'system' | 'en' | 'zhCn']> = [
  ['system', 'system'],
  ['en', 'en'],
  ['zh-cn', 'zhCn'],
]

/** Language: Follow System / English / Simplified Chinese. */
export function LanguageSection() {
  const { config } = useApp().settings
  const cur = () => LANGUAGES.find(([l]) => l === config().language) ?? LANGUAGES[0]!
  return (
    <SettingSection
      title={t('settings.language.title')}
      body={t('settings.language.body')}
      action={
        <SelectWithTrigger
          current={t(`settings.language.${cur()[1]}`)}
          label={t('settings.language.title')}
          width={148}
          options={LANGUAGES.map(([lang, key]) => ({
            label: t(`settings.language.${key}`),
            pick: () => setConfig('language', lang),
          }))}
          trigger={
            <SelectTrigger
              current={t(`settings.language.${cur()[1]}`)}
              label={t('settings.language.title')}
              width={148}
              placeholder=""
            />
          }
        />
      }
    />
  )
}

/** Switch appearance: apply color scheme immediately and save. */
function setAppearance(mode: string): void {
  setColorScheme(mode as 'system' | 'light' | 'dark')
  setConfig('appearance', mode)
}

/** Appearance: Follow System / Light / Dark. */
export function AppearanceSection() {
  const { config } = useApp().settings
  const cur = () => APPEARANCES.find(([m]) => m === config().appearance) ?? APPEARANCES[0]!
  return (
    <SettingSection
      title={t('settings.appearance.title')}
      body={t('settings.appearance.body')}
      action={
        <SelectWithTrigger
          current={t(`settings.appearance.${cur()[2]}`)}
          label={t('settings.appearance.title')}
          width={124}
          options={APPEARANCES.map(([mode, glyph, key]) => ({
            label: t(`settings.appearance.${key}`),
            glyph,
            pick: () => setAppearance(mode),
          }))}
          trigger={
            <SelectTrigger
              current={t(`settings.appearance.${cur()[2]}`)}
              glyph={cur()[1]}
              label={t('settings.appearance.title')}
              width={124}
              placeholder=""
            />
          }
        />
      }
    />
  )
}

/** Window Material: None / Mica (Sidebar on macOS) / Mica Alt (Soft Translucent on macOS) / Acrylic (Frosted on macOS). */
export function BackdropSection() {
  const app = useApp()
  const { windowBackdrop } = app.settings
  const { backdropSupported, needsBackdropRestart } = app.appearance
  const windows = platform.os === 'windows'
  const cardStyle = { minWidth: '46%' as const }
  const cur = windowBackdrop
  const pick = (mode: WindowBackdrop) => setConfig('window_backdrop', mode)
  return (
    <SettingSection
      title={t('settings.appearance.backdropTitle')}
      body={t('settings.appearance.backdropBody')}
    >
      <RadioGroupCards>
        <RadioCard
          style={cardStyle}
          on={cur() === 'none'}
          label={t('settings.appearance.backdropNone')}
          hint={t('settings.appearance.backdropNoneHint')}
          pick={() => pick('none')}
        />
        <RadioCard
          style={cardStyle}
          on={cur() === 'mica'}
          label={
            windows
              ? t('settings.appearance.backdropMica')
              : t('settings.appearance.backdropMacSidebar')
          }
          hint={
            windows
              ? t('settings.appearance.backdropMicaHint')
              : t('settings.appearance.backdropMacSidebarHint')
          }
          pick={() => pick('mica')}
        />
        <RadioCard
          style={cardStyle}
          on={cur() === 'mica_alt'}
          label={
            windows
              ? t('settings.appearance.backdropMicaAlt')
              : t('settings.appearance.backdropMacSoft')
          }
          hint={
            windows
              ? t('settings.appearance.backdropMicaAltHint')
              : t('settings.appearance.backdropMacSoftHint')
          }
          pick={() => pick('mica_alt')}
        />
        <RadioCard
          style={cardStyle}
          on={cur() === 'acrylic'}
          label={
            windows
              ? t('settings.appearance.backdropAcrylic')
              : t('settings.appearance.backdropMacFrosted')
          }
          hint={
            windows
              ? t('settings.appearance.backdropAcrylicHint')
              : t('settings.appearance.backdropMacFrostedHint')
          }
          pick={() => pick('acrylic')}
        />
      </RadioGroupCards>
      <If when={needsBackdropRestart()}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 8,
            backgroundColor: alpha(primary(), 0.08),
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: mutedFg() }}>
            {t('settings.appearance.backdropRestartHint')}
          </Text>
          <TextButton
            variant="default"
            size="sm"
            label={t('settings.covers.restartNow')}
            onPress={() => Application.restart()}
          />
        </View>
      </If>
      <If when={platform.os === 'windows' && !backdropSupported && cur() !== 'none'}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderRadius: 8,
            backgroundColor: muted(),
          }}
        >
          <Text style={{ flex: 1, fontSize: 12, lineHeight: 16, color: mutedFg() }}>
            {t('settings.appearance.backdropUnsupportedHint')}
          </Text>
        </View>
      </If>
    </SettingSection>
  )
}

const hex = (rgb: number) => `#${rgb.toString(16).padStart(6, '0')}`

const parseHex = (s: string) => Number.parseInt(s.replace(/^#/, '').slice(0, 6), 16)

/** Configured theme color (preset name or `#rrggbb`) -> RGB; `null` for neutral / cover. */
const NAMED: Record<string, number> = {
  red: 0xe5_26_3f,
  orange: 0xea_58_0c,
  green: 0x16_a3_4a,
  blue: 0x25_63_eb,
  purple: 0x93_33_ea,
}

const rgbOf = (v: string): number | null => NAMED[v] ?? (v.startsWith('#') ? parseHex(v) : null)

/** Accent color: Neutral / Cover / Custom cards; swatch on the right opens color picker when Custom is selected. */
export function AccentSection() {
  const { config } = useApp().settings
  const theme = () => config().theme_color
  const isCustom = () => rgbOf(theme()) !== null && rgbOf(theme()) !== undefined
  const lastCustom = signal(rgbOf(untracked(theme)) ?? 0x25_63_eb)
  return (
    <SettingSection
      title={t('settings.appearance.accentTitle')}
      body={t('settings.appearance.accentBody')}
      action={isCustom() ? <CustomPicker last={lastCustom} /> : undefined}
    >
      <RadioGroupCards>
        <RadioCard
          on={theme() === 'neutral'}
          label={t('settings.appearance.neutral')}
          hint={t('settings.appearance.neutralHint')}
          pick={() => setConfig('theme_color', 'neutral')}
        />
        <RadioCard
          on={theme() === 'cover'}
          label={t('settings.appearance.cover')}
          hint={t('settings.appearance.coverHint')}
          pick={() => setConfig('theme_color', 'cover')}
        />
        <RadioCard
          on={isCustom()}
          label={t('settings.appearance.custom')}
          hint={t('settings.appearance.customHint')}
          pick={() => setConfig('theme_color', hex(untracked(lastCustom)))}
        />
      </RadioGroupCards>
    </SettingSection>
  )
}

/** "Custom" color picker: swatch trigger + popover (HSB area + hue slider + hex field).
 * Live-updates accent preview while dragging without writing config; saves on release. */
function CustomPicker(props: { last: { (): number; set: (v: number) => void } }) {
  const { accent } = useApp().appearance
  const thumb = {
    width: 14,
    height: 14,
    borderRadius: 9999,
    borderWidth: 2,
    borderColor: '#ffffff',
  } as const
  return (
    <Popover
      placement="bottom"
      align="end"
      offset={8}
      popupClass="shadow-lg"
      popupStyle={{
        padding: 12,
        borderRadius: 10,
        borderWidth: 1,
        borderColor: border(),
        backgroundColor: popover(),
      }}
      trigger={
        <View
          role="button"
          accessibilityLabel={t('settings.appearance.customColor')}
          class="shadow-xs transition-colors duration-150"
          style={{
            width: 28,
            height: 28,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: border(),
            backgroundColor: hex(props.last()),
          }}
        />
      }
    >
      <ColorPicker
        value={hex(props.last())}
        onChange={(e) => {
          const v = parseHex(e.value)
          props.last.set(v)
          accent.set(customAccent(v))
        }}
        onChangeEnd={(e) => {
          const v = parseHex(e.value)
          props.last.set(v)
          setConfig('theme_color', hex(v))
        }}
      >
        <View style={{ gap: 10 }}>
          <ColorArea
            accessibilityLabel={t('settings.appearance.customColor')}
            style={{ width: 216, height: 140 }}
            panelStyle={{ borderRadius: 6 }}
            fillThumb
            thumbClass="shadow-xs"
            thumbStyle={thumb}
          />
          <ColorSlider
            accessibilityLabel={t('settings.appearance.hue')}
            style={{ width: 216, height: 16, justifyContent: 'center' }}
            trackStyle={{ height: 10, borderRadius: 9999 }}
            fillThumb
            thumbClass="shadow-xs"
            thumbStyle={thumb}
          />
          <ColorField
            accessibilityLabel={t('settings.appearance.hexCode')}
            class="shadow-xs"
            style={{
              height: 32,
              paddingHorizontal: 10,
              borderRadius: RADIUS_MD,
              borderWidth: 1,
              borderColor: input(),
              backgroundColor: card(),
            }}
          />
        </View>
      </ColorPicker>
    </Popover>
  )
}

const SYSTEM = 'system-ui'

/** Font: system font or any installed font (enumerated on popover open, with search and per-font preview). */
export function FontSection() {
  const { config } = useApp().settings
  const current = () => config().font ?? null
  const installed = signal<Array<string> | null>(null)
  const items = () => {
    const list = [
      { value: SYSTEM, title: t('settings.appearance.systemFont') },
      ...(installed() ?? []).map((f) => ({ value: f, title: f })),
    ]
    const cur = current()
    if (cur !== null && cur !== undefined && !list.some((i) => i.value === cur)) {
      list.push({ value: cur, title: cur })
    }
    return list
  }
  return (
    <SettingSection
      title={t('settings.appearance.fontTitle')}
      body={t('settings.appearance.fontBody')}
      action={
        <Combobox
          class={`shadow-xs focus-within:ring-3 focus-within:ring-ring/50 ${fontClass(current() ?? SYSTEM)}`}
          style={{
            width: 200,
            height: 32,
            alignItems: 'center',
            gap: 4,
            paddingLeft: 12,
            paddingRight: 8,
            borderRadius: RADIUS_MD,
            borderWidth: 1,
            borderColor: input(),
            backgroundColor: card(),
          }}
          items={items()}
          value={[current() ?? SYSTEM]}
          placeholder={t('settings.appearance.fontPlaceholder')}
          accessibilityLabel={t('settings.appearance.fontTitle')}
          cleanable={current() !== null && current() !== undefined}
          clearButton={
            <View style={{ width: 20, height: 20, alignItems: 'center', justifyContent: 'center' }}>
              <Icon name="close" size={12} color={mutedFg()} />
            </View>
          }
          clearButtonAccessibilityLabel={t('settings.appearance.fontReset')}
          placement="bottom"
          align="end"
          offset={4}
          margin={8}
          onOpen={() => {
            if (untracked(installed) === null || untracked(installed) === undefined) {
              void Shell.fonts().then((l) => installed.set(l))
            }
          }}
          onChange={(e) => {
            const f = e.value[0]
            setConfig('font', f === null || f === undefined || f === SYSTEM ? null : f)
          }}
          renderItem={(e) => {
            const on = () => (current() ?? SYSTEM) === e.value
            return (
              <View
                style={{
                  height: 40,
                  flexDirection: 'row',
                  alignItems: 'center',
                  gap: 8,
                  paddingHorizontal: 8,
                  borderRadius: 6,
                  backgroundColor: on() ? alpha(primary(), 0.12) : undefined,
                }}
              >
                <Text
                  style={{
                    flex: 1,
                    minWidth: 0,
                    numberOfLines: 1,
                    fontFamily: e.value,
                    fontSize: 14,
                    lineHeight: 14,
                    color: fg(),
                  }}
                >
                  {t('settings.appearance.fontPreview', { font: e.title })}
                </Text>
                <If when={on()}>
                  <Icon name="check" size={14} color={primary()} />
                </If>
              </View>
            )
          }}
          popupClass="shadow-lg"
          popupStyle={{
            width: 300,
            padding: 4,
            borderRadius: 10,
            overflow: 'hidden',
            borderWidth: 1,
            borderColor: border(),
            backgroundColor: popover(),
          }}
          listStyle={{ maxHeight: 216 }}
          itemClass="focus:bg-hover"
          itemStyle={{ borderRadius: 6 }}
          inputStyle={{ flex: 1, minWidth: 0, fontSize: 14, color: fg() }}
          triggerButton={<TriggerChevron />}
          empty={
            <View style={{ height: 64, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ fontSize: 13, lineHeight: 13, color: mutedFg() }}>
                {installed() === null || installed() === undefined
                  ? t('settings.appearance.fontLoading')
                  : t('settings.appearance.fontEmpty')}
              </Text>
            </View>
          }
        />
      }
    />
  )
}
