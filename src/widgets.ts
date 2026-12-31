import { syntaxTree } from "@codemirror/language"
import type { EditorState } from "@codemirror/state"
import { EditorView, WidgetType } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"
import { grewLate } from "./inSight"
import { isLinkTarget } from "./linkTarget"

/**
 * Wrap a widget so its spacing can be padding.
 *
 * Widgets must not carry margins. The editor sizes a widget from its element
 * box, which excludes margins, so any margin is height the height map never
 * learns about -- it accumulates down the document and throws off every
 * coordinate below it.
 */
function spaced(child: HTMLElement, className: string): HTMLElement {
  const wrap = document.createElement("div")
  wrap.className = `cm-md-block ${className}`
  wrap.appendChild(child)
  return wrap
}

export class HorizontalRuleWidget extends WidgetType {
  eq() {
    return true
  }

  toDOM() {
    const hr = document.createElement("hr")
    hr.className = "cm-md-hr"
    return spaced(hr, "cm-md-rule-block")
  }

  // Without this the editor discards events originating inside the widget,
  // and the click handler below never runs.
  ignoreEvent() {
    return false
  }
}

export class ImageWidget extends WidgetType {
  constructor(
    readonly url: string,
    readonly alt: string,
  ) {
    super()
  }

  eq(other: ImageWidget) {
    return other.url === this.url && other.alt === this.alt
  }

  toDOM(view: EditorView) {
    const img = document.createElement("img")
    img.className = "cm-md-image"
    img.alt = this.alt
    // An image has no height until it loads, and the editor measures the
    // widget when it renders it. Without re-measuring afterwards the height
    // map stays wrong for as long as the note is open, and every coordinate
    // below the image maps to the wrong position -- clicks included.
    img.addEventListener("load", () => grewLate(view))
    img.addEventListener("error", () => grewLate(view))
    img.src = this.url
    return img
  }

  // Without this the editor discards events originating inside the widget,
  // and the click handler below never runs.
  ignoreEvent() {
    return false
  }
}

export type Align = "left" | "center" | "right" | null

/** A run of cell text, with the inline markup that applies to it. */
export interface Span {
  text: string
  tags: string[]
  /** Offset from the start of the table, so it survives edits above it. */
  at: number
}

/** Inline containers that survive into a rendered cell, and what draws them. */
const CELL_TAG: Record<string, string> = {
  StrongEmphasis: "strong",
  Emphasis: "em",
  InlineCode: "code",
  Strikethrough: "del",
  Link: "cell-link",
  WikiLink: "cell-link",
  URL: "cell-link",
}

/** Syntax that is dropped when a cell is drawn. */
const CELL_MARKS = new Set([
  "EmphasisMark",
  "CodeMark",
  "StrikethroughMark",
  "LinkMark",
  "WikiLinkMark",
  "WikiLinkTarget",
  "LinkTitle",
])

/** Whether `node` is left out of a drawn cell. An address is, unless it is the text. */
function hiddenInCell(node: SyntaxNode): boolean {
  return node.name === "URL" ? isLinkTarget(node) : CELL_MARKS.has(node.name)
}

function collectSpans(
  state: EditorState,
  node: SyntaxNode,
  origin: number,
  tags: string[],
  out: Span[],
) {
  const push = (from: number, to: number) => {
    if (to > from) out.push({ text: state.doc.sliceString(from, to), tags, at: from - origin })
  }

  let pos = node.from
  for (let child = node.firstChild; child; child = child.nextSibling) {
    push(pos, child.from)
    if (!hiddenInCell(child)) {
      const tag = CELL_TAG[child.name]
      collectSpans(state, child, origin, tag ? [...tags, tag] : tags, out)
    }
    pos = child.to
  }
  push(pos, node.to)
}

export interface TableModel {
  /** Kept verbatim so `eq` does not have to compare the parsed shape. */
  source: string
  aligns: Align[]
  header: Span[][]
  body: Span[][][]
}

export class TableWidget extends WidgetType {
  constructor(readonly table: TableModel) {
    super()
  }

  eq(other: TableWidget) {
    return other.table.source === this.table.source
  }

