import { expect, test } from "bun:test"
import { rewriteWikiLinks } from "../../src/rewrite.ts"

const is = (name: string) => (target: string) => target === name

test("the target of each matching link is replaced, and the others are left", () => {
  expect(rewriteWikiLinks("See [[old]] and [[other]], then [[old]].", is("old"), "new")).toEqual({
    text: "See [[new]] and [[other]], then [[new]].",
    changed: 2,
  })
})

test("a label is kept, and only the target changes", () => {
  expect(rewriteWikiLinks("[[old|the old one]]", is("old"), "new")).toEqual({
    text: "[[new|the old one]]",
    changed: 1,
  })
  // A label that reads like the target is not a target.
  expect(rewriteWikiLinks("[[other|old]]", is("old"), "new").changed).toBe(0)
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
  expect(moved).toEqual({ text: "[[c/x]] [[c/y|why]] [[b/z]]", changed: 2 })
})

test("text that is not a link is left alone", () => {
  for (const text of ["old", "[old](old.md)", "`[[old]]`", "```\n[[old]]\n```", "[[old"]) {
    expect(rewriteWikiLinks(text, is("old"), "new")).toEqual({ text, changed: 0 })
  }
})

test("a replacement of another length keeps later links in place", () => {
  expect(rewriteWikiLinks("[[old]] - [[old|o]]\n\n- [[old]]", is("old"), "a much longer name").text).toBe(
    "[[a much longer name]] - [[a much longer name|o]]\n\n- [[a much longer name]]",
  )
})
