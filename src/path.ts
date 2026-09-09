/**
 * Where the note showing sits in the vault, along the top.
 *
 * The title below says what the note is called; this says where it is. Each
 * folder in it is a button that takes the tree to that folder, which is the
 * shortest way from "I am in this note" to "show me what is around it".
 *
 * The note itself is the last crumb and is not a button: it is where you
 * already are, and the title under it is the thing that edits its name.
 */

interface Options {
  /** A folder was clicked. The vault's own root is "". */
  onFolder: (path: string) => void
}

let bar: HTMLElement | null = null
let onFolder: ((path: string) => void) | null = null

export function mountPath(options: Options) {
  bar = document.querySelector<HTMLElement>("#note-path")
  onFolder = options.onFolder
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
 * Draw the path of `note`, under `vault`.
 *
 * The vault is a crumb of its own, so a note at the root has somewhere to
 * point at too, and so the path says which vault it is a path in.
 */
export function showPath(vault: string, note: string) {
  if (!bar) return

  const parts = note.split("/").filter(Boolean)
  const name = parts.pop() ?? note

  const crumbs: HTMLElement[] = [crumb(vault, "")]
  parts.forEach((part, index) => {
    crumbs.push(separator(), crumb(part, parts.slice(0, index + 1).join("/")))
  })
  crumbs.push(separator(), crumb(name.replace(/\.md$/, ""), null))

  bar.replaceChildren(...crumbs)
  bar.hidden = false
  // The bar is fixed, so the page has to leave room for it.
  document.body.classList.add("nib-with-path")
}
