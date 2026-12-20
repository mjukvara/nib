/**
 * The entries of `CHANGELOG.md`, for the app's own list of changes and for
 * the text of a release (`packaging/release-notes.ts`). Apart from
 * `changelog.ts`, which bundles the file itself and needs a page.
 */

/** `small` is for one that a release does not name on its own. */
export type Entry = { day: string; text: string; small: boolean }

/**
 * The changelog's bullets, lines rejoined, each with the `## <day>` it sits
 * under. Those under a `###` heading in the day are the small ones. The mark
 * is not in the entry's text, which is what tells a new entry from a known
 * one, so marking one later does not make it new.
 */
export function changelogEntries(markdown: string): Entry[] {
  const entries: Entry[] = []
  let day = ""
  let small = false
  let open: Entry | null = null
  for (const line of markdown.split("\n")) {
    const heading = /^## (.+)$/.exec(line)
    if (heading) {
      day = heading[1]!.trim()
      small = false
      open = null
    } else if (line.startsWith("### ")) {
      small = true
      open = null
    } else if (line.startsWith("- ") && day) {
      open = { day, text: line.slice(2).trim(), small }
      entries.push(open)
    } else if (open && /^\s+\S/.test(line)) {
      open.text += ` ${line.trim()}`
    } else {
      open = null
    }
  }
  return entries
}
