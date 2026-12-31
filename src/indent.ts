import { deleteMarkupBackward, insertNewlineContinueMarkupCommand } from "@codemirror/lang-markdown"
import { forceParsing, syntaxTree } from "@codemirror/language"
import { ChangeSet, type ChangeSpec, countColumn, type EditorState, type Line, type Transaction } from "@codemirror/state"
import { EditorView } from "@codemirror/view"
import { parsedTo } from "./parse"

/**
 * Tab indents, and on a list item it nests the item.
 *
 * What it indents depends on what is selected. A selection is a block of
 * lines, and every line in it shifts. A bare cursor is not a block: on
 * ordinary text the indent is typed at the cursor, like any other character.
 * A list item is the exception either way, since nesting one is not the same
 * as adding whitespace -- a child has to line up with where the content of
 * the item above starts, and an ordered list that gains or loses an item has
 * to be numbered again.
 *
 * Every Tab is consumed, including the ones that turn out to have nothing to
 * do -- Shift-Tab against the left margin. The alternative is the browser
 * taking the keypress and moving focus out of the note mid-sentence.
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

/** Where markdown puts tab stops, whatever width the editor draws a tab at. */
const TAB_STOP = 4

const leadingSpace = (text: string) => /^[ \t]*/.exec(text)![0]

/** The column `text` ends at when it starts a line. Levels of a list are told apart by column, not by characters. */
const columnAfter = (text: string) => countColumn(text, TAB_STOP)

/** Whitespace that reaches `column`, with as many tabs as fit if `tabs`. */
function indentTo(column: number, tabs: boolean): string {
  const tabCount = tabs ? Math.floor(column / TAB_STOP) : 0
  return "\t".repeat(tabCount) + " ".repeat(column - tabCount * TAB_STOP)
}

/** Whether a line belongs to a list as far as its text tells: an item, or text indented under one. */
const isListLine = (line: Line) => LIST_ITEM.test(line.text) || (!!line.text.trim() && !!leadingSpace(line.text))

/**
 * Whether the list around line `at` is indented with tabs.
 *
 * The nearest indented line says, first upwards and then downwards, across
 * blank lines. A list with nothing indented yet gets spaces.
 */
function listUsesTabs(state: EditorState, at: number): boolean {
  for (const step of [-1, 1]) {
    for (let number = at; number >= 1 && number <= state.doc.lines; number += step) {
      const line = state.doc.line(number)
      if (!line.text.trim()) continue
      const space = leadingSpace(line.text)
      if (space) return space.includes("\t")
      if (number !== at && !isListLine(line)) break
    }
  }
  return false
}

/** The column this list item should start at once indented, or null if it is not one. */
function indentTarget(state: EditorState, line: Line): number | null {
  const match = LIST_ITEM.exec(line.text)
  if (!match) return null
  const indent = columnAfter(match[1])

  for (let number = line.number - 1; number >= 1; number--) {
    const above = state.doc.line(number)
    if (!above.text.trim()) continue
    const item = LIST_ITEM.exec(above.text)
    if (!item) break
    const aboveIndent = columnAfter(item[1])
    if (aboveIndent < indent) break
    if (aboveIndent === indent) return Math.max(aboveIndent + LIST_INDENT, columnAfter(item[0]))
  }

  // Nothing to nest under -- the first item of its list. Indent anyway
  // rather than swallowing the keypress, which just reads as broken.
  return indent + LIST_INDENT
}

/** The column this list item should fall back to, or null if it is not one. */
function outdentTarget(state: EditorState, line: Line): number | null {
  const match = LIST_ITEM.exec(line.text) ?? EMPTY_ITEM.exec(line.text)
  if (!match) return null
  const indent = columnAfter(match[1])
  if (indent === 0) return 0

  for (let number = line.number - 1; number >= 1; number--) {
    const above = state.doc.line(number)
    if (!above.text.trim()) continue
    const item = LIST_ITEM.exec(above.text)
    if (!item) break
    const aboveIndent = columnAfter(item[1])
    if (aboveIndent < indent) return aboveIndent
  }
  return Math.max(0, indent - LIST_INDENT)
}

