import { syntaxTree } from "@codemirror/language"
import {
  StateField,
  type EditorState,
  type Extension,
  type Range,
  type Transaction,
} from "@codemirror/state"
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view"
import type { SyntaxNodeRef } from "@lezer/common"
import { touchesSelection } from "./reveal"
import { HorizontalRuleWidget, TableWidget, parseTable } from "./widgets"

/**
 * Block-level live preview.
 *
 * This is a StateField rather than a ViewPlugin because CodeMirror refuses
 * block decorations from plugins -- they change the document's block layout,
 * so it needs them before it measures. The cost is that there is no viewport
 * to restrict the walk to. Instead, a change rebuilds only the blocks it can
 * have changed: those the edit or the selection, before or after, touches,
 * and whatever the edit reparsed differently after itself. See `update`.
 *
 * Block replacements are deliberately *not* atomic. Leaving them enterable is
 * what lets the cursor move into a rendered table or past a hidden fence and
 * reveal the source, rather than skipping over the block entirely.
 */

function hideLine(state: EditorState, pos: number): Range<Decoration> {
  const line = state.doc.lineAt(pos)
  return Decoration.replace({ block: true }).range(line.from, line.to)
}

/** Blocks that hold other blocks, which a rendered block may sit inside. */
const CONTAINERS = new Set(["Document", "Blockquote", "BulletList", "OrderedList", "ListItem"])

/**
 * Decorations for every block on the lines from `from` to `to`, and the
 * stretch they cover: those lines, and every line of the blocks found there.
 *
 * Whole lines, because the decorations are: one beside a block that only
 * reaches part of a line must still be found by the block it belongs to.
 */
function build(
  state: EditorState,
  from = 0,
  to = state.doc.length,
): { deco: Range<Decoration>[]; from: number; to: number } {
  from = state.doc.lineAt(from).from
  to = state.doc.lineAt(to).to
  const deco: Range<Decoration>[] = []
  let coveredFrom = from
  let coveredTo = to
  const cover = (node: SyntaxNodeRef) => {
    coveredFrom = Math.min(coveredFrom, state.doc.lineAt(node.from).from)
    coveredTo = Math.max(coveredTo, state.doc.lineAt(node.to).to)
  }

  syntaxTree(state).iterate({
    from,
    to,
    enter: (node) => {
      switch (node.name) {
        case "FencedCode": {
          cover(node)
          if (touchesSelection(state, node.from, node.to)) return false
          // Hide the fence lines, not the block: the code stays real text so
          // it can be selected, copied and highlighted.
          for (const mark of node.node.getChildren("CodeMark")) {
            deco.push(hideLine(state, mark.from))
          }
          return false
        }

        case "HorizontalRule": {
          cover(node)
          if (touchesSelection(state, node.from, node.to)) return false
          const line = state.doc.lineAt(node.from)
          deco.push(
            Decoration.replace({ block: true, widget: new HorizontalRuleWidget() }).range(
              line.from,
              line.to,
            ),
          )
          return false
        }

        case "Table": {
          cover(node)
          if (touchesSelection(state, node.from, node.to)) return false
          const table = parseTable(state, node.node)
          if (!table) return false
          deco.push(
            Decoration.replace({ block: true, widget: new TableWidget(table) }).range(
              state.doc.lineAt(node.from).from,
              state.doc.lineAt(node.to).to,
            ),
          )
          return false
        }

        default:
          if (!node.type.is("Block") || CONTAINERS.has(node.name)) return
          // A block that holds no others. What it is can change from outside
          // it -- a line of dashes under a table makes the table a heading --
          // so it counts as covered, all of it.
          cover(node)
          return false
      }
    },
  })

  return { deco, from: coveredFrom, to: coveredTo }
}

/**
 * Where, after an edit that ends at `to` in the new document and at `toA` in
 * the old one, the two trees agree again: the start of the first top-level
 * block after it that both have, of the same type and over the same text.
 *
 * Markdown is parsed top-down, and between two top-level blocks the parser
 * holds nothing but its position. So once both trees have a block start and
 * end in the same place, the text after it being the same, so is everything
 * after it. Until then the edit may have reparsed anything, as typing an
 * opening fence turns the rest of the note into code.
 */
