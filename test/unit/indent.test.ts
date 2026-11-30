import { expect, test } from "bun:test"
import { markdown, markdownLanguage } from "@codemirror/lang-markdown"
import { EditorSelection, EditorState, Transaction, type TransactionSpec } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { continueListItem, emptyItemOutdent, indentListItem } from "../../src/indent.ts"

/**
 * Run a command on `doc` and give back the document it leaves.
 *
 * In `doc`, `|` is the cursor, or `<` and `>` the two ends of a selection.
 * In the result, `|` is where the cursor ends up, when nothing is selected.
 * The commands only read `state` and `dispatch`, so a stand-in for the view
 * is enough, and no page is needed.
 */
function run(command: (view: EditorView) => boolean, doc: string) {
  const text = doc.replace(/[<>|]/g, "")
  const selection = doc.includes("|")
    ? EditorSelection.cursor(doc.indexOf("|"))
    : EditorSelection.range(doc.indexOf("<"), doc.replace("<", "").indexOf(">"))

  let state = EditorState.create({ doc: text, selection, extensions: [markdown({ base: markdownLanguage })] })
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

test("Enter on an empty second checklist item ends the list", () => {
  expect(enter("- [ ] milk\n- [ ] |").doc).toBe("- [ ] milk\n|")
})

test("Enter adds the next item on the next line in a list with blank lines", () => {
  expect(enter("- [ ] milk\n\n- [ ] eggs\n- [ ] bread|").doc).toBe("- [ ] milk\n\n- [ ] eggs\n- [ ] bread\n- [ ] |")
  expect(enter("1. one\n\n2. two|\n3. three").doc).toBe("1. one\n\n2. two\n3. |\n4. three")
})

test("leaving a list is only for an empty item with the cursor at its end", () => {
  expect(run(emptyItemOutdent.run, "- a|").handled).toBe(false)
  expect(run(emptyItemOutdent.run, "-| ").handled).toBe(false)
  expect(run(emptyItemOutdent.run, "<- >").handled).toBe(false)
})
