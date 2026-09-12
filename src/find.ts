/**
 * Find within the note.
 *
 * `search.ts` is the other one: that searches the vault, through ripgrep,
 * and answers with notes. This searches the note on screen and answers by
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
 */

import {
  SearchQuery,
  closeSearchPanel,
  findNext,
  findPrevious,
  openSearchPanel,
  search,
  searchPanelOpen,
  setSearchQuery,
} from "@codemirror/search"
import { Prec, type EditorState, type Extension } from "@codemirror/state"
import { EditorView, keymap, type Panel } from "@codemirror/view"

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
 * rule on its own.
 */
function queryFor(text: string): SearchQuery {
  return new SearchQuery({ search: text, caseSensitive: /[A-Z]/.test(text) })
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

  function show() {
    const query = queryFor(field.value)
    if (!query.valid) {
      count.textContent = ""
      return
    }
    const { total, capped, at } = countMatches(view.state, query)
    const many = `${total}${capped ? "+" : ""}`
    count.textContent = total === 0 ? "no matches" : at === null ? many : `${at} of ${many}`
  }

  function step(move: (view: EditorView) => boolean) {
    move(view)
    show()
  }

  function dismiss() {
    closeSearchPanel(view)
    view.focus()
  }

  field.addEventListener("input", () => {
    const query = queryFor(field.value)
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

  dom.append(
    field,
    count,
    button("‹", "Previous match (Shift-Enter)", () => step(findPrevious)),
    button("›", "Next match (Enter)", () => step(findNext)),
    button("✕", "Close (Escape)", dismiss),
  )

  return {
    dom,
    top: true,
    mount() {
      anchor = view.state.selection.main.from
      field.focus()
      field.select()
      show()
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
 * Opens the panel, or focuses the field again when it is already open --
 * which is CodeMirror's own behaviour, and why the field is marked for it.
 * A selection inside one line is what was meant to be searched for, so it
 * starts the search rather than being typed out again.
 */
export function openFind(view: EditorView) {
  const selected = view.state.selection.main
  const oneLine =
    !selected.empty &&
    view.state.doc.lineAt(selected.from).number === view.state.doc.lineAt(selected.to).number
  const seed = oneLine ? view.state.sliceDoc(selected.from, selected.to) : null

  openSearchPanel(view)
  if (seed) {
    const field = view.dom.querySelector<HTMLInputElement>(".nib-find-field")
    if (field) {
      field.value = seed
      field.select()
    }
    view.dispatch({ effects: setSearchQuery.of(queryFor(seed)) })
  }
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
