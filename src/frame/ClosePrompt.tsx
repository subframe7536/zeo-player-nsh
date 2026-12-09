// Close prompt: minimize to tray or quit. Alert dialog — cannot be dismissed via Esc or backdrop;
// checking "Remember choice" persists the choice to config, otherwise applies only this time.
import { Text, View } from 'nsh'
import { t } from 'nsh/i18n'

import { answerClose, closeRemember } from '../store'
import { TextButton } from '../ui/components/Button'
import { Checkbox } from '../ui/components/Checkbox'
import { AlertDialog, DialogContent, DialogFooter, DialogHeader } from '../ui/components/Form'
import { fg } from '../ui/theme'

export function ClosePrompt() {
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
