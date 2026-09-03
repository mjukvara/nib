import type { EditorState } from "@codemirror/state"

/**
 * Whether the selection touches `[from, to]`, counting both edges.
 *
 * Adjacency has to count, or syntax stays hidden when the cursor sits just
 * after the node it belongs to and the caret appears to be inside invisible
 * text.
 */
export function touchesSelection(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from)
}
