import { syntaxTree } from "@codemirror/language"
import { Facet, type EditorState, type Extension } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"
import { resolveTarget, notesOf, targetPath, wikiTarget } from "./notes"
import { linkTarget } from "./linkTarget"
import { refuseThisPaste } from "./middle"
import { parseFor } from "./parse"
import { touchesSelection } from "./reveal"
import { tagName } from "./tags"
import { vaultPath } from "./vaultPath"

export type OpenNote = (path: string, newTab: boolean) => void
export type OpenUrl = (url: string, newTab: boolean) => void
export type OpenTag = (tag: string) => void

/** How the app opens things. Supplied by the shell, used by the bindings here. */
export const openNoteHandler = Facet.define<OpenNote, OpenNote>({
  combine: (handlers) => handlers[0] ?? (() => {}),
})

export const openUrlHandler = Facet.define<OpenUrl, OpenUrl>({
  combine: (handlers) => handlers[0] ?? (() => {}),
})

export const openTagHandler = Facet.define<OpenTag, OpenTag>({
  combine: (handlers) => handlers[0] ?? (() => {}),
})

/** The path of the note in the editor, which a markdown link's URL counts from. */
export const noteShowing = Facet.define<() => string, () => string>({
  combine: (sources) => sources[0] ?? (() => ""),
})

/** Schemes safe to hand to the browser. A note is text from anywhere. */
const EXTERNAL = /^(https?:|mailto:)/i

const LINK_SELECTOR = ".cm-md-wikilink, .cm-md-link, .cm-md-tag"

const PRIMARY = 0
const MIDDLE = 1

/**
 * `URL` on its own is a bare autolink; `Autolink` is the `<…>` form. A tag
 * is followed as a link is, to the notes that have it.
 */
const LINK_NODES = new Set(["Tag", "WikiLink", "Link", "Autolink", "URL"])

/** What every one of them is written with: a bracket, a tag's `#`, or an address's `://`, `www.` or `@`. */
const LINK_WRITTEN = /[[<#@]|:\/\/|www\./i

/** The `[text](target)` that an address in its text belongs to, which leads elsewhere. */
function linkAround(address: SyntaxNode): SyntaxNode | null {
  if (address.name !== "URL" && address.name !== "Autolink") return null
  let node = address.parent
  while (node && !(node.name === "Link" && linkTarget(node))) node = node.parent
  return node
}

function linkAt(state: EditorState, pos: number): SyntaxNode | null {
  for (const side of [1, -1] as const) {
    let node: SyntaxNode | null = syntaxTree(state).resolveInner(pos, side)
    while (node && !LINK_NODES.has(node.name)) node = node.parent
    if (node) return linkAround(node) ?? node
  }
  return null
}

function urlOf(state: EditorState, link: SyntaxNode): string {
  const url = link.name === "URL" ? link : (linkTarget(link) ?? link.getChild("URL"))
  const text = url ? state.doc.sliceString(url.from, url.to).trim() : ""
  // GFM autolinks a bare `www.`, which is not a scheme the browser accepts.
  return /^www\./i.test(text) ? `https://${text}` : text
}

function follow(view: EditorView, link: SyntaxNode, newTab: boolean): boolean {
  if (link.name === "Tag") {
    // A list of notes is not a note, so there is no new tab to open it in.
    view.state.facet(openTagHandler)(tagName(view.state.doc.sliceString(link.from, link.to)))
    return true
  }

  if (link.name === "WikiLink") {
    const target = wikiTarget(view.state, link)
    if (!target) return false
    // An unresolved link still opens: the note is created when it is first
    // edited, which is how a link becomes a note.
    const path = resolveTarget(notesOf(view.state), target) ?? targetPath(target)
    view.state.facet(openNoteHandler)(path, newTab)
    return true
  }

  const url = urlOf(view.state, link)
  if (EXTERNAL.test(url)) {
    view.state.facet(openUrlHandler)(url, newTab)
    return true
  }
  const path = vaultPath(view.state.facet(noteShowing)(), url)
  if (path?.endsWith(".md")) {
    view.state.facet(openNoteHandler)(path, newTab)
    return true
  }
  return false
}

function followAt(view: EditorView, pos: number, newTab: boolean): boolean {
  parseFor(view, [pos], LINK_WRITTEN)
  const link = linkAt(view.state, pos)
  if (!link) return false
  return follow(view, link, newTab)
}

export const followLink: Extension = [
  EditorView.domEventHandlers({
    mousedown(event, view) {
      const span = (event.target as HTMLElement | null)?.closest(LINK_SELECTOR)
      if (!span) return false

      // Prefer the DOM over the coordinates: `posAtDOM` does not depend on
      // the height map being right.
      const pos = view.posAtDOM(span)
      const link = linkAt(view.state, pos)
      if (!link) return false

      // Middle click opens in a new tab, as it does on any other link.
      // Claiming the press stops an engine that pastes on it; one that
      // pastes after the release, into the note just opened, is refused
      // there.
      if (event.button === MIDDLE) {
        event.preventDefault()
        if (!follow(view, link, true)) return false
        refuseThisPaste()
        return true
      }

      // Right click belongs to the context menu.
      if (event.button !== PRIMARY) return false

      // A click inside a link the cursor is already in is for editing it,
      // not for following it. Otherwise a link could never be repositioned
      // in with the mouse at all. Only while the note has the focus, where
      // the cursor shows: a note just opened, or one a phone's keyboard has
      // left, has its cursor out of sight, and a tag at the start of it could
      // never be followed by a tap.
      if (view.hasFocus && touchesSelection(view.state, link.from, link.to)) return false

      return follow(view, link, event.metaKey || event.ctrlKey)
    },

    // Some browsers paste the primary selection on the click rather than on
    // the press, so the click has to be claimed as well.
    auxclick(event) {
      if (event.button !== MIDDLE) return false
      const span = (event.target as HTMLElement | null)?.closest(LINK_SELECTOR)
      if (!span) return false
      event.preventDefault()
      return true
    },
  }),
  keymap.of([
    {
      key: "Mod-Enter",
      run: (view) => followAt(view, view.state.selection.main.head, false),
    },
  ]),
]
