import type { EditorState } from "@codemirror/state"
import { EditorView, WidgetType } from "@codemirror/view"
import type { SyntaxNode } from "@lezer/common"

export class HorizontalRuleWidget extends WidgetType {
  eq() {
    return true
  }

  toDOM() {
    const hr = document.createElement("hr")
    hr.className = "cm-md-hr"
    return hr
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

  toDOM() {
    const img = document.createElement("img")
    img.className = "cm-md-image"
    img.src = this.url
    img.alt = this.alt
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

    return table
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
const REVEALABLE = ".cm-md-hr, .cm-md-table, .cm-md-image"

export const revealWidgetOnClick = EditorView.domEventHandlers({
  mousedown(event, view) {
    const target = event.target as HTMLElement | null
    const widget = target?.closest(REVEALABLE)
    if (!widget) return false
    view.dispatch({ selection: { anchor: view.posAtDOM(widget) } })
    return true
  },
})
