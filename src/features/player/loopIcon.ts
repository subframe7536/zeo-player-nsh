// Play queue: popover opened from the player bar button (shadcn Popover style), aligned above-right.
// Lists the current queue with the playing track highlighted; clicking a row jumps to it.

export function loopIcon(mode: string) {
  return mode === 'single' ? 'repeatOne' : mode === 'random' ? 'shuffle' : 'repeat'
}
