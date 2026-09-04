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

/**
 * The note a wiki link names: the text between `[[` and either the alias
 * pipe or `]]`.
 *
 * With a well formed alias the pipe is its own mark, so the slice is already
 * just the target. Splitting again catches the half-typed shapes -- `[[x|]]`
 * on the way to an alias -- where the pipe is still ordinary text.
 */
export function wikiTarget(state: EditorState, node: SyntaxNode): string {
  const marks = node.getChildren("WikiLinkMark")
  if (marks.length < 2) return ""
  return state.doc.sliceString(marks[0].to, marks[1].from).split("|")[0].trim()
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
  // Past the pipe the text is an alias, which is prose, not a note name.
  if (before.text.includes("|")) return null

  return {
    from: before.from + 2,
    options: notesOf(context.state).map((note) => ({
      label: stripExtension(note),
      type: "text",
    })),
    validFor: /^[^\]\n]*$/,
  }
}

/** Wiki-link targets found in each note, as note -> targets. */
export type LinkMap = Record<string, string[]>

export async function loadLinks(): Promise<LinkMap> {
  const res = await fetch("/api/links")
  if (!res.ok) return {}
  return (await res.json()) as LinkMap
}

/**
 * The notes that link to `target`.
 *
 * Targets are resolved the same way following a link resolves them, so a
 * link written `[[todo]]` counts as a mention of `TODO.md`.
 */
export function backlinksFor(links: LinkMap, notes: string[], target: string): string[] {
  return Object.entries(links)
    .filter(([from, targets]) => from !== target && targets.some((t) => resolveTarget(notes, t) === target))
    .map(([from]) => from)
    .sort((a, b) => a.localeCompare(b))
}
