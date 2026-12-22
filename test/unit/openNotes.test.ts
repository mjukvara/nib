import { expect, test } from "bun:test"
import { OpenNotes } from "../../src/openNotes.ts"

/** Open notes whose states are strings, `text of <note>` as it is left. */
function opened(...notes: string[]) {
  const open = new OpenNotes<string>("")
  for (const note of notes) show(open, note, true)
  return open
}

/** Open a note as nib does, all the way until it shows. */
function show(open: OpenNotes<string>, note: string, newTab = false) {
  open.place(note, newTab)
  open.ask(note)
  open.show(note, `text of ${open.loaded}`)
}

test("a note takes the tab showing, or a new one beside it", () => {
  const open = opened("a", "b")
  open.ask("a")
  open.place("c", true)
  expect(open.tabs).toEqual(["a", "c", "b"])
  open.place("d", false)
  expect(open.tabs).toEqual(["d", "c", "b"])
  open.place("b", false)
  expect(open.tabs).toEqual(["d", "c", "b"])
})

test("a note's text is in the editor or held for its tab, never both", () => {
  const open = opened("a", "b")
  expect(open.heldState("a")).toBe("text of a")
  show(open, "a")
  expect(open.heldState("a")).toBeUndefined()
  expect(open.heldState("b")).toBe("text of b")
  expect(open.withText()).toEqual(["a", "b"])
})

test("a note whose tab is taken stays in the editor until the next one shows", () => {
  const open = opened("a")
  open.place("b", false)
  open.ask("b")
  expect(open.tabs).toEqual(["b"])
  expect(open.loaded).toBe("a")
  expect(open.withText()).toEqual(["a"])
  open.show("b", "text of a")
  expect(open.has("a")).toBe(false)
})

test("a tab closed while the next note is read leaves its text in the editor", () => {
  const open = opened("a")
  open.place("b", true)
  open.ask("b")
  open.close("a")
  expect(open.loaded).toBe("a")
  open.show("b", "text of a")
  expect(open.has("a")).toBe(false)
})

test("the text of a note closed or deleted is no note's", () => {
  const open = opened("a", "b")
  open.close("b")
  expect(open.loaded).toBeNull()
  show(open, "a")
  open.forget("a")
  expect(open.loaded).toBeNull()
  expect(open.has("a")).toBe(false)
  show(open, "c")
  expect(open.withText()).toEqual(["c"])
})

test("a moved note keeps its place, its pin and its text", () => {
  const open = opened("a", "b")
  open.togglePin("a")
  open.moved("a", "c")
  expect(open.tabs).toEqual(["c", "b"])
  expect(open.pinned).toEqual(["c"])
  expect(open.heldState("c")).toBe("text of a")
  open.moved("b", "d")
  expect([open.current, open.loaded]).toEqual(["d", "d"])
})

test("a note moved to the name of one that is open takes its place", () => {
  const held = opened("a", "b")
  held.moved("a", "b")
  expect(held.tabs).toEqual(["b"])
  expect(held.current).toBe("b")
  // The empty text in the editor is not the moved note's.
  expect(held.loaded).toBeNull()
  expect(held.heldState("b")).toBe("text of a")

  const showing = opened("a", "b")
  showing.moved("b", "a")
  expect(showing.tabs).toEqual(["a"])
  expect(showing.loaded).toBe("a")
  expect(showing.heldState("a")).toBeUndefined()

  // Without text here, the moved note is to be read, not shown as the other was.
  const unread = opened("b", "c")
  unread.moved("a", "b")
  expect(unread.tabs).toEqual(["b", "c"])
  expect(unread.has("b")).toBe(false)
})

test("past the limit the tab looked at longest ago closes, but no pinned or current one", () => {
  const open = opened("a", "b", "c", "d")
  open.togglePin("a")
  open.closeOldest(2, ["d", "c", "b", "a"])
  expect(open.tabs).toEqual(["a", "d"])
  expect(open.has("b")).toBe(false)
  open.closeOldest(1, [])
  expect(open.tabs).toEqual(["a", "d"])
})

test("a tab never looked at closes first, the leftmost of them", () => {
  const open = opened("a")
  open.restore(["x", "y", "a", "b"], [])
  open.closeOldest(3, ["a", "b"])
  expect(open.tabs).toEqual(["y", "a", "b"])
})

test("only a state held for a tab can be changed there", () => {
  const open = opened("a", "b")
  for (const note of ["a", "b", "c"]) open.changeHeld(note, (state) => `${state}, changed`)
  expect(["a", "b", "c"].map((note) => open.heldState(note))).toEqual(["text of a, changed", undefined, undefined])
  expect(open.withText()).toEqual(["b", "a"])
})

test("a pin goes with its tab, and does not come back with it", () => {
  const open = opened("a", "b")
  open.togglePin("a")
  open.close("a")
  show(open, "a", true)
  expect(open.pinned).toEqual([])
})

test("a tab moves along the strip and stops at its ends", () => {
  const open = opened("a", "b", "c")
  expect(open.shift(1)).toBe(false)
  expect(open.shift(-1)).toBe(true)
  expect(open.tabs).toEqual(["a", "c", "b"])
  expect(open.shift(-5)).toBe(true)
  expect(open.tabs).toEqual(["c", "a", "b"])
})

test("another vault starts with nothing, and a note still being read is overtaken", () => {
  const open = opened("a", "b")
  open.togglePin("a")
  const turn = open.ask("a")
  open.clear()
  expect(open.turn).not.toBe(turn)
  expect([open.tabs, open.pinned, open.withText(), open.loaded]).toEqual([[], [], [], null])
})
