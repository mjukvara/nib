import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { rewriteWikiLinks } from "../../src/rewrite.ts"

const is = (name: string) => (target: string) => target === name

test("the target of each matching link is replaced, and the others are left", () => {
  expect(rewriteWikiLinks("See [[old]] and [[other]], then [[old]].", is("old"), "new")).toEqual({
    text: "See [[new]] and [[other]], then [[new]].",
    changed: 2,
    edits: [
      { from: 6, to: 9, insert: "new" },
      { from: 34, to: 37, insert: "new" },
    ],
  })
})

test("a label is kept, and only the target changes", () => {
  expect(rewriteWikiLinks("[[old|the old one]]", is("old"), "new")).toEqual({
    text: "[[new|the old one]]",
    changed: 1,
    edits: [{ from: 2, to: 5, insert: "new" }],
  })
  // A label that reads like the target is not a target.
  expect(rewriteWikiLinks("[[other|old]]", is("old"), "new").changed).toBe(0)
})

test("a link in a table keeps the backslash before its label", () => {
  const table = (link: string) => `| a | b |\n|---|---|\n| ${link} | x |`
  const renamed = rewriteWikiLinks(table("[[old\\|the old one]]"), is("old"), "new")
  expect(renamed).toMatchObject({ text: table("[[new\\|the old one]]"), changed: 1 })
})

test("spaces inside the brackets do not stop a match", () => {
  expect(rewriteWikiLinks("[[ old ]]", is("old"), "new").text).toBe("[[new]]")
})

test("the match decides, so a link written another way can be caught", () => {
  const todo = (target: string) => target.toLowerCase() === "todo"
  expect(rewriteWikiLinks("[[todo]] [[TODO|the roadmap]]", todo, "Plan").text).toBe(
    "[[Plan]] [[Plan|the roadmap]]",
  )
})

test("a function makes the replacement from the old target", () => {
  const moved = rewriteWikiLinks(
    "[[a/x]] [[a/y|why]] [[b/z]]",
    (t) => t.startsWith("a/"),
    (t) => "c/" + t.slice(2),
  )
  expect(moved).toMatchObject({ text: "[[c/x]] [[c/y|why]] [[b/z]]", changed: 2 })
})

test("text that is not a link is left alone", () => {
  for (const text of ["old", "[old](old.md)", "`[[old]]`", "```\n[[old]]\n```", "[[old"]) {
    expect(rewriteWikiLinks(text, is("old"), "new")).toEqual({ text, changed: 0, edits: [] })
  }
})

test("a replacement of another length keeps later links in place", () => {
  expect(rewriteWikiLinks("[[old]] - [[old|o]]\n\n- [[old]]", is("old"), "a much longer name").text).toBe(
    "[[a much longer name]] - [[a much longer name|o]]\n\n- [[a much longer name]]",
  )
})

test("links are read as the cases shared with the vault say", () => {
  const cases = readFileSync(new URL("../../src-tauri/vault/links.txt", import.meta.url), "utf8")
  for (const line of cases.split("\n").filter((line) => line && !line.startsWith("//"))) {
    const [text, expected] = line.split(" =>") as [string, string]
    const targets: string[] = []
    rewriteWikiLinks(text, (target) => targets.push(target) < 0, "")
    expect([text, targets]).toEqual([text, expected.split(";").map((target) => target.trim()).filter(Boolean)])
  }
})

test("a link follows its note to a name with brackets and back", () => {
  const there = rewriteWikiLinks("[see [[old]]] and [[old|why]]", is("old"), "a [b]").text
  expect(there).toBe("[see [[a [b]]]] and [[a [b]|why]]")
  expect(rewriteWikiLinks(there, is("a [b]"), "old").text).toBe("[see [[old]]] and [[old|why]]")
})
