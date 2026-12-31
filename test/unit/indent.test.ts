import { expect, test } from "bun:test"
import { ensureSyntaxTree, syntaxTree } from "@codemirror/language"
import { EditorSelection, EditorState, Transaction, type TransactionSpec } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { continueListItem, deleteListMark, emptyItemOutdent, indentListItem } from "../../src/indent.ts"
import { noteMarkdown } from "../../src/markdown.ts"
import { holdClock } from "./clock.ts"

holdClock()

/**
 * Run a command on `doc` and give back the document it leaves.
 *
 * In `doc`, `|` is the cursor, or `<` and `>` the two ends of a selection.
 * In the result, `|` is where the cursor ends up, when nothing is selected.
 * The commands only read `state` and `dispatch`, so a stand-in for the view
 * is enough, and no page is needed.
 */
function run(command: (view: EditorView) => boolean, doc: string) {
  // With a `|`, a `>` is the note's own, as before a quote.
  const text = doc.replace(doc.includes("|") ? "|" : /[<>]/g, "")
  const selection = doc.includes("|")
    ? EditorSelection.cursor(doc.indexOf("|"))
    : EditorSelection.range(doc.indexOf("<"), doc.replace("<", "").indexOf(">"))

  let state = EditorState.create({ doc: text, selection, extensions: [noteMarkdown()] })
  let dispatches = 0
  const view = {
    get state() {
      return state
    },
    dispatch(spec: TransactionSpec | Transaction) {
      dispatches++
      state = spec instanceof Transaction ? spec.state : state.update(spec).state
    },
  } as unknown as EditorView

  const handled = command(view)
  const main = state.selection.main
  const result = state.doc.toString()
  return {
    handled,
    dispatches,
    doc: main.empty ? result.slice(0, main.head) + "|" + result.slice(main.head) : result,
  }
}

const tab = (doc: string) => run(indentListItem.run, doc)
const shiftTab = (doc: string) => run(indentListItem.shift, doc)
/** Enter as the editor binds it: leaving a list first, then continuing one. */
const enter = (doc: string) => run((view) => emptyItemOutdent.run(view) || continueListItem.run(view), doc)

test("Tab nests a list item under the one above", () => {
  expect(tab("- a\n- b|").doc).toBe("- a\n    - b|")
  expect(tab("- a\n- |b").doc).toBe("- a\n    - |b")
  expect(tab("* a\n\n* b|").doc).toBe("* a\n\n    * b|")
})

test("a nested item lines up with its parent's text when the marker is wide", () => {
  expect(tab("100. a\n101. b|").doc).toBe("100. a\n     1. b|")
})

test("only items at the same level count as the one to nest under", () => {
  // `100.` is a child of `a`, not a sibling of `c`, so its width does not count.
  expect(tab("- a\n    100. x\n- b\n    - c|").doc).toBe("- a\n    100. x\n- b\n        - c|")
})

test("a paragraph inside an item does not end the list's numbering", () => {
  expect(tab("1. a\n2. b|\n   more\n3. c").doc).toBe("1. a\n    1. b|\n   more\n2. c")
})

test("the first item of a list is indented anyway", () => {
  expect(tab("- a|").doc).toBe("    - a|")
  expect(tab("text\n- a|").doc).toBe("text\n    - a|")
})

test("nesting an ordered item starts a new list and renumbers the rest, in one edit", () => {
  const nested = tab("1. one\n2. two\n3. three|\n4. four")
  expect(nested.doc).toBe("1. one\n2. two\n    1. three|\n3. four")
  expect(nested.dispatches).toBe(1)
})

test("a list keeps the number it starts at", () => {
  expect(tab("5. a\n6. b|\n7. c").doc).toBe("5. a\n    1. b|\n6. c")
})

test("an item joining a nested list takes the next number in it", () => {
  expect(tab("1. a\n    1. b\n2. c|").doc).toBe("1. a\n    1. b\n    2. c|")
})

test("Tab on ordinary text types an indent at the cursor", () => {
  expect(tab("a p|aragraph").doc).toBe("a p    |aragraph")
  expect(tab("|").doc).toBe("    |")
})

test("Tab shifts every line of a selection, but not its blank lines", () => {
  expect(tab("<first\n\nsecond>").doc).toBe("    first\n\n    second")
  // A selection that ends at the start of a line does not take that line.
  expect(tab("<a\n>b").doc).toBe("    a\nb")
})

