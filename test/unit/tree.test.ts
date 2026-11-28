import { expect, test } from "bun:test"
import { buildTree, type TreeNode } from "../../src/tree.ts"

/** The tree as nested names, folders marked with a trailing slash. */
const shape = (nodes: TreeNode[]): unknown[] =>
  nodes.map((node) => (node.isDirectory ? { [`${node.name}/`]: shape(node.children) } : node.name))

test("notes go into the folders their paths name", () => {
  expect(shape(buildTree(["a/b/c.md", "a/d.md", "e.md"]))).toEqual([{ "a/": [{ "b/": ["c.md"] }, "d.md"] }, "e.md"])
})

test("each node keeps its full path", () => {
  const [a] = buildTree(["a/b/c.md"])
  const [b] = a.children
  const [c] = b.children
  expect([a.path, b.path, c.path]).toEqual(["a", "a/b", "a/b/c.md"])
  expect([a.isDirectory, b.isDirectory, c.isDirectory]).toEqual([true, true, false])
  expect(c.children).toEqual([])
})

test("a folder shared by several notes appears once", () => {
  expect(shape(buildTree(["a/x.md", "b.md", "a/y.md", "a/z/w.md", "a/z/v.md"]))).toEqual([
    { "a/": [{ "z/": ["v.md", "w.md"] }, "x.md", "y.md"] },
    "b.md",
  ])
})

test("folders come before notes, and each sorts by name with numbers in order", () => {
  expect(shape(buildTree(["z.md", "b/x.md", "a10.md", "a2.md", "B.md", "a.md", "c/x.md"]))).toEqual([
    { "b/": ["x.md"] },
    { "c/": ["x.md"] },
    "a.md",
    "a2.md",
    "a10.md",
    "B.md",
    "z.md",
  ])
  expect(shape(buildTree(["n/x 10.md", "n/x 9.md", "n/x 1.md"]))).toEqual([{ "n/": ["x 1.md", "x 9.md", "x 10.md"] }])
})

test("a folder with no notes is still shown, at any depth", () => {
  expect(shape(buildTree([], ["empty", "a/b/c"]))).toEqual([{ "a/": [{ "b/": [{ "c/": [] }] }] }, { "empty/": [] }])
  expect(buildTree([], ["a/b"])[0].children[0].path).toBe("a/b")
})

test("a folder named in the list and by a note's path is one folder", () => {
  expect(shape(buildTree(["a/x.md"], ["a", "a/"]))).toEqual([{ "a/": ["x.md"] }])
})

test("stray slashes make no empty folders", () => {
  expect(shape(buildTree(["/a//x.md"], ["/b/", "c//d"]))).toEqual([
    { "a/": ["x.md"] },
    { "b/": [] },
    { "c/": [{ "d/": [] }] },
  ])
  expect(buildTree([], ["c//d"])[0].children[0].path).toBe("c/d")
})

test("an empty path adds no note", () => {
  expect(buildTree(["", "/", "//"])).toEqual([])
  expect(shape(buildTree(["", "a.md"]))).toEqual(["a.md"])
})

test("a note and a folder of the same name stay apart", () => {
  expect(shape(buildTree(["a", "a/x.md"]))).toEqual([{ "a/": ["x.md"] }, "a"])
})

test("an empty vault is an empty tree", () => {
  expect(buildTree([])).toEqual([])
})
