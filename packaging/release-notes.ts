/**
 * The text of a GitHub Release: what `CHANGELOG.md` gained since the release
 * before it, printed as markdown.
 *
 *   bun packaging/release-notes.ts <old changelog> <new changelog> <link> [<tag> <day>]
 *
 * With a tag and its day, the link goes to the heading `release-heading.ts`
 * gives the release.
 *
 * The two versions of the file are compared, not their days, since a day can
 * be split between releases. An entry that was reworded counts as new.
 */
import { readFileSync } from "node:fs"
import { changelogEntries } from "../src/changelogEntries.ts"
import { releaseAnchor } from "./release-heading.ts"

const SMALL_CHANGES = "Smaller changes and bug fixes."

/** Up to the first full stop that ends a sentence, not one inside a `code` span. */
function firstSentence(text: string): string {
  return /^(?:`[^`]*`|[^`])*?[.!?](?=\s|$)/.exec(text)?.[0] ?? text
}

/**
 * The important entries by their first sentence, as whole ones fill pages
 * and are behind the link, then one line for all the small ones.
 */
export function releaseNotes(before: string, after: string, link: string): string {
  const known = new Set(changelogEntries(before).map((entry) => entry.text))
  const fresh = changelogEntries(after).filter((entry) => !known.has(entry.text))
  const lines = fresh.filter((entry) => !entry.small).map((entry) => firstSentence(entry.text))
  if (fresh.some((entry) => entry.small)) lines.push(SMALL_CHANGES)
  const see = `See [CHANGELOG.md](${link}) for what changed.`
  return lines.length ? `${lines.map((line) => `- ${line}`).join("\n")}\n\n${see}` : see
}

if (import.meta.main) {
  const [before, after, file, tag, day] = process.argv.slice(2)
  if (!before || !after || !file || (tag && !day)) {
    console.error("usage: release-notes.ts <old changelog> <new changelog> <link> [<tag> <day>]")
    process.exit(2)
  }
  const link = tag && day ? `${file}#${releaseAnchor(tag, day)}` : file
  console.log(releaseNotes(readFileSync(before, "utf8"), readFileSync(after, "utf8"), link))
}
