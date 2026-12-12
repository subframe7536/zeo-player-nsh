// Close prompt: minimize to tray or quit. Alert dialog — cannot be dismissed via Esc or backdrop;
// checking "Remember choice" persists the choice to config, otherwise applies only this time.

import { View, Text } from 'nsh'
import { t } from 'nsh/i18n'

import { TextButton } from '../../components/ui/Button'
import { Checkbox } from '../../components/ui/Checkbox'
import { AlertDialog, DialogContent, DialogHeader, DialogFooter } from '../../components/ui/Dialog'
import { useApp } from '../../hooks/useApp'
import { fg } from '../../styles/theme'

export function ClosePrompt() {
  const { closeRemember, answerClose } = useApp().window
  const toggle = () => closeRemember.update((on) => !on)
  return (
    <AlertDialog>
      <DialogContent width={440}>
        <DialogHeader title={t('closePrompt.title')} description={t('closePrompt.description')} />
        {/* Whole row is clickable: both the checkbox and label toggle it (checkbox consumes press so the row doesn't double-toggle). */}
        <View
          onPress={toggle}
          style={{ flexDirection: 'row', alignItems: 'center', gap: 8, cursor: 'pointer' }}
        >
          <Checkbox
            checked={closeRemember()}
            label={t('closePrompt.remember')}
            onChange={(on) => closeRemember.set(on)}
          />
          <Text style={{ fontSize: 14, lineHeight: 14, color: fg() }}>
            {t('closePrompt.remember')}
          </Text>
        </View>
        <DialogFooter>
          <TextButton
            variant="secondary"
            size="default"
            label={t('closePrompt.quit')}
            onPress={() => answerClose('quit')}
          />
          <TextButton
            variant="default"
            size="default"
            label={t('closePrompt.tray')}
            onPress={() => answerClose('tray')}
          />
        </DialogFooter>
      </DialogContent>
    </AlertDialog>
  )
}
