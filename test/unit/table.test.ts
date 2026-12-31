import { expect, test } from "bun:test"
import { ensureSyntaxTree } from "@codemirror/language"
import { EditorState } from "@codemirror/state"
import { noteMarkdown } from "../../src/markdown.ts"
import { parseTable, type Span } from "../../src/widgets.ts"
import { wikiLink } from "../../src/wikilink.ts"
import { holdClock } from "./clock.ts"

holdClock()

const PARSE_LIMIT_MS = 5000

const textOf = (row: Span[][]) => row.map((cell) => cell.map((span) => span.text).join(""))

/** The table in `doc` as it is drawn. */
function rendered(doc: string) {
  const state = EditorState.create({ doc, extensions: [noteMarkdown({ extensions: [wikiLink] })] })
  const table = ensureSyntaxTree(state, doc.length, PARSE_LIMIT_MS)?.topNode.getChild("Table")
  const model = table && parseTable(state, table)
  if (!model) throw new Error(`no table in ${JSON.stringify(doc)}`)
  return model
}

/** The text of each cell of the table in `doc`, and the alignments. */
function drawn(doc: string) {
  const { header, body, aligns } = rendered(doc)
  return { header: textOf(header), body: body.map(textOf), aligns }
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

test("a wiki link with a label is drawn as the label, in one cell", () => {
  expect(drawn("| a | b |\n|---|---|\n| [[Note\\|alias]] | 2 |").body).toEqual([["alias", "2"]])
})

test("an address is shown where it is the text, and not where a link leads", () => {
  /** The runs of text of a cell holding `cell`, and whether each is drawn as a link. */
  const runs = (cell: string) =>
    rendered(`| a |\n|---|\n| ${cell} |`).body[0][0].map(({ text, tags }) => [text, tags.includes("cell-link")])

  expect(runs("https://x.org")).toEqual([["https://x.org", true]])
  expect(runs("see <https://x.org>, or www.y.org")).toEqual([
    ["see ", false],
    ["https://x.org", true],
    [", or ", false],
    ["www.y.org", true],
  ])
  expect(runs("me@x.org")).toEqual([["me@x.org", true]])
  expect(runs("[the site](https://x.org) https://y.org")).toEqual([
    ["the site", true],
    [" ", false],
    ["https://y.org", true],
  ])
  expect(runs("[https://x.org](https://y.org)")).toEqual([["https://x.org", true]])
  expect(runs("[https://x.org]")).toEqual([["https://x.org", true]])
  expect(runs("![a cat](https://x.org/cat.png)")).toEqual([["a cat", false]])
})
