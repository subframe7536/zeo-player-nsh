// End-to-end UI language switching test: switch to English in Settings -> Appearance,
// verify sidebar and settings page update live to English, then switch back to Simplified Chinese.
import { expect, test } from 'nsh/test'
import { Library } from 'zeo-core'
import { TestKit } from 'zeo-desktop'

import { start, withPlayLock } from './support'

test('Switching language in Settings -> Appearance updates UI live', () =>
  withPlayLock(async () => {
    const app = await start()
    expect(app.texts()).toContain('首页')

    try {
      await app.press('设置')
      await app.waitFor('外观')
      await app.press('外观 >> nth=0')
      await app.waitFor('语言')

      // Open language dropdown and select English
      await app.press('简体中文')
      await app.waitFor('English')
      await app.press('English')

      await app.waitFor('Home')
      expect(app.texts()).toContain('Settings')
      expect(app.texts()).toContain('Appearance')
      expect(app.texts()).toContain('Language')
      expect(JSON.parse(TestKit.config()).language).toBe('en')

      // Switch back to Simplified Chinese
      await app.press('English')
      await app.waitFor('简体中文')
      await app.press('简体中文')

      await app.waitFor('首页')
      expect(app.texts()).toContain('设置')
      expect(JSON.parse(TestKit.config()).language).toBe('zh-cn')
    } finally {
      await Library.set('language', JSON.stringify('zh-cn'))
    }
  }))
