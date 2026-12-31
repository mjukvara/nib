import { expect, test } from "bun:test"
import { ensureSyntaxTree } from "@codemirror/language"
import { EditorSelection, EditorState } from "@codemirror/state"
import type { DecorationSet } from "@codemirror/view"
import { CheckboxWidget } from "../../src/checkbox.ts"
import { imageSource } from "../../src/image.ts"
import { buildPreview } from "../../src/livePreview.ts"
import { noteMarkdown } from "../../src/markdown.ts"
import { noteIndexField, setNoteIndex } from "../../src/notes.ts"
import { tagSyntax } from "../../src/tags.ts"
import { ImageWidget } from "../../src/widgets.ts"
import { wikiLink } from "../../src/wikilink.ts"
import { holdClock } from "./clock.ts"

holdClock()

/**
 * The state for `doc`, parsed in full, as the editor sets it up.
 *
 * In `doc`, `@` is the cursor; without one it sits past the end, on a line
 * of its own, so nothing in the note is touched.
 */
function note(doc: string, notes: string[] = []) {
  const cursor = doc.indexOf("@")
  const text = cursor < 0 ? doc + "\n\n" : doc.replace("@", "")
  let state = EditorState.create({
    doc: text,
    selection: EditorSelection.cursor(cursor < 0 ? text.length : cursor),
    extensions: [
      noteMarkdown({ extensions: [wikiLink, tagSyntax] }),
      noteIndexField,
      imageSource.of((url) => `/files/${url}`),
    ],
  })
  if (notes.length) state = state.update({ effects: setNoteIndex.of(notes) }).state
  ensureSyntaxTree(state, state.doc.length, 5000)
  return state
}

interface Shown {
  text: string
  kind: "mark" | "line" | "hide" | "widget"
  class?: string
  lang?: string
  widget?: unknown
}

/**
 * What `set` does to `state`, with the text each decoration covers, in the
 * order of the note: a set keeps nested ranges in layers of their own, so
 * its own order is not that. A line decoration covers its whole line.
 */
function shown(state: EditorState, set: DecorationSet): Shown[] {
  const out: { from: number; to: number; shown: Shown }[] = []
  set.between(0, state.doc.length, (from, to, deco) => {
    const spec = deco.spec
    const line = from === to && !spec.widget
    const text = line ? state.doc.lineAt(from).text : state.doc.sliceString(from, to)
    const shown: Shown = spec.widget
      ? { text, kind: "widget", widget: spec.widget }
      : "isReplace" in deco
        ? { text, kind: "hide" }
        : from === to
          ? { text, kind: "line", class: spec.class, lang: spec.attributes?.["data-lang"] }
          : { text, kind: "mark", class: spec.class }
    out.push({ from, to, shown })
  })
  return out.sort((a, b) => a.from - b.from || b.to - a.to).map((d) => d.shown)
}

function preview(doc: string, notes?: string[]) {
  const state = note(doc, notes)
  const { all, atomic } = buildPreview(state)
  return { state, all: shown(state, all), atomic: shown(state, atomic) }
}

const hidden = (list: Shown[]) => list.filter((d) => d.kind === "hide").map((d) => d.text)
const classed = (list: Shown[], kind: "mark" | "line") =>
  list.filter((d) => d.kind === kind).map((d) => [d.text, d.class])

test("emphasis is styled, and its marks hidden until the cursor touches it", () => {
  const away = preview("Some **bold** and *it* and ~~gone~~ and `code`.")
  expect(classed(away.all, "mark")).toEqual([
    ["**bold**", "cm-md-strong"],
    ["*it*", "cm-md-em"],
    ["~~gone~~", "cm-md-strike"],
    ["`code`", "cm-md-code"],
  ])
  expect(hidden(away.atomic)).toEqual(["**", "**", "*", "*", "~~", "~~", "`", "`"])

  // Adjacent counts as touching: the cursor just after the closing marks.
  const near = preview("Some **bold**@ and *it*.")
  expect(hidden(near.atomic)).toEqual(["*", "*"])
  expect(classed(near.all, "mark")).toContainEqual(["**bold**", "cm-md-strong"])
})

