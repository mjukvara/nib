import { EditorView, ViewPlugin, type ViewUpdate } from "@codemirror/view"

/** What someone may scroll the page with, or have their eyes elsewhere after. */
const TAKES_OVER = ["wheel", "touchmove", "mousedown", "keydown"] as const

const showCursor = (view: EditorView) =>
  view.dispatch({ effects: EditorView.scrollIntoView(view.state.selection.main.head) })

/**
 * How to scroll the note again to where it was last put, while nobody has
 * touched it since: to the cursor after a jump to it, such as to the note's
 * end, or to where the note was left after it is opened.
 */
class ShownCursor {
  again: ((view: EditorView) => void) | null = null

  constructor(readonly view: EditorView) {
    // Captured, so that a key is heard before the editor moves the cursor for
    // it, and the move counts.
    for (const type of TAKES_OVER) window.addEventListener(type, this.letGo, { capture: true, passive: true })
  }

  update(update: ViewUpdate) {
    if (update.transactions.some((tr) => tr.scrollIntoView)) this.again = showCursor
  }

  destroy() {
    for (const type of TAKES_OVER) window.removeEventListener(type, this.letGo, { capture: true })
  }

  letGo = () => {
    this.again = null
  }
}

export const shownCursor = ViewPlugin.fromClass(ShownCursor)

/** Have `again` put the note back in its place whenever it grows late. */
export function holdPlace(view: EditorView, again: () => void) {
  const shown = view.plugin(shownCursor)
  if (shown) shown.again = again
}

/** Whether `again` is still what puts the note in its place. */
export function holdsPlace(view: EditorView, again: () => void) {
  return view.plugin(shownCursor)?.again === again
}

/** Whether the note was scrolled to its cursor since `holdPlace`, as typing does. */
export function cursorShown(view: EditorView) {
  return view.plugin(shownCursor)?.again === showCursor
}

/**
 * Measure the note again after something drawn in it, such as an image, took
 * its height late.
 *
 * Where that is between the top of the window and a cursor just scrolled to,
 * it pushes the cursor down, and out of the window when that was near its
 * bottom. So the note is scrolled to its place once more, unless someone has
 * scrolled or gone on since: then what they look at stays where it is.
 */
export function grewLate(view: EditorView) {
  view.requestMeasure()
  view.plugin(shownCursor)?.again?.(view)
}
