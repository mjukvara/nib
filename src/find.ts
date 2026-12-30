/**
 * Find within the note.
 *
 * `search.ts` is the other one: that searches the vault and answers with
 * notes. This searches the note on screen and answers by
 * moving the cursor.
 *
 * CodeMirror's own search is underneath -- the matching, the highlight on
 * every hit and the walk from one to the next are the editor's, which knows
 * where the text is without it having been drawn. That is the part worth
 * having: the editor renders the viewport and nothing else, so the browser's
 * own find cannot see a match forty screens down. What is ours is the panel,
 * so that it looks like the rest of the app rather than like CodeMirror's
 * default, and the smart case, so that the two searches in this app agree
 * about what a capital letter means.
 *
 * Replacing is a second row of the same panel, there when asked for: on
 * `Mod-H`, or the arrow at the panel's left. The matching stays the find
 * row's, so what is replaced is exactly what is highlighted.
 */

import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  getSearchQuery,
  openSearchPanel,
  replaceAll,
  replaceNext,
  search,
  searchPanelOpen,
  setSearchQuery,
} from "@codemirror/search"
import { Prec, type EditorState, type Extension } from "@codemirror/state"
import { EditorView, keymap, type Panel } from "@codemirror/view"
import { keys } from "./keys"

/**
 * How many matches are counted before the count stops counting.
 *
 * The count is read, not used: past a few dozen it says "a lot of them" to
 * anybody reading it, and the number is recomputed on every keystroke while
 * the panel is open.
 */
const COUNT_LIMIT = 500

/**
 * The query for `text`, matched the way the vault's search matches.
 *
 * Smart case, as ripgrep means it and as `Vault::search` does: a query in
 * lower case ignores case, and one with a capital in it does not. Two
 * searches in one app that disagreed about that would be worse than either
 * rule on its own. A capital is what Rust's `char::is_uppercase` says it is.
 *
 * Both fields are taken as typed. CodeMirror would otherwise read `\n`, `\t`
 * and `\\` in them as escapes, and not find `C:\new` in a note that has it.
 */
export function queryFor(text: string, replace = ""): SearchQuery {
  return new SearchQuery({
    search: text,
    caseSensitive: /\p{Uppercase}/u.test(text),
    literal: true,
    replace,
  })
}

interface Count {
  total: number
  /** True when there were more than `COUNT_LIMIT` and counting stopped. */
  capped: boolean
  /** Which match the selection is sitting on, if it is sitting on one. */
  at: number | null
}

function countMatches(state: EditorState, query: SearchQuery): Count {
  if (!query.valid) return { total: 0, capped: false, at: null }
  const cursor = query.getCursor(state)
  const here = state.selection.main
  let total = 0
  let at: number | null = null
  for (;;) {
    const match = cursor.next()
    if (match.done) return { total, capped: false, at }
    total += 1
    if (match.value.from === here.from && match.value.to === here.to) at = total
    if (total >= COUNT_LIMIT) return { total, capped: true, at }
  }
}

/**
 * Move to the first match at or after `from`, going round the end if there
 * is none below.
 *
 * This is what typing in the field does, rather than `findNext`: `findNext`
 * walks on from wherever the last one left the cursor, so a query typed one
 * letter at a time would walk down the note as it was typed. Anchored where
 * the cursor was when the panel opened, the same query always lands in the
 * same place.
 */
function jump(view: EditorView, query: SearchQuery, from: number) {
  if (!query.valid) return
  let match = query.getCursor(view.state, from).next()
  if (match.done) {
    // Nothing below where you are standing does not mean nothing: the
    // matches above it are still the ones being looked for.
    match = query.getCursor(view.state, 0).next()
    if (match.done) return
  }
  view.dispatch({
    selection: { anchor: match.value.from, head: match.value.to },
    scrollIntoView: true,
    userEvent: "select.search",
  })
}

/** What is typed in the find panel, and where the cursor is in it. */
export interface FindTyped {
  find: string
  replace: string
  replaceShown: boolean
  inReplace: boolean
  from: number
  to: number
}

/** What is needed of a panel that is already open. */
interface FindPanel {
  seed(text: string): void
  showReplace(): void
  typed(): FindTyped | null
  resume(typed: FindTyped): void
}