test("every replaced range is drawn too, not only made atomic", () => {
  const { all, atomic } = preview("A **b** [[c]] [d](e) and - [ ] f\n\n# g\n\n> h")
  for (const range of atomic) expect(all).toContainEqual(range)
  expect(all.filter((d) => d.kind === "hide" || d.kind === "widget")).toEqual(atomic)
})

test("a heading's mark and its space hide until the cursor is on the line", () => {
  const away = preview("## Title\n\ntext")
  expect(classed(away.all, "line")).toEqual([["## Title", "cm-md-h2"]])
  expect(hidden(away.atomic)).toEqual(["## "])

  // The end of the line reveals it, though the mark is at the start.
  expect(hidden(preview("## Title@\n\ntext").atomic)).toEqual([])
})

test("a setext heading styles both of its lines", () => {
  const { all } = preview("Title\n=====\n\ntext")
  expect(classed(all, "line")).toEqual([
    ["Title", "cm-md-h1"],
    ["=====", "cm-md-h1"],
  ])
})

test("a quote styles every line and hides each line's mark on its own", () => {
  const away = preview("> one\n> two")
  expect(classed(away.all, "line")).toEqual([
    ["> one", "cm-md-quote"],
    ["> two", "cm-md-quote"],
  ])
  expect(hidden(away.atomic)).toEqual(["> ", "> "])

  expect(hidden(preview("> one\n> t@wo").atomic)).toEqual(["> "])
})

test("a link shows its text, and an autolink its URL", () => {
  const link = preview('See [the site](https://x.org "Title") here.')
  expect(classed(link.all, "mark")).toEqual([['[the site](https://x.org "Title")', "cm-md-link"]])
  expect(hidden(link.atomic)).toEqual(["[", "]", "(", "https://x.org", '"Title"', ")"])

  // Inside the link's text, everything comes back.
  expect(hidden(preview("See [the s@ite](https://x.org) here.").atomic)).toEqual([])

  const bare = preview("See <https://x.org> and https://y.org here.")
  expect(classed(bare.all, "mark")).toEqual([
    ["<https://x.org>", "cm-md-link"],
    ["https://x.org", "cm-md-link"],
    ["https://y.org", "cm-md-link"],
  ])
  // An autolink's angle brackets hide; its URL is the text.
  expect(hidden(bare.atomic)).toEqual(["<", ">"])
})

test("a link whose text is an address shows that address", () => {
  const link = preview("See [https://x.org](https://y.org) here.")
  expect(hidden(link.atomic)).toEqual(["[", "]", "(", "https://y.org", ")"])

  const [image] = preview("Look: ![https://x.org](cat.png) there.").atomic
  expect((image.widget as ImageWidget).url).toBe("/files/cat.png")
  expect((image.widget as ImageWidget).alt).toBe("https://x.org")
})

test("a wiki link is marked missing until the note index has its note", () => {
  const doc = "Go to [[Plan]] and [[Other|there]]."
  expect(classed(preview(doc).all, "mark")).toEqual([
    ["[[Plan]]", "cm-md-wikilink cm-md-wikilink-missing"],
    ["[[Other|there]]", "cm-md-wikilink cm-md-wikilink-missing"],
  ])

  const known = preview(doc, ["Plan.md", "notes/Other.md"])
  expect(classed(known.all, "mark")).toEqual([
    ["[[Plan]]", "cm-md-wikilink"],
    ["[[Other|there]]", "cm-md-wikilink"],
  ])
  // The brackets, and an alias's target and pipe, hide; the shown text stays.
  expect(hidden(known.atomic)).toEqual(["[[", "]]", "[[", "Other", "|", "]]"])

  // As a table has to have the pipe.
  const escaped = preview("Go to [[Other\\|there]].", ["notes/Other.md"])
  expect(classed(escaped.all, "mark")).toEqual([["[[Other\\|there]]", "cm-md-wikilink"]])
  expect(hidden(escaped.atomic)).toEqual(["[[", "Other", "\\|", "]]"])
})

