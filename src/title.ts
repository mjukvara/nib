/**
 * The note's name, above the note, editable, and what the window is called.
 *
 * A note's title is its filename, so editing the title renames the file.
 * Committing on blur as well as on Enter means the change is not lost by
 * clicking away, and Escape puts it back.
 */

import { nameWindow } from "./backend"

interface Options {
  /** `path` is the note to rename: the one whose title this was when it was gone to. */
  onRename: (path: string, title: string) => void
}

interface Titled {
  path: string
  /** The name on disk, which is what Escape and a failed rename go back to. */
  name: string
}

let field: HTMLInputElement | null = null
let shown: Titled = { path: "", name: "" }
/**
 * The note whose title has the cursor. Another can be shown meanwhile, and
 * what is being typed is still not that one's name.
 */
let editing: Titled | null = null

export function mountTitle({ onRename }: Options) {
  field = document.querySelector<HTMLInputElement>("#note-title")
  if (!field) return

  field.addEventListener("keydown", (event) => {
    if (event.key === "Enter") {
      event.preventDefault()
      field?.blur()
    } else if (event.key === "Escape") {
      event.preventDefault()
      abandonTitle()
    }
  })

  field.addEventListener("focus", () => {
    editing = { ...shown }
  })

  field.addEventListener("blur", () => {
    const { path, name } = editing ?? shown
    editing = null
    const next = field!.value.trim()
    // No path is no note yet, as when nib is still starting.
    const renaming = path !== "" && next !== "" && next !== name
    // The name typed stays while its own note is renamed, unless another
    // note is showing by now.
    if (!renaming || path !== shown.path) field!.value = shown.name
    if (renaming) onRename(path, next)
  })
}

export function showTitle(path: string, name: string) {
  shown = { path, name }
  void nameWindow(name ? `nib - ${name}` : "nib")
  // Not while it is being edited: that would overwrite what is being typed
  // when the index refreshes underneath.
  if (field && document.activeElement !== field) field.value = name
}

/** The title follows its note when that is renamed or moved. */
export function titleMoved(from: string, to: string, name: string) {
  if (shown.path === from) showTitle(to, name)
  if (!field || editing?.path !== from) return
  // Left as it was, it is the old name, and would be given back to the note.
  if (field.value === editing.name) field.value = name
  editing = { path: to, name }
}

/** Put the name on disk back, after a rename that failed. */
export function restoreTitle() {
  showTitle(shown.path, shown.name)
}

/** Put the cursor in the title, ready to be replaced. */
export function focusTitle() {
  field?.focus()
  field?.select()
}

/** Take the cursor out of the title, which renames the note if its name was changed. */
export function leaveTitle() {
  field?.blur()
}

/** Take the cursor out of the title, with the note keeping the name it has. */
export function abandonTitle() {
  if (field && editing) field.value = editing.name
  field?.blur()
}

export function titleIsFocused(): boolean {
  return !!field && document.activeElement === field
}
