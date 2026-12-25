import { android } from "./backend"
import { pinMark, showOpen } from "./overview"
import { readStored, vaultKey, writeStored } from "./storage"

/**
 * The notes that are open, across the top.
 *
 * A tab is a note path and nothing more. What is in the editor for it --
 * the text, the undo history, where the cursor was -- is held by the shell,
 * so this file is only ever about which notes are open and which is showing.
 */

const stripExtension = (path: string) => path.replace(/\.md$/, "")
const titleOf = (path: string) => stripExtension(path.split("/").pop() ?? path)

interface Options {
  onSelect: (path: string) => void
  onClose: (path: string) => void
  /** The tabs in the order a dragged one has just put them in. */
  onReorder: (paths: string[]) => void
  /** A tab's menu, asked for at the pointer. */
  onMenu: (path: string, x: number, y: number) => void
}

let options: Options | null = null
let open: string[] = []
let active = ""
let pinned: string[] = []
/**
 * The tabs drawn, by note. Kept from one drawing to the next, as a click is
 * lost when what was pressed is not there any more on release, and pressing a
 * tab can itself rename a note, by taking the cursor out of the title.
 */
const drawn = new Map<string, HTMLElement>()

/** How far a press travels before it is a drag rather than a click. */
const DRAG_SLOP = 4

/**
 * How long a finger stays put before it is moving a tab.
 *
 * A mouse says which it meant by moving: a press that travels is a drag, and
 * one that does not is a click. A finger cannot, because the strip scrolls
 * sideways under the same gesture -- so on a touch screen the drag is the
 * one that waited, and a finger that moves before this is scrolling.
 */
const HOLD_MS = 300

interface Drag {
  /** The tab being moved, and where it started in the strip. */
  tab: HTMLElement
  from: number
  pointer: number
  startX: number
  /** Waiting to see whether this is a drag at all. */
  hold: ReturnType<typeof setTimeout> | null
  armed: boolean
  /** Where the tabs were when the drag armed, so the marker cannot chase
      the boxes it is moving. */
  rects: DOMRect[]
  /** Where it would land, and the line drawn where that is. */
  target: number
  marker: HTMLElement | null
  /** Stops the strip scrolling under a finger that is moving a tab. */
  stopScroll: ((event: TouchEvent) => void) | null
}

let drag: Drag | null = null

/**
 * Whether the press that just ended was a drag.
 *
 * A click follows a press that stayed on the same element, and the tab a
 * drag ends on is not one to open -- it is the one just put there.
 */
let dragged = false

export function openTabs(): string[] {
  return readStored<string[]>(vaultKey("tabs"), [])
}

/** The open notes kept open however many more are opened. */
export function pinnedTabs(): string[] {
  return readStored<string[]>(vaultKey("pinned"), [])
}

export function mountTabs(handlers: Options) {
  options = handlers
}

/** Pinning is a property of an open tab, so a closed one is unpinned. */
export function showTabs(paths: string[], current: string, pins: string[]) {
  open = paths
  active = current
  pinned = pins.filter((path) => paths.includes(path))
  writeStored(vaultKey("tabs"), paths)
  writeStored(vaultKey("pinned"), pinned)
  render()
}

/**
 * The note was deleted. Its tab stays until it is known which note to show
 * instead, but a reload before that is not to bring it back.
 */
export function tabDeleted(path: string) {
  writeStored(vaultKey("tabs"), openTabs().filter((tab) => tab !== path))
}

/** The note is called `to` now, and its tab stays the one it was. */
export function tabRenamed(from: string, to: string) {
  const tab = drawn.get(from)
  if (!tab) return
  drawn.delete(from)
  drawn.set(to, tab)
  tab.dataset.path = to
}

/** Where a tab dropped at `x` would land, against the strip as it was. */
function dropIndex(rects: DOMRect[], x: number, from: number): number {
  let index = 0
  for (const [at, box] of rects.entries()) {
    if (x > box.left + box.width / 2) index = at + 1
  }
  // The tab is lifted out before it is put back, so everything after where
  // it was has shifted one place towards it.
  if (index > from) index -= 1
  return Math.max(0, Math.min(index, rects.length - 1))
}

function endDrag(commit: boolean) {
  if (!drag) return
  const { tab, hold, marker, stopScroll, armed, from, target, pointer } = drag
  const host = tab.parentElement
  if (hold) clearTimeout(hold)
  marker?.remove()
  if (stopScroll) host?.removeEventListener("touchmove", stopScroll)
  if (armed && tab.hasPointerCapture(pointer)) tab.releasePointerCapture(pointer)
  tab.classList.remove("is-dragging")
  tab.style.transform = ""
  drag = null

  if (!armed) return
  // The click that a finished press fires is on its way; the tab it lands
  // on is not one to open.
  dragged = true
  setTimeout(() => {
    dragged = false
  }, 0)

  if (!commit || target === from) return
  const next = [...open]
  const [moved] = next.splice(from, 1)
  if (moved !== undefined) next.splice(target, 0, moved)
  options?.onReorder(next)
}

function arm() {
  if (!drag || drag.armed) return
  const host = drag.tab.parentElement
  if (!host) return
  drag.armed = true
  drag.hold = null
  // Captured here rather than on the press that started this. A captured
  // pointer takes the click with it: it is delivered to whatever holds the
  // capture instead of to what was pressed, so capturing every press meant
  // the label never heard the click that opens its note.
  drag.tab.setPointerCapture(drag.pointer)
  drag.tab.classList.add("is-dragging")
  drag.rects = [...host.querySelectorAll<HTMLElement>(".nib-tab")].map((tab) =>
    tab.getBoundingClientRect(),
  )
  // A finger moving a tab is not a finger scrolling the strip, and the
  // browser cannot be told that by `touch-action` without giving up
  // scrolling the strip at all.
  drag.stopScroll = (event: TouchEvent) => event.preventDefault()
  host.addEventListener("touchmove", drag.stopScroll, { passive: false })
}

