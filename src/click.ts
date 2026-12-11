/**
 * A click puts the cursor where it was pressed, even when the note moves.
 *
 * Moving the cursor changes what the note shows: entering a fenced block
 * brings back its hidden fence line, and leaving a table draws it as a
 * table again, so the lines below shift by a row or more. CodeMirror reads
 * the pointer again on every move while the button is down, so the slight
 * move a hand makes during a click selected from where it was pressed to
 * whatever had shifted under the pointer, and the cursor ended up a row off.
 *
 * Here a press stays a click until the pointer has gone a few pixels from
 * where it was pressed. Past that it is a drag, which selects from where it
 * was pressed to what is under the pointer now, as the editor's own does.
 * Only plain single clicks: double and triple clicks, and clicks with a
 * modifier, keep the editor's own handling.
 */

import { EditorSelection } from "@codemirror/state"
import { EditorView } from "@codemirror/view"

/** How far the pointer may move during a click before it is a drag. */
export const CLICK_SLOP_PX = 5

export const steadyClick = EditorView.mouseSelectionStyle.of((view, press) => {
  if (press.button !== 0 || press.detail > 1) return null
  if (press.shiftKey || press.ctrlKey || press.metaKey || press.altKey) return null
  const start = view.posAndSideAtCoords({ x: press.clientX, y: press.clientY }, false)
  return {
    update(update) {
      if (update.docChanged) start.pos = update.changes.mapPos(start.pos, start.assoc)
    },
    get(event) {
      const moved = Math.max(
        Math.abs(event.clientX - press.clientX),
        Math.abs(event.clientY - press.clientY),
      )
      if (moved <= CLICK_SLOP_PX) return EditorSelection.create([EditorSelection.cursor(start.pos, start.assoc)])
      const cur = view.posAndSideAtCoords({ x: event.clientX, y: event.clientY }, false)
      return EditorSelection.create([
        EditorSelection.range(start.pos, cur.pos, undefined, undefined, cur.assoc),
      ])
    },
  }
})