  toDOM() {
    const { aligns, header, body } = this.table
    const table = document.createElement("table")
    table.className = "cm-md-table"

    const cell = (spans: Span[], index: number, tag: "th" | "td") => {
      const el = document.createElement(tag)
      for (const span of spans) {
        // Innermost tag first, so nesting reads outwards from the text.
        let node: HTMLElement = document.createElement("span")
        node.textContent = span.text
        // The offset is relative to the table, so a click can be mapped back
        // to the source without the widget caring where the table now sits.
        node.dataset.at = String(span.at)
        for (const tagName of span.tags) {
          const wrap = document.createElement(tagName === "cell-link" ? "span" : tagName)
          if (tagName === "cell-link") wrap.className = "cm-md-cell-link"
          wrap.appendChild(node)
          node = wrap
        }
        el.appendChild(node)
      }
      const align = aligns[index]
      if (align) el.style.textAlign = align
      return el
    }

    if (header.length) {
      const row = table.createTHead().insertRow()
      header.forEach((text, i) => row.appendChild(cell(text, i, "th")))
    }

    const tbody = table.createTBody()
    for (const cells of body) {
      const row = tbody.insertRow()
      cells.forEach((text, i) => row.appendChild(cell(text, i, "td")))
    }

    return spaced(table, "cm-md-table-block")
  }

  // Without this the editor discards events originating inside the widget,
  // and the click handler below never runs.
  ignoreEvent() {
    return false
  }
}

/** One column of a row in the source. */
interface Column {
  /** Null where there is nothing between two separators. */
  cell: SyntaxNode | null
  /** Where the cursor goes to write in it. */
  at: number
}

/**
 * The columns of a row, empty ones included.
 *
 * The parser makes no node for an empty cell, so the separators are what tells
 * which column a cell is in. The outer ones are optional, and end no column.
 */
function columnsOf(row: SyntaxNode): Column[] {
  const columns: Column[] = []
  let cell: SyntaxNode | null = null
  let start = row.from
  for (let child = row.firstChild; child; child = child.nextSibling) {
    if (child.name === "TableCell") {
      cell = child
    } else if (child.name === "TableDelimiter") {
      const opensRow = !child.prevSibling
      // Past the space that usually follows a separator, when there is one.
      if (!opensRow) columns.push({ cell, at: cell?.from ?? Math.min(start + 1, child.from) })
      cell = null
      start = child.to
    }
  }
  if (cell) columns.push({ cell, at: cell.from })
  return columns
}

function cellsOf(state: EditorState, row: SyntaxNode, origin: number): Span[][] {
  return columnsOf(row).map(({ cell }) => {
    const spans: Span[] = []
    if (cell) collectSpans(state, cell, origin, [], spans)
    return spans
  })
}

function parseAligns(delimiterRow: string): Align[] {
  return delimiterRow
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((spec) => {
      const trimmed = spec.trim()
      const left = trimmed.startsWith(":")
      const right = trimmed.endsWith(":")
      if (left && right) return "center"
      if (right) return "right"
      if (left) return "left"
      return null
    })
}

/**
 * A `Table` node's direct children are the header, the alignment row, and the
 * body rows. The `|` separators are `TableDelimiter` too, but they sit one
 * level down inside each row, so matching on the direct children is enough to
 * tell the alignment row apart.
 */
export function parseTable(state: EditorState, node: SyntaxNode): TableModel | null {
  let header: Span[][] = []
  let aligns: Align[] = []
  const body: Span[][][] = []

  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === "TableHeader") header = cellsOf(state, child, node.from)
    else if (child.name === "TableRow") body.push(cellsOf(state, child, node.from))
    else if (child.name === "TableDelimiter") {
      aligns = parseAligns(state.doc.sliceString(child.from, child.to))
    }
  }

  if (!header.length && !body.length) return null
  return { source: state.doc.sliceString(node.from, node.to), aligns, header, body }
}

/**
 * Put the cursor into a rendered widget when it is clicked.
 *
 * A replaced range draws no text, so there is nothing for the editor's own
 * hit-testing to land on -- without this a rule or a table can be looked at
 * but never entered, and so never edited.
 */
const REVEALABLE = ".cm-md-block, .cm-md-image"

