import { expect, test } from "bun:test"
import { markdownLanguage } from "@codemirror/lang-markdown"
import { ensureSyntaxTree, LanguageDescription, type LanguageSupport } from "@codemirror/language"
import { EditorState } from "@codemirror/state"
import type { SyntaxNode } from "@lezer/common"
import { noteMarkdown } from "../../src/markdown.ts"
import { tagSyntax } from "../../src/tags.ts"
import { wikiLink } from "../../src/wikilink.ts"

function parse(doc: string, language: LanguageSupport) {
  const state = EditorState.create({ doc, extensions: [language] })
  return ensureSyntaxTree(state, doc.length, 5000)!
}

/** The names of the nodes `doc` parses into. */
function nodes(doc: string, language = noteMarkdown()) {
  const names: string[] = []
  parse(doc, language).iterate({ enter: (node) => void names.push(node.name) })
  return names
}

/** The node at the start of `text` in `doc` and the ones around it, nested languages included. */
function around(doc: string, text: string, language: LanguageSupport) {
  const names: string[] = []
  for (let node: SyntaxNode | null = parse(doc, language).resolveInner(doc.indexOf(text), 1); node; node = node.parent)
    names.push(node.name)
  return names
}

test("notes parse as GFM, with the extensions nib adds", () => {
  const language = noteMarkdown({ extensions: [wikiLink, tagSyntax] })
  const names = nodes("- [ ] ~~gone~~ [[Plan]] #idea", language)
  expect(names).toContain("Task")
  expect(names).toContain("Strikethrough")
  expect(names).toContain("WikiLink")
  expect(names).toContain("Tag")
})

test("HTML in a note is left unparsed", () => {
  const doc = 'Some <span class="x">text</span>\n\n<div>\nblock\n</div>\n'
  const language = noteMarkdown()
  // markdown() would parse lang-html's TagName and AttributeName inside these.
  expect(around(doc, "class", language)).toEqual(["HTMLTag", "Paragraph", "Document"])
  expect(around(doc, "div", language)).toEqual(["HTMLBlock", "Document"])
})

test("a fenced block is parsed in the language its info string names", () => {
  const inner = LanguageDescription.of({ name: "Markdown", alias: ["md"], support: noteMarkdown() })
  const language = noteMarkdown({ codeLanguages: [inner] })
  expect(around("```md extra words\n# inside\n```\n", "inside", language)).toContain("ATXHeading1")
  expect(around("```text\n# inside\n```\n", "inside", language)).not.toContain("ATXHeading1")
})

test("lang-markdown's commands take the note for markdown", () => {
  // insertNewlineContinueMarkup and deleteMarkupBackward ask this.
  const state = EditorState.create({ doc: "- item", extensions: [noteMarkdown()] })
  expect(markdownLanguage.isActiveAt(state, 3)).toBe(true)
})
