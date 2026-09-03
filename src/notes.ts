import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete"
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"

/**
 * The list of notes in the vault, as editor state.
 *
 * It lives in a StateField rather than a module variable so that arriving
 * late still repaints: decorations rebuild when the field changes, which is
 * what turns a link from unresolved to resolved once the index loads.
 */
export const setNoteIndex = StateEffect.define<string[]>()

export const noteIndexField = StateField.define<string[]>({
  create: () => [],
  update(value, tr) {
    for (const effect of tr.effects) if (effect.is(setNoteIndex)) return effect.value
    return value
  },
})

export const noteIndex: Extension = [noteIndexField]

export function notesOf(state: EditorState): string[] {
  return state.field(noteIndexField, false) ?? []
}

export async function loadNoteIndex(view: EditorView): Promise<void> {
  const res = await fetch("/api/notes")
  if (!res.ok) return
  view.dispatch({ effects: setNoteIndex.of(await res.json()) })
}

/** The text between `[[` and `]]`. */
export function wikiTarget(state: EditorState, node: SyntaxNode): string {
  const marks = node.getChildren("WikiLinkMark")
  if (marks.length < 2) return ""
  return state.doc.sliceString(marks[0].to, marks[1].from).trim()
}

const stripExtension = (path: string) => path.replace(/\.md$/, "")

/** The note a wiki link points at, or null if the vault has no such note. */
export function resolveTarget(notes: string[], target: string): string | null {
  if (!target) return null
  const wanted = stripExtension(target).toLowerCase()
  const exact = notes.find((note) => stripExtension(note).toLowerCase() === wanted)
  if (exact) return exact
  // `[[Note]]` should also find `folder/Note.md`, the way a flat vault reads.
  const byName = notes.find(
    (note) => stripExtension(note.split("/").pop() ?? "").toLowerCase() === wanted,
  )
  return byName ?? null
}

/** The path a link should create if followed while unresolved. */
export function targetPath(target: string): string {
  return stripExtension(target) + ".md"
}

export function completeWikiLink(context: CompletionContext): CompletionResult | null {
  const before = context.matchBefore(/\[\[[^\]\n]*/)
  if (!before) return null

  return {
    from: before.from + 2,
    options: notesOf(context.state).map((note) => ({
      label: stripExtension(note),
      type: "text",
    })),
    validFor: /^[^\]\n]*$/,
  }
}
