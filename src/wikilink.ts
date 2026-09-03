import { tags } from "@lezer/highlight"
import type { MarkdownConfig } from "@lezer/markdown"

const OPEN = 91 /* [ */
const CLOSE = 93 /* ] */
const NEWLINE = 10

/**
 * Minimal `[[wiki link]]` inline syntax.
 *
 * Produces a WikiLink node wrapping two WikiLinkMark nodes, so the live-preview
 * pass can hide the brackets with the same rule it uses for every other mark.
 */
export const wikiLink: MarkdownConfig = {
  defineNodes: [
    { name: "WikiLink", style: tags.link },
    { name: "WikiLinkMark", style: tags.processingInstruction },
  ],
  parseInline: [
    {
      name: "WikiLink",
      // Must run before the built-in Link parser, which otherwise claims the `[`.
      before: "Link",
      parse(cx, next, pos) {
        if (next != OPEN || cx.char(pos + 1) != OPEN) return -1
        for (let i = pos + 2; i < cx.end - 1; i++) {
          const ch = cx.char(i)
          if (ch == NEWLINE) return -1
          if (ch == CLOSE && cx.char(i + 1) == CLOSE) {
            if (i == pos + 2) return -1 // empty target
            return cx.addElement(
              cx.elt("WikiLink", pos, i + 2, [
                cx.elt("WikiLinkMark", pos, pos + 2),
                cx.elt("WikiLinkMark", i, i + 2),
              ]),
            )
          }
        }
        return -1
      },
    },
  ],
}
