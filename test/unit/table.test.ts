import { expect, test } from "bun:test"
import { ensureSyntaxTree } from "@codemirror/language"
import { EditorState } from "@codemirror/state"
import { noteMarkdown } from "../../src/markdown.ts"
import { parseTable, type Span } from "../../src/widgets.ts"
import { holdClock } from "./clock.ts"

holdClock()

const PARSE_LIMIT_MS = 5000

const textOf = (row: Span[][]) => row.map((cell) => cell.map((span) => span.text).join(""))

/** The table in `doc` as it is drawn: the text of each cell, and the alignments. */
function drawn(doc: string) {
  const state = EditorState.create({ doc, extensions: [noteMarkdown({})] })
  const table = ensureSyntaxTree(state, doc.length, PARSE_LIMIT_MS)?.topNode.getChild("Table")
  const model = table && parseTable(state, table)
  if (!model) throw new Error(`no table in ${JSON.stringify(doc)}`)
  return { header: textOf(model.header), body: model.body.map(textOf), aligns: model.aligns }
}

test("an empty cell keeps its column", () => {
  const { header, body } = drawn(
    [
      "| a | b | c |",
      "|---|---|---|",
      "| 1 |  | 3 |",
      "| 1 || 3 |",
      "|  | 2 | 3 |",
      "| 1 | 2 |  |",
      "|  |  | 3 |",
      "| | | |",
    ].join("\n"),
  )
  expect(header).toEqual(["a", "b", "c"])
  expect(body).toEqual([
    ["1", "", "3"],
    ["1", "", "3"],
    ["", "2", "3"],
    ["1", "2", ""],
    ["", "", "3"],
    ["", "", ""],
  ])
})

test("an empty heading keeps its column", () => {
  expect(drawn("|  | b | c |\n|---|---|---|\n| 1 | 2 | 3 |").header).toEqual(["", "b", "c"])
  expect(drawn("|  |  |\n|---|---|\n| 1 | 2 |").header).toEqual(["", ""])
})

test("the outer separators of a row are optional, and are no columns", () => {
  for (const row of ["| 1 |  | 3 |", "1 |  | 3", "| 1 |  | 3", "1 |  | 3 |"]) {
    expect(drawn(`a | b | c\n---|---|---\n${row}`).body).toEqual([["1", "", "3"]])
  }
})

test("columns are aligned with or without the outer separators", () => {
  for (const row of [
    "| :-- | :-: | --: |",
    ":-- | :-: | --:",
    "| :-- | :-: | --:",
    ":-- | :-: | --: |",
  ]) {
    expect(drawn(`a | b | c\n${row}\n1 | 2 | 3`).aligns).toEqual(["left", "center", "right"])
  }
  expect(drawn("a | b\n--- | --:\n1 | 2").aligns).toEqual([null, "right"])
})
