import { expect, test } from "bun:test"
import { fuzzyScore, rank } from "../../src/switcher.ts"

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
