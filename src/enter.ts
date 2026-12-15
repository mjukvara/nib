import type { Transaction } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"

/**
 * An Enter on Android reaches the note even when nib updates the editor just
 * after it.
 *
 * On Android CodeMirror does not act on Enter at once: it holds the key until
 * the next frame, since the keyboard may still be changing the text around it.
 * Any update of the editor before then makes it let go of the key, and no line
 * break is made. nib updates it while one types, such as with the notes the
 * links can lead to, read again after every save. So a key let go of by an
 * update that left the text and the cursor alone is held again.
 *
 * What CodeMirror holds is not part of its public interface (seen in
 * @codemirror/view 6.44). Should it move, this does nothing, and the check "an
 * Enter is kept when the editor is updated just after it" fails.
 */
interface HeldKey {
  key: string
  keyCode: number
  /** Whether CodeMirror would act on the key itself, had the page not changed. */
  force: boolean
}
interface Observer {
  delayedAndroidKey?: HeldKey | null
  delayAndroidKey?: (key: string, keyCode: number) => void
}

export function updateKeepingEnter(transactions: readonly Transaction[], view: EditorView) {
  const observer = (view as unknown as { observer?: Observer }).observer
  const held = observer?.delayedAndroidKey
  const { doc, selection } = view.state
  view.update(transactions)
  if (!held?.force || observer?.delayedAndroidKey) return
  // The update can have taken in what the keyboard did to the text: then the
  // key has had its effect.
  if (view.state.doc.eq(doc) && view.state.selection.eq(selection)) observer?.delayAndroidKey?.(held.key, held.keyCode)
}
