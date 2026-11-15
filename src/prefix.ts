import type { EditorState, Line } from "@codemirror/state"
import type { Command } from "@codemirror/view"

/**
 * What a line starts with: a heading's hashes, a list item's marker, a task's
 * box. The phone's bar has a button for each, and each toggles its own kind
 * over the lines the selection touches.
 *
 * These are read from the line's text rather than the syntax tree, since
 * what is being changed is a few characters at the start of a line, and a
 * line typed a moment ago with `- ` and nothing after is already meant as a
 * list item even where the parser may not agree yet.
 */

type Kind = "plain" | "heading" | "list" | "task"

interface Prefix {
  kind: Kind
  /** The whitespace before the rest. */
  indent: string
  /** `-`, `*`, `+`, or a number with its `.` or `)`, for a list item or a task. */
  marker: string
  /** 1 to 6 for a heading. */
  level: number
  /** How many characters of the line the prefix covers. */
  length: number
}

const HEADING = /^(#{1,6})(?:[ \t]+|$)/
const ITEM = /^([-*+]|\d+[.)])(?:[ \t]+|$)/
const BOX = /^\[[ xX]\](?:[ \t]+|$)/

function prefixOf(text: string): Prefix {
  const indent = /^[ \t]*/.exec(text)![0]
  const rest = text.slice(indent.length)
  const heading = HEADING.exec(rest)
  if (heading) {
    return { kind: "heading", indent, marker: "", level: heading[1].length, length: indent.length + heading[0].length }
  }
  const item = ITEM.exec(rest)
  if (item) {
    const box = BOX.exec(rest.slice(item[0].length))
    const length = indent.length + item[0].length + (box ? box[0].length : 0)
    return { kind: box ? "task" : "list", indent, marker: item[1], level: 0, length }
  }
  return { kind: "plain", indent, marker: "", level: 0, length: indent.length }
}

/**
 * The lines the selection touches, each once. A selection that ends at the
 * very start of a line does not take that line along, and blank lines in a
 * selection of several are left as they are, unless every line is blank,
 * which is a cursor on an empty line asking to start one.
 */
function touched(state: EditorState): Line[] {
  const lines = new Map<number, Line>()
  for (const range of state.selection.ranges) {
    const first = state.doc.lineAt(range.from).number
    let last = state.doc.lineAt(range.to).number
    if (last > first && state.doc.line(last).from === range.to) last--
    for (let number = first; number <= last; number++) lines.set(number, state.doc.line(number))
  }
  const all = [...lines.values()].sort((a, b) => a.number - b.number)
  const written = all.filter((line) => line.text.trim() !== "")
  return written.length ? written : all
}

/** The line's prefix rewritten as `kind`, keeping its indent and marker where they fit. */
function written(prefix: Prefix, kind: Kind, level: number): string {
  // A heading indented four spaces is code, so a heading starts the line.
  if (kind === "heading") return `${"#".repeat(level)} `
  const indent = prefix.kind === "heading" ? "" : prefix.indent
  const marker = prefix.marker || "-"
  if (kind === "list") return `${indent}${marker} `
  if (kind === "task") return `${indent}${marker} [ ] `
  return indent
}

/**
 * Rewrite the prefix of every touched line as `decide` says, in one change
 * that undoes in one step. The cursor stays with the text after the prefix,
 * so on an empty line it ends up after the new marker, ready to type.
 */
function rewrite(decide: (prefixes: Prefix[]) => { kind: Kind; level: number; keep: (p: Prefix) => boolean }): Command {
  return (view) => {
    const { state } = view
    const lines = touched(state)
    const prefixes = lines.map((line) => prefixOf(line.text))
    const { kind, level, keep } = decide(prefixes)
    const changes = lines.flatMap((line, i) => {
      const prefix = prefixes[i]
      if (keep(prefix)) return []
      const insert = written(prefix, kind, level)
      if (insert === line.text.slice(0, prefix.length)) return []
      return [{ from: line.from, to: line.from + prefix.length, insert }]
    })
    if (!changes.length) return false
    const set = state.changes(changes)
    view.dispatch({
      changes: set,
      selection: state.selection.map(set, 1),
      scrollIntoView: true,
      userEvent: "input.format",
    })
    return true
  }
}

/**
 * Toggle `kind` over the touched lines: if every one already is one, they
 * all go back to plain text; otherwise the rest become one too, and those
 * that already were are left alone, a ticked box included.
 */
function toggle(kind: "list" | "task"): Command {
  return rewrite((prefixes) =>
    prefixes.every((p) => p.kind === kind)
      ? { kind: "plain", level: 0, keep: () => false }
      : { kind, level: 0, keep: (p) => p.kind === kind },
  )
}

/** Make the lines `- ` list items, or plain text again if they all are. */
export const toggleList = toggle("list")

/** Make the lines `- [ ] ` tasks, or plain text again if they all are. */
export const toggleTask = toggle("task")

/** The deepest heading the button goes to before going back to plain text. */
const DEEPEST = 3

/**
 * Step the lines through the headings a note mostly uses: plain text, `# `,
 * `## `, `### `, and back to plain. Where the first line is goes for every
 * line, so a selection of mixed lines ends up all at one level.
 */
export const cycleHeading = rewrite((prefixes) => {
  const now = prefixes[0].kind === "heading" ? prefixes[0].level : 0
  const level = now >= DEEPEST ? 0 : now + 1
  return level
    ? { kind: "heading", level, keep: () => false }
    : { kind: "plain", level: 0, keep: () => false }
})
