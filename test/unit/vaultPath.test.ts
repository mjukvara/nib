import { expect, test } from "bun:test"
import { urlTo, vaultPath } from "../../src/vaultPath.ts"

test("a relative URL is from the note's own folder", () => {
  expect(vaultPath("a/b.md", "x.png")).toBe("a/x.png")
  expect(vaultPath("a/b.md", "./sub/x.png")).toBe("a/sub/x.png")
  expect(vaultPath("b.md", "x.png")).toBe("x.png")
})

test("a leading / is from the top of the vault", () => {
  expect(vaultPath("a/b.md", "/x.png")).toBe("x.png")
  expect(vaultPath("a/b/c.md", "/d/x.png")).toBe("d/x.png")
})

test("a .. climbs out of the note's folder, and past the top is kept for the vault to refuse", () => {
  expect(vaultPath("a/b.md", "../x.png")).toBe("x.png")
  expect(vaultPath("b.md", "../x.png")).toBe("../x.png")
  expect(vaultPath("a/b.md", "../../x.png")).toBe("../x.png")
  expect(vaultPath("b.md", "../../x.png")).toBe("../../x.png")
})

test("angle brackets, a query and a fragment are not part of the path", () => {
  expect(vaultPath("a/b.md", "<my x.png>")).toBe("a/my x.png")
  expect(vaultPath("a/b.md", "x.png?v=2#y")).toBe("a/x.png")
  expect(vaultPath("a/b.md", "x.png#y")).toBe("a/x.png")
  expect(vaultPath("a/b.md", "  x.png ")).toBe("a/x.png")
})

test("the URL is decoded, and a stray % is part of the name", () => {
  expect(vaultPath("a/b.md", "my%20photo.png")).toBe("a/my photo.png")
  expect(vaultPath("a/b.md", "100%.png")).toBe("a/100%.png")
})

test("a URL that leads elsewhere has no vault path", () => {
  for (const url of ["https://e.org/x.png", "HTTP://e.org/x.png", "//e.org/x.png", "data:image/png;base64,AA=="]) {
    expect(vaultPath("a/b.md", url)).toBeNull()
  }
})

test("the URL to a file is from the note's own folder, and is read back as that file", () => {
  expect(urlTo("b.md", "x.png")).toBe("x.png")
  expect(urlTo("a/b.md", "a/x.png")).toBe("x.png")
  expect(urlTo("a/b.md", "a/sub/x.png")).toBe("sub/x.png")
  expect(urlTo("a/b/c.md", "a/d/x.png")).toBe("../d/x.png")
  // A folder of the same name further down is not the same folder.
  expect(urlTo("a/b/c.md", "d/b/x.png")).toBe("../../d/b/x.png")
  expect(urlTo("x.png/b.md", "x.png")).toBe("../x.png")
  for (const path of ["a/100%.png", "a/50%25.png", "é/a?b#c.png", "a/<b>.png", "a/b\\_c.png", "data:x.png", "my x.png"]) {
    for (const note of ["b.md", "a/b.md", "é/f/b.md"]) expect(vaultPath(note, urlTo(note, path))).toBe(path)
  }
})
