import { cleanup, signal, effect, untracked, computed } from 'nsh'
import type { Accessor } from 'nsh'
import { Player } from 'zeo-core'

export function createTransport(isPlaying: Accessor<boolean>, loopMode: Accessor<string>) {
  let pendingTimeout: ReturnType<typeof setTimeout> | undefined
  cleanup(() => clearTimeout(pendingTimeout))

  /** Engine round-trip allowance (ms) for intent: normal commands settle much sooner;
   * if unfulfilled (e.g. no playable track), expires back to actual state. */
  const INTENT_TTL_MS = 600

  /** User play/pause intent: records target state immediately on click so the play
   * button morphs without waiting for engine poll. Second element is the deadline. */
  const intent = signal<[boolean, number] | null>(null)

  // Discard intent once fulfilled (engine caught up) or expired, falling back to actual state.
  effect(() => {
    const playing = isPlaying()
    untracked(() => {
      const i = intent()
      if (i && (i[0] === playing || Date.now() >= i[1])) {
        intent.set(null)
      }
    })
  })

  /** Playing state the play button should display: user intent takes priority for instant morphing. */
  const shownPlaying = computed(() => {
    const i = intent()
    return i ? i[0] : isPlaying()
  })

  /** Play / pause: records intent first (instant button morph), then sends command.
   * Rapid clicks toggle the intent so stale engine state won't revert them. */
  function toggle(): void {
    const now = untracked(shownPlaying)
    const deadline = Date.now() + INTENT_TTL_MS
    intent.set([!now, deadline])
    clearTimeout(pendingTimeout)
    pendingTimeout = setTimeout(() => {
      const i = intent()
      if (i && i[1] === deadline) {
        intent.set(null)
      }
    }, INTENT_TTL_MS + 20)
    Player.toggle()
  }

  /** Play `ids[index]` with `ids` as the queue. */
  function playList(ids: Array<number>, index: number): void {
    Player.play(ids, index)
  }

  /** Append tracks to the end of the current queue. */
  function queueAdd(ids: Array<number>): void {
    Player.queueAdd(ids)
  }

  /** Next loop mode of the "cycle loop" action. */
  const LOOP_NEXT: Record<string, string> = { list: 'single', single: 'random', random: 'list' }

  /** Set an explicit loop mode (tray loop submenu) and save. */
  function setLoopMode(mode: string): void {
    Player.setLoopMode(mode)
  }

  /** Cycle to the next loop mode (list -> single -> random) and save. */
  function cycleLoopMode(): void {
    setLoopMode(LOOP_NEXT[untracked(loopMode)] ?? 'list')
  }

  return { shownPlaying, toggle, playList, queueAdd, setLoopMode, cycleLoopMode }
}
