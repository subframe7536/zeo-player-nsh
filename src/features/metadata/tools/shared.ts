// Toolbar batch tool dialogs (formerly panel/tools.rs, batch_rename.rs, history.rs,
// and convert.rs in ui-view-metadata): encoding fix, rename template, tag history, and
// format conversion. Targets are computed from the selection snapshot when opened
// (display order ∩ selected).

/** Number of tracks to preview (in current display order). */
export const PREVIEW_N = 3

export const errText = (e: unknown) => String(e instanceof Error ? e.message : e)

/** Up to 3 failure lines, joined for a compact note. */
export const briefOf = (failures: Array<string>) => failures.slice(0, 3).join('; ')
