import { tags } from "@lezer/highlight"
import type { MarkdownConfig } from "@lezer/markdown"

const OPEN = 91 /* [ */
const CLOSE = 93 /* ] */
const PIPE = 124 /* | */
const BACKSLASH = 92
const NEWLINE = 10

/**
 * Where the `]]` is that ends a wiki link whose text starts at `from`, or -1 if
 * none does before the line or `end` does.
 *
 * The first one, unless the text has a `[` still open and another `]` follows:
 * `[[a [b]]]` is a link to `a [b]`, while in `[see [[a]]]` the last `]` is not
 * the link's. The vault reads links the same way (`link_close` in
 * `src-tauri/vault/src/lib.rs`), and the cases in `links.txt` hold both to it.
 */
export function linkClose(charAt: (pos: number) => number, from: number, end: number): number {
  let open = 0
  for (let i = from; i < end - 1; i++) {
    const ch = charAt(i)
    if (ch == NEWLINE) return -1
    if (ch == OPEN) open++
    if (ch != CLOSE) continue
    if (charAt(i + 1) == CLOSE) {
      for (; open > 0 && i + 2 < end && charAt(i + 2) == CLOSE; open--) i++
      return i
    }
    if (open > 0) open--
  }
  return -1
}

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
    { name: "WikiLinkTarget", style: tags.processingInstruction },
  ],
  parseInline: [
    {
      name: "WikiLink",
      // Must run before the built-in Link parser, which otherwise claims the `[`.
      before: "Link",
      parse(cx, next, pos) {
        if (next != OPEN || cx.char(pos + 1) != OPEN) return -1
        const close = linkClose((i) => cx.char(i), pos + 2, cx.end)
        if (close <= pos + 2) return -1 // not closed, or an empty target
        const children = [cx.elt("WikiLinkMark", pos, pos + 2)]

        // `[[target|alias]]` splits into a target that hides and an alias
        // that shows. A pipe with nothing usable on either side is left
        // as ordinary text of the target. In a table the pipe is written
        // `\|`, or it would end the cell, and the backslash goes with it.
        let pipe = -1
        for (let j = pos + 2; j < close; j++) {
          if (cx.char(j) == PIPE) {
            pipe = j
            break
          }
        }
        const targetEnd = cx.char(pipe - 1) == BACKSLASH ? pipe - 1 : pipe
        if (targetEnd > pos + 2 && pipe + 1 < close) {
          children.push(cx.elt("WikiLinkTarget", pos + 2, targetEnd))
          children.push(cx.elt("WikiLinkMark", targetEnd, pipe + 1))
        }

        children.push(cx.elt("WikiLinkMark", close, close + 2))
        return cx.addElement(cx.elt("WikiLink", pos, close + 2, children))
      },
    },
  ],
}
