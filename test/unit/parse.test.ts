import { expect, test } from "bun:test"
import { syntaxTreeAvailable } from "@codemirror/language"
import { EditorSelection, EditorState, Transaction, type TransactionSpec } from "@codemirror/state"
import { keymap, type EditorView } from "@codemirror/view"
import { followLink, noteShowing, openNoteHandler, openTagHandler, openUrlHandler } from "../../src/follow.ts"
import { BOLD, CODE, ITALIC, STRIKE, toggleMark } from "../../src/format.ts"
import { noteMarkdown } from "../../src/markdown.ts"
import { tagSyntax } from "../../src/tags.ts"
import { wikiLink } from "../../src/wikilink.ts"
import { holdClock } from "./clock.ts"

holdClock()

/** Parsing a new state stops about 3000 characters in, as in a long note just opened. */
const above = "A line of ordinary text.\n\n".repeat(400)

/** Run `command` far down a long note ending in `end`, with the cursor at its `|`, before that part is parsed. */
function runUnparsed(command: (view: EditorView) => boolean, end: string) {
  const opened: string[] = []
  const open = (what: string) => void opened.push(what)
  let state = EditorState.create({
    doc: above + end.replace("|", ""),
    selection: EditorSelection.cursor(above.length + end.indexOf("|")),
    extensions: [
      noteMarkdown({ extensions: [tagSyntax, wikiLink] }),
      followLink,
      openNoteHandler.of(open),
      noteShowing.of(() => "Kitchen/Sourdough.md"),
      openUrlHandler.of(open),
      openTagHandler.of(open),
    ],
  })
  const { head } = state.selection.main
  expect(syntaxTreeAvailable(state, head)).toBe(false)
  const view = {
    get state() {
      return state
    },
    dispatch(spec: TransactionSpec | Transaction) {
      state = spec instanceof Transaction ? spec.state : state.update(spec).state
    },
  } as unknown as EditorView
  const handled = command(view)
  return { handled, opened, end: state.sliceDoc(above.length), parsed: syntaxTreeAvailable(state, head) }
}

const modEnter = (view: EditorView) =>
  view.state
    .facet(keymap)
    .flat()
    .find((binding) => binding.key === "Mod-Enter")!.run!(view)

test("a mark is taken off where the parser has not reached yet", () => {
  for (const [mark, before, after] of [
    [BOLD, "a **bo|ld** word", "a bold word"],
    [BOLD, "a __bo|ld__ word", "a bold word"],
    [ITALIC, "an *ital|ic* word", "an italic word"],
    [STRIKE, "a ~~go|ne~~ word", "a gone word"],
    [CODE, "a `co|de` word", "a code word"],
    // The marks are on other lines than the cursor.
    [BOLD, "**bold\nov|er\nlines**", "bold\nover\nlines"],
  ] as const)
    expect(runUnparsed(toggleMark(mark), before).end).toBe(after)
})

test("a mark goes on where the parser has not reached yet", () => {
  expect(runUnparsed(toggleMark(BOLD), "```\na **bo|ld** word\n```").end).toBe("```\na **bo****ld** word\n```")
  expect(runUnparsed(toggleMark(BOLD), "**bold** and| plain").end).toBe("**bold** and**** plain")
})

test("a link is followed where the parser has not reached yet", () => {
  for (const [end, opened] of [
    ["see [[No|te]]", "Note.md"],
    // `runUnparsed` takes the first `|` for the cursor.
    ["see [[No|te\\|label]]", "Note.md"],
    ["see [[No|te\\|]]", "Note.md"],
    ["see [this](https://exam|ple.com)", "https://example.com"],
    ["see <https://exam|ple.com>", "https://example.com"],
    ["see https://exam|ple.com", "https://example.com"],
    ["see www.exam|ple.com", "https://www.example.com"],
    ["see #gar|den", "garden"],
  ] as const)
    expect(runUnparsed(modEnter, end)).toMatchObject({ handled: true, opened: [opened] })
})

test("a markdown link to a note counts from the folder of the note it is in", () => {
  for (const [url, opened] of [
    ["Pantry.md", "Kitchen/Pantry.md"],
    ["../Garden/Seed%20list.md", "Garden/Seed list.md"],
    ["/Kitchen/Pantry.md", "Kitchen/Pantry.md"],
    ["<my note.md>", "Kitchen/my note.md"],
    ["Pantry.md#shelf", "Kitchen/Pantry.md"],
  ] as const)
    expect(runUnparsed(modEnter, `see [th|is](${url})`)).toMatchObject({ handled: true, opened: [opened] })
})

test("a link whose text has an address in it opens where it leads", () => {
  for (const end of [
    "[https://exam|ple.com](https://nib.example)",
    "[see https://example.com th|ere](https://nib.example)",
    "[**https://exam|ple.com**](https://nib.example)",
    "[<https://exam|ple.com>](https://nib.example)",
    "[![a cat](https://exam|ple.com/cat.png)](https://nib.example)",
  ])
    expect(runUnparsed(modEnter, end)).toMatchObject({ handled: true, opened: ["https://nib.example"] })
})

test("a markdown link to no note, or to a file outside the vault, opens nothing", () => {
  for (const url of ["#shelf", "dot.png", "file:///etc/notes.md", "//example.com/notes.md"])
    expect(runUnparsed(modEnter, `see [th|is](${url})`)).toMatchObject({ handled: false, opened: [] })
})

test("text with nothing to find does not wait for the parser", () => {
  expect(runUnparsed(toggleMark(BOLD), "**bold**\n\npl|ain")).toMatchObject({ end: "**bold**\n\npl****ain", parsed: false })
  expect(runUnparsed(modEnter, "[[Note]]\n\npl|ain")).toMatchObject({ handled: false, parsed: false })
})
