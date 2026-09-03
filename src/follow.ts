import { syntaxTree } from "@codemirror/language"
import { Facet, type EditorState, type Extension } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"
import { resolveTarget, notesOf, targetPath, wikiTarget } from "./notes"

/** How the app opens a note. Supplied by the shell, used by the bindings here. */
export const openNoteHandler = Facet.define<(path: string) => void, (path: string) => void>({
  combine: (handlers) => handlers[0] ?? (() => {}),
})

/** Schemes safe to hand to the browser. A note is text from anywhere. */
const EXTERNAL = /^(https?:|mailto:)/i

function linkAt(state: EditorState, pos: number): SyntaxNode | null {
  for (const side of [1, -1] as const) {
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side)
    while (node && node.name !== "WikiLink" && node.name !== "Link") node = node.parent
    if (node) return node
  }
  return null
}

function urlOf(state: EditorState, link: SyntaxNode): string {
  const url = link.getChild("URL")
  return url ? state.doc.sliceString(url.from, url.to).trim() : ""
}

function follow(view: EditorView, pos: number): boolean {
  const link = linkAt(view.state, pos)
  if (!link) return false

  if (link.name === "WikiLink") {
    const target = wikiTarget(view.state, link)
    if (!target) return false
    // An unresolved link still opens: the note is created when it is first
    // edited, which is how a link becomes a note.
    const path = resolveTarget(notesOf(view.state), target) ?? targetPath(target)
    view.state.facet(openNoteHandler)(path)
    return true
  }

  const url = urlOf(view.state, link)
  if (EXTERNAL.test(url)) {
    // A note is ordinary text, so anything but a known-safe scheme is left
    // alone rather than handed to the browser.
    window.open(url, "_blank", "noopener,noreferrer")
    return true
  }
  if (url.endsWith(".md")) {
    view.state.facet(openNoteHandler)(url)
    return true
  }
  return false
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
      const span = (event.target as HTMLElement | null)?.closest(".cm-md-wikilink, .cm-md-link")
      const pos = span ? view.posAtDOM(span) : view.posAtCoords({ x: event.clientX, y: event.clientY })
      if (pos === null) return false
      return follow(view, pos)
    },
  }),
  keymap.of([
    { key: "Mod-Enter", run: (view) => follow(view, view.state.selection.main.head) },
  ]),
]
