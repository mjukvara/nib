import { GFM, parser as markdownParser } from "@lezer/markdown"
import { wikiLink } from "./wikilink"

/**
 * Rewriting the links that point at a note, when the note is renamed.
 *
 * Through the parser rather than by replacing text. A link to `TODO.md` can
 * be written `[[todo]]`, and one written `[[TODO|the roadmap]]` has a target
 * and a label that must not be confused for each other -- a string swap gets
 * the first wrong and mangles the second.
 */

const parser = markdownParser.configure([GFM, wikiLink])

export interface Rewrite {
  text: string
  /** How many links were changed. */
  changed: number
}

/**
 * Replace the target of every wiki link `matches` accepts, with
 * `replacement` or what it makes of the old target.
 *
 * Only the target is touched: `[[old|a label]]` keeps its label.
 */
export function rewriteWikiLinks(
  text: string,
  matches: (target: string) => boolean,
  replacement: string | ((target: string) => string),
): Rewrite {
  const edits: { from: number; to: number; with: string }[] = []

  parser.parse(text).iterate({
    enter(node) {
      if (node.name !== "WikiLink") return
      const marks = node.node.getChildren("WikiLinkMark")
      if (marks.length < 2) return

      // With an alias the target is its own node; without one it is
      // everything between the brackets.
      const targetNode = node.node.getChild("WikiLinkTarget")
      const from = targetNode ? targetNode.from : marks[0]!.to
      const to = targetNode ? targetNode.to : marks[1]!.from

      const target = text.slice(from, to).trim()
      if (!matches(target)) return
      edits.push({ from, to, with: typeof replacement === "string" ? replacement : replacement(target) })
    },
  })

  if (!edits.length) return { text, changed: 0 }

  // Back to front, so earlier offsets stay valid.
  let out = text
  for (const edit of edits.reverse()) {
    out = out.slice(0, edit.from) + edit.with + out.slice(edit.to)
  }
  return { text: out, changed: edits.length }
}
