import { expect, test } from "bun:test"
import { backlinksFor, linkTo, resolveTarget } from "../../src/notes.ts"

const notes = ["TODO.md", "Plan.md", "work/Ideas.md", "work/Plan.md", "Journal.md"]

test("the notes that link to a note are listed, in order of their paths", () => {
  const links = { "Plan.md": ["TODO"], "Journal.md": ["TODO", "Plan"], "work/Ideas.md": ["TODO"] }
  expect(backlinksFor(links, notes, "TODO.md")).toEqual(["Journal.md", "Plan.md", "work/Ideas.md"])
})

test("a note that links more than once is listed once", () => {
  expect(backlinksFor({ "Plan.md": ["TODO", "todo", "TODO"] }, notes, "TODO.md")).toEqual(["Plan.md"])
})

test("a link counts whatever its case, and with or without `.md`", () => {
  const links = { "Plan.md": ["todo"], "Journal.md": ["TODO.md"], "work/Ideas.md": ["Todo.md"] }
  expect(backlinksFor(links, notes, "TODO.md")).toEqual(["Journal.md", "Plan.md", "work/Ideas.md"])
})

test("a link by name finds a note inside a folder", () => {
  expect(backlinksFor({ "TODO.md": ["Ideas"] }, notes, "work/Ideas.md")).toEqual(["TODO.md"])
})

test("a link by path finds that note, not another of the same name", () => {
  const links = { "TODO.md": ["work/Plan"], "Journal.md": ["Plan"] }
  expect(backlinksFor(links, notes, "work/Plan.md")).toEqual(["TODO.md"])
  expect(backlinksFor(links, notes, "Plan.md")).toEqual(["Journal.md"])
})

test("a note's links to itself are not backlinks", () => {
  expect(backlinksFor({ "TODO.md": ["TODO"], "Plan.md": ["TODO"] }, notes, "TODO.md")).toEqual(["Plan.md"])
})

test("links to other notes, or to none, are not backlinks", () => {
  const links = { "Plan.md": ["Journal", "Missing", ""], "Journal.md": [] }
  expect(backlinksFor(links, notes, "TODO.md")).toEqual([])
})

test("a link to a name two notes share finds the first of them in the index", () => {
  const twins = ["a/Twin.md", "b/twin.md"]
  expect(resolveTarget(twins, "Twin")).toBe("a/Twin.md")
  expect(resolveTarget([...twins].reverse(), "Twin")).toBe("b/twin.md")
  // The same for two paths that differ only in case, as Linux allows.
  expect(resolveTarget(["Plan.md", "plan.md"], "plan")).toBe("Plan.md")
  expect(resolveTarget(["plan.md", "Plan.md"], "Plan")).toBe("plan.md")
  // So the other one has no backlinks from it.
  expect(backlinksFor({ "TODO.md": ["Twin"] }, twins, "b/twin.md")).toEqual([])
})

test("a path at the top wins over a name inside a folder, wherever it is in the index", () => {
  const plans = ["work/Plan.md", "Plan.md"]
  expect(resolveTarget(plans, "Plan")).toBe("Plan.md")
  expect(resolveTarget([...plans].reverse(), "Plan")).toBe("Plan.md")
})

test("a link is written as the note's name, or its path where another note has that name", () => {
  expect(linkTo(notes, "work/Ideas.md")).toBe("Ideas")
  // Retitled to the name of a note at the top, and moved while another keeps the name.
  for (const [vault, note] of [
    [["Home.md", "Projects/Home.md"], "Projects/Home.md"],
    [["A/Notes.md", "C/Notes.md"], "C/Notes.md"],
    [["A/notes.md", "C/Notes.md"], "C/Notes.md"],
    [["A/Notes.md", "C/Notes.md"], "A/Notes.md"],
  ] as const) {
    const link = linkTo([...vault], note)
    expect(link).toBe(note.replace(".md", ""))
    expect(resolveTarget([...vault], link)).toBe(note)
  }
  // At the top, the name is the path.
  expect(linkTo(notes, "Plan.md")).toBe("Plan")
})

test("a link resolves against the index it is given, not one seen before", () => {
  expect(resolveTarget(["TODO.md"], "Later")).toBeNull()
  // The vault replaces its index when a note appears, rather than changing it.
  expect(resolveTarget(["TODO.md", "Later.md"], "Later")).toBe("Later.md")
})

// The backlinks resolve every link in the vault each time the tree is drawn,
// and a save draws it. On a made-up vault of 2000 notes and 20000 links that
// took ten seconds when each link searched the list of notes; it should take
// a few milliseconds, and still find a note by its name from inside a folder
// and whatever its case.
test("backlinks on a vault of 2000 notes are found without a pause", () => {
  const vault = Array.from({ length: 2000 }, (_, i) => `${i % 3 ? `folder ${i % 20}/` : ""}Note ${i}.md`)
  const links: Record<string, string[]> = {}
  vault.forEach((note, i) => {
    links[note] = Array.from({ length: 10 }, (_, k) => `Note ${(i * 7 + k * 13) % 2050}`)
  })
  links["folder 1/Note 1.md"].push("note 5")
  const started = performance.now()
  const found = backlinksFor(links, vault, "folder 5/Note 5.md")
  const ms = performance.now() - started
  expect(found).toContain("folder 1/Note 1.md")
  expect(found.length).toBeGreaterThan(1)
  expect(ms).toBeLessThan(250)
})
