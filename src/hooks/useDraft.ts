import { computed, effect, signal, untracked } from 'nsh'

/** Reset the local draft only when its saved field changes. */
export function useDraft<T>(source: () => T) {
  const saved = computed(source)
  const draft = signal(untracked(saved))
  effect(() => draft.set(saved()))
  return draft
}
