export const TRAY_DOUBLE_CLICK_MS = 300

export interface TrayClickOptions {
  enabled: () => boolean
  onSingle: () => void
  onDouble: () => void
  intervalMs?: number
  now?: () => number
  setTimer?: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimer?: (id: ReturnType<typeof setTimeout>) => void
}

/**
 * Classifies primary clicks on the tray icon: when `enabled()` is false, clicks fire
 * `onSingle` immediately; when true, the first click arms a timer for `intervalMs` and a
 * second click within the window cancels it and fires `onDouble`.
 */
export function createTrayClickHandler(options: TrayClickOptions) {
  const intervalMs = options.intervalMs ?? TRAY_DOUBLE_CLICK_MS
  const now = options.now ?? (() => Date.now())
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms))
  const clearTimer = options.clearTimer ?? ((id) => clearTimeout(id))

  let armedSeq = 0
  let seq = 0
  let swallowUntil = 0
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancel(): void {
    if (timer !== undefined) {
      clearTimer(timer)
      timer = undefined
    }
    armedSeq = 0
    swallowUntil = 0
  }

  function onClick(): void {
    if (!options.enabled()) {
      cancel()
      options.onSingle()
      return
    }
    const t = now()
    if (t < swallowUntil) {
      return
    }
    if (armedSeq !== 0) {
      cancel()
      swallowUntil = t + intervalMs
      options.onDouble()
      return
    }
    const token = ++seq
    armedSeq = token
    timer = setTimer(() => {
      if (armedSeq === token) {
        timer = undefined
        armedSeq = 0
        options.onSingle()
      }
    }, intervalMs)
  }

  return { onClick, cancel }
}
