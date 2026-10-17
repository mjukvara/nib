/**
 * Zooming the whole window with `Mod-+`, `Mod--` and `Mod-0`.
 *
 * A browser does this itself and remembers the level per site, so there the
 * keys are left to it. The desktop app's webview does nothing on them, so
 * there they are claimed and the webview is zoomed as a browser would be:
 * the page is laid out again at the new size, so clicks still land where
 * they look, which scaling it with CSS would not promise. The level is kept
 * for every vault alike, since it is about the screen rather than the notes.
 */

import { readStored, writeStored } from "./storage"

/** The steps a browser goes through, from half size to three times. */
export const LEVELS = [0.5, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3]

const KEY = "md:zoom"

/** The level one step in `direction` from `level`, or `level` at either end. */
export function stepZoom(level: number, direction: 1 | -1): number {
  return LEVELS[LEVELS.indexOf(level) + direction] ?? level
}

/**
 * Apply the stored level, then follow the keys.
 *
 * `apply` is what zooms: the webview's `setZoom` in the app. In the capture
 * phase, so that nothing behind it acts on the keys first.
 */
export function zoomOnKeys(apply: (level: number) => unknown) {
  // A level off the steps, from a hand-edited store or a list that has
  // changed since, starts again from the full size.
  let level = readStored<number>(KEY, 1)
  if (!LEVELS.includes(level)) level = 1
  if (level !== 1) void apply(level)

  window.addEventListener(
    "keydown",
    (event) => {
      if (!(event.ctrlKey || event.metaKey) || event.altKey) return
      // `key` rather than `code`: `+` is a key of its own on many layouts,
      // and shifted `=` on others, and the keypad's give the same keys.
      const next =
        event.key === "+" || event.key === "="
          ? stepZoom(level, 1)
          : event.key === "-"
            ? stepZoom(level, -1)
            : event.key === "0"
              ? 1
              : null
      if (next === null) return
      event.preventDefault()
      event.stopPropagation()
      if (next === level) return
      level = next
      writeStored(KEY, level)
      void apply(level)
    },
    true,
  )
}