const panels = new WeakMap<EditorView, FindPanel>()

function findPanel(view: EditorView): Panel {
  const dom = document.createElement("div")
  dom.className = "nib-find"

  const field = document.createElement("input")
  field.className = "nib-find-field"
  field.placeholder = "Find in note…"
  field.spellcheck = false
  // How CodeMirror's `openSearchPanel` finds the field to focus when the
  // panel is already open, which is what pressing the shortcut again does.
  field.setAttribute("main-field", "true")

  const replaceField = document.createElement("input")
  replaceField.className = "nib-replace-field"
  replaceField.placeholder = "Replace with…"
  replaceField.spellcheck = false

  const count = document.createElement("span")
  count.className = "nib-find-count"

  /** Where the search started, so that typing does not walk down the note. */
  let anchor = view.state.selection.main.from

  const button = (label: string, title: string, run: () => void) => {
    const element = document.createElement("button")
    element.type = "button"
    element.className = "nib-find-button"
    element.textContent = label
    element.title = title
    // The field keeps the focus: these are for the hand already on the
    // mouse, and taking the focus would end the typing they interrupt.
    element.addEventListener("mousedown", (event) => event.preventDefault())
    element.addEventListener("click", run)
    return element
  }

  /** The query both fields describe, as the editor is to search for it. */
  const current = () => queryFor(field.value, replaceField.value)

  function show() {
    const query = current()
    if (!query.valid) {
      count.textContent = ""
      return
    }
    const { total, capped, at } = countMatches(view.state, query)
    const many = `${total}${capped ? "+" : ""}`
    count.textContent = total === 0 ? "no matches" : at === null ? many : `${at} of ${many}`
  }

  /**
   * Hand the editor the query the fields show before acting on it. CodeMirror
   * keeps its last query when the panel closes, and a panel opened again
   * starts empty, so without this Enter could replace with text not shown.
   */
  function sync() {
    const query = current()
    if (!query.eq(getSearchQuery(view.state))) {
      view.dispatch({ effects: setSearchQuery.of(query) })
    }
  }

  function step(move: (view: EditorView) => boolean) {
    sync()
    move(view)
    show()
  }

  // The rows are a grid, so that the two fields line up and are as wide as
  // each other, and the replace row is hidden rather than built on demand,
  // so what was typed into it is still there when it comes back.
  const findRow = document.createElement("div")
  findRow.className = "nib-find-row"
  const replaceRow = document.createElement("div")
  replaceRow.className = "nib-find-row nib-replace-row"
  replaceRow.hidden = true

  const toggle = button("▸", `Replace (${keys("Mod-H")})`, () => {
    if (replaceRow.hidden) showReplace()
    else {
      replaceRow.hidden = true
      toggle.textContent = "▸"
      field.focus()
    }
  })
  toggle.classList.add("nib-find-toggle")

  function showReplace() {
    replaceRow.hidden = false
    toggle.textContent = "▾"
    // Into the field still to be filled: with something already being
    // found, that is the replacement.
    const into = field.value ? replaceField : field
    into.focus()
    into.select()
  }

  /**
   * Replace the match the cursor is on and move to the next, or, when the
   * cursor is not on one, only move to it -- so that what is about to be
   * replaced has always been seen first.
   */
  function replaceOne() {
    sync()
    replaceNext(view)
    show()
  }

  function replaceEvery() {
    // One transaction, so one undo puts every match back.
    sync()
    replaceAll(view)
    show()
  }

  function dismiss() {
    closeSearchPanel(view)
    view.focus()
  }

  field.addEventListener("input", () => {
    const query = current()
    view.dispatch({ effects: setSearchQuery.of(query) })
    jump(view, query, anchor)
    show()
  })
  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault()
      step(event.shiftKey ? findPrevious : findNext)
    } else if (event.key === "Escape") {
      event.preventDefault()
      dismiss()
    }
  })
  replaceField.addEventListener("input", () => {
    view.dispatch({ effects: setSearchQuery.of(current()) })
  })
  replaceField.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault()
      replaceEvery()
    } else if (event.key === "Enter" && event.shiftKey) {
      // Back, as in the find field; there is nothing to replace backwards.
      event.preventDefault()
      step(findPrevious)
    } else if (event.key === "Enter") {
      event.preventDefault()
      replaceOne()
    } else if (event.key === "Escape") {
      event.preventDefault()
      dismiss()
    }
  })

  const controls = (...children: HTMLElement[]) => {
    const group = document.createElement("div")
    group.className = "nib-find-controls"
    group.append(...children)
    return group
  }
  findRow.append(
    toggle,
    field,
    controls(
      count,
      button("‹", "Previous match (Shift-Enter)", () => step(findPrevious)),
      button("›", "Next match (Enter)", () => step(findNext)),
      button("✕", "Close (Escape)", dismiss),
    ),
  )
  const spacer = document.createElement("span")
  replaceRow.append(
    spacer,
    replaceField,
    controls(
      button("Replace", "Replace this match and go to the next (Enter)", replaceOne),
      button("All", `Replace every match (${keys("Mod-Enter")})`, replaceEvery),
    ),
  )
  dom.append(findRow, replaceRow)

  panels.set(view, {
    seed(text) {
      field.value = text
      field.select()
      // What the fields show is what is searched for and put in: the
      // replacement typed in an open panel stays for the next search, and
      // a panel just opened has none.
      view.dispatch({ effects: setSearchQuery.of(current()) })
    },
    showReplace,
    typed() {
      const into = [field, replaceField].find((each) => each === document.activeElement)
      if (!into) return null
      return {
        find: field.value,
        replace: replaceField.value,
        replaceShown: !replaceRow.hidden,
        inReplace: into === replaceField,
        from: into.selectionStart ?? into.value.length,
        to: into.selectionEnd ?? into.value.length,
      }
    },
    resume(typed) {
      field.value = typed.find
      replaceField.value = typed.replace
      if (typed.replaceShown) showReplace()
      const into = typed.inReplace ? replaceField : field
      into.focus()
      into.setSelectionRange(typed.from, typed.to)
      anchor = view.state.selection.main.from
      const query = current()
      view.dispatch({ effects: setSearchQuery.of(query) })
      jump(view, query, anchor)
      show()
    },
  })

  return {
    dom,
    top: true,
    mount() {
      anchor = view.state.selection.main.from
      field.focus()
      field.select()
      show()
    },
    destroy() {
      panels.delete(view)
    },
    update(update) {
      // The count is of what the note says now and where in it the cursor
      // is, and both of those are what the panel is for changing.
      if (update.docChanged || update.selectionSet) show()
    },
  }
}