// --- numbering ------------------------------------------------------------

/** The run of list lines around `at`, which is as far as renumbering reaches. */
function listBlock(state: EditorState, at: number): { first: number; last: number } {
  let first = at
  while (first > 1 && isListLine(state.doc.line(first - 1))) first--
  let last = at
  while (last < state.doc.lines && isListLine(state.doc.line(last + 1))) last++
  return { first, last }
}

/**
 * What sets one list's items apart from another's at the same level, as far as
 * numbering goes: the `.` or `)` after a number, and nothing for a bullet.
 */
const delimiterOf = (item: RegExpExecArray): string | undefined => item[4]

/** Whether `item`, on line `at`, would go on a list above it if it started at `column`. */
function continuesList(state: EditorState, at: number, item: RegExpExecArray, column: number): boolean {
  for (let number = at - 1; number >= 1; number--) {
    const line = state.doc.line(number)
    if (!isListLine(line)) return false
    const above = LIST_ITEM.exec(line.text)
    if (!above) continue
    const indent = columnAfter(above[1])
    if (indent <= column) return indent === column && delimiterOf(above) === delimiterOf(item)
  }
  return false
}

/**
 * Renumber the ordered items in a block.
 *
 * The first item of each list keeps its number, since a list is allowed to
 * start at something other than one and that is the number a renderer uses.
 * Everything after it follows on from there. As in markdown, another kind of
 * marker at the same level starts another list.
 */
function renumber(state: EditorState, at: number): ChangeSpec[] {
  const { first, last } = listBlock(state, at)
  const changes: ChangeSpec[] = []
  const levels: { indent: number; delimiter: string | undefined; last: number }[] = []

  for (let number = first; number <= last; number++) {
    const line = state.doc.line(number)
    const item = LIST_ITEM.exec(line.text)
    if (!item) continue

    const indent = columnAfter(item[1])
    while (levels.length && indent < levels[levels.length - 1]!.indent) levels.pop()

    const top = levels[levels.length - 1]
    const delimiter = delimiterOf(item)
    const ordered = delimiter !== undefined
    const value = ordered ? Number(item[3]) : 0

    if (!top || indent > top.indent || delimiter !== top.delimiter) {
      if (top?.indent === indent) levels.pop()
      levels.push({ indent, delimiter, last: value })
      continue // first of its list: its number is the list's start
    }

    top.last += 1
    if (!ordered || value === top.last) continue
    const from = line.from + item[1].length
    changes.push({ from, to: from + item[2]!.length, insert: `${top.last}${delimiter}` })
  }

  return changes
}

/** Apply `changes`, then fix the numbering they disturbed, as one edit. */
function dispatchWithNumbering(
  view: EditorView,
  changes: ChangeSpec[],
  at: number,
  userEvent: string,
  caret: number | null = null,
) {
  const { state } = view
  const structural = ChangeSet.of(changes, state.doc.length)
  const after = state.update({ changes: structural }).state
  const numbering = ChangeSet.of(renumber(after, at), after.doc.length)
  view.dispatch({
    changes: structural.compose(numbering),
    // `caret` is a position in the document the structural changes left, so
    // it has to come through the renumbering along with everything else.
    selection: caret === null ? undefined : { anchor: numbering.mapPos(caret) },
    userEvent,
  })
}

// --- commands -------------------------------------------------------------

