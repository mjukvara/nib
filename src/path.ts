import { android } from "./backend"
import type { MarkName } from "./format"

/**
 * Where the note showing sits in the vault, along the top.
 *
 * The title below says what the note is called; this says where it is. Each
 * folder in it is a button that takes the tree to that folder, which is the
 * shortest way from "I am in this note" to "show me what is around it".
 *
 * The note itself is the last crumb and is not a button: it is where you
 * already are, and the title under it is the thing that edits its name.
 *
 * On a phone the row carries buttons as well, for the things that are
 * otherwise only a keyboard shortcut and so not there at all: undo and redo,
 * today's note, the palette, search, and the inline marks. The marks appear
 * only while something is selected, since that is the only time they mean
 * anything, and they take the place of the ways to another note while they
 * are out: a row of nine buttons would leave no room for the path.
 */

interface Options {
  /** A folder was clicked. The vault's own root is "". */
  onFolder: (path: string) => void
  /** Open today's note, which is `Mod-D` where there are keys. */
  onDaily: () => void
  /** Open the note palette, which is `Mod-O` where there are keys. */
  onPalette: () => void
  /** Search the vault, which is `Mod-Shift-F` where there are keys. */
  onSearch: () => void
  /** Put a mark on the selection, or take it off again. */
  onFormat: (mark: MarkName) => void
  /** Undo the last change, which is `Mod-Z` where there are keys. */
  onUndo: () => void
  /** Redo what was undone, which is `Mod-Shift-Z` where there are keys. */
  onRedo: () => void
}

let bar: HTMLElement | null = null
let crumbs: HTMLElement | null = null
let modified: HTMLElement | null = null
let modifiedRedraw: ReturnType<typeof setTimeout> | undefined
let marks: HTMLElement | null = null
let away: HTMLElement | null = null
let undoButton: HTMLButtonElement | null = null
let redoButton: HTMLButtonElement | null = null
let onFolder: ((path: string) => void) | null = null

/** Drawn rather than an icon font, so they take the text colour and cannot go missing. */
const ICONS: Record<string, string> = {
  palette:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<rect x="2.2" y="2.6" width="11.6" height="10.8" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M5 6.4h6M5 9.4h4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  daily:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<rect x="2.2" y="3.4" width="11.6" height="10" rx="2" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M2.2 6.4h11.6M5.4 2.2v2.2M10.6 2.2v2.2" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
    '<rect x="6.9" y="8.6" width="2.2" height="2.2" rx="0.5" fill="currentColor"/></svg>',
  search:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<circle cx="7" cy="7" r="4.2" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M10.2 10.2 13.6 13.6" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  undo:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<path d="M5.6 3.4 2.6 6.4l3 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M2.8 6.4h6.4a3.6 3.6 0 0 1 0 7.2H6.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  redo:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<path d="M10.4 3.4l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M13.2 6.4H6.8a3.6 3.6 0 0 0 0 7.2h2.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
}

function iconButton(icon: string, title: string, run: () => void): HTMLButtonElement {
  const button = document.createElement("button")
  button.type = "button"
  button.className = "nib-path-button"
  button.innerHTML = ICONS[icon] ?? ""
  button.title = title
  button.setAttribute("aria-label", title)
  button.addEventListener("click", run)
  return button
}

function markButton(mark: MarkName, label: string, title: string, run: () => void) {
  const button = document.createElement("button")
  button.type = "button"
  button.className = `nib-path-button is-${mark}`
  button.textContent = label
  button.title = title
  button.setAttribute("aria-label", title)
  // The note keeps the selection: a button that took the focus would have
  // nothing left to put a mark on.
  button.addEventListener("mousedown", (event) => event.preventDefault())
  button.addEventListener("click", run)
  return button
}

