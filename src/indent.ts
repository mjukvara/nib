import type { EditorState, Line } from "@codemirror/state"
import { EditorView } from "@codemirror/view"

/**
 * Tab indents, and on a list item it indents the item.
 *
 * Nesting a list item is not the same as adding whitespace: to become a
 * child, an item has to line up with the content of the item above it, which
 * is one column further for `1.` than for `-`. Aligning to the item above
 * keeps the nesting valid whatever the markers are.
 */

const LIST_ITEM = /^(\s*)(?:[-*+]|\d+[.)])(\s+)/

/**
 * How far one level of list nesting moves.
 *
 * Four, which is the usual convention and what Obsidian writes. It is never
 * allowed to fall short of where the parent's content starts, or a wide
 * marker like `100.` would leave the child outside its parent. It cannot
 * overshoot into a code block either: that needs the parent's content column
 * plus four, and a marker is at least one character wide.
 *
 * Plain lines are left on the editor's indent unit instead. Four spaces on a
 * paragraph is an indented code block, which is not what pressing Tab looks
 * like it should do.
 */
const LIST_INDENT = 4

const leadingSpace = (text: string) => /^[ \t]*/.exec(text)![0].length

/** The column this list item should start at once indented, or null if it is not one. */
function indentTarget(state: EditorState, line: Line): number | null {
  const match = LIST_ITEM.exec(line.text)
  if (!match) return null
  const indent = match[1].length

  // The nearest item above at this same level becomes the parent, and the
  // child lines up with where that item's content starts.
  for (let number = line.number - 1; number >= 1; number--) {
    const above = state.doc.line(number)
    if (!above.text.trim()) continue
    const item = LIST_ITEM.exec(above.text)
    if (!item) break
    const aboveIndent = item[1].length
    if (aboveIndent < indent) break
    if (aboveIndent === indent) return Math.max(aboveIndent + LIST_INDENT, item[0].length)
  }

  // Nothing to nest under -- the first item of its list. Indent anyway
  // rather than swallowing the keypress, which just reads as broken.
  return indent + LIST_INDENT
}

/** The column this list item should fall back to, or null if it is not one. */
function outdentTarget(state: EditorState, line: Line): number | null {
  const match = LIST_ITEM.exec(line.text)
  if (!match) return null
  const indent = match[1].length
  if (indent === 0) return 0

  for (let number = line.number - 1; number >= 1; number--) {
    const above = state.doc.line(number)
    if (!above.text.trim()) continue
    const item = LIST_ITEM.exec(above.text)
    if (!item) break
    const aboveIndent = item[1].length
    if (aboveIndent < indent) return aboveIndent
  }
  return Math.max(0, indent - LIST_INDENT)
}

function reindent(view: EditorView, forward: boolean): boolean {
  const { state } = view
  const changes: { from: number; to: number; insert: string }[] = []
  let handled = false

  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number
    const last = state.doc.lineAt(range.to).number
    for (let number = first; number <= last; number++) {
      const line = state.doc.line(number)
      const target = forward ? indentTarget(state, line) : outdentTarget(state, line)
      if (target === null) continue
      // A list line is ours even when it is already where it should be, or
      // Tab would fall through and insert whitespace on top of it.
      handled = true
      const current = leadingSpace(line.text)
      if (target === current) continue
      changes.push({ from: line.from, to: line.from + current, insert: " ".repeat(target) })
    }
  }

  if (!handled) return false
  if (changes.length) {
    view.dispatch(
      state.update({
        changes,
        userEvent: forward ? "input.indent" : "delete.dedent",
      }),
    )
  }
  return true
}

export const indentListItem = {
  key: "Tab",
  run: (view: EditorView) => reindent(view, true),
  shift: (view: EditorView) => reindent(view, false),
}
