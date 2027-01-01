import { android } from "./backend"
import { tabCounter } from "./overview"
import { keys } from "./keys"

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
 * On a phone the row carries buttons as well, for the ways to another note
 * that are otherwise only a keyboard shortcut and so not there at all:
 * today's note, the palette, search, find in the note, and the count of
 * open notes that stands in for the tab strip (`overview.ts`). The keys for
 * typing, the marks and undo, are on the keyboard instead (`keybar.ts`). On
 * a desktop it carries today's note only.
 *
 * On a phone it also slides away while the note is scrolled down, as a
 * phone's browser does with its address bar, and comes back as soon as it
 * is scrolled up: a small screen has more of the note to show.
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
  /** Find in the note showing, which is `Mod-F` where there are keys. */
  onFind: () => void
}

let bar: HTMLElement | null = null
let crumbs: HTMLElement | null = null
let modified: HTMLElement | null = null
let modifiedRedraw: ReturnType<typeof setTimeout> | undefined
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
  // Find in the note: lines of text under a glass, so it is not taken for
  // the vault's search beside it, which is the glass alone.
  find:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<path d="M2.2 3.2h11.6M2.2 6.4h4.4M2.2 9.6h3" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
    '<circle cx="10.4" cy="9.6" r="2.8" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M12.5 11.7 14.2 13.4" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  undo:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<path d="M5.6 3.4 2.6 6.4l3 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M2.8 6.4h6.4a3.6 3.6 0 0 1 0 7.2H6.4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  redo:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<path d="M10.4 3.4l3 3-3 3" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>' +
    '<path d="M13.2 6.4H6.8a3.6 3.6 0 0 0 0 7.2h2.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  // A line's indent: lines with an arrow pushing them right, or pulling
  // them back left.
  indent:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<path d="M2.6 3.2h10.8M7.4 6.4h6M7.4 9.6h6M2.6 12.8h10.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
    '<path d="M2.6 5.8 5 8l-2.4 2.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  outdent:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<path d="M2.6 3.2h10.8M7.4 6.4h6M7.4 9.6h6M2.6 12.8h10.8" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
    '<path d="M5 5.8 2.6 8 5 10.2" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // A list item: dots before lines. A task: a box with a tick before one.
  list:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<circle cx="3.2" cy="4" r="1.1" fill="currentColor"/><circle cx="3.2" cy="8" r="1.1" fill="currentColor"/>' +
    '<circle cx="3.2" cy="12" r="1.1" fill="currentColor"/>' +
    '<path d="M6.4 4h7M6.4 8h7M6.4 12h7" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  task:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<rect x="2" y="3.2" width="9.6" height="9.6" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M4.4 8.2 6.4 10.2 13.8 2.8" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // An image: a framed picture of a hill and the sun.
  image:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<rect x="2.2" y="2.8" width="11.6" height="10.4" rx="1.8" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<circle cx="5.7" cy="6.2" r="1.1" fill="currentColor"/>' +
    '<path d="M2.6 11.6 6 8.8l1.8 1.5 2.7-3 3 3.1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  // A link to an address: two links of a chain. The date and time: a clock.
  weblink:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<path d="M6.8 9.2a2.6 2.6 0 0 0 3.7 0l2.3-2.3a2.6 2.6 0 0 0-3.7-3.7l-1 1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>' +
    '<path d="M9.2 6.8a2.6 2.6 0 0 0-3.7 0L3.2 9.1a2.6 2.6 0 0 0 3.7 3.7l1-1" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/></svg>',
  clock:
    '<svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">' +
    '<circle cx="8" cy="8" r="5.8" fill="none" stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M8 4.8V8l2.2 1.6" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/></svg>',
}

