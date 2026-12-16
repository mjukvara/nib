import { forceParsing } from "@codemirror/language"
import { EditorSelection } from "@codemirror/state"
import { cursorShown, holdPlace, holdsPlace } from "./inSight"
import { readStored, vaultKey, writeStored } from "./storage"
import type { EditorView } from "@codemirror/view"

/**
 * Where you were in a note, remembered across reloads.
 *
 * Following an external link leaves the page entirely, so coming back is a
 * fresh load with the cursor at 0. This keeps the caret and what was on
 * screen per note in localStorage.
 */
interface Position {
  anchor: number
  head: number
  /** Where the caret sat on screen. Survives the note above it changing height. */
  caretTop: number | null
  /**
   * The line at the top of the window and where its top was, when the caret was
   * out of the window. The distance to the caret does not say what was on
   * screen then: the lines between are not drawn again when the note is
   * opened, so how high they are is a guess.
   */
  line?: { from: number; top: number } | null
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

const lineTop = (view: EditorView, at: number) => view.documentTop + view.lineBlockAt(at).top

function topLine(view: EditorView) {
  const { from } = view.lineBlockAtHeight(-view.documentTop)
  return { from, top: lineTop(view, from) }
}

export function savePosition(note: string, view: EditorView) {
  const { anchor, head } = view.state.selection.main
  const caretTop = view.coordsAtPos(head)?.top ?? null
  const caretShown = caretTop !== null && caretTop >= 0 && caretTop < window.innerHeight
  const position: Position = { anchor, head, caretTop, line: caretShown ? null : topLine(view) }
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

  const { caretTop, line } = saved
  if (caretTop === null && !line) return

  // Put the caret back where it was on screen, or the line at the top of the
  // window if the caret was not on it. Anchoring to either rather than to a
  // scroll offset means the note above it having another height than it had
  // then does not shift it.
  //
  // Measure where that is and move by the difference, repeatedly. The first
  // measurement is against estimated heights for lines that have never been
  // rendered, so it lands close rather than right; once it is close the lines
  // are real and the next pass is exact. Two or three rounds is enough, and
  // each is one measure cycle.
  //
  // Deliberately not `scrollIntoView`: its effect is applied in the next
  // measure cycle, after this one, and would overwrite the correction.
  const doc = view.state.doc
  const drifted = () => {
    if (line) return lineTop(view, Math.min(line.from, view.state.doc.length)) - line.top
    // Where the caret is by now: the note can have been read again since.
    const top = view.coordsAtPos(view.state.selection.main.head)?.top
    return top === undefined ? null : top - caretTop!
  }
  const settle = (rounds: number, wanted: () => boolean) => {
    view.requestMeasure({
      read: drifted,
      write: (drift) => {
        if (drift === null || !wanted()) return
        scrollViewportBy(view, drift)
        // Stop when it has stopped moving rather than after a set number
        // of goes. How many it takes depends on how much of the note had
        // never been drawn: a caret near the end of a long one is scrolled
        // towards a bottom that is still an estimate, so the move is
        // clamped short and the next round carries on from there.
        if (Math.abs(drift) < 1) lookAgain()
        else if (rounds > 1) settle(rounds - 1, wanted)
      },
    })
  }
  // An image above may be read only after that, and push it down. Wherever it
  // was left, a caret out of sight too, is where it goes back to.
  //
  // After the measure that finds the new height, in the same frame: the
  // editor ends that one by scrolling for what grew above the window, which
  // would come on top of a scroll made during it.
  //
  // The caret moves along with an edit, but the line is only known by its
  // place in the text as it was opened.
  const held = () => holdsPlace(view, again) && (!line || view.state.doc === doc)
  const again = () =>
    requestAnimationFrame(() => {
      const drift = held() ? drifted() : null
      if (drift === null || Math.abs(drift) < 1) return
      scrollViewportBy(view, drift)
      settle(8, held)
    })
  // The same scroll of the editor's can follow the rounds above, which draw
  // lines for the first time. Not for ever, should the two never agree.
  let looks = 5
  const lookAgain = () => {
    if (looks-- > 0) again()
  }
  holdPlace(view, again)
  // The first measure can come after something was typed, which scrolled to the
  // cursor. That is where the note belongs then.
  settle(8, () => !cursorShown(view))
}
