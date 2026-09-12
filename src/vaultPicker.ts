/**
 * Choosing a vault on a phone, where there is no picker to borrow.
 *
 * Tauri's dialog plugin answers `FolderPickerNotImplemented` on mobile, and
 * Android's own `ACTION_OPEN_DOCUMENT_TREE` hands back a `content://` tree:
 * not a path `std::fs` can read, and not something `notify` can watch, so
 * not a vault this can open. What the app does have is all-files access,
 * which makes the filesystem readable as it stands -- so this browses it,
 * one directory at a time the way a file manager does.
 *
 * Tapping a folder goes into it; the folder you are in is the one that gets
 * opened. That way there is nothing to select, which is the part of a file
 * manager that wants a right click or a long press and would have to be
 * taught here.
 *
 * Plain DOM, like the palette and the questions in `menu.ts`, and dressed as
 * they are: it is chrome around the document, and it has to work when the
 * vault it is being asked about cannot be read at all.
 */
import { browseFolders, type Browse } from "./backend"

let close: (() => void) | null = null

/**
 * Browse for a vault. Resolves to the directory chosen, or null if it was
 * dismissed.
 *
 * `start` is where to open; absent leaves that to the shell, which opens at
 * the top of a phone's shared storage rather than inside a vault.
 */
export function pickVault(start?: string): Promise<string | null> {
  return new Promise((resolve) => {
    close?.()

    const backdrop = document.createElement("div")
    backdrop.className = "nib-switcher-backdrop"

    const panel = document.createElement("div")
    panel.className = "nib-switcher nib-picker"
    backdrop.appendChild(panel)

    const where = document.createElement("div")
    where.className = "nib-picker-path"

    const list = document.createElement("ul")
    list.className = "nib-picker-list"

    const note = document.createElement("div")
    note.className = "nib-picker-note"
    note.hidden = true

    const buttons = document.createElement("div")
    buttons.className = "nib-confirm-buttons"

    const cancel = document.createElement("button")
    cancel.type = "button"
    cancel.className = "nib-confirm-cancel"
    cancel.textContent = "Cancel"

    const accept = document.createElement("button")
    accept.type = "button"
    accept.className = "nib-choice-button"
    accept.textContent = "Open this folder"
    // Nothing is listed yet, so there is nothing to open yet.
    accept.disabled = true

    /** The directory showing, which is the one "open this folder" means. */
    let at: string | null = null
    /**
     * Which listing is the one being waited for.
     *
     * Folders are tapped faster than a slow disk answers, and an answer that
     * arrives after a later one would otherwise draw the folder you already
     * left.
     */
    let asked = 0

    function say(text: string, warning = false) {
      note.textContent = text
      note.classList.toggle("is-warning", warning && text !== "")
      note.hidden = text === ""
    }

    function row(label: string, path: string, extra = "") {
      const item = document.createElement("li")
      item.className = `nib-picker-item${extra ? ` ${extra}` : ""}`
      item.textContent = label
      item.addEventListener("click", () => void show(path))
      return item
    }

    function draw(listing: Browse) {
      at = listing.path
      where.textContent = listing.path
      where.title = listing.path

      const rows: HTMLElement[] = []
      if (listing.parent !== null) rows.push(row("↑ up", listing.parent, "is-up"))
      for (const folder of listing.folders) rows.push(row(folder.name, folder.path))
      if (listing.folders.length === 0) {
        const empty = document.createElement("li")
        empty.className = "nib-picker-empty"
        // Not an error, and a perfectly good vault: a folder with no folders
        // in it still holds notes.
        empty.textContent = "no folders in here"
        rows.push(empty)
      }
      list.replaceChildren(...rows)
      list.scrollTop = 0

      accept.disabled = false
      if (!listing.writable) {
        // Still worth opening -- the notes in it can be read -- so this says
        // so rather than refusing it. Saying nothing would mean finding out
        // one edit later, in the status line.
        say("read-only: notes here could not be saved", true)
      } else if (listing.parent === null) {
        // The top of the phone's storage is a vault the way the whole disk
        // is one: every note under `Android/`, every download, read again on
        // every save. Warned about rather than refused -- it is a directory
        // like any other, and somebody who means it can still open it.
        say("all of the phone's storage: a vault here would index everything under it", true)
      } else {
        say("")
      }
    }

    async function show(path?: string) {
      const mine = ++asked
      panel.dataset.state = "loading"
      try {
        const listing = await browseFolders(path)
        if (mine !== asked) return
        draw(listing)
      } catch (err) {
        if (mine !== asked) return
        // The folder that could not be read stays on screen, so there is
        // still somewhere to go back up to.
        say(String(err), true)
      } finally {
        if (mine === asked) delete panel.dataset.state
      }
    }

    function finish(chosen: string | null) {
      close = null
      backdrop.remove()
      document.removeEventListener("keydown", onKey, true)
      resolve(chosen)
    }

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault()
        finish(null)
      } else if (event.key === "Enter" && at) {
        event.preventDefault()
        finish(at)
      }
    }

    cancel.addEventListener("click", () => finish(null))
    accept.addEventListener("click", () => finish(at))
    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) finish(null)
    })
    // Capture, so the editor underneath does not see these first.
    document.addEventListener("keydown", onKey, true)

    buttons.append(cancel, accept)
    panel.append(where, list, note, buttons)
    document.body.appendChild(backdrop)
    close = () => finish(null)
    void show(start)
  })
}
