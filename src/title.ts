/**
 * The note's name, above the note, editable, and what the window is called.
 *
 * A note's title is its filename, so editing the title renames the file.
 * Committing on blur as well as on Enter means the change is not lost by
 * clicking away, and Escape puts it back.
 */

import { nameWindow } from "./backend"

interface Options {
  onRename: (title: string) => void
}

let field: HTMLInputElement | null = null
/** The name on disk, which is what Escape and a failed rename go back to. */
let committed = ""

export function mountTitle({ onRename }: Options) {
  field = document.querySelector<HTMLInputElement>("#note-title")
  if (!field) return

  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault()
      field?.blur()
    } else if (event.key === "Escape") {
      event.preventDefault()
      if (field) field.value = committed
      field?.blur()
    }
  })

  field.addEventListener("blur", () => {
    const next = field!.value.trim()
    if (!next || next === committed) {
      field!.value = committed
      return
    }
    onRename(next)
  })
}

export function showTitle(name: string) {
  committed = name
  void nameWindow(name ? `nib - ${name}` : "nib")
  // Not while it is being edited: that would overwrite what is being typed
  // when the index refreshes underneath.
  if (field && document.activeElement !== field) field.value = name
}

/** Put the cursor in the title, ready to be replaced. */
export function focusTitle() {
  field?.focus()
  field?.select()
}

export function titleIsFocused(): boolean {
  return !!field && document.activeElement === field
}