function reindent(view: EditorView, forward: boolean): boolean {
  const { state } = view
  const changes: ChangeSpec[] = []
  let touched = 1
  // Where a single cursor lands afterwards. CodeMirror maps a position at an
  // insertion to before it, which on a blank line leaves the cursor in front
  // of the indent it just asked for.
  let caret: number | null = null
  const lone = state.selection.ranges.length === 1 && state.selection.main.empty

  for (const range of state.selection.ranges) {
    // An explicit selection is a block of lines to shift. Without one there
    // is no block, so on anything but a list item the indent is simply typed
    // where the cursor is.
    const selecting = !range.empty

    const first = state.doc.lineAt(range.from).number
    let last = state.doc.lineAt(range.to).number
    if (selecting && last > first && state.doc.line(last).from === range.to) last--
    // Looked up once for each list in the block, as it takes going through the
    // list. A line with an indent of its own keeps to that.
    let listTabs: boolean | null = null

    for (let number = first; number <= last; number++) {
      const line = state.doc.line(number)
      const item = LIST_ITEM.exec(line.text)
      // A blank line inside a selection is left alone rather than given
      // trailing whitespace. One the cursor is sitting on is being written
      // on, and takes the indent like any other line.
      if (!item && selecting && !line.text.trim()) continue

      touched = number
      const space = leadingSpace(line.text)
      const current = columnAfter(space)

      if (!item) {
        // Nothing selected: an indent typed at the cursor, wherever in the
        // line that is. Shifting the whole line is what a selection asks for.
        if (!selecting && forward) {
          changes.push({ from: range.head, to: range.head, insert: " ".repeat(LIST_INDENT) })
          if (lone) caret = range.head + LIST_INDENT
          continue
        }

        // Backwards there is nothing at the cursor to take away again, so it
        // is the line's own indent that goes.
        const target = forward ? current + LIST_INDENT : Math.max(0, current - LIST_INDENT)
        const tabs = space ? space.includes("\t") : (listTabs ??= listUsesTabs(state, number))
        // Text at the margin ends a list, and the next one may be indented differently.
        if (!space) listTabs = null
        if (target !== current) {
          const insert = indentTo(target, tabs)
          changes.push({ from: line.from, to: line.from + space.length, insert })
          // The cursor keeps its place in the text, so it moves by as much as
          // the indent did -- and never back past the indent it now sits
          // behind, which is where outdenting from inside the whitespace
          // would otherwise put it.
          if (lone) caret = Math.max(line.from + insert.length, range.head + insert.length - space.length)
        }
        continue
      }

      const target = (forward ? indentTarget(state, line) : outdentTarget(state, line))!
      const tabs = space ? space.includes("\t") : (listTabs ??= listUsesTabs(state, number))

      // An ordered item that becomes the first of a list starts it at one
      // rather than carrying its old number in. Moved out, one that was the
      // first of its list already keeps the number that list starts at.
      const startsList =
        item[3] !== undefined &&
        !continuesList(state, number, item, target) &&
        (forward || continuesList(state, number, item, current))
      const marker = startsList ? `1${item[4]}` : item[2]!

      const insert = indentTo(target, tabs) + marker + item[5]
      if (insert !== item[0]) {
        changes.push({ from: line.from, to: line.from + item[0].length, insert })
      }
    }
  }

  // A selection of only blank lines leaves nothing to shift, but the Tab is
  // still taken, so focus stays in the note.
  if (changes.length) {
    dispatchWithNumbering(view, changes, touched, forward ? "input.indent" : "delete.dedent", caret)
  }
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
  const insert = indentTo(target, item[1].includes("\t")) + marker + " "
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

/**
 * Enter in a list continues it on the very next line.
 *
 * markdown()'s own Enter takes a list whose first two items have a blank line
 * between them as a loose one, and puts a blank line before every item it
 * adds to it. It also makes such a list itself: Enter on an empty second item
 * moves that item down a line instead of ending the list, and an empty
 * checklist item is not one `newlineOutdent` knows. So one Enter too many on
 * a new checklist left every later item two rows down. With `nonTightLists`
 * off, an empty item ends the list; the blank line markdown() still puts
 * before a new item in a list that is already loose is taken out again here.
 * A blank line between items is something to type, not something Enter
 * decides.
 */
const continueMarkup = insertNewlineContinueMarkupCommand({ nonTightLists: false })

/** A line that a list or a quote can go on from: one marked as such, or indented as the text inside one. */
const CONTINUES = /^(?:[ \t]+\S|[ \t]*(?:[-*+]|\d+[.)]|>))/

