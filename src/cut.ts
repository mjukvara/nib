/**
 * One key press cuts once.
 *
 * WebKitGTK 2.54 fires `cut` twice for one Ctrl-X, about ten milliseconds
 * apart, where 2.52 and Chromium fire it once (and `copy` twice too, which
 * does no harm). CodeMirror cuts the whole line when nothing is selected, so
 * the second `cut` took the next line as well, and after cutting a
 * selection, the line the cursor was left on. So after a shortcut's `cut`,
 * any other is refused until the next key press, pointer press or touch,
 * however late it comes: a slow machine can take seconds to draw the note in
 * between. Holding Ctrl-X still cuts a line per repeat, since each repeat is a
 * key press of its own.
 *
 * A phone's selection handles and Cut button send the page nothing, so two
 * cuts there have no press between them. Where the last press was not a
 * shortcut, a `cut` is refused only just after another.
 */

const DOUBLED_WITHIN_MS = 500

/** When the last `cut` since the last press was let through, if one was. */
let lastCut: number | null = null
let pressWasShortcut = false

/** Shift counts only with Delete, which cuts: a typed capital is no shortcut. */
const isShortcut = (event: Event) =>
  event instanceof KeyboardEvent &&
  (event.ctrlKey || event.metaKey || (event.shiftKey && event.key === "Delete"))

export function oneCutPerPress() {
  const pressed = (event: Event) => {
    lastCut = null
    pressWasShortcut = isShortcut(event)
  }
  for (const type of ["keydown", "pointerdown", "touchstart"]) {
    window.addEventListener(type, pressed, true)
  }
  window.addEventListener(
    "cut",
    (event) => {
      const now = performance.now()
      const doubled = lastCut !== null && (pressWasShortcut || now - lastCut <= DOUBLED_WITHIN_MS)
      if (!doubled) {
        lastCut = now
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    true,
  )
}
