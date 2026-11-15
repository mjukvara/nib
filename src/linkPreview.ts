import { syntaxTree } from "@codemirror/language"
import { Facet, type Extension } from "@codemirror/state"
import { hoverTooltip, type EditorView, type Tooltip } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"
import { notesOf, resolveTarget, wikiTarget } from "./notes"

/** The start of a note, as much as a preview shows, or null if unreadable. */
export type NoteStart = (path: string) => Promise<string | null>

export const noteStartSource = Facet.define<NoteStart, NoteStart>({
  combine: (sources) => sources[0] ?? (async () => null),
})

/** About ten lines of a note: enough to tell what it is, not to read it. */
export const LINK_PREVIEW_CHARS = 600

const stripExtension = (path: string) => path.replace(/\.md$/, "")

function wikiLinkAt(view: EditorView, pos: number, side: -1 | 1): SyntaxNode | null {
  let node: SyntaxNode | null = syntaxTree(view.state).resolveInner(pos, side)
  while (node && node.name !== "WikiLink") node = node.parent
  return node
}

/**
 * Hovering a `[[link]]` shows the start of the note it names, without opening
 * it. Nothing shows for a link to a note that does not exist yet: there is
 * nothing to show, and following it is how the note gets made.
 *
 * A screen without hover gets nothing. A long press there already selects
 * text and opens the system's menu, and a tap follows the link anyway.
 */
export const linkPreview: Extension = hoverTooltip(
  async (view, pos, side): Promise<Tooltip | null> => {
    if (matchMedia("(hover: none)").matches) return null
    const link = wikiLinkAt(view, pos, side)
    if (!link) return null
    const path = resolveTarget(notesOf(view.state), wikiTarget(view.state, link))
    if (!path) return null
    const start = await view.state.facet(noteStartSource)(path).catch(() => null)
    if (start === null) return null
    return {
      pos: link.from,
      end: link.to,
      above: false,
      create() {
        const dom = document.createElement("div")
        dom.className = "nib-link-preview"
        const title = document.createElement("div")
        title.className = "nib-link-preview-title"
        title.textContent = stripExtension(path)
        const text = document.createElement("div")
        text.className = "nib-link-preview-text"
        if (start.trim()) {
          const cut = start.length > LINK_PREVIEW_CHARS
          text.textContent = cut ? `${start.slice(0, LINK_PREVIEW_CHARS).trimEnd()}…` : start
        } else {
          text.textContent = "Empty note"
          text.classList.add("is-empty")
        }
        dom.append(title, text)
        return { dom }
      },
    }
  },
  { hideOnChange: true },
)
