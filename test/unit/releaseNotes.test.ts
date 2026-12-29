import { expect, test } from "bun:test"
import { releaseNotes } from "../../packaging/release-notes.ts"
import { changelogEntries } from "../../src/changelogEntries.ts"

const see = "See [CHANGELOG.md](there) for what changed."
const notes = (before: string, after: string) => releaseNotes(`# Changelog\n\n${before}`, `# Changelog\n\n${after}`, "there")

test("the heading above an entry in its day gives its kind, up to the next day", () => {
  const markdown = "## 2\n\n- Big,\n  over two lines.\n\n### Fixes\n\n- Mended.\n\n### Smaller changes\n\n- Small.\n- Also small.\n\n## 1\n\n- Old.\n"
  expect(changelogEntries(markdown)).toEqual([
    { day: "2", text: "Big, over two lines.", kind: "feature" },
    { day: "2", text: "Mended.", kind: "fix" },
    { day: "2", text: "Small.", kind: "small" },
    { day: "2", text: "Also small.", kind: "small" },
    { day: "1", text: "Old.", kind: "feature" },
  ])
})

test("a release names its important changes and puts the small ones in one line", () => {
  const before = "## 1\n\n- Old.\n"
  const after = `## 2\n\n- One.\n- Two.\n\n### Smaller changes\n\n- Tiny.\n- Tinier.\n\n${before}`
  expect(notes(before, after)).toBe(`- One.\n- Two.\n\nSmaller changes and bug fixes.\n\n${see}`)
})

test("what is new comes before the fixes, whichever day each is from", () => {
  const after = "## 3\n\n### Fixes\n\n- Mended.\n\n### Smaller changes\n\n- Tiny.\n\n## 2\n\n- New.\n\n### Fixes\n\n- Mended too.\n"
  expect(notes("", after)).toBe(
    `- New.\n\n### Fixes\n\n- Mended.\n- Mended too.\n\nSmaller changes and bug fixes.\n\n${see}`,
  )
})

test("a release with nothing new starts with its fixes", () => {
  expect(notes("", "## 1\n\n### Fixes\n\n- Mended.\n")).toBe(`### Fixes\n\n- Mended.\n\n${see}`)
})

test("without small changes there is no line for them, and with only those just that line", () => {
  expect(notes("", "## 1\n\n- One.\n")).toBe(`- One.\n\n${see}`)
  expect(notes("", "## 1\n\n### Smaller changes\n\n- Tiny.\n")).toBe(`Smaller changes and bug fixes.\n\n${see}`)
})

test("a day split between two releases gives each its own entries", () => {
  expect(notes("## 1\n\n- Released.\n", "## 1\n\n- Added.\n- Released.\n")).toBe(`- Added.\n\n${see}`)
})

test("an entry already released is not news when it is rewrapped, moved to another day or given another kind", () => {
  const before = "## 1\n\n- Was there\n  before.\n- And this.\n"
  expect(notes(before, "## 2\n\n- Was there before.\n\n## 1\n\n### Smaller changes\n\n- And this.\n")).toBe(see)
})

test("an entry is cut to its first sentence, whatever the next one starts with", () => {
  const first = (text: string) => notes("", `## 1\n\n- ${text}\n`).split("\n")[0]
  expect(first("Saved first. nib used to\n  lose it.")).toBe("- Saved first.")
  expect(first("Works with 2.54 and `a. b`, too. `Mod-B` did not.")).toBe("- Works with 2.54 and `a. b`, too.")
  expect(first("No full stop")).toBe("- No full stop")
})
