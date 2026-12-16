import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view"

/** What someone may scroll the page with, or have their eyes elsewhere after. */
const TAKES_OVER = ["wheel", "touchmove", "mousedown", "keydown"] as const

/**
 * Whether the note was last scrolled to show the cursor, as a jump to its end
 * does, and nobody has touched it since.
 */
class ShownCursor {
  following = false

  constructor(readonly view: EditorView) {
    // Captured, so that a key is heard before the editor moves the cursor for
    // it, and the move counts.
    for (const type of TAKES_OVER) window.addEventListener(type, this.letGo, { capture: true, passive: true })
  }

  update(update: ViewUpdate) {
    if (update.transactions.some((tr) => tr.scrollIntoView)) this.following = true
  }

  destroy() {
    for (const type of TAKES_OVER) window.removeEventListener(type, this.letGo, { capture: true })
  }

  letGo = () => {
    this.following = false
  }
}

export const shownCursor = ViewPlugin.fromClass(ShownCursor)

/**
 * Measure the note again after something drawn in it, such as an image, took
 * its height late.
 *
 * Where that is between the top of the window and a cursor just scrolled to,
 * it pushes the cursor down, and out of the window when that was near its
 * bottom. So the cursor is scrolled to once more, unless someone has scrolled
 * or gone on since: then what they look at stays where it is.
 */
export function grewLate(view: EditorView) {
  view.requestMeasure()
  if (view.plugin(shownCursor)?.following)
    view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) })
}
