import { EditorView, WidgetType } from "@codemirror/view"

/** The `[ ]` / `[x]` of a GFM task item, drawn as a real checkbox. */
export class CheckboxWidget extends WidgetType {
  constructor(readonly checked: boolean) {
    super()
  }

  eq(other: CheckboxWidget) {
    return other.checked === this.checked
  }

  toDOM() {
    const box = document.createElement("input")
    box.type = "checkbox"
    box.className = "cm-md-checkbox"
    box.checked = this.checked
    return box
  }

  // Let the click through to the handler below instead of treating it as an
  // edit gesture on the widget's own DOM.
  ignoreEvent() {
    return false
  }
}

/** Flip `[ ]` and `[x]` in the document when the drawn checkbox is clicked. */
export const toggleTaskOnClick = EditorView.domEventHandlers({
  mousedown(event, view) {
    const target = event.target as HTMLElement | null
    if (!target?.classList.contains("cm-md-checkbox")) return false

    const pos = view.posAtDOM(target)
    const marker = view.state.doc.sliceString(pos, pos + 3)
    if (!/^\[[ xX]\]$/.test(marker)) return false

    view.dispatch({
      changes: { from: pos, to: pos + 3, insert: marker === "[ ]" ? "[x]" : "[ ]" },
    })
    return true
  },
})
