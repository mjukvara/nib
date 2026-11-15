import { endingALongPress, menuOn } from "./press"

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
 *
 * Below the open notes are the ones looked at most recently and since
 * closed, so closing a tab loses nothing: what a phone's note apps keep
 * instead of tabs.
 */

const stripExtension = (path: string) => path.replace(/\.md$/, "")
const titleOf = (path: string) => stripExtension(path.split("/").pop() ?? path)

/** About what a tile has room for; the rest is cut off by the tile anyway. */
export const PREVIEW_CHARS = 400

/**
 * Recent notes shown below the open ones. Each is read from disk for its
 * tile, so a few screens' worth, not the whole history.
 */
export const RECENT_TILES = 12

/** Drawn before a pinned note's name, in the strip and on its tile. */
export function pinMark(): HTMLElement {
  const mark = document.createElement("span")
  mark.className = "nib-pin"
  mark.setAttribute("aria-label", "pinned")
  mark.innerHTML =
    '<svg viewBox="0 0 16 16" width="11" height="11" aria-hidden="true">' +
    '<path d="M6 2h4l-.6 4.2 2.6 2.3v1H4v-1l2.6-2.3z" fill="currentColor"/>' +
    '<path d="M8 9.5V14" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>'
  return mark
}

interface Options {
  onSelect: (path: string) => void
  /** A tile's menu, from a long press or a right click. */
  onMenu: (path: string, x: number, y: number) => void
  /** Resolves once the note is closed, with any note it moved to opened. */
  onClose: (path: string) => Promise<void>
  /** The start of a note, for its tile. */
  preview: (path: string) => Promise<string>
  /** Notes looked at lately and not open, most recent first. */
  recent: () => string[]
  /** The overview was put away without picking a note. */
  onDismiss: () => void
}

let options: Options | null = null
let open: string[] = []
let active = ""
let pinned: string[] = []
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
export function showOpen(paths: string[], current: string, pins: string[]) {
  open = paths
  active = current
  pinned = pins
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

  // One scrolling body: the open notes, then the recent ones under a
  // heading of their own.
  const body = document.createElement("div")
  body.className = "nib-overview-body"
  const grid = document.createElement("div")
  grid.className = "nib-overview-grid nib-overview-tabs"
  const recentHead = document.createElement("h2")
  recentHead.className = "nib-overview-recent-head"
  recentHead.textContent = "Recently closed"
  const recentGrid = document.createElement("div")
  recentGrid.className = "nib-overview-grid nib-overview-recent"
  body.append(grid, recentHead, recentGrid)
  backdrop.append(head, body)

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
  const grid = backdrop.querySelector<HTMLElement>(".nib-overview-tabs")
  const recentHead = backdrop.querySelector<HTMLElement>(".nib-overview-recent-head")
  const recentGrid = backdrop.querySelector<HTMLElement>(".nib-overview-recent")
  if (!grid || !recentHead || !recentGrid) return

  const { onClose } = options
  grid.replaceChildren(
    ...open.map((path) => {
      const tile = drawTile(path)
      if (path === active) tile.classList.add("is-active")
      if (pinned.includes(path)) {
        tile.classList.add("is-pinned")
        tile.querySelector(".nib-overview-title")?.prepend(pinMark())
      }
      // Only an open note has anything to pin, so only its tile has a menu.
      menuOn(tile, (x, y) => options?.onMenu(path, x, y))

      const close = document.createElement("button")
      close.type = "button"
      close.className = "nib-overview-close"
      close.textContent = "×"
      close.title = `Close ${titleOf(path)}`
      close.setAttribute("aria-label", close.title)
      close.addEventListener("click", async () => {
        const before = location.hash
        await onClose(path)
        // The hashchange this caused comes after, as a task of its own.
        closedTo = location.hash === before ? null : location.hash
      })

      tile.append(close)
      return tile
    }),
  )
  // A closed note has nothing to close, so its tile is only the note.
  const recent = options.recent().filter((path) => !open.includes(path)).slice(0, RECENT_TILES)
  recentHead.hidden = recent.length === 0
  recentGrid.replaceChildren(...recent.map(drawTile))
  grid.querySelector(".is-active")?.scrollIntoView({ block: "nearest" })
}

/** A tile for a note: its name and the start of its text, to open it by. */
function drawTile(path: string): HTMLElement {
  const { onSelect, preview } = options!
  const tile = document.createElement("div")
  tile.className = "nib-overview-tile"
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
    // The tap that ends a long press is the menu's, not a pick.
    if (endingALongPress()) return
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

  tile.append(pick)
  return tile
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
