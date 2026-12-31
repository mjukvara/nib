import type { Completion, CompletionContext, CompletionResult } from "@codemirror/autocomplete"
import { ensureSyntaxTree, syntaxTreeAvailable } from "@codemirror/language"
import { Facet, StateEffect, StateField, type EditorState, type Extension } from "@codemirror/state"
import type { SyntaxNode, Tree } from "@lezer/common"
import type { LinkMap, TagMap } from "./backend"
import { isTagName } from "./tags"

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

/**
 * The note a wiki link names: the text between `[[` and either the alias
 * pipe, which a table has as `\|`, or `]]`.
 *
 * With a well formed alias the pipe is its own mark, so the slice is already
 * just the target. Splitting again catches the half-typed shapes -- `[[x|]]`
 * on the way to an alias -- where the pipe is still ordinary text.
 */
export function wikiTarget(state: EditorState, node: SyntaxNode): string {
  const marks = node.getChildren("WikiLinkMark")
  if (marks.length < 2) return ""
  return state.doc.sliceString(marks[0].to, marks[1].from).replace(/\\?\|.*/, "").trim()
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

/**
 * What to write in a link for it to lead to `note`: its name, or its path if
 * another of `notes` has that name too.
 *
 * The path also where the name alone would find `note` first, as that hangs on
 * where the other one is, and ends once either is moved.
 */
export function linkTo(notes: string[], note: string): string {
  const nameOf = (path: string) => stripExtension(path.split("/").pop() ?? path)
  const name = nameOf(note)
  const shared = notes.some((other) => other !== note && nameOf(other).toLowerCase() === name.toLowerCase())
  return shared ? stripExtension(note) : name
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

/**
 * Every note's tags, as the vault read them last, and the note being edited.
 * Its own tags are left out of the list: a save comes while a tag is still
 * being typed, and the half typed tag would be offered back.
 */
export interface VaultTags {
  tags: TagMap
  note: string
}

export const vaultTags = Facet.define<() => VaultTags, () => VaultTags>({
  combine: (sources) => sources[0] ?? (() => ({ tags: {}, note: "" })),
})

interface Known {
  completion: Completion
  /** The name and what follows each `/` in it, in lower case, to match against. */
  starts: string[]
}

// Built once per read of the vault's tags, which replaces the map rather
// than changing it, and note edited, so typing only filters what is
// already sorted.
const rankings = new WeakMap<TagMap, { note: string; known: Known[] }>()

/** `a/b/c`, `b/c` and `c`: a tag can be found by what follows any `/`. */
function tails(key: string): string[] {
  const parts = key.split("/")
  return parts.map((_, i) => parts.slice(i).join("/"))
}

/**
 * The vault's tags, most used first, then by name. A tag spelt in more than
 * one case is one tag, offered as most of its notes spell it.
 */
function ranked({ tags, note }: VaultTags): Known[] {
  const cached = rankings.get(tags)
  if (cached?.note === note) return cached.known
  const byName = new Map<string, { notes: number; spellings: Map<string, number> }>()
  for (const [path, names] of Object.entries(tags)) {
    if (path === note) continue
    // A note counts once for a tag, however many ways it spells it.
    const counted = new Set<string>()
    for (const name of names) {
      const key = name.toLowerCase()
      const entry = byName.get(key) ?? { notes: 0, spellings: new Map() }
      if (!counted.has(key)) entry.notes += 1
      counted.add(key)
      entry.spellings.set(name, (entry.spellings.get(name) ?? 0) + 1)
      byName.set(key, entry)
    }
  }
  const known = [...byName.entries()]
    .map(([key, { notes, spellings }]) => {
      const label = [...spellings.entries()].reduce((a, b) => (b[1] > a[1] ? b : a))[0]
      const detail = notes === 1 ? "1 note" : `${notes} notes`
      return { notes, completion: { label, detail, type: "keyword" }, starts: tails(key) }
    })
    .sort((a, b) => b.notes - a.notes || a.completion.label.localeCompare(b.completion.label))
    .map(({ completion, starts }) => ({ completion, starts }))
  rankings.set(tags, { note, known })
  return known
}

/**
 * The vault's tags that start with what is typed after a `#`, or whose
 * name after some `/` does. Offered only where the parser reads a tag, so
 * not for a heading's `# `, in code or in a URL's `#fragment`. Nothing is
 * offered once what is typed is a tag the vault has, even one that starts
 * others, so that Enter after a finished tag breaks the line instead of
 * picking a longer one.
 */
export function completeTag(context: CompletionContext): CompletionResult | null | Promise<CompletionResult | null> {
  if (!context.matchBefore(/#[^\s#]+/)) return null
  if (syntaxTreeAvailable(context.state, context.pos)) {
    // Already parsed that far, so this gives the tree at once.
    const tree = ensureSyntaxTree(context.state, context.pos)
    return tree && tagsAt(context, tree)
  }
  return parsedToCursor(context).then((tree) => tree && tagsAt(context, tree))
}

/** How long the parser works at a time while a key may be waiting, in milliseconds. */
const PARSE_SLICE = 20
/** The longest a tag waits for the note to be parsed, in milliseconds. */
const PARSE_LIMIT = 5000

/**
 * The syntax tree once it reaches the cursor, or null if it does not get there.
 *
 * CodeMirror parses a little at a time, so in a long note just opened, or on
 * a slow machine, the tree may not reach a tag being typed yet. Asking only
 * once would then offer nothing until the next letter, and would close a list
 * already showing. The work is done in slices, so no key waits for all of it,
 * and ends once the text changes: the completion asks again then, and the
 * parser goes on from where it got to.
 */
async function parsedToCursor(context: CompletionContext): Promise<Tree | null> {
  const { state, pos, view } = context
  // Without this, CodeMirror would wait for this answer before asking again.
  context.addEventListener("abort", () => {}, { onDocChange: true })
  const end = performance.now() + PARSE_LIMIT
  for (;;) {
    // The state itself goes on holding the tree it was made with.
    const tree = ensureSyntaxTree(state, pos, PARSE_SLICE)
    if (tree || performance.now() > end) return tree
    await new Promise((resume) => setTimeout(resume))
    // Another note may have been opened, which aborts nothing.
    if (context.aborted || (view && view.state.doc !== state.doc)) return null
  }
}

function tagsAt(context: CompletionContext, tree: Tree): CompletionResult | null {
  const node = tree.resolveInner(context.pos, -1)
  if (node.name !== "Tag" || node.to !== context.pos) return null
  // In an unclosed `[[`, the text is a note's name, which the links offer.
  if (context.matchBefore(/\[\[[^\]\n]*/)) return null
  return tagsFrom(context, node.from + 1)
}

/** The tags to offer for the name typed from `from` to the cursor, in what is known to be a tag. */
function tagsFrom(context: CompletionContext, from: number): CompletionResult | null {
  const typed = context.state.sliceDoc(from, context.pos).toLowerCase()
  const options: Completion[] = []
  for (const { completion, starts } of ranked(context.state.facet(vaultTags)())) {
    if (starts[0] === typed) return null
    if (starts.some((start) => start.startsWith(typed))) options.push(completion)
  }
  if (!options.length) return null
  return {
    from,
    options,
    // Ordered here, by use; CodeMirror's own ranking would put case first.
    filter: false,
    // Narrows the list as the name is typed on. Without it, CodeMirror has no
    // answer after each letter until it has asked again, a tenth of a second
    // or more later, and a tap on a tag in the list does nothing till then.
    update: (_, from, to, context) =>
      context.state.sliceDoc(from - 1, from) === "#" && isTagName(context.state.sliceDoc(from, to))
        ? tagsFrom(context, from)
        : null,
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
