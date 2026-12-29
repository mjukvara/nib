/**
 * The entries of `CHANGELOG.md`, for the app's own list of changes and for
 * the text of a release (`packaging/release-notes.ts`). Apart from
 * `changelog.ts`, which bundles the file itself and needs a page.
 */

/**
 * What an entry can be, in the order they are listed, each with the heading
 * its entries have within a day. What is new comes first, under none.
 */
export const KINDS = [
  { kind: "feature", heading: null },
  { kind: "fix", heading: "Fixes" },
  { kind: "small", heading: "Smaller changes" },
] as const

/** `small` is for one that a release does not name on its own. */
export type Kind = (typeof KINDS)[number]["kind"]
export type Entry = { day: string; text: string; kind: Kind }

/**
 * The changelog's bullets, lines rejoined, each with the `## <day>` it sits
 * under and the kind its `###` heading there gives it. The kind is not in the
 * entry's text, which is what tells a new entry from a known one, so changing
 * it later does not make the entry new. One under an unknown heading is small.
 */
export function changelogEntries(markdown: string): Entry[] {
  const entries: Entry[] = []
  let day = ""
  let kind: Kind = "feature"
  let open: Entry | null = null
  for (const line of markdown.split("\n")) {
    const heading = /^## (.+)$/.exec(line)
    if (heading) {
      day = heading[1]!.trim()
      kind = "feature"
      open = null
    } else if (line.startsWith("### ")) {
      kind = KINDS.find(({ heading }) => heading === line.slice(4).trim())?.kind ?? "small"
      open = null
    } else if (line.startsWith("- ") && day) {
      open = { day, text: line.slice(2).trim(), kind }
      entries.push(open)
    } else if (open && /^\s+\S/.test(line)) {
      open.text += ` ${line.trim()}`
    } else {
      open = null
    }
  }
  return entries
}
