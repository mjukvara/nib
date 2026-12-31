import { expect, test } from "bun:test"
import { history, isolateHistory, redo, redoDepth, undo, undoDepth } from "@codemirror/commands"
import { Annotation, EditorState, type TransactionSpec } from "@codemirror/state"
import { relink, relinkTakenOut, undoableHistory } from "../../src/relink.ts"
import { rewriteWikiLinks } from "../../src/rewrite.ts"

const mark = Annotation.define<boolean>()
const links = (from: string, to: string) => (text: string) =>
  rewriteWikiLinks(text, (target) => target === from, to).edits

/** A note in which `old` can be renamed, and each edit is a step of its own to undo. */
class Note {
  state: EditorState
  constructor(doc: string) {
    this.state = EditorState.create({ doc, extensions: undoableHistory })
  }
  get text() {
    return this.state.doc.toString()
  }
  /** Put `insert` in place of the first `old`, or at the end. */
  edit(insert: string, old = "") {
    const from = old ? this.text.indexOf(old) : this.text.length
    return this.change({ changes: { from, to: from + old.length, insert }, selection: { anchor: from + insert.length } })
  }
  change(spec: TransactionSpec) {
    this.state = this.state.update({ annotations: isolateHistory.of("full"), ...spec }).state
    return this
  }
  rename(from: string, to: string) {
    const find = links(from, to)
    const made = find(this.text).length ? relink : relinkTakenOut
    this.state = made(this.state, find, mark.of(true)).at(-1)?.state ?? this.state
    return this
  }
  /** Undo or redo all there is, and give the text after each step. */
  all(command: typeof undo) {
    const texts: string[] = []
    while (command({ state: this.state, dispatch: (tr) => (this.state = tr.state) })) texts.push(this.text)
    return texts
  }
}

test("undoing the typing of a link takes its new name too, and redoing brings that back", () => {
  const note = new Note("a ").edit("[[old]] ").edit("b").rename("old", "a new name")
  expect(note.text).toBe("a [[a new name]] b")
  expect(note.all(undo)).toEqual(["a [[a new name]] ", "a "])
  expect(note.all(redo)).toEqual(["a [[a new name]] ", "a [[a new name]] b"])
})

test("a link in a table, with a backslash before its label, takes the new name through undo", () => {
  const note = new Note("| [[old\\|x]] |").edit(" a").edit(" b").rename("old", "new")
  expect(note.all(undo)).toEqual(["| [[new\\|x]] | a", "| [[new\\|x]] |"])
})

test("a link that was there before what is undone keeps its new name", () => {
  const note = new Note("[[old]] ").edit("a").edit("b", "a").rename("old", "new")
  expect(note.all(undo)).toEqual(["[[new]] a", "[[new]] "])
})

test("what was undone before a rename can be done again, with the new name", () => {
  const note = new Note("[[old]]").edit(" a").edit(" [[old]] b").edit(" c")
  undo({ state: note.state, dispatch: (tr) => (note.state = tr.state) })
  note.rename("old", "new")
  expect([undoDepth(note.state), redoDepth(note.state)]).toEqual([2, 1])
  expect(note.all(redo)).toEqual(["[[new]] a [[new]] b c"])
  expect(note.all(undo)).toEqual(["[[new]] a [[new]] b", "[[new]] a", "[[new]]"])
})

test("a link typed in parts is taken apart again, and a label put on it comes off", () => {
  const note = new Note("").edit("[[ol").edit("d]]").edit("old|label", "old").rename("old", "new")
  expect(note.text).toBe("[[new|label]]")
  expect(note.all(undo)).toEqual(["[[new]]", "[[ol", ""])
  const labelled = new Note("[[old]]").change({ changes: { from: 5, insert: "|label" } }).rename("old", "new")
  expect(labelled.all(undo)).toEqual(["[[new]]"])
})

test("a link that led to another note goes back to that one", () => {
  const note = new Note("[[older]]").change({ changes: { from: 5, to: 7 } }).rename("old", "new")
  expect(note.text).toBe("[[new]]")
  expect(note.all(undo)).toEqual(["[[older]]"])
})

test("a note renamed again has the last name wherever the link was", () => {
  const note = new Note("a").edit(" [[old]]").edit(" b").rename("old", "new").edit(" c").rename("new", "newer")
  expect(note.all(undo)).toEqual(["a [[newer]] b", "a [[newer]]", "a"])
})

