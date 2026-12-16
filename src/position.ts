import { forceParsing } from "@codemirror/language"
import { EditorSelection } from "@codemirror/state"
import { holdPlace, holdsPlace } from "./inSight"
import { readStored, vaultKey, writeStored } from "./storage"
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
  /** Where the caret sat on screen. Survives the note above it changing height. */
  caretTop: number | null
  /** Pixel offsets, for when the caret is not rendered and cannot be measured. */
  top: number
  pageTop: number
}

const key = (note: string) => vaultKey("position", note)

/** Long enough for a note, short enough not to stall opening a huge one. */
const PARSE_BUDGET_MS = 150

/**
 * Move whichever of the editor and the page actually scrolls.
 *
 * Asking which one overflows is not reliable -- the editor's scroller
 * reports itself as scrollable while the page is what moves -- so try it and
 * see whether anything happened.
 */
function scrollViewportBy(view: EditorView, delta: number) {
  if (Math.abs(delta) < 1) return
  const scroller = view.scrollDOM
  const before = scroller.scrollTop
  scroller.scrollTop = before + delta
  if (scroller.scrollTop === before) window.scrollBy(0, delta)
}

export function savePosition(note: string, view: EditorView) {
  const { anchor, head } = view.state.selection.main
  // Which element scrolls depends on the layout, so record both rather than
  // assume: with no height set on the editor it is the page that moves, and
  // `scrollDOM.scrollTop` stays 0 forever.
  const position: Position = {
    anchor,
    head,
    caretTop: view.coordsAtPos(head)?.top ?? null,
    top: view.scrollDOM.scrollTop,
    pageTop: window.scrollY,
  }
  writeStored(key(note), position)
}

function read(note: string): Position | null {
  return readStored<Position | null>(key(note), null)
}

/** Carry a note's remembered position to its new name. */
export function positionRenamed(from: string, to: string) {
  const saved = read(from)
  if (!saved) return
  writeStored(key(to), saved)
  try {
    localStorage.removeItem(key(from))
  } catch {
    // Leaving the old key behind is harmless.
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

  // Parse first: the editor measures lazily, and a position restored while
  // the note is still short leaves it growing underneath.
  forceParsing(view, view.state.doc.length, PARSE_BUDGET_MS)

  if (saved.caretTop !== null) {
    // Put the caret back where it was on screen. Anchoring to the caret
    // rather than to a scroll offset means the note above it having another
    // height than it had then does not shift it.
    // Measure where the caret is and move by the difference, repeatedly.
    // The first measurement is against estimated heights for lines that have
    // never been rendered, so it lands close rather than right; once it is
    // close the lines are real and the next pass is exact. Two or three
    // rounds is enough, and each is one measure cycle.
    //
    // Deliberately not `scrollIntoView`: its effect is applied in the next
    // measure cycle, after this one, and would overwrite the correction.
    const drifted = (at: number) => {
      const top = view.coordsAtPos(at)?.top
      return top === undefined ? null : top - saved.caretTop!
    }
    const settle = (rounds: number, at: number, wanted = () => true) => {
      view.requestMeasure({
        read: () => drifted(at),
        write: (drift) => {
          if (drift === null || !wanted()) return
          scrollViewportBy(view, drift)
          // Stop when it has stopped moving rather than after a set number
          // of goes. How many it takes depends on how much of the note had
          // never been drawn: a caret near the end of a long one is scrolled
          // towards a bottom that is still an estimate, so the move is
          // clamped short and the next round carries on from there.
          if (rounds > 1 && Math.abs(drift) >= 1) settle(rounds - 1, at, wanted)
        },
      })
    }
    settle(8, head)
    // An image above the caret may be read only after that, and push it down.
    // Wherever it was left, out of sight too, is where it goes back to.
    //
    // After the measure that finds the new height, in the same frame: the
    // editor ends that one by scrolling for what grew above the window, which
    // would come on top of a scroll made during it.
    const held = () => holdsPlace(view, again)
    const again = () =>
      requestAnimationFrame(() => {
        if (!held()) return
        // Where the caret is by now: the note can have been read again since.
        const at = view.state.selection.main.head
        scrollViewportBy(view, drifted(at) ?? 0)
        settle(8, at, held)
      })
    holdPlace(view, again)
    return
  }

  view.requestMeasure({
    read: () => null,
    write: () => {
      if (saved.top) view.scrollDOM.scrollTop = saved.top
      if (saved.pageTop) window.scrollTo(0, saved.pageTop)
    },
  })
}
