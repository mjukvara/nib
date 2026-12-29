/**
 * The heading a release has in `CHANGELOG.md`, above the days of the changes
 * it brought.
 *
 *   bun packaging/release-heading.ts <changelog> <changelog at the tag> <tag> <day>
 *
 * adds it to the first file, in place. That is the file on `next`, since a
 * release is a tag on a commit that is already there, and `next` can have
 * gained entries by the time the release is out. Those stay above the heading,
 * so a day can end up on both sides of it. Entries are told apart by their
 * text, as in `release-notes.ts`.
 */
import { readFileSync, writeFileSync } from "node:fs"
import { changelogEntries, KINDS, type Entry } from "../src/changelogEntries.ts"

const NO_ENTRIES = "Nothing that changes how nib is used."

function releaseTitle(tag: string, day: string): string {
  return `${tag} (${day})`
}

/** What GitHub calls the heading in a link to it: lower case, spaces as dashes, other punctuation gone. */
export function releaseAnchor(tag: string, day: string): string {
  return releaseTitle(tag, day).toLowerCase().replace(/[^\w\- ]/g, "").replaceAll(" ", "-")
}

/** An entry with its lines as they are in the file. */
type Block = Entry & { lines: string }

const BULLET = /^- .*(?:\n[ \t]+\S.*)*/gm
const KIND_HEADINGS = KINDS.flatMap(({ heading }) => (heading ? [`### ${heading}`] : []))

/** Throws on text that is in no entry, since the days are written anew from their entries and would lose it. */
function blocks(days: string): Block[] {
  const entries = changelogEntries(days)
  const lines = days.match(BULLET) ?? []
  const other = days
    .replace(BULLET, "")
    .split("\n")
    .find((line) => line.trim() && !/^## /.test(line) && !KIND_HEADINGS.includes(line))
  if (other !== undefined) throw new Error(`text that is in no entry: ${other}`)
  if (lines.length !== entries.length) throw new Error(`${lines.length} bullets for ${entries.length} entries`)
  return entries.map((entry, index) => ({ ...entry, lines: lines[index]! }))
}

/** The days of `entries`, in the order they come, each with its entries by kind. */
function days(entries: Block[]): string[] {
  return [...new Set(entries.map((entry) => entry.day))].flatMap((day) => [
    `## ${day}`,
    ...KINDS.flatMap(({ kind, heading }) => {
      const list = entries.filter((entry) => entry.day === day && entry.kind === kind).map((entry) => entry.lines)
      if (!list.length) return []
      return heading ? [`### ${heading}`, list.join("\n")] : [list.join("\n")]
    }),
  ])
}

/**
 * `changelog` with a heading for the release `tag` of `day`, whose own
 * changelog was `released`. Only what is under no release yet is touched. A
 * changelog that has the heading comes back as it is.
 */
export function withRelease(changelog: string, released: string, tag: string, day: string): string {
  if (changelog.includes(`\n# ${tag} `)) return changelog
  const from = changelog.search(/^#{1,2} (?!Changelog$)/m)
  if (from < 0) throw new Error("the changelog has no days")
  const older = changelog.slice(from).search(/^# /m)
  const to = older < 0 ? changelog.length : from + older
  const known = new Set(changelogEntries(released).map((entry) => entry.text))
  const open = blocks(changelog.slice(from, to))
  const brought = days(open.filter((entry) => known.has(entry.text)))
  const parts = [
    ...days(open.filter((entry) => !known.has(entry.text))),
    `# ${releaseTitle(tag, day)}`,
    ...(brought.length ? brought : [NO_ENTRIES]),
  ]
  const rest = changelog.slice(to)
  return `${changelog.slice(0, from)}${parts.join("\n\n")}\n${rest && `\n${rest}`}`
}

if (import.meta.main) {
  const [file, released, tag, day] = process.argv.slice(2)
  if (!file || !released || !tag || !day) {
    console.error("usage: release-heading.ts <changelog> <changelog at the tag> <tag> <day>")
    process.exit(2)
  }
  writeFileSync(file, withRelease(readFileSync(file, "utf8"), readFileSync(released, "utf8"), tag, day))
}
