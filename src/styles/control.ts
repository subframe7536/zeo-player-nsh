// Form and dialog shadcn/ui styling: Select trigger, Dialog content, Tabs strip.
// Behavior comes from nsh/base `Select` / `Tabs` / `Tab` / `Dialog`; sizing,
// spacing, and radii match shadcn, with theme colors (light/dark).
// Text inputs live in `./TextInput` (`TextInput` / `TextArea`).

/** shadcn `rounded-lg`. */

// Form and dialog shadcn/ui styling: Select trigger, Dialog content, Tabs strip.
// Behavior comes from nsh/base `Select` / `Tabs` / `Tab` / `Dialog`; sizing,
// spacing, and radii match shadcn, with theme colors (light/dark).
// Text inputs live in `./TextInput` (`TextInput` / `TextArea`).

/** shadcn `rounded-lg`. */
export const RADIUS_LG = 10

export const cx = (...parts: Array<string | null | undefined | false>) =>
  parts.filter(Boolean).join(' ')
