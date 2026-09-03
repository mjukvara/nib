import { syntaxTree } from "@codemirror/language"
import { Facet, type EditorState, type Extension } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"
import { resolveTarget, notesOf, targetPath, wikiTarget } from "./notes"

/** How the app opens a note. Supplied by the shell, used by the bindings here. */
export const openNoteHandler = Facet.define<(path: string) => void, (path: string) => void>({
  combine: (handlers) => handlers[0] ?? (() => {}),
})

function wikiLinkAt(state: EditorState, pos: number): SyntaxNode | null {
  for (const side of [1, -1] as const) {
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side)
    while (node && node.name !== "WikiLink") node = node.parent
    if (node) return node
  }
  return null
}

function follow(view: EditorView, pos: number): boolean {
  const link = wikiLinkAt(view.state, pos)
  if (!link) return false

  const target = wikiTarget(view.state, link)
  if (!target) return false

  // An unresolved link still opens: the note is created when it is first
  // edited, which is how a link becomes a note.
  const path = resolveTarget(notesOf(view.state), target) ?? targetPath(target)
  view.state.facet(openNoteHandler)(path)
  return true
}

/**
 * Following is bound to the modifier, not to a plain click or Enter.
 *
 * Both of those already mean something inside a link here -- a click puts the
 * cursor in it, and Enter breaks the line -- and a link is ordinary text that
 * has to stay editable.
 */
export const followWikiLink: Extension = [
  EditorView.domEventHandlers({
    mousedown(event, view) {
      if (!event.metaKey && !event.ctrlKey) return false
      // Prefer the DOM over the coordinates. `posAtCoords` depends on the
      // height map being right, and anything that renders at a size the
      // editor has not measured yet -- an image, most obviously -- throws it
      // off for every line below it.
      const span = (event.target as HTMLElement | null)?.closest(".cm-md-wikilink")
      const pos = span ? view.posAtDOM(span) : view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (pos === null) return false
      return follow(view, pos)
    },
  }),
  keymap.of([
    { key: "Mod-Enter", run: (view) => follow(view, view.state.selection.main.head) },
  ]),
]
