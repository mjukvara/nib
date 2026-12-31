import type { SyntaxNode } from "@lezer/common"

/** The marks before the target of a `[text](target)` or `![alt](target)`: `[`, `]` and `(`. */
const MARKS_BEFORE_TARGET = 3

/**
 * The address a link or an image leads to, if it is written with one.
 *
 * Its text can be an address too, and the parser calls both `URL`, so the
 * first one in a link is not always where it leads.
 */
export function linkTarget(link: SyntaxNode): SyntaxNode | null {
  const opening = link.getChildren("LinkMark")[MARKS_BEFORE_TARGET - 1]
  return opening ? link.getChildren("URL").find((url) => url.from >= opening.to) ?? null : null
}

/** Whether a `URL` is where a link leads, rather than text to read. */
export function isLinkTarget(url: SyntaxNode): boolean {
  return !!url.parent && linkTarget(url.parent)?.from === url.from
}
