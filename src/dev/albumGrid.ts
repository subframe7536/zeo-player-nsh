import type { ListRef } from 'nsh'

export let benchGrid: ListRef | null = null

export function setBenchGrid(ref: ListRef | null): void {
  benchGrid = ref
}
