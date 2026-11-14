import { tags as highlight } from "@lezer/highlight"
import type { MarkdownConfig } from "@lezer/markdown"

/**
 * `#tags`: a `#` at the start of a line or after whitespace, followed by
 * letters, digits, `_`, `-` or `/`, with at least one that is not a digit.
 *
 * So a heading's `# ` is not one, nor a URL's `#fragment`, `C#` or an issue's
 * `#12`. In the editor the markdown parser decides what is code, so a tag
 * inside code is not parsed as one; the vaults, which read every note
 * without parsing it, skip fenced code blocks, code spans and `[[links]]`
 * the same way. The Rust vault's `tags_in` reads them as `tagsIn` does here,
 * and both are checked against the cases in `src-tauri/vault/tags.txt`.
 */
const NAME = /[\p{Alphabetic}\p{N}_/-]+/uy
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

/** A tag's name as the `#tag` text the editor holds, without the `#`. */
export const tagName = (text: string) => text.replace(/^#/, "")

/** The tags in `text`, without the `#`, each once, in the order met. */
export function tagsIn(text: string): string[] {
  const found: string[] = []
  let fence: { mark: string; length: number } | null = null
  for (const line of text.split(/\r?\n/)) {
    const trimmed = line.replace(/^[ >]*/, "")
    const run = (mark: string) => trimmed.length - trimmed.replace(new RegExp(`^\\${mark}+`), "").length
    if (fence) {
      if (run(fence.mark) >= fence.length && !trimmed.slice(run(fence.mark)).trim()) fence = null
      continue
    }
    // A backtick fence's info string has no backtick in it: ```` ```js``` ````
    // is a code span.
    const mark = ["`", "~"].find((mark) => run(mark) >= 3 && !(mark === "`" && trimmed.slice(run(mark)).includes("`")))
    if (mark) {
      fence = { mark, length: run(mark) }
      continue
    }

    let index = 0
    while (index < line.length) {
      if (line[index] === "`") {
        // A code span ends at the next run of as many backticks.
        const ticks = /^`+/.exec(line.slice(index))![0].length
        index += ticks
        for (const closing of line.slice(index).matchAll(/`+/g)) {
          if (closing[0].length !== ticks) continue
          index += closing.index! + ticks
          break
        }
        continue
      }
      if (line.startsWith("[[", index)) {
        // A wiki link takes its text, as in the editor: `[[Note #x]]` is a link.
        const close = line.indexOf("]]", index + 2)
        if (close > index + 2) {
          index = close + 2
          continue
        }
      }
      if (line[index] === "#" && (index === 0 || /\s/.test(line[index - 1]!))) {
        NAME.lastIndex = index + 1
        const name = NAME.exec(line)?.[0] ?? ""
        if (named(name) && !found.includes(name)) found.push(name)
        index += 1 + name.length
        continue
      }
      index++
    }
  }
  return found
}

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