/**
 * Find in the note, on the shortcut every editor uses for it.
 *
 * `withReplace` is `Mod-H`: the same, with the replace row showing.
 *
 * Opens the panel, or focuses the field again when it is already open --
 * which is CodeMirror's own behaviour, and why the field is marked for it.
 * A selection inside one line is what was meant to be searched for, so it
 * starts the search rather than being typed out again.
 */
export function openFind(view: EditorView, withReplace = false) {
  const selected = view.state.selection.main
  const oneLine =
    !selected.empty &&
    view.state.doc.lineAt(selected.from).number === view.state.doc.lineAt(selected.to).number
  const seed = oneLine ? view.state.sliceDoc(selected.from, selected.to) : null

  openSearchPanel(view)
  const panel = panels.get(view)
  if (seed) {
    // CodeMirror has just made a query of the selection with no
    // replacement, even when the panel shows one; the panel puts its own.
    panel?.seed(seed)
  }
  if (withReplace) panel?.showReplace()
}

/** What is being typed in the find panel, or null when it does not have the keyboard. */
export function findTyped(view: EditorView): FindTyped | null {
  return panels.get(view)?.typed() ?? null
}

/** Go on with what was being typed in the panel of the note shown before. */
export function resumeFind(view: EditorView, typed: FindTyped) {
  openSearchPanel(view)
  panels.get(view)?.resume(typed)
}

/** The find panel, and the one key that reaches it from the note. */
export const findInNote: Extension = [
  search({ top: true, createPanel: findPanel }),
  // Above the editor's own Escape bindings: with the panel open, Escape is
  // for the panel, wherever the focus happens to be.
  Prec.high(
    keymap.of([
      {
        key: "Escape",
        run: (view) => {
          if (!searchPanelOpen(view.state)) return false
          closeSearchPanel(view)
          return true
        },
      },
    ]),
  ),
]
