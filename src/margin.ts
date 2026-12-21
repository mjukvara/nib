/**
 * Clicking beside or below the note puts the cursor in it.
 *
 * The editor is a column down the middle of the window, so most of the page
 * is space around it: `#app`'s padding, and everything below a note shorter
 * than the window. A click there landed nowhere -- the caret stayed where it
 * was, and the editor was often not focused at all -- when what it plainly
 * means is "put me at the nearest point in the text".
 */

import type { EditorView } from "@codemirror/view"
import { menuIsOpen } from "./menu"
import { refocusNote } from "./refocus"

export function clickPlacesCursor(view: EditorView, page: HTMLElement) {
  document.addEventListener("mousedown", (event) => {
    if (event.button !== 0) return
    // Only the bare page. Anything with an element of its own under the
    // pointer -- the editor, the title field, the tree, a dialog's backdrop
    // -- has its own idea of what a click on it means.
    if (event.target !== page && event.target !== document.body) return
    // The menu closes itself on this same click, and a click that dismisses
    // something should do no more than dismiss it.
    if (menuIsOpen()) return

    // The nearest position rather than none, which is the whole point out
    // here: past the end of a line is its end, past the last line is the end
    // of the note.
    const pos = view.posAtCoords({ x: event.clientX, y: event.clientY }, false)
    // Otherwise the drag this may turn into selects the page around the
    // editor rather than the text.
    event.preventDefault()
    view.dispatch({ selection: { anchor: pos } })
    refocusNote(view)
  })
}