test("tags and list marks are styled and never hidden", () => {
  const { all, atomic } = preview("- one #idea\n- two")
  expect(classed(all, "mark")).toEqual([
    ["-", "cm-md-listmark"],
    ["#idea", "cm-md-tag"],
    ["-", "cm-md-listmark"],
  ])
  expect(atomic).toEqual([])
})

test("a task's box is a checkbox until the cursor reaches the box itself", () => {
  const away = preview("- [ ] open\n- [x] done\n  still done\n  - [ ] child")
  const boxes = away.atomic.filter((d) => d.kind === "widget")
  expect(boxes.map((d) => [d.text, (d.widget as CheckboxWidget).checked])).toEqual([
    ["[ ]", false],
    ["[x]", true],
    ["[ ]", false],
  ])
  // A done task greys out its continuation lines, but not a nested task.
  expect(classed(away.all, "line")).toEqual([
    ["- [x] done", "cm-md-task-done"],
    ["  still done", "cm-md-task-done"],
  ])

  // In the item's text the box stays drawn; on the box it is the raw `[ ]`.
  expect(preview("- [ ] op@en").atomic.map((d) => d.kind)).toEqual(["widget"])
  expect(preview("- [@x] done").atomic).toEqual([])
})

test("a code block styles its lines and labels its first line of code", () => {
  const doc = "```js\nlet a = 1\nlet b = **2**\n```"
  const away = preview(doc)
  expect(away.all.filter((d) => d.kind === "line")).toEqual([
    { text: "```js", kind: "line", class: "cm-md-codeblock", lang: undefined },
    { text: "let a = 1", kind: "line", class: "cm-md-codeblock", lang: "js" },
    { text: "let b = **2**", kind: "line", class: "cm-md-codeblock", lang: undefined },
    { text: "```", kind: "line", class: "cm-md-codeblock", lang: undefined },
  ])
  // Neither the fences nor anything inside that looks like markdown hide.
  expect(away.atomic).toEqual([])

  // While it is being edited the fence shows the language, so no label.
  const editing = preview("```js\nlet a@ = 1\n```")
  expect(editing.all.filter((d) => d.lang)).toEqual([])

  const indented = preview("text\n\n    code\n    more")
  expect(classed(indented.all, "line")).toEqual([
    ["    code", "cm-md-codeblock"],
    ["    more", "cm-md-codeblock"],
  ])
})

test("an image is a widget from the image source until the cursor touches it", () => {
  const away = preview("Look: ![a cat](cat.png) there.")
  expect(away.atomic).toHaveLength(1)
  const [image] = away.atomic
  expect(image.text).toBe("![a cat](cat.png)")
  expect(image.widget).toBeInstanceOf(ImageWidget)
  expect((image.widget as ImageWidget).url).toBe("/files/cat.png")
  expect((image.widget as ImageWidget).alt).toBe("a cat")

  const near = preview("Look: ![a cat](cat.png)@ there.")
  expect(near.atomic).toEqual([])
  expect(near.all).toEqual([])
})

test("a rendered table is left to the block preview, and an edited one is not", () => {
  const doc = "| a | **b** |\n|---|---|\n| 1 | 2 |"
  expect(preview(doc).all).toEqual([])
  expect(classed(preview("| a | **b@** |\n|---|---|\n| 1 | 2 |").all, "mark")).toEqual([
    ["**b**", "cm-md-strong"],
  ])
})

test("only the ranges asked for are decorated", () => {
  const state = note("**one**\n\n**two**\n\n**three**")
  const two = state.doc.line(3)
  const { all } = buildPreview(state, [{ from: two.from, to: two.to }])
  expect(classed(shown(state, all), "mark")).toEqual([["**two**", "cm-md-strong"]])
})
