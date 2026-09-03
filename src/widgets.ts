import { syntaxTree } from "@codemirror/language"
import type { EditorState } from "@codemirror/state"
import { EditorView, WidgetType } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"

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
    img.addEventListener("load", () => view.requestMeasure())
    img.addEventListener("error", () => view.requestMeasure())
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

export interface TableModel {
  /** Kept verbatim so `eq` does not have to compare the parsed shape. */
  source: string
  aligns: Align[]
  header: string[]
  body: string[][]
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

    const cell = (text: string, index: number, tag: "th" | "td") => {
      const el = document.createElement(tag)
      // Cell contents are rendered as plain text. Inline markdown inside a
      // cell would need the inline parser run per cell.
      el.textContent = text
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

function cellsOf(state: EditorState, row: SyntaxNode): string[] {
  const cells: string[] = []
  for (let child = row.firstChild; child; child = child.nextSibling) {
    if (child.name === "TableCell") {
      cells.push(state.doc.sliceString(child.from, child.to).trim())
    }
  }
  return cells
}

function parseAligns(delimiterRow: string): Align[] {
  return delimiterRow
    .split("|")
    .slice(1, -1)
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
  let header: string[] = []
  let aligns: Align[] = []
  const body: string[][] = []

  for (let child = node.firstChild; child; child = child.nextSibling) {
    if (child.name === "TableHeader") header = cellsOf(state, child)
    else if (child.name === "TableRow") body.push(cellsOf(state, child))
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

/** The source range of the cell at `rowIndex`/`cellIndex` of the table at `pos`. */
function cellAt(
  state: EditorState,
  pos: number,
  rowIndex: number,
  cellIndex: number,
): SyntaxNode | null {
  let table: SyntaxNode | null = syntaxTree(state).resolveInner(pos, 1)
  while (table && table.name !== "Table") table = table.parent

  const rows: SyntaxNode[] = []
  for (let child = table?.firstChild ?? null; child; child = child.nextSibling) {
    // The alignment row is a TableDelimiter and has no cells, so skipping it
    // here keeps these indices lined up with the rendered table's rows.
    if (child.name === "TableHeader" || child.name === "TableRow") rows.push(child)
  }

  const row = rows[rowIndex]
  if (!row) return null

  let seen = 0
  for (let cell = row.firstChild; cell; cell = cell.nextSibling) {
    if (cell.name !== "TableCell") continue
    if (seen === cellIndex) return cell
    seen++
  }
  return null
}

/** How far into the cell's text the click landed, in characters. */
function offsetInCell(cell: Element, event: MouseEvent): number {
  const doc = cell.ownerDocument as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null
  }
  const point = doc.caretPositionFromPoint?.(event.clientX, event.clientY)
  if (point && cell.contains(point.offsetNode)) return point.offset
  const range = doc.caretRangeFromPoint?.(event.clientX, event.clientY)
  if (range && cell.contains(range.startContainer)) return range.startOffset
  return 0
}

/**
 * Where a click inside a rendered table belongs in the source.
 *
 * A cell renders its source text verbatim, so an offset into the rendered
 * text is the same offset into the cell's source.
 */
function tableClickPosition(
  view: EditorView,
  base: number,
  target: Element,
  event: MouseEvent,
): number {
  const cellEl = target.closest("td, th") as HTMLTableCellElement | null
  const rowEl = cellEl?.parentElement as HTMLTableRowElement | null
  if (!cellEl || !rowEl) return base

  const cell = cellAt(view.state, base, rowEl.rowIndex, cellEl.cellIndex)
  if (!cell) return base

  return cell.from + Math.min(offsetInCell(cellEl, event), cell.to - cell.from)
}

export const revealWidgetOnClick = EditorView.domEventHandlers({
  mousedown(event, view) {
    const target = event.target as HTMLElement | null
    const widget = target?.closest(REVEALABLE)
    if (!widget) return false
    const base = view.posAtDOM(widget)
    const pos = widget.querySelector(".cm-md-table")
      ? tableClickPosition(view, base, target as Element, event)
      : base
    view.dispatch({ selection: { anchor: pos } })
    return true
  },
})
