import { expect, test } from 'nsh/test'

import { createTrayClickHandler, TRAY_DOUBLE_CLICK_MS } from './trayClick'

function setup(initialEnabled: boolean) {
  let time = 1000
  let nextId = 1
  const timers = new Map<number, { at: number; fn: () => void }>()
  let enabled = initialEnabled
  let singles = 0
  let doubles = 0

  const handler = createTrayClickHandler({
    enabled: () => enabled,
    onSingle: () => {
      singles++
    },
    onDouble: () => {
      doubles++
    },
    now: () => time,
    setTimer: (fn, ms) => {
      const id = nextId++
      timers.set(id, { at: time + ms, fn })
      return id
    },
    clearTimer: (id) => {
      timers.delete(id)
    },
  })

  function advanceBy(ms: number) {
    time += ms
    for (const [id, entry] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (entry.at <= time && timers.has(id)) {
        timers.delete(id)
        entry.fn()
      }
    }
  }

  return {
    handler,
    advanceBy,
    setEnabled: (v: boolean) => {
      enabled = v
    },
    counts: () => ({ singles, doubles, pending: timers.size }),
  }
}

test('fires single click immediately when double-click detection is disabled', () => {
  const ctx = setup(false)
  ctx.handler.onClick()
  ctx.handler.onClick()
  expect(ctx.counts()).toEqual({ singles: 2, doubles: 0, pending: 0 })
})

test('arms single click and fires after timeout when no second click arrives', () => {
  const ctx = setup(true)
  ctx.handler.onClick()
  expect(ctx.counts()).toEqual({ singles: 0, doubles: 0, pending: 1 })
  ctx.advanceBy(TRAY_DOUBLE_CLICK_MS - 1)
  expect(ctx.counts()).toEqual({ singles: 0, doubles: 0, pending: 1 })
  ctx.advanceBy(1)
  expect(ctx.counts()).toEqual({ singles: 1, doubles: 0, pending: 0 })
})

test('fires double click on second click within interval and swallows trailing click', () => {
  const ctx = setup(true)
  ctx.handler.onClick()
  ctx.advanceBy(100)
  ctx.handler.onClick()
  expect(ctx.counts()).toEqual({ singles: 0, doubles: 1, pending: 0 })

  // A trailing click within the swallow window is ignored.
  ctx.advanceBy(50)
  ctx.handler.onClick()
  expect(ctx.counts()).toEqual({ singles: 0, doubles: 1, pending: 0 })

  // Advancing past the original timer must not fire a delayed single click.
  ctx.advanceBy(TRAY_DOUBLE_CLICK_MS)
  expect(ctx.counts()).toEqual({ singles: 0, doubles: 1, pending: 0 })

  // After the swallow window passes, a new click arms single click again.
  ctx.handler.onClick()
  expect(ctx.counts()).toEqual({ singles: 0, doubles: 1, pending: 1 })
  ctx.advanceBy(TRAY_DOUBLE_CLICK_MS)
  expect(ctx.counts()).toEqual({ singles: 1, doubles: 1, pending: 0 })
})

test('cancel prevents pending single-click timer from firing', () => {
  const ctx = setup(true)
  ctx.handler.onClick()
  expect(ctx.counts().pending).toBe(1)
  ctx.handler.cancel()
  ctx.advanceBy(TRAY_DOUBLE_CLICK_MS)
  expect(ctx.counts()).toEqual({ singles: 0, doubles: 0, pending: 0 })
})