function moveDrag(x: number) {
  if (!drag || !drag.armed) return
  const host = drag.tab.parentElement
  if (!host) return
  drag.tab.style.transform = `translateX(${x - drag.startX}px)`

  const target = dropIndex(drag.rects, x, drag.from)
  drag.target = target
  // Where it would land, as a line between the tabs it would land between.
  // A flex child of its own rather than something drawn over them: the
  // strip then opens at the gap, which is what is being asked about.
  if (!drag.marker) {
    drag.marker = document.createElement("div")
    drag.marker.className = "nib-tab-drop"
  }
  const tabs = [...host.querySelectorAll<HTMLElement>(".nib-tab")]
  const after = target >= drag.from ? tabs[target]?.nextSibling ?? null : tabs[target] ?? null
  host.insertBefore(drag.marker, after)
}

function beginDrag(event: PointerEvent, tab: HTMLElement) {
  // The close button is not a handle, and neither is any other button.
  if (event.button !== 0) return
  if ((event.target as HTMLElement).closest(".nib-tab-close")) return

  endDrag(false)
  const from = open.indexOf(pathOf(tab))
  drag = {
    tab,
    from,
    pointer: event.pointerId,
    startX: event.clientX,
    hold: null,
    armed: false,
    rects: [],
    target: from,
    marker: null,
    stopScroll: null,
  }
  if (event.pointerType !== "mouse") drag.hold = setTimeout(arm, HOLD_MS)
}

function dragTo(event: PointerEvent) {
  if (!drag || event.pointerId !== drag.pointer) return
  if (drag.armed) {
    moveDrag(event.clientX)
    return
  }
  if (Math.abs(event.clientX - drag.startX) < DRAG_SLOP) return
  // A mouse that has travelled is dragging. A finger that has travelled
  // before the hold was up is scrolling the strip, and is left to it.
  if (event.pointerType === "mouse") {
    arm()
    moveDrag(event.clientX)
  } else {
    endDrag(false)
  }
}

const pathOf = (tab: HTMLElement) => tab.dataset.path ?? ""

/** A tab for a note, whose name can change while it is there. */
function makeTab(path: string): HTMLElement {
  const tab = document.createElement("div")
  tab.className = "nib-tab"
  tab.dataset.path = path
  tab.addEventListener("contextmenu", (event) => {
    event.preventDefault()
    event.stopPropagation()
    options?.onMenu(pathOf(tab), event.clientX, event.clientY)
  })
  // Middle click closes, as it does on a tab anywhere else -- on the
  // whole tab, its `×` included, not only on the name. The paste of the
  // primary selection it would otherwise make into the note underneath
  // is refused in `middle.ts`.
  tab.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return
    event.preventDefault()
    options?.onClose(pathOf(tab))
  })
  tab.addEventListener("pointerdown", (event) => beginDrag(event, tab))
  tab.addEventListener("pointermove", dragTo)
  tab.addEventListener("pointerup", () => endDrag(true))
  // A drag the system takes away -- a phone call, a window losing the
  // pointer -- leaves the tabs where they were rather than half moved.
  tab.addEventListener("pointercancel", () => endDrag(false))

  const label = document.createElement("button")
  label.type = "button"
  label.className = "nib-tab-label"
  label.addEventListener("click", () => {
    if (dragged) return
    options?.onSelect(pathOf(tab))
  })

  const close = document.createElement("button")
  close.type = "button"
  close.className = "nib-tab-close"
  close.textContent = "×"
  close.addEventListener("click", (event) => {
    event.stopPropagation()
    options?.onClose(pathOf(tab))
  })

  tab.append(label, close)
  return tab
}

/** The note's tab, the one drawn before if there is one, as it should look now. */
function tabFor(path: string): HTMLElement {
  const tab = drawn.get(path) ?? makeTab(path)
  const isPinned = pinned.includes(path)
  tab.classList.toggle("is-active", path === active)
  tab.classList.toggle("is-pinned", isPinned)

  const label = tab.querySelector<HTMLElement>(".nib-tab-label")!
  label.textContent = titleOf(path)
  if (isPinned) label.prepend(pinMark())
  label.title = isPinned ? `${path} (pinned)` : path

  const close = tab.querySelector<HTMLElement>(".nib-tab-close")!
  close.title = `Close ${titleOf(path)}`
  close.setAttribute("aria-label", close.title)
  return tab
}

function render() {
  const host = document.querySelector<HTMLElement>("#tabs")
  if (!host || !options) return

  // A phone counts its tabs instead, in the path bar (`overview.ts`).
  if (android) {
    host.hidden = true
    showOpen(open, active, pinned)
    return
  }

  // A lone tab is not a choice, so it is not worth the strip of screen.
  const showing = open.length > 1
  document.body.classList.toggle("nib-with-tabs", showing)
  host.hidden = !showing

  const tabs = showing ? open.map(tabFor) : []
  const before = [...host.querySelectorAll<HTMLElement>(".nib-tab")]
  // Left in place when they are the same ones: taking a tab out, if only to
  // put it back, loses the click of a press on it too.
  if (tabs.length !== before.length || tabs.some((tab, at) => tab !== before[at])) {
    // The places a drag goes by are not where the tabs are any more.
    endDrag(false)
    host.replaceChildren(...tabs)
    drawn.clear()
    for (const tab of tabs) drawn.set(pathOf(tab), tab)
  }
  if (!showing) return

  host.querySelector(".nib-tab.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" })
}