/** Nothing before the cursor but list and quote marks, at least one, and the space around them. */
const AFTER_MARKS = /^[ \t]*(?:(?:>|(?:[-*+]|\d+[.)])(?:[ \t]+\[[ xX]\])?(?=[ \t]))[ \t]*)+$/

/** The longest an Enter or a Backspace waits for the note to be parsed, in milliseconds. */
const PARSE_LIMIT = 200

/** Whether the cursor is in a numbered list, also in a bullet or a quote nested in one. */
function inNumberedList(state: EditorState): boolean {
  const at = syntaxTree(state).resolveInner(state.selection.main.head, -1)
  for (let node: typeof at | null = at; node; node = node.parent) {
    if (node.name === "OrderedList") return true
  }
  return false
}

/**
 * See that the note is parsed as far as an Enter at the cursor needs.
 *
 * markdown()'s command finds the list or the quote in the syntax tree, which
 * CodeMirror builds a little at a time. In a long note just opened, or on a
 * slow machine, it may not reach the cursor yet, and Enter would then break
 * the line as in ordinary text. Ordinary text needs no tree, and does not
 * wait for one.
 *
 * The items after the cursor matter only in a numbered list, where they are
 * numbered again from the tree. They are parsed too, but only along with a
 * cursor not reached yet: CodeMirror stops parsing some way below what is in
 * sight, so in a very long list every Enter would otherwise wait, not only
 * the first.
 */
function parseAroundCursor(view: EditorView) {
  const { state } = view
  const line = state.doc.lineAt(state.selection.main.head)
  if (parsedTo(state, line.to) || !CONTINUES.test(line.text)) return
  const started = performance.now()
  if (!forceParsing(view, line.to, PARSE_LIMIT) || !inNumberedList(view.state)) return
  const left = PARSE_LIMIT - (performance.now() - started)
  const end = state.doc.line(listBlock(state, line.number).last).to
  if (left > 0) forceParsing(view, end, left)
}

function continueList(view: EditorView): boolean {
  parseAroundCursor(view)
  const taken: Transaction[] = []
  if (!continueMarkup({ state: view.state, dispatch: (tr) => taken.push(tr) })) return false
  const tr = taken[0]!

  // A new item in a loose list is inserted as a line break, a line of only
  // indentation or quote marks, another line break and the marker. Nothing
  // else the command inserts spans three lines.
  const blankLines: ChangeSpec[] = []
  tr.changes.iterChanges((_fromA, _toA, fromB, _toB, inserted) => {
    if (inserted.lines !== 3 || inserted.line(1).length) return
    const blank = inserted.line(2)
    if (/^[\s>]*$/.test(blank.text)) {
      blankLines.push({ from: fromB + blank.from, to: fromB + inserted.line(3).from })
    }
  })
  if (!blankLines.length) {
    view.dispatch(tr)
    return true
  }
  const fix = ChangeSet.of(blankLines, tr.newDoc.length)
  view.dispatch({
    changes: tr.changes.compose(fix),
    selection: tr.newSelection.map(fix),
    scrollIntoView: true,
    userEvent: "input",
  })
  return true
}

/**
 * Backspace right after a list or quote mark takes the whole mark.
 *
 * markdown()'s command does that, by the syntax tree, as Enter does. Where
 * the tree does not reach the cursor yet, one character would go instead, so
 * the note is parsed that far first. Anywhere but after a mark, Backspace
 * does not wait.
 */
function deleteMark(view: EditorView): boolean {
  const { state } = view
  const { head, empty } = state.selection.main
  const line = state.doc.lineAt(head)
  if (empty && !parsedTo(state, line.to) && AFTER_MARKS.test(line.text.slice(0, head - line.from))) {
    forceParsing(view, line.to, PARSE_LIMIT)
  }
  return deleteMarkupBackward(view)
}

export const indentListItem = {
  key: "Tab",
  run: (view: EditorView) => reindent(view, true),
  shift: (view: EditorView) => reindent(view, false),
}

export const emptyItemOutdent = { key: "Enter", run: newlineOutdent }

export const continueListItem = { key: "Enter", run: continueList }

export const deleteListMark = { key: "Backspace", run: deleteMark }
