import { expect, test } from "bun:test"
import { replaceAll, setSearchQuery } from "@codemirror/search"
import { EditorState, Transaction, type TransactionSpec } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import { findInNote, queryFor } from "../../src/find.ts"

/** What finding `text` matches in `doc`, in order. */
function found(doc: string, text: string) {
  const cursor = queryFor(text).getCursor(EditorState.create({ doc }))
  const matches: string[] = []
  for (let next = cursor.next(); !next.done; next = cursor.next()) {
    matches.push(doc.slice(next.value.from, next.value.to))
  }
  return matches
}

/** `doc` once every `text` in it is replaced, with a stand-in for the view. */
function replaced(doc: string, text: string, replace: string) {
  let state = EditorState.create({ doc, extensions: [findInNote] })
  const view = {
    get state() {
      return state
    },
    dispatch(spec: TransactionSpec | Transaction) {
      state = spec instanceof Transaction ? spec.state : state.update(spec).state
    },
  } as unknown as EditorView
  view.dispatch({ effects: setSearchQuery.of(queryFor(text, replace)) })
  expect(replaceAll(view)).toBe(true)
  return state.doc.toString()
}

test("a backslash is found as it is typed", () => {
  for (const text of ["C:\\new", "\\theta", "\\ref", "\\\\server"]) {
    expect(found(`before ${text} after`, text)).toEqual([text])
  }
})

test("a backslash and a letter do not find a line break or a tab", () => {
  expect(found("a\nb\tc", "\\n")).toEqual([])
  expect(found("a\nb\tc", "\\t")).toEqual([])
})

test("a backslash is put in as it is typed", () => {
  for (const text of ["C:\\new", "\\theta", "\\ref", "\\\\server"]) {
    expect(replaced("a x b x", "x", text)).toBe(`a ${text} b ${text}`)
  }
})

test("a query in lower case ignores case, and one with a capital does not", () => {
  expect(found("Ada ada", "ada")).toEqual(["Ada", "ada"])
  expect(found("Ada ada", "Ada")).toEqual(["Ada"])
  expect(found("Öl öl", "öl")).toEqual(["Öl", "öl"])
  expect(found("Öl öl", "Öl")).toEqual(["Öl"])
})
