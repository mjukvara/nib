import { tags as highlight } from "@lezer/highlight"
import type { MarkdownConfig } from "@lezer/markdown"

/**
 * `#tags`: a `#` at the start of a line or after whitespace, followed by
 * letters, digits, `_`, `-` or `/`, with at least one that is not a digit.
 *
 * So a heading's `# ` is not one, nor a URL's `#fragment`, `C#` or an issue's
 * `#12`. In the editor the markdown parser decides what is code, so a tag
 * inside code is not parsed as one; the vault, which reads every note
 * without parsing it, skips fenced code blocks, code spans and `[[links]]`
 * the same way (`tags_in` in `src-tauri/vault/src/lib.rs`).
 */
const NAME_CHAR = /^[\p{Alphabetic}\p{N}_/-]$/u
const HASH = 35 /* # */

const named = (name: string) => /[^0-9]/.test(name)

export const tagSyntax: MarkdownConfig = {
  defineNodes: [{ name: "Tag", style: highlight.labelName }],
  parseInline: [
    {
      name: "Tag",
      parse(cx, next, pos) {
        if (next != HASH) return -1
        if (pos > cx.offset && !/\s/.test(String.fromCharCode(cx.char(pos - 1)))) return -1
        // Read as far as the name goes, not to the end of the block: a long
        // paragraph with many a `#` would otherwise be copied once for each.
        let end = pos + 1
        while (end < cx.end) {
          const high = cx.char(end)
          const wide = high >= 0xd800 && high < 0xdc00 && end + 1 < cx.end
          const char = wide ? String.fromCharCode(high, cx.char(end + 1)) : String.fromCharCode(high)
          if (!NAME_CHAR.test(char)) break
          end += char.length
        }
        const name = cx.slice(pos + 1, end)
        if (!name || !named(name)) return -1
        return cx.addElement(cx.elt("Tag", pos, pos + 1 + name.length))
      },
    },
  ],
}

/** Whether `name` is one a tag can have, as the parser above reads it. */
export const isTagName = (name: string) => named(name) && [...name].every((char) => NAME_CHAR.test(char))

/** A tag's name as the `#tag` text the editor holds, without the `#`. */
export const tagName = (text: string) => text.replace(/^#/, "")

/**
 * The notes tagged `tag`, by path. Tags are told apart without regard to
 * case, so `#Work` and `#work` are one tag.
 */
export function taggedWith(tags: Record<string, string[]>, tag: string): string[] {
  const wanted = tag.toLowerCase()
  return Object.entries(tags)
    .filter(([, names]) => names.some((name) => name.toLowerCase() === wanted))
    .map(([note]) => note)
    .sort((a, b) => a.localeCompare(b))
}