/** Where the cell at `rowIndex`/`cellIndex` of the table at `pos` is in the source. */
function cellAt(
  state: EditorState,
  pos: number,
  rowIndex: number,
  cellIndex: number,
): number | null {
  let table: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1)
  while (table && table.name !== "Table") table = table.parent

  const rows: SyntaxNode[] = []
  for (let child = table?.firstChild ?? null; child; child = child.nextSibling) {
    // The alignment row is a TableDelimiter and has no cells, so skipping it
    // here keeps these indices lined up with the rendered table's rows.
    if (child.name === "TableHeader" || child.name === "TableRow") rows.push(child)
  }

  const row = rows[rowIndex]
  return row ? (columnsOf(row)[cellIndex]?.at ?? null) : null
}

/** Where the browser says the click landed, if it can say. */
function caretAt(doc: Document, event: MouseEvent): { offsetNode: Node; offset: number } | null {
  const withCaret = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  const point = withCaret.caretPositionFromPoint?.(event.clientX, event.clientY)
  if (point) return point
  const range = doc.caretRangeFromPoint?.(event.clientX, event.clientY)
  return range ? { offsetNode: range.startContainer, offset: range.startOffset } : null
}

/**
 * Where a click inside a rendered table belongs in the source.
 *
 * Each rendered run carries its offset from the start of the table, so the
 * character under the pointer maps back exactly even though the cell no
 * longer shows its markup. Relative offsets mean an edit above the table
 * does not invalidate what is already drawn.
 */
function tableClickPosition(
  view: EditorView,
  base: number,
  target: Element,
  event: MouseEvent,
): number {
  const cellEl = target.closest<HTMLTableCellElement>("td, th")
  const caret = caretAt(target.ownerDocument, event)
  if (caret) {
    const node =
      caret.offsetNode.nodeType === Node.TEXT_NODE
        ? caret.offsetNode.parentElement
        : (caret.offsetNode as Element)
    const run = node?.closest<HTMLElement>("[data-at]")
    // In an empty cell, the nearest text can be another cell's.
    if (run?.dataset.at && (!cellEl || cellEl.contains(run))) {
      const at = base + Number(run.dataset.at)
      return at + Math.min(caret.offset, run.textContent?.length ?? 0)
    }
  }

  // No caret API, or the click missed the text: settle for the cell.
  const rowEl = cellEl?.parentElement as HTMLTableRowElement | null
  if (!cellEl || !rowEl) return base
  return cellAt(view.state, base, rowEl.rowIndex, cellEl.cellIndex) ?? base
}

/** The end of the range a widget stands in for. */
function replacedEnd(state: EditorState, from: number): number {
  let node: SyntaxNode | null = syntaxTree(state).resolveInner(from, 1)
  while (node) {
    if (node.from === from && (node.name === "HorizontalRule" || node.name === "Image")) {
      return node.to
    }
    node = node.parent
  }
  return state.doc.lineAt(from).to
}

/**
 * Where the click would have landed if the widget were showing its source.
 *
 * A widget draws no text, so there is no character under the pointer to land
 * on. Measuring the distance from its left edge in characters puts the
 * cursor where the same click would have gone in plain text -- which, for a
 * rule three characters long drawn the full width of the line, means
 * anywhere but the first few pixels lands at the end.
 */
function clickPosition(
  view: EditorView,
  widget: Element,
  base: number,
  event: MouseEvent,
): number {
  const box = widget.getBoundingClientRect()
  const characters = Math.round((event.clientX - box.left) / view.defaultCharacterWidth)
  const end = replacedEnd(view.state, base)
  return Math.min(end, base + Math.max(0, characters))
}

export const revealWidgetOnClick = EditorView.domEventHandlers({
  mousedown(event, view) {
    const target = event.target as HTMLElement | null
    const widget = target?.closest(REVEALABLE)
    if (!widget) return false
    const base = view.posAtDOM(widget)
    const pos = widget.querySelector(".cm-md-table")
      ? tableClickPosition(view, base, target as Element, event)
      : clickPosition(view, widget, base, event)
    view.dispatch({ selection: { anchor: pos } })
    return true
  },
})
