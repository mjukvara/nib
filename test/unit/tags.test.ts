import { expect, test } from "bun:test"
import { CompletionContext, type CompletionResult } from "@codemirror/autocomplete"
import { syntaxTreeAvailable } from "@codemirror/language"
import { EditorState } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { noteMarkdown } from "../../src/markdown.ts"
import { completeTag, vaultTags } from "../../src/notes.ts"
import { tagSyntax } from "../../src/tags.ts"

const tags = { "Garden.md": ["garden", "house"], "Plan.md": ["garden"] }
// Parsing a new state stops about 3000 characters in, as in a long note just opened.
const above = "A line of ordinary text.\n\n".repeat(400)

const noteOf = (doc: string) =>
  EditorState.create({
    doc,
    extensions: [noteMarkdown({ extensions: [tagSyntax] }), vaultTags.of(() => ({ tags, note: "Open.md" }))],
  })

/** Ask for the tags to offer with the cursor at the end of `state`'s note. */
const ask = (state: EditorState, view?: EditorView) =>
  completeTag(new CompletionContext(state, state.doc.length, false, view))

const names = (result: CompletionResult | null) => result?.options.map((option) => option.label) ?? null

test("a tag is offered where the parser has not reached yet", async () => {
  const state = noteOf(above + "filed #gar")
  expect(syntaxTreeAvailable(state, state.doc.length)).toBe(false)
  const result = await ask(state)
  expect(names(result)).toEqual(["garden"])
  expect(result!.from).toBe(state.doc.length - "gar".length)
})

test("a tag is offered again once the parser got there, before the state has its tree", async () => {
  const state = noteOf(above + "filed #gar")
  await ask(state)
  expect(syntaxTreeAvailable(state, state.doc.length)).toBe(true)
  expect(names(await ask(state))).toEqual(["garden"])
})

test("the list narrowed while typing is the one asking again would give", async () => {
  const first = (await ask(noteOf("filed #g")))!
  expect(names(first)).toEqual(["garden"])
  // Typed on, deleted, typed in full, matching nothing, and no longer a tag.
  for (const typed of ["ga", "GAR", "garde", "garden", "gx", "g!", "g ", "1", "h", "ho"]) {
    const state = noteOf(`filed #${typed}`)
    const context = new CompletionContext(state, state.doc.length, false)
    const narrowed = first.update!(first, first.from, state.doc.length, context)
    expect([typed, names(narrowed)]).toEqual([typed, names(await ask(state))])
  }
  // The whole tag replaced by a plain word, its `#` gone.
  const plain = noteOf("filed ga")
  expect(first.update!(first, 6, 8, new CompletionContext(plain, 8, false))).toBe(null)
})

test("no tag is offered in code the parser has not reached yet", async () => {
  expect(await ask(noteOf(above + "```\nx #gar"))).toBe(null)
})

test("ordinary text does not wait for the parser", () => {
  for (const end of ["The end", "# Heading", "#"]) expect(ask(noteOf(above + end))).toBe(null)
})

test("no tag is offered once another note is opened while the parser works", async () => {
  const state = noteOf(above + "filed #gar")
  const view = { state } as { state: EditorState }
  // The parser's time is up each time it looks at the clock, so it has to go on later.
  const now = Date.now
  let ahead = 0
  Date.now = () => now() + (ahead += 25)
  try {
    const asked = ask(state, view as EditorView)
    view.state = noteOf("Another note")
    expect(await asked).toBe(null)
  } finally {
    Date.now = now
  }
})