test("Tab on a selection of list items nests each of them", () => {
  expect(tab("- a\n<- b\n- c>").doc).toBe("- a\n    - b\n    - c")
})

test("Shift-Tab returns a list item to the level above", () => {
  expect(shiftTab("- a\n    - b\n    - c|").doc).toBe("- a\n    - b\n- c|")
  expect(shiftTab("- a\n    - b\n        - c|").doc).toBe("- a\n    - b\n    - c|")
})

test("Shift-Tab goes back to the parent's indent, however wide, and renumbers", () => {
  expect(shiftTab("100. a\n     1. b|").doc).toBe("100. a\n101. b|")
  expect(shiftTab("1. a\n    1. b|\n2. c").doc).toBe("1. a\n2. b|\n3. c")
})

test("Shift-Tab on a nested item with no parent above goes back one level", () => {
  expect(shiftTab("        - a|").doc).toBe("    - a|")
  expect(shiftTab("text\n        - a|").doc).toBe("text\n    - a|")
})

test("Shift-Tab outdents an empty list item", () => {
  expect(shiftTab("- a\n    - |").doc).toBe("- a\n- |")
})

test("Shift-Tab takes away the indent of a plain line", () => {
  expect(shiftTab("    indented|").doc).toBe("indented|")
  expect(shiftTab("      x|").doc).toBe("  x|")
  // From inside the indent, the cursor stays in front of the text.
  expect(shiftTab("  |  x").doc).toBe("|x")
  expect(shiftTab("a\n  |  x").doc).toBe("a\n|x")
})

test("Tab and Shift-Tab in a list indented with tabs go by its levels and keep the tabs", () => {
  expect(tab("- p\n\t- a\n\t- b|").doc).toBe("- p\n\t- a\n\t\t- b|")
  expect(shiftTab("- p\n\t- a\n\t\t- b|").doc).toBe("- p\n\t- a\n\t- b|")
  expect(shiftTab("- p\n\t- a\n\t- b|").doc).toBe("- p\n\t- a\n- b|")
  // With no indent of its own, an item takes after the lines around it, across blank ones too.
  expect(tab("- p\n\t- a\n- b|").doc).toBe("- p\n\t- a\n\t- b|")
  expect(tab("- a\n- b|\n\n- c\n\t- d").doc).toBe("- a\n\t- b|\n\n- c\n\t- d")
  expect(tab("- p\n\t- a\n<- b\n- c>").doc).toBe("- p\n\t- a\n\t- b\n\t- c")
  // The tabs of another list say nothing about this one.
  expect(tab("- p\n\t- a\n\ntext\n\n- b\n- c|").doc).toBe("- p\n\t- a\n\ntext\n\n- b\n    - c|")
  // Nor when one selection takes in both.
  expect(tab("<- p\n\t- a\n- b\n\ntext\n\n- c\n- d>").doc).toBe(
    "\t- p\n\t\t- a\n\t- b\n\n\ttext\n\n    - c\n    - d",
  )
})

test("tabs and spaces that reach the same column are the same level", () => {
  expect(tab("- p\n\t- a\n    - b|").doc).toBe("- p\n\t- a\n        - b|")
  expect(shiftTab("- p\n    - a\n\t\t- b|").doc).toBe("- p\n    - a\n\t- b|")
  expect(tab("1. p\n\t1. a\n    2. b\n2. c|").doc).toBe("1. p\n\t1. a\n    2. b\n    3. c|")
  // A tab after the marker reaches the next stop too.
  expect(tab("100.\ta\n101.\tb|").doc).toBe("100.\ta\n        1.\tb|")
})

test("a numbered list indented with tabs is numbered again by its levels", () => {
  expect(tab("1. a\n\t1. b\n\t2. c|\n\t3. d").doc).toBe("1. a\n\t1. b\n\t\t1. c|\n\t2. d")
  expect(tab("100. a\n\t- x\n101. b|").doc).toBe("100. a\n\t- x\n\t 1. b|")
})

