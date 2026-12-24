import { expect, test } from "bun:test"
import { nameAfter } from "../../src/history.ts"

test("a name is followed through the renames made since, in their order", () => {
  expect(nameAfter("a.md", [])).toBe("a.md")
  expect(nameAfter("a.md", [["a.md", "b.md"], ["c.md", "d.md"], ["b.md", "c.md"]])).toBe("c.md")
  expect(nameAfter("a.md", [["a.md", "b.md"], ["b.md", "a.md"]])).toBe("a.md")
})

test("a renamed folder takes the notes in it along, and nothing else", () => {
  const made: [string, string][] = [["f/", "g/f/"], ["g/f/a.md", "a.md"]]
  expect(nameAfter("f/a.md", made)).toBe("a.md")
  expect(nameAfter("f/sub/b.md", made)).toBe("g/f/sub/b.md")
  expect(nameAfter("ff/a.md", made)).toBe("ff/a.md")
  expect(nameAfter("x/f/a.md", made)).toBe("x/f/a.md")
})
