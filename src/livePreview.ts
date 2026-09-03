import { syntaxTree } from "@codemirror/language"
import type { EditorState, Range } from "@codemirror/state"
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view"
import type { SyntaxNodeRef } from "@lezer/common"

/**
 * Live preview, in one idea:
 *
 *   Markdown syntax is *hidden* whenever the selection is outside the node it
 *   belongs to, and *revealed* the moment the cursor touches that node.
 *
 * Everything else here is bookkeeping.
 */

const hide = Decoration.replace({})

/** Inline containers: styled across their whole range. */
const INLINE_CLASS: Record<string, string> = {
  Emphasis: "cm-md-em",
  StrongEmphasis: "cm-md-strong",
  Strikethrough: "cm-md-strike",
  InlineCode: "cm-md-code",
  Link: "cm-md-link",
  WikiLink: "cm-md-wikilink",
}

/** Block containers: a class on every line they cover. */
const HEADING_CLASS: Record<string, string> = {
  ATXHeading1: "cm-md-h1",
  ATXHeading2: "cm-md-h2",
  ATXHeading3: "cm-md-h3",
  ATXHeading4: "cm-md-h4",
  ATXHeading5: "cm-md-h5",
  ATXHeading6: "cm-md-h6",
  SetextHeading1: "cm-md-h1",
  SetextHeading2: "cm-md-h2",
}

/** Tokens that disappear when the cursor is elsewhere. */
const MARKS = new Set([
  "EmphasisMark",
  "CodeMark",
  "StrikethroughMark",
  "HeaderMark",
  "QuoteMark",
  "LinkMark",
  "WikiLinkMark",
  "URL",
  "LinkTitle",
])

/** Marks revealed by touching anywhere on the line, not just the node. */
const LINE_SCOPED = new Set(["HeaderMark", "QuoteMark"])

function touchesSelection(state: EditorState, from: number, to: number): boolean {
  return state.selection.ranges.some((r) => r.from <= to && r.to >= from)
}

/** The range the cursor must touch for `node`'s syntax to be revealed. */
function revealScope(node: SyntaxNodeRef, state: EditorState): { from: number; to: number } {
  if (LINE_SCOPED.has(node.name)) {
    const line = state.doc.lineAt(node.from)
    return { from: line.from, to: line.to }
  }
  const parent = node.node.parent
  return parent ? { from: parent.from, to: parent.to } : { from: node.from, to: node.to }
}

function eachLine(state: EditorState, from: number, to: number, fn: (start: number) => void) {
  for (let pos = from; ; ) {
    const line = state.doc.lineAt(pos)
    fn(line.from)
    if (line.to >= to) break
    pos = line.to + 1
  }
}

function build(view: EditorView): { all: DecorationSet; hidden: DecorationSet } {
  const state = view.state
  const deco: Range<Decoration>[] = []
  const hidden: Range<Decoration>[] = []

  for (const { from, to } of view.visibleRanges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name

        const heading = HEADING_CLASS[name]
        if (heading) {
          eachLine(state, node.from, node.to, (start) =>
            deco.push(Decoration.line({ class: heading }).range(start)),
          )
          return
        }

        if (name === "Blockquote") {
          eachLine(state, node.from, node.to, (start) =>
            deco.push(Decoration.line({ class: "cm-md-quote" }).range(start)),
          )
          return
        }

        if (name === "FencedCode" || name === "CodeBlock") {
          eachLine(state, node.from, node.to, (start) =>
            deco.push(Decoration.line({ class: "cm-md-codeblock" }).range(start)),
          )
          return false // never hide the fences
        }

        const inline = INLINE_CLASS[name]
        if (inline) {
          deco.push(Decoration.mark({ class: inline }).range(node.from, node.to))
          return // descend: the marks to hide are children
        }

        if (!MARKS.has(name)) return

        const parent = node.node.parent
        // `URL` also shows up in autolinks, where it is the visible content.
        if ((name === "URL" || name === "LinkTitle") && parent?.name !== "Link") return

        const scope = revealScope(node, state)
        if (touchesSelection(state, scope.from, scope.to)) return

        let end = node.to
        // `# ` and `> ` swallow their trailing space, or the text stays indented.
        if (LINE_SCOPED.has(name) && state.doc.sliceString(end, end + 1) === " ") end++
        if (end > node.from) hidden.push(hide.range(node.from, end))

        return
      },
    })
  }

  // Hidden ranges must also land in `all`, or they render as plain text.
  return {
    all: Decoration.set(deco.concat(hidden), true),
    hidden: Decoration.set(hidden, true),
  }
}

export const livePreview = ViewPlugin.fromClass(
  class {
    all: DecorationSet
    hidden: DecorationSet

    constructor(view: EditorView) {
      const built = build(view)
      this.all = built.all
      this.hidden = built.hidden
    }

    update(update: ViewUpdate) {
      if (update.docChanged || update.selectionSet || update.viewportChanged) {
        const built = build(update.view)
        this.all = built.all
        this.hidden = built.hidden
      }
    }
  },
  {
    decorations: (v) => v.all,
    // Only the *replaced* ranges are atomic. Making the styled spans atomic too
    // would turn every bold run into a single uncrossable block.
    provide: (plugin) =>
      EditorView.atomicRanges.of((view) => view.plugin(plugin)?.hidden ?? Decoration.none),
  },
)
