import { EditorSelection } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"

/**
 * Where you were in a note, remembered across reloads.
 *
 * Following an external link leaves the page entirely, so coming back is a
 * fresh load with the cursor at 0. This keeps the caret and the scroll
 * offset per note in localStorage.
 */
interface Position {
  anchor: number
  head: number
  /** The editor's own scroller, when it is the thing that scrolls. */
  top: number
  /** The window, when the editor has no height of its own and the page scrolls. */
  pageTop: number
}

const key = (note: string) => `md:position:${note}`

export function savePosition(note: string, view: EditorView) {
  const { anchor, head } = view.state.selection.main
  // Which element scrolls depends on the layout, so record both rather than
  // assume: with no height set on the editor it is the page that moves, and
  // `scrollDOM.scrollTop` stays 0 forever.
  const position: Position = {
    anchor,
    head,
    top: view.scrollDOM.scrollTop,
    pageTop: window.scrollY,
  }
  try {
    localStorage.setItem(key(note), JSON.stringify(position))
  } catch {
    // Private mode, or the quota is full. Losing the position is not worth
    // failing the navigation over.
  }
}

function read(note: string): Position | null {
  try {
    const raw = localStorage.getItem(key(note))
    return raw ? (JSON.parse(raw) as Position) : null
  } catch {
    return null
  }
}

export function restorePosition(note: string, view: EditorView) {
  const saved = read(note)
  if (!saved) return

  // The note may have been edited elsewhere since, and be shorter now.
  const max = view.state.doc.length
  const anchor = Math.min(Math.max(saved.anchor ?? 0, 0), max)
  const head = Math.min(Math.max(saved.head ?? anchor, 0), max)
  view.dispatch({ selection: EditorSelection.range(anchor, head) })

  // Scrolling has to wait for the document to be laid out; before that the
  // scroller has no height to scroll within and the offset is clamped to 0.
  view.requestMeasure({
    read: () => null,
    write: () => {
      if (saved.top) view.scrollDOM.scrollTop = saved.top
      if (saved.pageTop) window.scrollTo(0, saved.pageTop)
    },
  })
}