export function iconButton(icon: string, title: string, run: () => void): HTMLButtonElement {
  const button = document.createElement("button")
  button.type = "button"
  button.className = "nib-path-button"
  button.innerHTML = ICONS[icon] ?? ""
  button.title = title
  button.setAttribute("aria-label", title)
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

  const actions = document.createElement("div")
  actions.className = "nib-path-actions"
  bar.append(actions)

  // On a desktop, today's note alone: it is a place to go first thing, and
  // the button says it is there to someone who has not learnt the key. The
  // rest are more things on screen that the keyboard already does better.
  if (!android) {
    const daily = iconButton("daily", "Today's note", options.onDaily)
    daily.title = `Today's note (${keys("Mod-D")})`
    actions.classList.add("is-desktop")
    actions.append(daily)
    return
  }

  actions.append(
    iconButton("daily", "Today's note", options.onDaily),
    iconButton("palette", "Open a note", options.onPalette),
    iconButton("search", "Search the vault", options.onSearch),
    iconButton("find", "Find in the note", options.onFind),
    tabCounter(),
  )
  followFinger()
}

/**
 * How far the page moves one way before the bar follows, so that a finger
 * resting on the screen, or a line reflowing, does not make it flicker.
 */
const SLACK_PX = 12
/** How long after the last scroll of a fling it still counts as the finger's. */
const FLING_MS = 150
let lastY = 0
let travelled = 0
let down = false
let touching = false
let flingUntil = 0

function followFinger() {
  const opts = { passive: true, capture: true }
  // A tap on the keys above the keyboard, or on the bar itself, is not a
  // scroll: the page an Undo or a typed key moves is moved by nib.
  addEventListener(
    "touchstart",
    (event) => {
      const at = event.target instanceof Element ? event.target : null
      touching = !at?.closest("#keybar, #note-path, #sidebar-toggle")
    },
    opts,
  )
  const lifted = () => {
    if (touching) flingUntil = performance.now() + FLING_MS
    touching = false
  }
  addEventListener("touchend", lifted, opts)
  addEventListener("touchcancel", lifted, opts)
  addEventListener("scroll", awayWhileScrollingDown, { passive: true })
}

/**
 * Put the bar away while a finger scrolls the page down, and back while it
 * scrolls up or the page is near the top, where the bar's own room is still
 * on screen.
 *
 * Only the finger's scrolls, and the fling after it lifts: the page moved
 * by nib itself, to the place a note was left or to keep the line being
 * typed in sight, leaves the bar as it was. Near the top the bar comes back
 * whatever moved the page: a note cut short there has nothing left to
 * scroll, so no finger could bring it back. One class on the body, so the
 * bar and the tree's button that sits on it move together, in CSS.
 */
function awayWhileScrollingDown() {
  const y = window.scrollY
  const moved = y - lastY
  lastY = y
  if (!bar) return
  const nearTop = y <= bar.offsetHeight
  if (nearTop) setAway(false)
  const now = performance.now()
  if (!touching && now >= flingUntil) return
  if (!touching) flingUntil = now + FLING_MS
  if (moved === 0) return
  if (moved > 0 === down) {
    travelled += Math.abs(moved)
  } else {
    down = moved > 0
    travelled = Math.abs(moved)
  }
  if (!nearTop && travelled >= SLACK_PX) setAway(down)
}

function setAway(away: boolean) {
  if (document.body.classList.contains("nib-path-away") === away) return
  document.body.classList.toggle("nib-path-away", away)
}

/**
 * Where the cursor must stay below to be seen: the bottom of the bars at the
 * top, which are fixed over the page. For CodeMirror's `coveredMargins`,
 * which would otherwise scroll a line to the top of the window, behind them.
 *
 * The bar's place in the layout rather than its rectangle, so that a bar
 * still sliding in or out counts as where it is going. What is above it, the
 * tabs and the status bar's strip, covers the note while it is away too.
 */
export function pathMargin() {
  if (!bar || bar.hidden) return null
  const away = document.body.classList.contains("nib-path-away")
  return { top: bar.offsetTop + (away ? 0 : bar.offsetHeight), elt: bar }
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
  // A note just opened says where it is, wherever its page was left.
  setAway(false)
  lastY = window.scrollY
  travelled = 0
  // The bar is fixed, so the page has to leave room for it.
  document.body.classList.add("nib-with-path")
}
