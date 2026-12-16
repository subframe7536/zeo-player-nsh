import { computed, linkedSignal } from 'nsh'

/** Reset the local draft only when its saved field changes. */
export function useDraft<T>(source: () => T) {
  const saved = computed(source)
  return linkedSignal(saved)
}
