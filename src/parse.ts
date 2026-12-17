import { forceParsing } from "@codemirror/language"
import type { EditorView } from "@codemirror/view"

/** The longest a command waits for the note to be parsed, in milliseconds. */
const PARSE_LIMIT = 1000

/** Whether the text around `pos`, up to the blank lines above and below it, has a match for `what`. */
function paragraphHas(view: EditorView, pos: number, what: RegExp): boolean {
  const { doc } = view.state
  const { number } = doc.lineAt(pos)
  for (const step of [1, -1]) {
    for (let at = number; at >= 1 && at <= doc.lines; at += step) {
      const { text } = doc.line(at)
      if (!text.trim()) break
      if (what.test(text)) return true
    }
  }
  return false
}

/**
 * See that the note is parsed as far as each of `places`, for a command that
 * looks in the syntax tree there for something written with `what`.
 *
 * CodeMirror builds the tree a little at a time, so in a long note just
 * opened, or on a slow machine, it may not reach the cursor yet, and the
 * command would take a link or a mark for plain text. A paragraph is parsed
 * as a whole, so one that goes on past the place is covered too. Where nothing
 * around a place could be what the command looks for, it is not waited for.
 *
 * The page is held meanwhile, so that the next key finds the command done.
 * Only the first such command in a note has to wait: what is parsed stays so.
 */
export function parseFor(view: EditorView, places: number[], what: RegExp) {
  const far = Math.max(...places.filter((pos) => paragraphHas(view, pos, what)))
  // One wait for all of them, up to the furthest.
  if (far >= 0) forceParsing(view, view.state.doc.lineAt(far).to, PARSE_LIMIT)
}
