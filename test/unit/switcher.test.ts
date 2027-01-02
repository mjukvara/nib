import { expect, test } from "bun:test"
import { choices, fuzzyScore, rank, withCommands } from "../../src/switcher.ts"

test("a query matches when its letters appear in order, in any case", () => {
  expect(fuzzyScore("tod", "TODO")).not.toBeNull()
  expect(fuzzyScore("ToD", "todo")).not.toBeNull()
  expect(fuzzyScore("mtg", "meeting notes")).not.toBeNull()
  expect(fuzzyScore("dot", "todo")).toBeNull()
  expect(fuzzyScore("todos", "todo")).toBeNull()
  expect(fuzzyScore("x", "")).toBeNull()
})

test("an empty query matches everything, equally", () => {
  expect(fuzzyScore("", "anything")).toBe(0)
  expect(fuzzyScore("", "")).toBe(0)
})

test("letters next to each other score above letters spread out", () => {
  expect(fuzzyScore("abc", "xabcx")!).toBeGreaterThan(fuzzyScore("abc", "xaxbxc")!)
})

test("a match at the start of a word scores above one inside a word", () => {
  for (const boundary of [" ", "/", "_", ".", "-"]) {
    expect(fuzzyScore("n", `x${boundary}n`)!).toBeGreaterThan(fuzzyScore("n", "xxn")!)
  }
  expect(fuzzyScore("plan", "plan")!).toBeGreaterThan(fuzzyScore("plan", "xplan")!)
  // The start of the name is a word start too, so it beats a later one.
  expect(fuzzyScore("p", "plan")!).toBeGreaterThan(fuzzyScore("p", "x plan")!)
})

test("a gap costs more the longer it is, up to a limit", () => {
  expect(fuzzyScore("ab", "axb")!).toBeGreaterThan(fuzzyScore("ab", "axxxxb")!)
  // Past eight letters a gap costs no more, so a far match is not buried.
  expect(fuzzyScore("ab", `a${"x".repeat(8)}b`)).toBe(fuzzyScore("ab", `a${"x".repeat(20)}b`))
})

test("rank leaves out what does not match, and puts the best match first", () => {
  expect(rank("tod", ["notes.md", "TODO.md", "a/t-o-d.md", "dot.md"])).toEqual(["TODO.md", "a/t-o-d.md"])
})

test("the .md is not part of what is matched", () => {
  expect(rank("md", ["notes.md"])).toEqual([])
  expect(rank("notes", ["notes.md"])).toEqual(["notes.md"])
})

test("a tie goes to the shorter name, then to the alphabet", () => {
  expect(rank("todo", ["todos-archive.md", "todo.md"])).toEqual(["todo.md", "todos-archive.md"])
  // Even where the alphabet would put the longer one first.
  expect(rank("a", ["aaa.md", "ab.md"])).toEqual(["ab.md", "aaa.md"])
  expect(rank("", ["b.md", "a.md", "cc.md"])).toEqual(["a.md", "b.md", "cc.md"])
})

test("a recently opened note is lifted, the most recent most", () => {
  const notes = ["a.md", "b.md", "c.md"]
  expect(rank("", notes, ["c.md", "b.md"])).toEqual(["c.md", "b.md", "a.md"])
  // A near match: "plan" is a prefix of both, and the recent one wins.
  expect(rank("plan", ["plans.md", "planning.md"], ["planning.md"])).toEqual(["planning.md", "plans.md"])
})

test("recency settles near matches, but does not outrank a clearly better one", () => {
  expect(rank("meet", ["meeting.md", "my-elegant-text.md"], ["my-elegant-text.md"])).toEqual([
    "meeting.md",
    "my-elegant-text.md",
  ])
})

test("a name typed in full outranks the most recent note", () => {
  expect(rank("plan", ["plans.md", "plan.md"], ["plans.md"])).toEqual(["plan.md", "plans.md"])
  expect(rank("PLAN", ["plans.md", "Plan.md"], ["plans.md"])).toEqual(["Plan.md", "plans.md"])
})

test("folders are offered beside the notes once something is typed, and not before", () => {
  const notes = ["Abc.md", "Projects/plan.md"]
  const folders = ["Projects", "Daily"]
  expect(choices("", notes, folders)).toEqual(rank("", notes))
  expect(choices("proj", notes, folders)).toContain("Projects/")
  expect(choices("dai", notes, folders)).toEqual(["Daily/"])
  expect(choices("dai", notes, folders).every((entry) => entry.endsWith("/"))).toBe(true)
  expect(choices("abc", notes, folders).some((entry) => entry.endsWith("/"))).toBe(false)
})

test("a folder ranks below the notes in it that score the same", () => {
  const notes = ["Projects/nib.md", "Projects/plan.md"]
  expect(choices("proj", notes, ["Projects"])).toEqual(["Projects/nib.md", "Projects/plan.md", "Projects/"])
  expect(choices("projects", notes, ["Projects"])).toEqual(["Projects/nib.md", "Projects/plan.md", "Projects/"])
  // Recency lifts notes further, never the folder.
  expect(choices("dai", ["Daily/2026-11-28.md", "Daily/2026-11-29.md"], ["Daily"], ["Daily/2026-11-29.md"])).toEqual([
    "Daily/2026-11-29.md",
    "Daily/2026-11-28.md",
    "Daily/",
  ])
})

test("a note wins the tie with a folder of the same name", () => {
  // A prefix, so neither gets the exact-match bonus and they really tie.
  expect(choices("tod", ["todo.md"], ["todo"])).toEqual(["todo.md", "todo/"])
  expect(choices("todo", ["todo.md"], ["todo"])).toEqual(["todo.md", "todo/"])
})

test("a command is offered once what is typed names it, below the notes with that in them", () => {
  const INSERT = "Insert image…"
  const offered = (query: string, ...entries: string[]) => withCommands(query, entries, [INSERT])
  expect(offered("", "a.md")).toEqual(["a.md"])
  expect(offered(" ", "a.md")).toEqual(["a.md"])
  for (const query of ["ins", "image", "Insert im", "insert image "]) expect(offered(query)).toEqual([INSERT])
  for (const query of ["nsert", "insert x", "images"]) expect(offered(query)).toEqual([])
  // The last is not the image typed, only its letters in that order.
  expect(offered("image", "Images.md", "Trip/image list.md", "Images/", "Italian marriage.md")).toEqual([
    "Images.md",
    "Trip/image list.md",
    "Images/",
    INSERT,
    "Italian marriage.md",
  ])
})
