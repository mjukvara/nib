import { syntaxTree } from "@codemirror/language"
import {
  StateField,
  type EditorState,
  type Extension,
  type Range,
} from "@codemirror/state"
import { Decoration, EditorView, type DecorationSet } from "@codemirror/view"
import { touchesSelection } from "./reveal"
import { HorizontalRuleWidget, TableWidget, parseTable } from "./widgets"

/**
 * Block-level live preview.
 *
 * This is a StateField rather than a ViewPlugin because CodeMirror refuses
 * block decorations from plugins -- they change the document's block layout,
 * so it needs them before it measures. The cost is that there is no viewport
 * to restrict the walk to, and the whole tree is scanned on every change.
 *
 * Block replacements are deliberately *not* atomic. Leaving them enterable is
 * what lets the cursor move into a rendered table or past a hidden fence and
 * reveal the source, rather than skipping over the block entirely.
 */

function hideLine(state: EditorState, pos: number): Range<Decoration> {
  const line = state.doc.lineAt(pos)
  return Decoration.replace({ block: true }).range(line.from, line.to)
}

function build(state: EditorState): DecorationSet {
  const deco: Range<Decoration>[] = []

  syntaxTree(state).iterate({
    enter: (node) => {
      switch (node.name) {
        case "FencedCode": {
          if (touchesSelection(state, node.from, node.to)) return false
          // Hide the fence lines, not the block: the code stays real text so
          // it can be selected, copied and highlighted.
          for (const mark of node.node.getChildren("CodeMark")) {
            deco.push(hideLine(state, mark.from))
          }
          return false
        }

        case "HorizontalRule": {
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
          return
      }
    },
  })

  return Decoration.set(deco, true)
}

/** Exported so tests can inspect the decorations without a rendered view. */
export const blockField = StateField.define<DecorationSet>({
  create: (state) => build(state),
  update(value, tr) {
    const selectionMoved = !tr.startState.selection.eq(tr.state.selection)
    const treeChanged = syntaxTree(tr.state) !== syntaxTree(tr.startState)
    if (tr.docChanged || selectionMoved || treeChanged) return build(tr.state)
    return value.map(tr.changes)
  },
  provide: (field) => EditorView.decorations.from(field),
})

export const blockPreview: Extension = [blockField]

/** Whether a block widget covers this node, so inline passes can skip it. */
export function blockRendered(state: EditorState, from: number, to: number): boolean {
  return !touchesSelection(state, from, to)
}
