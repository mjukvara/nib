import { startCompletion } from "@codemirror/autocomplete"
import { syntaxTree } from "@codemirror/language"
import { EditorSelection, type EditorState, type SelectionRange } from "@codemirror/state"
import type { Command } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"
import { parseFor } from "./parse"

/**
 * Inline marks, put on and taken off again.
 *
 * Wrapping a selection is the easy half. Taking a mark off is done through
 * the parser rather than by looking for the characters: `**bold**` inside
 * `*emphasis*` is two nested nodes over the same text, and only the tree
 * knows which asterisks belong to which. It also means a cursor merely
 * standing in bold text can unbolden it, without selecting the whole of it
 * first.
 */

export interface Mark {
  /** What it is written with, on both sides. */
  marker: string
  /** Any character it can be written with: `__bold__` is bold too. */
  written: RegExp
  /** The node the parser makes of it. */
  node: string
  /** What that node calls the marker children it is made of. */
  markNode: string
}

export const BOLD: Mark = { marker: "**", written: /[*_]/, node: "StrongEmphasis", markNode: "EmphasisMark" }
export const ITALIC: Mark = { marker: "*", written: /[*_]/, node: "Emphasis", markNode: "EmphasisMark" }
export const STRIKE: Mark = {
  marker: "~~",
  written: /~/,
  node: "Strikethrough",
  markNode: "StrikethroughMark",
}
export const CODE: Mark = { marker: "`", written: /`/, node: "InlineCode", markNode: "CodeMark" }

/** The marks a note can be given, by the name a button asks for them under. */
export const MARKS = { bold: BOLD, italic: ITALIC, strike: STRIKE, code: CODE }
export type MarkName = keyof typeof MARKS

/** The node of this mark that covers `range`, if the cursor is inside one. */
function enclosing(state: EditorState, mark: Mark, range: SelectionRange): SyntaxNode | null {
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(range.from, 1)
  while (node) {
    if (node.name === mark.node && node.from <= range.from && node.to >= range.to) return node
    node = node.parent
  }
  return null
}

/**
 * Toggle `mark` over every selection range.
 *
 * A range already inside the mark loses it; anything else gains it. An empty
 * selection puts an empty pair down and leaves the cursor between them,
 * which is how a mark gets typed before the words it is for.
 */
export function toggleMark(mark: Mark): Command {
  return (view) => {
    parseFor(
      view,
      view.state.selection.ranges.map((range) => range.from),
      mark.written,
    )
    const { state } = view

    const spec = state.changeByRange((range) => {
      const node = enclosing(state, mark, range)

      if (node) {
        const marks = node.getChildren(mark.markNode)
        const open = marks[0]
        const close = marks[marks.length - 1]
        // A mark the parser knows but cannot point at both ends of is not
        // one this can take off cleanly.
        if (marks.length >= 2 && open && close) {
          const opened = open.to - open.from
          const closed = close.to - close.from
          // Where a position lands once both markers are gone. Inside one of
          // them there is nowhere to be but where it started.
          const moved = (pos: number) => {
            if (pos <= open.from) return pos
            if (pos <= open.to) return open.from
            if (pos <= close.from) return pos - opened
            if (pos <= close.to) return close.from - opened
            return pos - opened - closed
          }
          return {
            changes: [
              { from: open.from, to: open.to },
              { from: close.from, to: close.to },
            ],
            range: EditorSelection.range(moved(range.from), moved(range.to)),
          }
        }
      }

      const text = state.sliceDoc(range.from, range.to)
      const width = mark.marker.length
      return {
        changes: { from: range.from, to: range.to, insert: `${mark.marker}${text}${mark.marker}` },
        range: range.empty
          ? EditorSelection.cursor(range.from + width)
          : EditorSelection.range(range.from + width, range.to + width),
      }
    })

    if (spec.changes.empty) return false
    view.dispatch(state.update(spec, { scrollIntoView: true, userEvent: "input.format" }))
    return true
  }
}

/** Whether every range of the selection already carries `mark`. */
export function marked(state: EditorState, mark: Mark): boolean {
  return state.selection.ranges.every((range) => enclosing(state, mark, range) !== null)
}

export const toggleBold = toggleMark(BOLD)
export const toggleItalic = toggleMark(ITALIC)

/**
 * Start a `[[link]]` at every selection range, and offer the notes to link to.
 *
 * What is selected on one line becomes the start of the note's name, which
 * the list of notes then narrows to. Without a selection, or across lines,
 * which no link can span, an empty pair goes down at the cursor. The cursor
 * ends inside the brackets either way, before the closing pair, so picking
 * a note from the list finishes the link.
 *
 * The list has to be asked for: completion starts by itself only on typed
 * input, and a button's insertion is not that.
 */
export const startWikiLink: Command = (view) => {
  const { state } = view
  const spec = state.changeByRange((range) => {
    const text = state.sliceDoc(range.from, range.to)
    if (range.empty || text.includes("\n")) {
      return {
        changes: { from: range.head, insert: "[[]]" },
        range: EditorSelection.cursor(range.head + 2),
      }
    }
    return {
      changes: { from: range.from, to: range.to, insert: `[[${text}]]` },
      range: EditorSelection.cursor(range.to + 2),
    }
  })
  view.dispatch(state.update(spec, { scrollIntoView: true, userEvent: "input.link" }))
  startCompletion(view)
  return true
}

/**
 * What reads as an address on its own, with no spaces: a scheme followed by
 * `//`, `mailto:` or `tel:`, or `www.`. Any other `word:rest`, such as
 * `TODO:fix` or `std::vector`, is text.
 */
const ADDRESS = /^(?:[a-z][a-z0-9+.-]*:\/\/\S+|(?:mailto|tel):\S+|www\.\S+)$/i

/**
 * Start a `[text](address)` link at every selection range.
 *
 * What is selected on one line goes where it belongs: an address into the
 * parentheses, with the cursor left in the brackets for its text, and
 * anything else into the brackets, with the cursor left in the parentheses
 * for the address. Without a selection, or across lines, which no link can
 * span, an empty `[]()` goes down with the cursor in the brackets, text
 * first, as it is read.
 */
export const startLink: Command = (view) => {
  const { state } = view
  const spec = state.changeByRange((range) => {
    const text = state.sliceDoc(range.from, range.to)
    if (range.empty || text.includes("\n")) {
      return {
        changes: { from: range.head, insert: "[]()" },
        range: EditorSelection.cursor(range.head + 1),
      }
    }
    const address = text.trim()
    if (ADDRESS.test(address)) {
      // Spaces selected around it stay outside the link.
      const from = range.from + text.indexOf(address)
      return {
        changes: { from, to: from + address.length, insert: `[](${address})` },
        range: EditorSelection.cursor(from + 1),
      }
    }
    return {
      changes: { from: range.from, to: range.to, insert: `[${text}]()` },
      range: EditorSelection.cursor(range.to + 3),
    }
  })
  view.dispatch(state.update(spec, { scrollIntoView: true, userEvent: "input.link" }))
  return true
}

/** Put `text` in place of every selection range, with the cursor after it. */
export function insertText(text: string): Command {
  return (view) => {
    view.dispatch(view.state.replaceSelection(text), { scrollIntoView: true, userEvent: "input" })
    return true
  }
}
