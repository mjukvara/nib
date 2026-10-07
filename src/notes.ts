import type { CompletionContext, CompletionResult } from "@codemirror/autocomplete"
import { StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state"
import type { EditorView } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"
import { listNotes, type LinkMap } from "./backend"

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
  view.dispatch({ effects: setNoteIndex.of(await listNotes()) })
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

interface Lookup {
  byPath: Map<string, string>
  byName: Map<string, string>
}

/**
 * Each index's notes by the names a link can use, built once per index.
 *
 * Resolving a link by searching the list is fine for one link, but the
 * backlinks resolve every link in the vault on each redraw of the tree,
 * which a save sets off: searching made that links times notes, seconds
 * on a vault of a thousand notes, with the editor stopped for all of it.
 * The index is replaced rather than changed, so its identity is the key.
 */
const lookups = new WeakMap<string[], Lookup>()

function lookupFor(notes: string[]): Lookup {
  let lookup = lookups.get(notes)
  if (lookup) return lookup
  lookup = { byPath: new Map(), byName: new Map() }
  // Where two notes answer to the same name, the first in the index wins,
  // as it did when the list was searched in order.
  for (const note of notes) {
    const path = stripExtension(note).toLowerCase()
    const name = path.split("/").pop() ?? path
    if (!lookup.byPath.has(path)) lookup.byPath.set(path, note)
    if (!lookup.byName.has(name)) lookup.byName.set(name, note)
  }
  lookups.set(notes, lookup)
  return lookup
}

/** The note a wiki link points at, or null if the vault has no such note. */
export function resolveTarget(notes: string[], target: string): string | null {
  if (!target) return null
  const wanted = stripExtension(target).toLowerCase()
  const { byPath, byName } = lookupFor(notes)
  // `[[Note]]` should also find `folder/Note.md`, the way a flat vault reads.
  return byPath.get(wanted) ?? byName.get(wanted) ?? null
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

export type { LinkMap } from "./backend"
export { loadLinks } from "./backend"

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