test("a link taken out before the rename comes back with the new name", () => {
  const note = new Note("a [[old]] b").edit("", "[[old]] ").rename("old", "new")
  expect(note.text).toBe("a b")
  expect(note.all(undo)).toEqual(["a [[new]] b"])
  expect(note.all(redo)).toEqual(["a b"])
  const beside = new Note("[[old]] [[old|label]]").edit("", "[[old|label]]").rename("old", "new")
  expect(beside.all(undo)).toEqual(["[[new]] [[new|label]]"])
})

test("typing a link that was undone before the rename is done again with the new name", () => {
  const note = new Note("a ").edit("[[old]]")
  undo({ state: note.state, dispatch: (tr) => (note.state = tr.state) })
  expect(note.rename("old", "new").all(redo)).toEqual(["a [[new]]"])
})

test("a bracket that makes a link lead to another note is told apart", () => {
  // The last `]` made it a link to `a [b]`, which is not the one renamed.
  const closed = new Note("[[a [b]]").edit("]").rename("a [b]", "new")
  expect(closed.text).toBe("[[new]]")
  expect(closed.all(undo)).toEqual(["[[a [b]]"])
  const opened = new Note("[[a [b]]]").change({ changes: { from: 8, to: 9 } }).rename("a [b", "new")
  expect(opened.text).toBe("[[new]]")
  expect(opened.all(undo)).toEqual(["[[a [b]]]"])
})

test("a link in code that was taken out comes back as it was", () => {
  const note = new Note("```\n[[old]]\n```\n").edit("", "[[old]]").rename("old", "new")
  expect(note.all(undo)).toEqual(["```\n[[old]]\n```\n"])
})

test("a note that never had the link is left alone", () => {
  const { state } = new Note("[[other]] ").edit("", "[[other]]").edit("a")
  expect(relinkTakenOut(state, links("old", "new"), mark.of(true))).toEqual([])
})

test("undo puts the cursor where it was", () => {
  const note = new Note("[[old]] x").change({ selection: { anchor: 9 } }).edit(" y").rename("old", "longer")
  undo({ state: note.state, dispatch: (tr) => (note.state = tr.state) })
  expect(note.state.selection.main.head).toBe("[[longer]] x".length)
})

test("each transaction is marked, and a note with nothing to undo gets one", () => {
  const typed = new Note("").edit("[[old]]")
  for (const { state } of [new Note("[[old]]"), typed]) {
    const made = relink(state, links("old", "new"), mark.of(true))
    expect(made.every((tr) => tr.annotation(mark))).toBe(true)
    expect(made.length).toBe(state === typed.state ? 2 : 1)
  }
})

test("random edits undo and redo to the same texts, with the links renamed", () => {
  // The links are whole in every text, so renaming them in the text is what to compare with.
  let seed = 1
  const some = (n: number) => (seed = (seed * 48271) % 2147483647) % n
  const renamed = (text: string) => text.replaceAll("[[old]]", "[[the new one]]")
  for (let round = 0; round < 300; round++) {
    let state = EditorState.create({ doc: "a [[old]] b", extensions: undoableHistory })
    for (let n = 0; n < 12; n++) {
      if (some(4) === 0) {
        ;(some(3) ? undo : redo)({ state, dispatch: (tr) => (state = tr.state) })
        continue
      }
      // Whole pieces, put in or taken out between others.
      const pieces = state.doc.toString().match(/\[\[old\]\]|[^[]/g) ?? []
      const first = some(pieces.length + 1)
      const gone = pieces.slice(first, first + some(3))
      const from = pieces.slice(0, first).join("").length
      const insert = ["c", "[[old]]", "", "d[[old]] "][some(4)]!
      state = state.update({
        changes: { from, to: from + gone.join("").length, insert },
        annotations: isolateHistory.of("full"),
      }).state
    }
    const plain = new Note("")
    plain.state = state
    const after = new Note("")
    after.state = state
    after.rename("old", "the new one")
    expect(after.text).toBe(renamed(plain.text))
    // A step that put back the same text is none any more.
    const steps = (note: Note, command: typeof undo) =>
      [note.text, ...note.all(command)].filter((text, n, all) => text !== all[n - 1])
    expect(steps(after, undo)).toEqual(steps(plain, undo).map(renamed))
    expect(steps(after, redo)).toEqual(steps(plain, redo).map(renamed))
  }
})
