/**
 * The open notes on a phone: a count along the top, and every one of them
 * at once behind it.
 *
 * A strip of tabs is a desktop's answer. On a phone's width it holds three
 * names, and the rest are found by scrolling a strip that is also where the
 * thumb lands to go to the note. Phone browsers settled on a little square
 * with the number of tabs in it, which opens a grid of them; this is that.
 * The grid shows the start of each note, since a name alone is what the
 * strip already gave.
 */

const stripExtension = (path: string) => path.replace(/\.md$/, "")
const titleOf = (path: string) => stripExtension(path.split("/").pop() ?? path)

/** About what a tile has room for; the rest is cut off by the tile anyway. */
export const PREVIEW_CHARS = 400

interface Options {
  onSelect: (path: string) => void
  /** Resolves once the note is closed, with any note it moved to opened. */
  onClose: (path: string) => Promise<void>
  /** The start of a note, for its tile. */
  preview: (path: string) => Promise<string>
  /** The overview was put away without picking a note. */
  onDismiss: () => void
}

let options: Options | null = null
let open: string[] = []
let active = ""
let counter: HTMLButtonElement | null = null
let backdrop: HTMLElement | null = null
/** Previews read while the grid is up, so a redraw does not read again. */
const previews = new Map<string, Promise<string>>()
/**
 * The address a close moved to. Closing the note showing opens its
 * neighbour, and that change of address is not going back.
 */
let closedTo: string | null = null

export function mountOverview(handlers: Options) {
  options = handlers
}

/** The count of open notes, made once for the path bar to hold. */
export function tabCounter(): HTMLButtonElement {
  if (counter) return counter
  counter = document.createElement("button")
  counter.type = "button"
  // A path button, so it is sized for a thumb with the rest of the row.
  counter.className = "nib-path-button nib-tab-count"
  const square = document.createElement("span")
  square.className = "nib-tab-count-square"
  counter.append(square)
  counter.addEventListener("click", () => {
    if (backdrop) dismiss()
    else showOverview()
  })
  drawCounter()
  return counter
}

function drawCounter() {
  if (!counter) return
  const label = open.length === 1 ? "1 open note" : `${open.length} open notes`
  counter.title = label
  counter.setAttribute("aria-label", label)
  const square = counter.firstElementChild as HTMLElement
  // Two digits fit the square; past that it is a lot, not a number to read.
  square.textContent = open.length > 99 ? "∞" : String(open.length)
}

/** The open notes have changed. */
export function showOpen(paths: string[], current: string) {
  open = paths
  active = current
  drawCounter()
  if (backdrop) drawGrid()
}

function showOverview() {
  backdrop = document.createElement("div")
  backdrop.className = "nib-overview"

  const head = document.createElement("div")
  head.className = "nib-overview-head"
  const done = document.createElement("button")
  done.type = "button"
  done.className = "nib-overview-done"
  done.textContent = "Done"
  done.addEventListener("click", dismiss)
  head.append(document.createElement("span"), done)

  const grid = document.createElement("div")
  grid.className = "nib-overview-grid"
  backdrop.append(head, grid)

  // Put away the keyboard: what is behind is a choice of note, not one to
  // type into.
  ;(document.activeElement as HTMLElement | null)?.blur()
  document.addEventListener("keydown", onKey, true)
  // Going back leaves the note this was opened over, so it leaves this too.
  window.addEventListener("hashchange", onHashChange)
  document.body.append(backdrop)
  drawGrid()
}

function drawGrid() {
  if (!backdrop || !options) return
  const head = backdrop.querySelector(".nib-overview-head > span")
  if (head) head.textContent = counter?.title ?? ""
  const grid = backdrop.querySelector<HTMLElement>(".nib-overview-grid")
  if (!grid) return

  const { onSelect, onClose, preview } = options
  grid.replaceChildren(
    ...open.map((path) => {
      const tile = document.createElement("div")
      tile.className = `nib-overview-tile${path === active ? " is-active" : ""}`
      tile.dataset.path = path

      const pick = document.createElement("button")
      pick.type = "button"
      pick.className = "nib-overview-open"
      pick.title = path
      const title = document.createElement("span")
      title.className = "nib-overview-title"
      title.textContent = titleOf(path)
      const text = document.createElement("span")
      text.className = "nib-overview-text"
      pick.append(title, text)
      pick.addEventListener("click", () => {
        leave()
        onSelect(path)
      })
      // Filled in when read. A note that cannot be read still has its name.
      let reading = previews.get(path)
      if (!reading) {
        reading = preview(path)
        previews.set(path, reading)
      }
      void reading
        .then((start) => {
          text.textContent = start.slice(0, PREVIEW_CHARS)
        })
        .catch(() => {})

      const close = document.createElement("button")
      close.type = "button"
      close.className = "nib-overview-close"
      close.textContent = "×"
      close.title = `Close ${titleOf(path)}`
      close.setAttribute("aria-label", close.title)
      close.addEventListener("click", async () => {
        const before = location.hash
        await onClose(path)
        previews.delete(path)
        // The hashchange this caused comes after, as a task of its own.
        closedTo = location.hash === before ? null : location.hash
      })

      tile.append(pick, close)
      return tile
    }),
  )
  grid.querySelector(".is-active")?.scrollIntoView({ block: "nearest" })
}

/** Put the overview away, with nothing else to do. */
function leave() {
  if (!backdrop) return
  backdrop.remove()
  backdrop = null
  previews.clear()
  closedTo = null
  document.removeEventListener("keydown", onKey, true)
  window.removeEventListener("hashchange", onHashChange)
}

function onHashChange() {
  const fromClose = closedTo !== null && location.hash === closedTo
  closedTo = null
  if (!fromClose) leave()
}

/** Put it away and hand the note back. */
function dismiss() {
  leave()
  options?.onDismiss()
}

function onKey(event: KeyboardEvent) {
  if (event.key !== "Escape") return
  event.preventDefault()
  dismiss()
}