test("a plain line indented with tabs moves a level at a time and keeps them", () => {
  expect(shiftTab("\t\tx|y").doc).toBe("\tx|y")
  expect(shiftTab("\t|\tx").doc).toBe("\t|x")
  expect(tab("<\tx\n\ty>").doc).toBe("\t\tx\n\t\ty")
})

test("a numbered list next to a bullet list keeps its numbers", () => {
  expect(tab("- a\n- b|\n- c\n1. x\n2. y").doc).toBe("- a\n    - b|\n- c\n1. x\n2. y")
  expect(shiftTab("- a\n    - b|\n5. x\n6. y").doc).toBe("- a\n- b|\n5. x\n6. y")
  // Also one level down, and with a bullet that parts two numbered lists.
  expect(tab("- p\n    - a\n    - b|\n    1. x\n    2. y").doc).toBe("- p\n    - a\n        - b|\n    1. x\n    2. y")
  expect(shiftTab("1. a\n    - b|\n2. c\n3. d").doc).toBe("1. a\n- b|\n2. c\n3. d")
  expect(enter("1. a\n    - |\n2. c").doc).toBe("1. a\n- |\n2. c")
})

test("numbers with a dot and numbers with a parenthesis are two lists", () => {
  expect(tab("1. a\n2. b|\n3. c\n1) x\n2) y").doc).toBe("1. a\n    1. b|\n2. c\n1) x\n2) y")
})

test("a numbered item moved next to bullets starts a list at one", () => {
  expect(tab("- a\n    - x\n1. b\n2. c|").doc).toBe("- a\n    - x\n1. b\n    1. c|")
  expect(tab("- a\n    - x\n5. b|").doc).toBe("- a\n    - x\n    1. b|")
  expect(shiftTab("- p\n    1. a\n    2. b|").doc).toBe("- p\n    1. a\n1. b|")
  expect(shiftTab("- p\n<    1. a\n    2. b>").doc).toBe("- p\n1. a\n2. b")
  // Moved out from its first item on, a list keeps the number it starts at.
  expect(shiftTab("- p\n<    5. a\n    6. b>").doc).toBe("- p\n5. a\n6. b")
})

test("every Tab is taken, even with nothing to do", () => {
  const atMargin = shiftTab("x|")
  expect(atMargin.handled).toBe(true)
  expect(atMargin.doc).toBe("x|")
  expect(atMargin.dispatches).toBe(0)
  const topItem = shiftTab("- a|")
  expect(topItem.handled).toBe(true)
  expect(topItem.doc).toBe("- a|")
  for (const blank of ["a\n<\n\n>b", "<\n  \n>"]) {
    for (const press of [tab, shiftTab]) {
      const onlyBlank = press(blank)
      expect(onlyBlank.handled).toBe(true)
      expect(onlyBlank.dispatches).toBe(0)
    }
  }
})

test("Enter continues a list", () => {
  expect(enter("- first item|").doc).toBe("- first item\n- |")
  expect(enter("- a\n    - b|").doc).toBe("- a\n    - b\n    - |")
  expect(enter("1. one|\n2. two").doc).toBe("1. one\n2. |\n3. two")
})

test("Enter on an empty item at the top level ends the list", () => {
  expect(enter("- a\n- |").doc).toBe("- a\n|")
  expect(enter("1. a\n2. |").doc).toBe("1. a\n|")
})

test("Enter on an empty nested item steps out a level and numbers it there", () => {
  expect(enter("1. one\n    1. two\n    2. |\n2. three").doc).toBe("1. one\n    1. two\n2. |\n3. three")
  expect(enter("- a\n    - |").doc).toBe("- a\n- |")
})

test("Enter on an empty item nested with tabs steps out one level", () => {
  expect(enter("- p\n\t- a\n\t\t- |").doc).toBe("- p\n\t- a\n\t- |")
  expect(enter("1. p\n\t1. a\n\t2. |\n2. b").doc).toBe("1. p\n\t1. a\n2. |\n3. b")
})

test("Enter on an empty second checklist item ends the list", () => {
  expect(enter("- [ ] milk\n- [ ] |").doc).toBe("- [ ] milk\n|")
})

test("Enter adds the next item on the next line in a list with blank lines", () => {
  expect(enter("- [ ] milk\n\n- [ ] eggs\n- [ ] bread|").doc).toBe("- [ ] milk\n\n- [ ] eggs\n- [ ] bread\n- [ ] |")
  expect(enter("1. one\n\n2. two|\n3. three").doc).toBe("1. one\n\n2. two\n3. |\n4. three")
})

