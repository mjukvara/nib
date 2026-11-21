/**
 * One key press cuts once.
 *
 * WebKitGTK 2.54 fires `cut` twice for one Ctrl-X, about ten milliseconds
 * apart, where 2.52 and Chromium fire it once (and `copy` twice too, which
 * does no harm). CodeMirror cuts the whole line when nothing is selected, so
 * the second `cut` took the next line as well, and after cutting a
 * selection, the line the cursor was left on. So a `cut` that follows
 * another within half a second, with no key press, pointer press or touch
 * between them, is refused. Holding Ctrl-X still cuts a line per repeat,
 * since each repeat is a key press of its own. The time limit is for the
 * phone, whose selection handles and Cut button send the page nothing, so
 * two cuts there have no press between them.
 */

const DOUBLED_WITHIN_MS = 500

let lastCut = -Infinity

export function oneCutPerPress() {
  const pressed = () => (lastCut = -Infinity)
  for (const type of ["keydown", "pointerdown", "touchstart"]) {
    window.addEventListener(type, pressed, true)
  }
  window.addEventListener(
    "cut",
    (event) => {
      const now = performance.now()
      if (now - lastCut > DOUBLED_WITHIN_MS) {
        lastCut = now
        return
      }
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    true,
  )
}
