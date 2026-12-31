import { syntaxTree } from "@codemirror/language"
import type { EditorState, Extension, Range } from "@codemirror/state"
import {
  Decoration,
  EditorView,
  ViewPlugin,
  type DecorationSet,
  type ViewUpdate,
} from "@codemirror/view"
import type { SyntaxNodeRef } from "@lezer/common"
import { blockPreview, blockRendered } from "./blocks"
import { CheckboxWidget, toggleTaskOnClick } from "./checkbox"
import { imageSource } from "./image"
import { isLinkTarget, linkTarget } from "./linkTarget"
import { enterBlockOnArrow } from "./motion"
import { notesOf, resolveTarget, wikiTarget } from "./notes"
import { touchesSelection } from "./reveal"
import { ImageWidget, revealWidgetOnClick } from "./widgets"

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
  Autolink: "cm-md-link",
  Tag: "cm-md-tag",
  ListMark: "cm-md-listmark",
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
  "WikiLinkTarget",
  "URL",
  "LinkTitle",
])

/** Marks revealed by touching anywhere on the line, not just the node. */
const LINE_SCOPED = new Set(["HeaderMark", "QuoteMark"])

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

/**
 * The inline decorations for the parts of `state` in `ranges`, the view's
 * visible ranges in the editor: `all` to draw, and `atomic`, the replaced
 * ranges the cursor steps over. It reads only the state, so it can be
 * checked without a view.
 */
export function buildPreview(
  state: EditorState,
  ranges: readonly { from: number; to: number }[] = [{ from: 0, to: state.doc.length }],
): { all: DecorationSet; atomic: DecorationSet } {
  const deco: Range<Decoration>[] = []
  const atomic: Range<Decoration>[] = []

  for (const { from, to } of ranges) {
    syntaxTree(state).iterate({
      from,
      to,
      enter: (node) => {
        const name = node.name

        if (name === "Table" && blockRendered(state, node.from, node.to)) return false

        if (name === "Image") {
          if (touchesSelection(state, node.from, node.to)) return false
          const marks = node.node.getChildren("LinkMark")
          const url = linkTarget(node.node)
          // `![` and `]` bracket the alt text, which is not a node of its own.
          if (!url) return false
          atomic.push(
            Decoration.replace({
              widget: new ImageWidget(
                state.facet(imageSource)(state.doc.sliceString(url.from, url.to)),
                state.doc.sliceString(marks[0].to, marks[1].from),
              ),
            }).range(node.from, node.to),
          )
          return false
        }

        if (name === "WikiLink") {
          const resolved = resolveTarget(notesOf(state), wikiTarget(state, node.node))
          deco.push(
            Decoration.mark({
              class: resolved ? "cm-md-wikilink" : "cm-md-wikilink cm-md-wikilink-missing",
            }).range(node.from, node.to),
          )
          return // descend: the brackets are children
        }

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
          const info = node.node.getChild("CodeInfo")
          const language = info ? state.doc.sliceString(info.from, info.to).trim() : ""
          // The fence carrying the language is hidden while the block is not
          // being edited, so the label goes in the corner of the first line
          // of code instead. With the fence showing it would just repeat it.
          const labelled =
            language && blockRendered(state, node.from, node.to)
              ? state.doc.lineAt(node.from).to + 1
              : -1

          eachLine(state, node.from, node.to, (start) =>
            deco.push(
              Decoration.line(
                start === labelled
                  ? { class: "cm-md-codeblock", attributes: { "data-lang": language } }
                  : { class: "cm-md-codeblock" },
              ).range(start),
            ),
          )
          return false // never hide the fences
        }

        const inline = INLINE_CLASS[name]
        if (inline) {
          deco.push(Decoration.mark({ class: inline }).range(node.from, node.to))
          return // descend: the marks to hide are children
        }

        if (name === "Task") {
          // Styling is driven from `Task` rather than from the marker so that
          // it covers an item's continuation lines. `Task` stops before a
          // nested list, so a checked parent does not grey out its children.
          const marker = node.node.getChild("TaskMarker")
          if (marker && state.doc.sliceString(marker.from, marker.to) !== "[ ]") {
            eachLine(state, node.from, node.to, (start) =>
              deco.push(Decoration.line({ class: "cm-md-task-done" }).range(start)),
            )
          }
          return
        }

        if (name === "TaskMarker") {
          const checked = state.doc.sliceString(node.from, node.to) !== "[ ]"

          // Scoped to the marker itself rather than to the parent `Task`, so
          // the raw `[ ]` comes back when the cursor reaches the box and not
          // whenever the cursor is somewhere in the item's text.
          if (!touchesSelection(state, node.from, node.to)) {
            atomic.push(
              Decoration.replace({ widget: new CheckboxWidget(checked) }).range(
                node.from,
                node.to,
              ),
            )
          }
          return
        }

        if (!MARKS.has(name)) return

        if (name === "URL" && !isLinkTarget(node.node)) {
          // Anywhere but in the `(…)` of a link a URL is an autolink: it is
          // the visible text rather than syntax to hide, and it should look
          // like the link it already behaves as.
          deco.push(Decoration.mark({ class: "cm-md-link" }).range(node.from, node.to))
          return
        }
        if (name === "LinkTitle" && node.node.parent?.name !== "Link") return

        const scope = revealScope(node, state)
        if (touchesSelection(state, scope.from, scope.to)) return

        let end = node.to
        // `# ` and `> ` swallow their trailing space, or the text stays indented.
        if (LINE_SCOPED.has(name) && state.doc.sliceString(end, end + 1) === " ") end++
        if (end > node.from) atomic.push(hide.range(node.from, end))

        return
      },
    })
  }

  // Replaced ranges must also land in `all`, or they render as plain text.
  return {
    all: Decoration.set(deco.concat(atomic), true),
    atomic: Decoration.set(atomic, true),
  }
}

const livePreviewPlugin = ViewPlugin.fromClass(
  class {
    all: DecorationSet
    atomic: DecorationSet

    constructor(view: EditorView) {
      const built = buildPreview(view.state, view.visibleRanges)
      this.all = built.all
      this.atomic = built.atomic
    }

    update(update: ViewUpdate) {
      // The tree check is not optional. Parsing continues after the view is
      // created and as it scrolls, and a parse-progress transaction changes
      // neither the document nor the selection -- without this, decorations
      // for anything not yet parsed never appear.
      if (
        update.docChanged ||
        update.selectionSet ||
        update.viewportChanged ||
        syntaxTree(update.startState) !== syntaxTree(update.state) ||
        notesOf(update.startState) !== notesOf(update.state)
      ) {
        const built = buildPreview(update.state, update.view.visibleRanges)
        this.all = built.all
        this.atomic = built.atomic
      }
    }
  },
  {
    decorations: (v) => v.all,
    // Only the *replaced* ranges are atomic. Making the styled spans atomic too
    // would turn every bold run into a single uncrossable block.
    provide: (plugin) =>
      EditorView.atomicRanges.of((view) => view.plugin(plugin)?.atomic ?? Decoration.none),
  },
)

export const livePreview: Extension = [
  blockPreview,
  livePreviewPlugin,
  toggleTaskOnClick,
  revealWidgetOnClick,
  enterBlockOnArrow,
]