export function mountPath(options: Options) {
  bar = document.querySelector<HTMLElement>("#note-path")
  onFolder = options.onFolder
  if (!bar) return

  crumbs = document.createElement("div")
  crumbs.className = "nib-crumbs"
  modified = document.createElement("span")
  modified.className = "nib-modified"
  modified.hidden = true
  bar.replaceChildren(crumbs, modified)

  // Only where there is no key to press instead. On a desktop these would
  // be more things on screen that the keyboard already does better.
  if (!android) return

  const actions = document.createElement("div")
  actions.className = "nib-path-actions"

  marks = document.createElement("div")
  marks.className = "nib-path-marks"
  marks.hidden = true
  marks.append(
    markButton("bold", "B", "Bold", () => options.onFormat("bold")),
    markButton("italic", "I", "Italic", () => options.onFormat("italic")),
    markButton("strike", "S", "Strikethrough", () => options.onFormat("strike")),
    markButton("code", "‹›", "Code", () => options.onFormat("code")),
  )

  // Like the marks, these leave the focus where it is: an undo should not
  // raise the keyboard over a note that was only being read, nor take the
  // selection away from the marks beside it.
  undoButton = iconButton("undo", "Undo", options.onUndo)
  redoButton = iconButton("redo", "Redo", options.onRedo)
  for (const button of [undoButton, redoButton]) {
    button.addEventListener("mousedown", (event) => event.preventDefault())
    button.disabled = true
  }

  away = document.createElement("div")
  away.className = "nib-path-away"
  away.append(
    // Beside the palette's, both being ways to a note rather than ways
    // around the one open.
    iconButton("daily", "Today's note", options.onDaily),
    iconButton("palette", "Open a note", options.onPalette),
    iconButton("search", "Search the vault", options.onSearch),
  )

  actions.append(marks, undoButton, redoButton, away)
  bar.append(actions)
}

/**
 * Show the mark buttons, which are only worth having while there is a
 * selection, in place of the ways to another note.
 */
export function showFormatting(anySelection: boolean) {
  if (marks) marks.hidden = !anySelection
  if (away) away.hidden = anySelection
}

/** Grey out undo and redo when there is nothing for them to do. */
export function showHistory(canUndo: boolean, canRedo: boolean) {
  if (undoButton && undoButton.disabled === canUndo) undoButton.disabled = !canUndo
  if (redoButton && redoButton.disabled === canRedo) redoButton.disabled = !canRedo
}

function crumb(label: string, folder: string | null): HTMLElement {
  if (folder === null) {
    const here = document.createElement("span")
    here.className = "nib-crumb is-current"
    here.textContent = label
    return here
  }

  const button = document.createElement("button")
  button.type = "button"
  button.className = "nib-crumb"
  button.textContent = label
  button.title = folder ? `Show "${folder}" in the tree` : "Show the vault's root in the tree"
  button.addEventListener("click", () => onFolder?.(folder))
  return button
}

function separator(): HTMLElement {
  const slash = document.createElement("span")
  slash.className = "nib-crumb-slash"
  slash.textContent = "/"
  // Read as one path rather than as a list of names.
  slash.setAttribute("aria-hidden", "true")
  return slash
}

/**
 * Say when the note showing was last changed on disk, or nothing for one
 * that is not there yet.
 *
 * As short as it can be while still meaning one moment: the time alone for
 * today, the day for this year, and the year as well beyond that. The full
 * date and time are under the pointer.
 */
export function showModified(when: Date | null) {
  if (!modified) return
  clearTimeout(modifiedRedraw)
  modified.hidden = when === null
  if (!when) return

  const now = new Date()
  // What reads as today, or as this year, changes at midnight, and a window
  // can stay open across it.
  const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1)
  modifiedRedraw = setTimeout(() => showModified(when), midnight.getTime() - now.getTime())
  const today = when.toDateString() === now.toDateString()
  const short = today
    ? when.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
    : when.toLocaleDateString(undefined, {
        day: "numeric",
        month: "short",
        year: when.getFullYear() === now.getFullYear() ? undefined : "numeric",
      })
  modified.textContent = `edited ${short}`
  modified.title = `Last changed on disk ${when.toLocaleString()}`
}

/**
 * Draw the path of `note`, under `vault`.
 *
 * The vault is a crumb of its own, so a note at the root has somewhere to
 * point at too, and so the path says which vault it is a path in.
 */
export function showPath(vault: string, note: string) {
  if (!bar || !crumbs) return

  const parts = note.split("/").filter(Boolean)
  const name = parts.pop() ?? note

  const row: HTMLElement[] = [crumb(vault, "")]
  parts.forEach((part, index) => {
    row.push(separator(), crumb(part, parts.slice(0, index + 1).join("/")))
  })
  row.push(separator(), crumb(name.replace(/\.md$/, ""), null))

  crumbs.replaceChildren(...row)
  bar.hidden = false
  // The bar is fixed, so the page has to leave room for it.
  document.body.classList.add("nib-with-path")
}
