import { ChangeSet, type ChangeSpec, type EditorState, type Line } from "@codemirror/state"
import { EditorView } from "@codemirror/view"

/**
 * Tab indents, and on a list item it nests the item.
 *
 * Nesting a list item is not the same as adding whitespace: a child has to
 * line up with where the content of the item above starts, and an ordered
 * list that gains or loses an item has to be numbered again.
 */

/** 1 indent, 2 whole marker, 3 number, 4 delimiter, 5 space after. */
const LIST_ITEM = /^([ \t]*)([-*+]|(\d+)([.)]))([ \t]+)/
/** The same, with nothing after the marker. */
const EMPTY_ITEM = /^([ \t]*)([-*+]|(\d+)([.)]))([ \t]*)$/

/**
 * How far one level of list nesting moves.
 *
 * Four, the usual convention. It is never allowed to fall short of where the
 * parent's content starts, or a wide marker like `100.` would leave the child
 * outside its parent.
 */
const LIST_INDENT = 4

const leadingSpace = (text: string) => /^[ \t]*/.exec(text)![0].length

/** The column this list item should start at once indented, or null if it is not one. */
function indentTarget(state: EditorState, line: Line): number | null {
  const match = LIST_ITEM.exec(line.text)
  if (!match) return null
  const indent = match[1].length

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
  const match = LIST_ITEM.exec(line.text) ?? EMPTY_ITEM.exec(line.text)
  if (!match) return null
  const indent = match[1].length
  if (indent === 0) return 0

  for (let number = line.number - 1; number >= 1; number--) {
    const above = state.doc.line(number)
    if (!above.text.trim()) continue
    const item = LIST_ITEM.exec(above.text)
    if (!item) break
    if (item[1].length < indent) return item[1].length
  }
  return Math.max(0, indent - LIST_INDENT)
}

// --- numbering ------------------------------------------------------------

/** The run of list lines around `at`, which is as far as renumbering reaches. */
function listBlock(state: EditorState, at: number): { first: number; last: number } {
  const isPart = (line: Line) => LIST_ITEM.test(line.text) || (!!line.text.trim() && leadingSpace(line.text) > 0)
  let first = at
  while (first > 1 && isPart(state.doc.line(first - 1))) first--
  let last = at
  while (last < state.doc.lines && isPart(state.doc.line(last + 1))) last++
  return { first, last }
}

/**
 * Renumber the ordered items in a block.
 *
 * The first item at each level keeps its number, since a list is allowed to
 * start at something other than one and that is the number a renderer uses.
 * Everything after it follows on from there.
 */
function renumber(state: EditorState, at: number): ChangeSpec[] {
  const { first, last } = listBlock(state, at)
  const changes: ChangeSpec[] = []
  const levels: { indent: number; last: number }[] = []

  for (let number = first; number <= last; number++) {
    const line = state.doc.line(number)
    const item = LIST_ITEM.exec(line.text)
    if (!item) continue

    const indent = item[1].length
    while (levels.length && indent < levels[levels.length - 1]!.indent) levels.pop()

    const top = levels[levels.length - 1]
    const ordered = item[3] !== undefined
    const value = ordered ? Number(item[3]) : 0

    if (!top || indent > top.indent) {
      levels.push({ indent, last: value })
      continue // first at this level: its number is the list's start
    }

    top.last += 1
    if (!ordered || value === top.last) continue
    const from = line.from + item[1].length
    changes.push({ from, to: from + item[2]!.length, insert: `${top.last}${item[4]}` })
  }

  return changes
}

/** Apply `changes`, then fix the numbering they disturbed, as one edit. */
function dispatchWithNumbering(view: EditorView, changes: ChangeSpec[], at: number, userEvent: string) {
  const { state } = view
  const structural = ChangeSet.of(changes, state.doc.length)
  const after = state.update({ changes: structural }).state
  const numbering = ChangeSet.of(renumber(after, at), after.doc.length)
  view.dispatch({ changes: structural.compose(numbering), userEvent })
}

// --- commands -------------------------------------------------------------

function reindent(view: EditorView, forward: boolean): boolean {
  const { state } = view
  const changes: ChangeSpec[] = []
  let handled = false
  let touched = 1

  for (const range of state.selection.ranges) {
    // An explicit selection is a block to indent, plain lines included.
    // Without one, only a list item is: indenting a lone paragraph turns it
    // into a code block, which is not what pressing Tab looks like it does.
    const selecting = !range.empty

    const first = state.doc.lineAt(range.from).number
    let last = state.doc.lineAt(range.to).number
    if (selecting && last > first && state.doc.line(last).from === range.to) last--

    for (let number = first; number <= last; number++) {
      const line = state.doc.line(number)
      const item = LIST_ITEM.exec(line.text)
      if (!item && !selecting) continue
      if (!item && !line.text.trim()) continue

      handled = true
      touched = number
      const current = leadingSpace(line.text)

      if (!item) {
        const target = forward ? current + LIST_INDENT : Math.max(0, current - LIST_INDENT)
        if (target !== current) {
          changes.push({ from: line.from, to: line.from + current, insert: " ".repeat(target) })
        }
        continue
      }

      const target = (forward ? indentTarget(state, line) : outdentTarget(state, line))!

      // An ordered item that becomes the first of a new nested list starts
      // that list, so it starts at one rather than carrying its old number in.
      const above = number > 1 ? state.doc.line(number - 1) : null
      const startsNested =
        forward && item[3] !== undefined && (!above || leadingSpace(above.text) < target)
      const marker = startsNested ? `1${item[4]}` : item[2]!

      const insert = " ".repeat(target) + marker + item[5]
      if (insert !== item[0]) {
        changes.push({ from: line.from, to: line.from + item[0].length, insert })
      }
    }
  }

  if (!handled) return false
  if (changes.length) dispatchWithNumbering(view, changes, touched, forward ? "input.indent" : "delete.dedent")
  return true
}

/**
 * Enter on an empty list item leaves that level rather than continuing it.
 *
 * Nested, it steps out one level and picks up that list's numbering. At the
 * top level it drops the marker and leaves an ordinary blank line.
 */
function newlineOutdent(view: EditorView): boolean {
  const { state } = view
  const range = state.selection.main
  if (!range.empty) return false

  const line = state.doc.lineAt(range.head)
  const item = EMPTY_ITEM.exec(line.text)
  if (!item || range.head !== line.to) return false

  if (item[1].length === 0) {
    view.dispatch({
      changes: { from: line.from, to: line.to, insert: "" },
      selection: { anchor: line.from },
      userEvent: "delete",
    })
    return true
  }

  const target = outdentTarget(state, line) ?? 0
  const marker = item[3] !== undefined ? `1${item[4]}` : item[2]!
  const insert = " ".repeat(target) + marker + " "
  dispatchWithNumbering(
    view,
    [{ from: line.from, to: line.to, insert }],
    line.number,
    "delete.dedent",
  )
  // Read the line back: renumbering may have changed the marker's width.
  view.dispatch({ selection: { anchor: view.state.doc.line(line.number).to } })
  return true
}

export const indentListItem = {
  key: "Tab",
  run: (view: EditorView) => reindent(view, true),
  shift: (view: EditorView) => reindent(view, false),
}

export const emptyItemOutdent = { key: "Enter", run: newlineOutdent }
