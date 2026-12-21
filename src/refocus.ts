import type { EditorView } from "@codemirror/view"

/**
 * Give the note the focus back, with the cursor where it was.
 *
 * On Android, CodeMirror (6.44) takes the cursor coming back to its old place
 * for a selection being dragged by touch, and leaves the page's selection
 * alone for a second. The first letter typed in that second moves the page's
 * selection to the start of the text, and the next one goes there: "more "
 * typed after "own b" became "oown bmre ". Having CodeMirror read the
 * selection now, and then ending that second, reaches past its public API,
 * since it offers no way to.
 *
 * Only the focus where the note has it already: a second under way there can
 * be for a selection that is being dragged.
 */
export function refocusNote(view: EditorView) {
  const hadFocus = view.root.activeElement === view.contentDOM
  view.focus()
  if (hadFocus) return
  const { observer, inputState } = view as unknown as {
    observer?: { flush?(): void }
    inputState?: { endAndroidSelection?(): void }
  }
  observer?.flush?.()
  inputState?.endAndroidSelection?.()
}