test("Enter continues a list or a quote the parser has not reached yet", () => {
  // Parsing a new state stops about 3000 characters in, as in a long note just opened.
  const above = "A line of ordinary text.\n\n".repeat(400)
  expect(enter(above + "- [ ] milk|").doc).toBe(above + "- [ ] milk\n- [ ] |")
  expect(enter(above + "- [ ] milk\n- [ ] |").doc).toBe(above + "- [ ] milk\n|")
  expect(enter(above + "1. one|\n2. two\n3. three").doc).toBe(above + "1. one\n2. |\n3. two\n4. three")
  expect(enter(above + "> said|").doc).toBe(above + "> said\n> |")
  // Leaving a checklist nested in a numbered list numbers the rest of that list again.
  expect(enter(above + "1. one\n   - [ ] |\n2. two\n3. three").doc).toBe(above + "1. one\n2. |\n3. two\n4. three")
})

test("Enter in a long list parsed at the cursor does not have the rest of it parsed", () => {
  const bullets = "- one\n- two|\n" + "- an item further down\n".repeat(1000)
  expect(run(continueListItem.run, bullets).dispatches).toBe(1)
  const numbered = "1. one\n2. two|\n" + Array.from({ length: 1000 }, (_, i) => `${i + 3}. further down\n`).join("")
  expect(run(continueListItem.run, numbered).dispatches).toBe(1)
})

test("Enter in ordinary text does not wait for the parser", () => {
  const text = "A line of ordinary text.\n\n".repeat(400) + "The end|"
  const pressed = run(continueListItem.run, text)
  expect(pressed.handled).toBe(false)
  expect(pressed.dispatches).toBe(0)
})

test("Backspace takes a whole list or quote mark the parser has not reached yet", () => {
  const above = "A line of ordinary text.\n\n".repeat(400)
  const backspace = (doc: string) => run(deleteListMark.run, above + doc).doc.slice(above.length)
  expect(backspace("- milk\n- |eggs")).toBe("- milk\n  |eggs")
  expect(backspace("- [ ] milk\n- [ ] |")).toBe("- [ ] milk\n      |")
  expect(backspace("1. one\n2. |two")).toBe("1. one\n   |two")
  expect(backspace("> |said")).toBe("|said")
  expect(backspace("> - |said")).toBe("> |said")
  expect(backspace("- milk\n-    |eggs")).toBe("- milk\n- |eggs")
})

test("Backspace anywhere but after a mark does not wait for the parser", () => {
  const above = "A line of ordinary text.\n\n".repeat(400)
  for (const doc of ["The end|", "- milk|", "- mi|lk", "-|", "**|", "    |", "|- milk", "2026-|"]) {
    const pressed = run(deleteListMark.run, above + doc)
    expect(pressed.handled).toBe(false)
    expect(pressed.dispatches).toBe(0)
  }
})

test("leaving a list is only for an empty item with the cursor at its end", () => {
  expect(run(emptyItemOutdent.run, "- a|").handled).toBe(false)
  expect(run(emptyItemOutdent.run, "-| ").handled).toBe(false)
  expect(run(emptyItemOutdent.run, "<- >").handled).toBe(false)
})

test("Enter and Backspace see a mark that only the list of tags had the note parsed to", () => {
  const above = "A line of ordinary text.\n\n".repeat(400)
  for (const [key, end, after] of [
    [continueListItem, "- #milk", "- #milk\n- "],
    [deleteListMark, "- ", ""],
  ] as const) {
    const text = above + end
    let state = EditorState.create({ doc: text, selection: EditorSelection.cursor(text.length), extensions: [noteMarkdown()] })
    // As `completeTag` does: the parser gets there, and the state keeps its old tree.
    ensureSyntaxTree(state, text.length, 5000)
    expect(syntaxTree(state).length).toBeLessThan(text.length)
    const view = {
      get state() {
        return state
      },
      dispatch(spec: TransactionSpec | Transaction) {
        state = spec instanceof Transaction ? spec.state : state.update(spec).state
      },
    } as unknown as EditorView
    key.run(view)
    expect(state.sliceDoc(above.length)).toBe(after)
  }
})
