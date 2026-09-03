import { EditorSelection, type EditorState } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import { blockField } from "./blocks"

/**
 * The position to land on when a vertical move would step clean over a
 * replaced block, or null if it would not.
 *
 * Kept free of the view so it can be tested without layout.
 */
export function blockToEnter(
  state: EditorState,
  from: number,
  to: number,
  forward: boolean,
): number | null {
  let landing: number | null = null
  state.field(blockField).between(from, to, (blockFrom, blockTo) => {
    // Only blocks the move would clear entirely; a partly covered one is
    // already being entered.
    if (blockFrom < from || blockTo > to) return undefined
    if (forward) {
      landing = blockFrom
      return false // nearest one wins going down
    }
    landing = blockTo // going up, keep the last, which is the nearest
    return undefined
  })
  return landing
}

function enterBlock(view: EditorView, forward: boolean): boolean {
  const range = view.state.selection.main
  if (!range.empty) return false

  const target = view.moveVertically(range, forward).head
  const from = Math.min(range.head, target)
  const to = Math.max(range.head, target)
  const landing = blockToEnter(view.state, from, to, forward)
  if (landing === null) return false

  view.dispatch({ selection: EditorSelection.cursor(landing), scrollIntoView: true })
  return true
}

/**
 * Land on a rendered block instead of stepping over it.
 *
 * A replaced block draws no text for vertical motion to stop at, so the
 * default commands move straight past it and the positions inside are
 * reachable only by clicking.
 */
export const enterBlockOnArrow = keymap.of([
  { key: "ArrowDown", run: (view) => enterBlock(view, true) },
  { key: "ArrowUp", run: (view) => enterBlock(view, false) },
])