function settled(tr: Transaction, to: number, toA: number): number {
  let now = syntaxTree(tr.state).topNode.childAfter(to)
  while (now && now.from <= to) now = now.nextSibling
  let was = syntaxTree(tr.startState).topNode.childAfter(toA)
  while (was && was.from <= toA) was = was.nextSibling

  while (now && was) {
    const wasFrom = tr.changes.mapPos(was.from)
    if (now.from < wasFrom) now = now.nextSibling
    else if (wasFrom < now.from) was = was.nextSibling
    else if (now.to === tr.changes.mapPos(was.to) && now.type === was.type) return now.from
    else {
      now = now.nextSibling
      was = was.nextSibling
    }
  }
  return tr.state.doc.length
}

/** The stretches of the new document whose blocks may need building again. */
function stale(tr: Transaction): { from: number; to: number }[] {
  const ranges: { from: number; to: number }[] = []
  if (tr.docChanged) {
    let from = tr.state.doc.length
    let to = 0
    let fromA = tr.startState.doc.length
    let toA = 0
    tr.changes.iterChangedRanges((changedFromA, changedToA, fromB, toB) => {
      from = Math.min(from, fromB)
      to = Math.max(to, toB)
      fromA = Math.min(fromA, changedFromA)
      toA = Math.max(toA, changedToA)
    })
    ranges.push({ from, to: settled(tr, to, toA) })

    // The blocks the edit was in before it. One may have shrunk away from the
    // edit, as a table split in two, and so no longer touch it or the
    // selection, while what it renders as has changed.
    const was = build(tr.startState, fromA, toA)
    ranges.push({ from: tr.changes.mapPos(was.from, -1), to: tr.changes.mapPos(was.to, 1) })

    // Past where either tree stops, the parser has got further or not as far
    // as before, so what is there cannot be compared.
    const parsed = Math.min(
      tr.changes.mapPos(syntaxTree(tr.startState).length),
      syntaxTree(tr.state).length,
    )
    if (parsed < tr.state.doc.length) ranges.push({ from: parsed, to: tr.state.doc.length })
  }
  // Whether a block is rendered depends on whether the selection touches it,
  // so the blocks it left and the blocks it reached both change.
  if (tr.docChanged || !tr.startState.selection.eq(tr.state.selection)) {
    for (const r of tr.startState.selection.ranges)
      ranges.push({ from: tr.changes.mapPos(r.from, -1), to: tr.changes.mapPos(r.to, 1) })
    for (const r of tr.state.selection.ranges) ranges.push({ from: r.from, to: r.to })
  }

  ranges.sort((a, b) => a.from - b.from)
  const merged: { from: number; to: number }[] = []
  for (const r of ranges) {
    const last = merged[merged.length - 1]
    if (last && r.from <= last.to) last.to = Math.max(last.to, r.to)
    else merged.push({ ...r })
  }
  return merged
}

/** Exported so tests can inspect the decorations without a rendered view. */
export const blockField = StateField.define<DecorationSet>({
  create: (state) => Decoration.set(build(state).deco, true),
  update(value, tr) {
    // The parser moved on without an edit, having got further through a
    // long note: blocks may have appeared anywhere, so build them all.
    if (!tr.docChanged && syntaxTree(tr.state) !== syntaxTree(tr.startState))
      return Decoration.set(build(tr.state).deco, true)

    let deco = value.map(tr.changes)
    for (const { from, to } of stale(tr)) {
      const fresh = build(tr.state, from, to)
      deco = deco.update({
        filter: () => false,
        filterFrom: fresh.from,
        filterTo: fresh.to,
        add: fresh.deco,
        sort: true,
      })
    }
    return deco
  },
  provide: (field) => EditorView.decorations.from(field),
})

/** The whole build, for tests to compare the field's updates against. */
export function buildBlocks(state: EditorState): DecorationSet {
  return Decoration.set(build(state).deco, true)
}

export const blockPreview: Extension = [blockField]

/** Whether a block widget covers this node, so inline passes can skip it. */
export function blockRendered(state: EditorState, from: number, to: number): boolean {
  return !touchesSelection(state, from, to)
}
