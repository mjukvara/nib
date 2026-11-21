/**
 * The vault as a tree, down the side.
 *
 * The tree is derived from the note index rather than fetched separately, so
 * it is never out of step with what the palette offers. A directory holding
 * no notes therefore does not appear, which in a notes app is the same thing
 * as not existing.
 */

import { endingALongPress, menuOn } from "./press"
import { readStored, vaultKey, writeStored } from "./storage"
import { fuzzyScore } from "./switcher"

export interface TreeNode {
  name: string
  path: string
  isDirectory: boolean
  children: TreeNode[]
}

const stripExtension = (path: string) => path.replace(/\.md$/, "")

export function buildTree(notes: string[], folders: string[] = []): TreeNode[] {
  const root: TreeNode = { name: "", path: "", isDirectory: true, children: [] }

  /** The node for a folder path, making it and its parents if need be. */
  const folderAt = (parts: string[]): TreeNode => {
    let node = root
    parts.forEach((part, index) => {
      const here = parts.slice(0, index + 1).join("/")
      let child = node.children.find((c) => c.name === part && c.isDirectory)
      if (!child) {
        child = { name: part, path: here, isDirectory: true, children: [] }
        node.children.push(child)
      }
      node = child
    })
    return node
  }

  // Folders first, and from their own list: one holding no notes has nothing
  // to infer it from, and a folder that cannot be seen until something is
  // written into it looks like a folder that was never made.
  for (const folder of folders) folderAt(folder.split("/").filter(Boolean))

  for (const note of notes) {
    const parts = note.split("/").filter(Boolean)
    const file = parts.pop()
    if (!file) continue
    folderAt(parts).children.push({ name: file, path: note, isDirectory: false, children: [] })
  }

  const sort = (nodes: TreeNode[]) => {
    nodes.sort(
      (a, b) =>
        Number(b.isDirectory) - Number(a.isDirectory) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    )
    for (const node of nodes) sort(node.children)
  }
  sort(root.children)
  return root.children
}

// --- persisted view state -------------------------------------------------

/** Folders belong to a vault; whether the panel is showing does not. */
const VISIBLE_KEY = "md:sidebar:visible"
const expandedKey = () => vaultKey("sidebar:expanded")

/**
 * Where the tree stops being a panel beside the note and becomes a drawer
 * over it. Kept in step with the same width in `style.css`: a phone cannot
 * give a third of its screen to a file tree and still be an editor.
 */
const NARROW_PX = 700
const narrow = () => window.innerWidth <= NARROW_PX

/** Whether the tree is a drawer over the note rather than a panel beside it. */
export const narrowScreen = narrow

/**
 * Put the keyboard away and drop the selection.
 *
 * On a phone the soft keyboard is half the screen and the tree is a drawer
 * over the note, so opening the tree with the editor still focused means
 * looking at a drawer through the gap above the keyboard. Blurring closes
 * it, and clearing the selection with it takes away the highlight and the
 * handles that would otherwise sit there while you are somewhere else.
 */
function putTheKeyboardAway() {
  document.querySelector<HTMLElement>(".cm-content")?.blur()
  window.getSelection()?.removeAllRanges()
}

/**
 * What the tree is filtered to, and the field holding it.
 *
 * Not stored: a filter is what you are doing now, not how you keep the
 * tree. The field is made once and reused across renders -- the tree is
 * rebuilt on every save and every index refresh, and a field replaced
 * underneath a hand that is typing into it loses the focus and the caret.
 */
let filter = ""
let field: HTMLInputElement | null = null
/**
 * Whether the field is showing with nothing typed in it yet. One with
 * something in it shows regardless: a filter you cannot see is a tree
 * missing notes for no reason anyone can tell.
 */
let filterOpen = false

/**
 * Folders shut by hand while a filter is on.
 *
 * A filter opens every folder it left standing, because a match inside a
 * closed folder is not shown at all. Shutting one anyway has to be possible
 * or its caret is a dead button -- and it is forgotten as soon as the
 * filter changes, since the tree it applied to is gone.
 */
let shutWhileFiltering = new Set<string>()

/**
 * Notes picked out with Alt- or Shift-click, for the menu to act on at once.
 *
 * Empty is the usual case, and then the note a menu is about is the one it
 * was opened on. Not stored: like the filter, it is what you are doing now.
 */
let selected = new Set<string>()
/**
 * Where a Shift-click's range runs from: the row last Alt-clicked, or the
 * note open when it is `null`.
 */
let anchor: string | null = null

let expanded = new Set<string>(readStored<string[]>(expandedKey(), []))
// Open by default, except where it would cover the note it is next to.
let visible = readStored<boolean>(VISIBLE_KEY, !narrow())

/**
 * A folder was renamed: the folders under it stay open or closed as they
 * were, and rows selected inside it stay selected under their new paths.
 */
export function folderRenamed(from: string, to: string) {
  const moved = (path: string) =>
    path === from ? to : path.startsWith(`${from}/`) ? to + path.slice(from.length) : path
  expanded = new Set([...expanded].map(moved))
  writeStored(expandedKey(), [...expanded])
  selected = new Set([...selected].map(moved))
  if (anchor !== null) anchor = moved(anchor)
}

/** Reload the per-vault state after the vault has changed. */
export function reloadSidebarState() {
  expanded = new Set(readStored<string[]>(expandedKey(), []))
  shown = null
  selected.clear()
  anchor = null
}

export function sidebarVisible(): boolean {
  return visible
}

const TOGGLE_ID = "sidebar-toggle"

/** The button, created once and kept in step with the sidebar's state. */
function toggleButton(): HTMLButtonElement {
  const existing = document.querySelector<HTMLButtonElement>(`#${TOGGLE_ID}`)
  if (existing) return existing

  const button = document.createElement("button")
  button.id = TOGGLE_ID
  button.type = "button"
  // Drawn rather than an icon font or an emoji: it has to look the same
  // everywhere and take the text colour.
  button.innerHTML =
    '<svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true">' +
    '<rect x="1.6" y="2.6" width="12.8" height="10.8" rx="2" fill="none"' +
    ' stroke="currentColor" stroke-width="1.4"/>' +
    '<path d="M6 2.6 V13.4" stroke="currentColor" stroke-width="1.4"/>' +
    '<rect class="nib-toggle-fill" x="2.3" y="3.3" width="3" height="9.4" rx="1"' +
    ' fill="currentColor"/></svg>'
  button.addEventListener("click", () => {
    toggleSidebar()
    // Not on a phone, either way: opening the tree there is a reason to put
    // the keyboard away, and closing it is not a reason to bring it back --
    // tapping the note is how typing starts again.
    if (!narrow()) document.querySelector<HTMLElement>(".cm-content")?.focus()
  })
  document.body.appendChild(button)
  return button
}

/**
 * How wide the panel was dragged, in pixels; `null` is the stylesheet's
 * 15rem. Like whether it is showing, this is about the window, not a vault.
 */
const WIDTH_KEY = "md:sidebar:width"
/** Narrower than this and a tree three folders deep is all ellipses. */
const MIN_WIDTH_PX = 160
/** Wider than this and the note is what is beside the tree, not the other way round. */
const MAX_WIDTH_SHARE = 0.5

const storedWidth = readStored<unknown>(WIDTH_KEY, null)
// Anything else would make the stylesheet's value invalid, and the panel lose its width.
let width = typeof storedWidth === "number" && Number.isFinite(storedWidth) ? storedWidth : null

/**
 * The width as CSS. Capped at half the window there rather than when it is
 * stored, so a window made smaller later gives up tree before note, and
 * gets the width back when it grows again.
 */
function applyWidth() {
  const root = document.documentElement.style
  const value = width === null ? "" : `min(${width}px, ${MAX_WIDTH_SHARE * 100}vw)`
  // Laid out again on every save otherwise, for a width that has not moved.
  if (root.getPropertyValue("--sidebar-width") === value) return
  if (value) root.setProperty("--sidebar-width", value)
  else root.removeProperty("--sidebar-width")
}

const RESIZE_ID = "sidebar-resize"

/**
 * The strip along the panel's edge that drags it wider or narrower, created
 * once like the button. Outside `#sidebar`, which is rebuilt on every save.
 * A double click puts the width back to where it started.
 */
function resizeHandle(): HTMLElement {
  const existing = document.querySelector<HTMLElement>(`#${RESIZE_ID}`)
  if (existing) return existing

  const handle = document.createElement("div")
  handle.id = RESIZE_ID
  handle.title = "Drag to resize the file tree, double-click to reset it"

  let from: { x: number; width: number } | null = null
  handle.addEventListener("pointerdown", (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    const panel = document.querySelector<HTMLElement>("#sidebar")
    from = { x: event.clientX, width: panel?.getBoundingClientRect().width ?? MIN_WIDTH_PX }
    // The handle is all there is to press, so there is no click elsewhere
    // for the capture to misdeliver.
    handle.setPointerCapture(event.pointerId)
    handle.classList.add("is-dragging")
    document.body.classList.add("nib-resizing-sidebar")
  })
  handle.addEventListener("pointermove", (event) => {
    if (!from) return
    const wanted = from.width + event.clientX - from.x
    width = Math.round(Math.min(Math.max(wanted, MIN_WIDTH_PX), window.innerWidth * MAX_WIDTH_SHARE))
    applyWidth()
  })
  const end = () => {
    if (!from) return
    from = null
    handle.classList.remove("is-dragging")
    document.body.classList.remove("nib-resizing-sidebar")
    writeStored(WIDTH_KEY, width)
  }
  handle.addEventListener("pointerup", end)
  handle.addEventListener("pointercancel", end)
  handle.addEventListener("dblclick", () => {
    width = null
    writeStored(WIDTH_KEY, width)
    applyWidth()
  })
  document.body.appendChild(handle)
  return handle
}

/**
 * Reserve the sidebar's space before anything else is laid out.
 *
 * The tree's contents arrive with the note index, which is a fetch away. If
 * the body padding waited for that, the editor would lay out at full width
 * and reflow underneath a scroll position that had already been restored.
 */
export function applySidebarLayout() {
  document.body.classList.toggle("nib-with-sidebar", visible)
  const host = document.querySelector<HTMLElement>("#sidebar")
  if (host) host.hidden = !visible
  applyWidth()
  resizeHandle()

  const button = toggleButton()
  button.classList.toggle("is-open", visible)
  button.setAttribute("aria-expanded", String(visible))
  button.title = `${visible ? "Hide" : "Show"} the file tree (Mod-Shift-B)`
  button.setAttribute("aria-label", button.title)
}

// --- rendering ------------------------------------------------------------

interface Options {
  notes: string[]
  /** Every folder, so that empty ones still appear. */
  folders: string[]
  current: string
  /** Notes that link to the one open, shown under the tree. */
  backlinks: string[]
  onOpen: (path: string, newTab: boolean) => void
  /** Right click on a note: that note, or every note selected if it is one of them. */
  onMenu: (paths: string[], x: number, y: number) => void
  /** Right click on a folder, or on the empty space below the tree. */
  onFolderMenu: (path: string, x: number, y: number) => void
  /** Notes dragged onto a folder, in the order shown; the vault's root is "". */
  onMove: (notes: string[], folder: string) => void
  /** A folder dragged onto another, or onto the vault's root, "". */
  onMoveFolder: (folder: string, into: string) => void
  /** The toolbar's buttons, which ask where as the menu's do. */
  onNewNote: () => void
  onNewFolder: () => void
}

/**
 * The notes and folders a filter leaves showing.
 *
 * The same matching the palette does, on the same text -- the note's path
 * without its extension -- so a query that finds a note there finds it
 * here. What is different is what comes back: the palette answers with a
 * list in its own order, and this answers with a tree, so every folder on
 * the way down to a match is kept and the hierarchy survives the filtering.
 */
function filtered(options: Options): { notes: string[]; folders: string[] } {
  const query = filter.trim()
  if (!query) return { notes: options.notes, folders: options.folders }

  const notes = options.notes.filter((note) => fuzzyScore(query, stripExtension(note)) !== null)
  const keep = new Set<string>()
  for (const note of notes) {
    const parts = note.split("/").filter(Boolean)
    parts.pop()
    for (let depth = 1; depth <= parts.length; depth++) keep.add(parts.slice(0, depth).join("/"))
  }
  // A folder whose own name matches stays even when it holds nothing that
  // does: it is somewhere a note could go, and the menu on it is how.
  // Anything inside one matches anyway, its path being the note's prefix.
  for (const folder of options.folders) {
    if (fuzzyScore(query, folder) !== null) keep.add(folder)
  }
  return { notes, folders: [...keep] }
}

/** The field the filter is typed into, made once and kept. */
function filterField(): HTMLInputElement {
  if (field) return field
  const input = document.createElement("input")
  input.className = "nib-tree-filter"
  input.type = "text"
  input.placeholder = "Filter…"
  input.spellcheck = false
  input.autocapitalize = "none"
  input.autocomplete = "off"
  input.addEventListener("input", () => {
    filter = input.value
    shutWhileFiltering.clear()
    // A selected note the filter hides would still be deleted with the
    // rest, out of sight.
    selected.clear()
    if (latest) renderSidebar(latest)
  })
  input.addEventListener("keydown", (event) => {
    if (event.key !== "Escape") return
    event.preventDefault()
    // Once to clear it, again to put it away: the tree is still where you were.
    if (input.value === "") closeFilter()
    else clearFilter()
  })
  field = input
  return input
}

function clearFilter() {
  filter = ""
  shutWhileFiltering.clear()
  if (field) field.value = ""
  if (latest) renderSidebar(latest)
}

function closeFilter() {
  filterOpen = false
  field?.blur()
  clearFilter()
}

function openFilter() {
  filterOpen = true
  if (latest) renderSidebar(latest)
  field?.focus()
}

/** Inline paths rather than an icon font: they take the text colour, and nothing has to load. */
const ICONS = {
  filter: '<circle cx="7" cy="7" r="4.5"/><path d="m10.5 10.5 3.5 3.5"/>',
  note: '<path d="M9.25 1.75h-5.5v12.5h8.5v-9.5z"/><path d="M9.25 1.75v3h3M8 7.5v4M6 9.5h4"/>',
  folder:
    '<path d="M1.75 4.5c0-.7.55-1.25 1.25-1.25h3l1.5 1.5h5.5c.7 0 1.25.55 1.25 1.25v6c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z"/>' +
    '<path d="M8 7.25v3.5M6.25 9h3.5"/>',
  shut: '<path d="M1.75 4.5c0-.7.55-1.25 1.25-1.25h3l1.5 1.5h5.5c.7 0 1.25.55 1.25 1.25v6c0 .7-.55 1.25-1.25 1.25H3c-.7 0-1.25-.55-1.25-1.25z"/>',
  open:
    '<path d="M1.75 4.5c0-.7.55-1.25 1.25-1.25h3l1.5 1.5h5.5c.7 0 1.25.55 1.25 1.25v.75H4.2L1.75 12.25z"/>' +
    '<path d="M1.75 12.75 4.2 6.75h10.55l-2.3 6z"/>',
  linked: '<path d="M6 4 2.5 7.5 6 11"/><path d="M2.5 7.5h7a4 4 0 0 1 4 4v1"/>',
}

function icon(name: keyof typeof ICONS): string {
  return (
    '<svg class="nib-icon" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"' +
    ' fill="none" stroke="currentColor" stroke-width="1.25" stroke-linecap="round"' +
    ` stroke-linejoin="round">${ICONS[name]}</svg>`
  )
}

/**
 * New note, new folder and the filter, along the top. The button that hides
 * the panel sits at the end of the same row, though it is not part of it:
 * it has to stay put when the panel is gone.
 */
function toolbar(options: Options): HTMLElement {
  const bar = document.createElement("div")
  bar.className = "nib-tree-toolbar"
  const button = (name: keyof typeof ICONS, label: string, run: () => void) => {
    const b = document.createElement("button")
    b.type = "button"
    b.className = "nib-tree-tool"
    b.title = label
    b.setAttribute("aria-label", label)
    b.innerHTML = icon(name)
    b.addEventListener("click", run)
    bar.appendChild(b)
    return b
  }
  const showing = filterOpen || filter !== ""
  const search = button("filter", showing ? "Put the filter away" : "Filter the tree", () =>
    showing ? closeFilter() : openFilter(),
  )
  search.setAttribute("aria-pressed", String(showing))
  button("note", "New note (Mod-N)", options.onNewNote)
  button("folder", "New folder", options.onNewFolder)
  return bar
}

let latest: Options | null = null
/** The note last rendered as current, to notice when it changes. */
let shown: string | null = null
/**
 * A note to bring into view, held until it can be.
 *
 * A note that has just been created is not in the tree yet -- the index is a
 * fetch behind -- so the reveal has to survive the renders that happen
 * before it appears.
 */
let pendingReveal: string | null = null
/**
 * A folder to bring into view, held the same way.
 *
 * Set by the path along the top: expanding the folders to reach it is a
 * render, and the row cannot be scrolled to until that render has happened.
 */
let pendingFolder: string | null = null

/** Scroll `element` into the pane, and nothing else. */
function revealInPane(pane: HTMLElement, element: HTMLElement) {
  const paneBox = pane.getBoundingClientRect()
  const box = element.getBoundingClientRect()
  if (box.top < paneBox.top) pane.scrollTop -= paneBox.top - box.top
  else if (box.bottom > paneBox.bottom) pane.scrollTop += box.bottom - paneBox.bottom
}

/**
 * Open the tree at `folder`, and mark it once it is there.
 *
 * The folders above it are expanded, since a row inside a closed folder is
 * not a row yet, and the tree is shown if it was hidden: being sent
 * somewhere invisible is the same as not being sent anywhere.
 */
export function revealFolder(folder: string) {
  const parts = folder.split("/").filter(Boolean)
  for (let depth = 1; depth <= parts.length; depth++) {
    expanded.add(parts.slice(0, depth).join("/"))
  }
  writeStored(expandedKey(), [...expanded])

  pendingFolder = folder
  markFolder(folder)
  if (!visible) {
    visible = true
    writeStored(VISIBLE_KEY, visible)
    if (narrow()) putTheKeyboardAway()
  }
  if (latest) renderSidebar(latest)
  else applySidebarLayout()
}

/**
 * How long a folder stays marked after the path bar points at it. Matches
 * the animation in the stylesheet, which is what actually fades.
 */
const MARK_MS = 1400
/**
 * The folder to mark, held here rather than as a class on the row.
 *
 * The tree is rebuilt whenever anything about the vault changes -- a save,
 * an index refresh, a note appearing under it -- and a class put on a row
 * goes with that row when it does. What is being said is "this one", which
 * is about the tree rather than about one button in it.
 */
let marked: string | null = null
let markFades: ReturnType<typeof setTimeout> | undefined

function markFolder(folder: string) {
  marked = folder
  clearTimeout(markFades)
  markFades = setTimeout(() => {
    marked = null
    if (latest) renderSidebar(latest)
  }, MARK_MS)
}

/**
 * Close the drawer, if it is one and it is open.
 *
 * Putting the cursor in the note is also the gesture for "I am done with
 * the tree": on a phone the tree is over the note, so leaving it open would
 * mean typing underneath it. On a wide screen the tree is beside the note
 * and in nobody's way, so nothing happens there.
 */
export function closeDrawer() {
  if (!visible || !narrow()) return
  visible = false
  writeStored(VISIBLE_KEY, visible)
  if (latest) renderSidebar(latest)
  else applySidebarLayout()
}

export function toggleSidebar(): boolean {
  visible = !visible
  writeStored(VISIBLE_KEY, visible)
  if (visible && narrow()) putTheKeyboardAway()
  if (latest) renderSidebar(latest)
  else applySidebarLayout()
  return visible
}

export function renderSidebar(options: Options) {
  latest = options
  const host = document.querySelector<HTMLElement>("#sidebar")
  if (!host) return

  applySidebarLayout()
  if (!visible) return

  // The tree is rebuilt whenever anything about it changes -- opening a
  // note, expanding a folder -- and rebuilding drops how far it was
  // scrolled. Carry it across, or clicking a note near the bottom throws
  // the tree back to the top.
  const scrolled = host.querySelector<HTMLElement>(".nib-tree-pane")?.scrollTop ?? 0

  // The filter field is the same element every time, but moving it into the
  // tree being built takes it out of the document for a moment, and out of
  // the document is out of focus. A save landing mid-word is enough to
  // rebuild the tree, so where the hand was has to be put back.
  const typing = field !== null && document.activeElement === field
  const caret: [number, number] | null =
    typing && field ? [field.selectionStart ?? 0, field.selectionEnd ?? 0] : null

  if (options.current !== shown) {
    shown = options.current
    anchor = null
    pendingReveal = options.current
    // Open the folders it is in, or there is nothing to scroll to.
    const parts = options.current.split("/")
    for (let depth = 1; depth < parts.length; depth++) {
      expanded.add(parts.slice(0, depth).join("/"))
    }
    writeStored(expandedKey(), [...expanded])
  }

  // A selected note that has since been deleted or moved is not one any more.
  for (const path of selected) if (!options.notes.includes(path)) selected.delete(path)

  const showing = filtered(options)
  const list = document.createElement("ul")
  list.className = "nib-tree"
  for (const node of buildTree(showing.notes, showing.folders)) list.appendChild(item(node, options))
  if (filter.trim() && showing.notes.length === 0 && showing.folders.length === 0) {
    const empty = document.createElement("li")
    empty.className = "nib-tree-empty"
    empty.textContent = "nothing matches"
    list.appendChild(empty)
  }

  // The tree scrolls; the backlinks stay put at the bottom. Below a long
  // tree they would be off screen, which is the same as not being there.
  const filterRow = document.createElement("div")
  filterRow.className = "nib-tree-filter-row"
  filterRow.appendChild(filterField())
  if (filter !== "") {
    const clear = document.createElement("button")
    clear.type = "button"
    clear.className = "nib-tree-filter-clear"
    clear.textContent = "×"
    clear.title = "Clear the filter"
    clear.setAttribute("aria-label", clear.title)
    // A phone has no Escape key, and this is mostly a phone's way around
    // the tree.
    clear.addEventListener("click", clearFilter)
    filterRow.appendChild(clear)
  }

  const tree = document.createElement("div")
  tree.className = "nib-tree-pane"
  tree.append(list)
  // The empty space below the tree is the vault's own root, which is how a
  // folder gets made when there is no folder to make it in.
  menuOn(tree, (x, y) => options.onFolderMenu("", x, y))
  // Dropping on the space below the tree moves a note to the vault's root,
  // which is otherwise somewhere a note can be dragged out of but not into.
  acceptDrops(tree, "", options)

  // The filter stays under the toolbar rather than scrolling with the tree:
  // what it is filtered to is worth seeing from anywhere in it.
  const top = filterOpen || filter !== "" ? [toolbar(options), filterRow] : [toolbar(options)]
  host.replaceChildren(...top, tree, backlinkSection(options))

  if (typing && field) {
    field.focus()
    if (caret) field.setSelectionRange(caret[0], caret[1])
  }

  tree.scrollTop = scrolled

  // A folder asked for by name wins over the note showing: it was asked for
  // just now, and the note is where the tree already was.
  if (pendingFolder !== null) {
    const wanted = pendingFolder
    pendingFolder = null
    // The vault's own root has no row: it is the top of the tree rather
    // than somewhere in it.
    if (!wanted) {
      tree.scrollTop = 0
      return
    }
    const row = tree.querySelector<HTMLElement>(`.nib-tree-dir[data-path="${CSS.escape(wanted)}"]`)
    if (row) {
      revealInPane(tree, row)
      return
    }
  }

  const current = pendingReveal
    ? tree.querySelector<HTMLElement>(".nib-tree-file.is-current")
    : null
  if (current) {
    pendingReveal = null
    revealInPane(tree, current)
  }
}

function item(node: TreeNode, options: Options): HTMLLIElement {
  const li = document.createElement("li")

  if (!node.isDirectory) {
    const row = document.createElement("button")
    row.type = "button"
    row.className = "nib-tree-file"
    row.textContent = stripExtension(node.name)
    row.dataset.path = node.path
    if (node.path === options.current) row.classList.add("is-current")
    if (selected.has(node.path)) row.classList.add("is-selected")
    openOn(row, node.path, options, true)
    // Dragging a note is how it is moved, and dragging a selected one moves
    // the selection, as the menu on one acts on all of them. The paths travel
    // in a type of their own; plain text stays the one path, which is what
    // anywhere else the note is dropped would make sense of.
    row.draggable = true
    row.addEventListener("dragstart", (event) => {
      const lit = litRows()
      const paths = lit.length > 1 && lit.includes(node.path) ? lit : [node.path]
      event.dataTransfer?.setData(NOTES_TYPE, JSON.stringify(paths))
      event.dataTransfer?.setData("text/plain", node.path)
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"
      liftLabel(event, paths.length > 1 ? `${paths.length} notes` : stripExtension(node.name))
    })
    row.addEventListener("dragend", dropLabel)
    li.appendChild(row)
    return li
  }

  // A filter opens every folder it left standing: a match inside a closed
  // one is a match nobody can see. Shutting one by hand still shuts it.
  const filtering = filter.trim() !== ""
  const isOpen = filtering ? !shutWhileFiltering.has(node.path) : expanded.has(node.path)
  const row = document.createElement("button")
  row.type = "button"
  row.className = "nib-tree-dir"
  if (marked === node.path) row.classList.add("is-revealed")
  row.dataset.path = node.path
  row.setAttribute("aria-expanded", String(isOpen))
  const label = document.createElement("span")
  label.className = "nib-tree-label"
  label.textContent = node.name
  row.innerHTML = icon(isOpen ? "open" : "shut")
  row.appendChild(label)
  row.addEventListener("click", () => {
    if (endingALongPress()) return
    if (filtering) {
      // Not written down: it belongs to this filter, not to the tree.
      if (isOpen) shutWhileFiltering.add(node.path)
      else shutWhileFiltering.delete(node.path)
    } else {
      if (isOpen) expanded.delete(node.path)
      else expanded.add(node.path)
      writeStored(expandedKey(), [...expanded])
    }
    if (latest) renderSidebar(latest)
  })
  menuOn(row, (x, y) => options.onFolderMenu(node.path, x, y))
  // A folder is moved as a note is, by dragging it, though only on its own:
  // the selection is notes.
  row.draggable = true
  row.addEventListener("dragstart", (event) => {
    event.dataTransfer?.setData(FOLDER_TYPE, node.path)
    event.dataTransfer?.setData("text/plain", node.path)
    if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"
    liftLabel(event, node.name)
    draggedFolder = node.path
  })
  row.addEventListener("dragend", dropLabel)
  li.appendChild(row)

  if (isOpen) {
    const children = document.createElement("ul")
    children.className = "nib-tree"
    for (const child of node.children) children.appendChild(item(child, options))
    li.appendChild(children)
  }

  // The whole block, not just the row: an open folder's contents are part of
  // it, and dragging over them meant dropping past the folder into whatever
  // was behind -- the vault's root.
  acceptDrops(li, node.path, options)
  return li
}

/**
 * The notes pointing at this one.
 *
 * Shown even when there are none: a section that only exists when it has
 * something in it is a section nobody knows about.
 */
function backlinkSection(options: Options): HTMLElement {
  const section = document.createElement("div")
  section.className = "nib-backlinks"

  const heading = document.createElement("div")
  heading.className = "nib-tree-heading"
  heading.innerHTML = icon("linked")
  heading.append(`Linked from ${options.backlinks.length}`)
  section.appendChild(heading)

  if (!options.backlinks.length) {
    const empty = document.createElement("div")
    empty.className = "nib-backlinks-empty"
    empty.textContent = "No note links here yet"
    section.appendChild(empty)
    return section
  }

  const list = document.createElement("ul")
  list.className = "nib-tree"
  for (const path of options.backlinks) {
    const li = document.createElement("li")
    const row = document.createElement("button")
    row.type = "button"
    row.className = "nib-tree-file"
    row.textContent = stripExtension(path)
    openOn(row, path, options)
    li.appendChild(row)
    list.appendChild(li)
  }
  section.appendChild(list)
  return section
}

/**
 * Make a row open its note, in a new tab when asked the usual ways.
 *
 * A middle click is an `auxclick`, not a `click`. Its press, and the paste
 * that would follow it, are refused for the whole page in `middle.ts`.
 *
 * Ctrl-click opens a new tab in the tree too, as on a link, since a touchpad
 * hardly has a middle click. Selecting takes Alt-click for one note and
 * Shift-click for a range there instead, as Obsidian does. The backlinks are
 * a list of places to go, not things to act on, and select nothing.
 */
function openOn(row: HTMLElement, path: string, options: Options, selectable = false) {
  const open = (event: MouseEvent) => {
    // The tap that ends a long press: its menu is already open, and this
    // would open the note underneath it.
    if (endingALongPress()) return
    if (selectable && event.button === 0) {
      if (event.shiftKey || (event.altKey && !event.metaKey && !event.ctrlKey)) {
        select(path, event.shiftKey)
        return
      }
      selected.clear()
      anchor = null
    }
    options.onOpen(path, event.metaKey || event.ctrlKey || event.button === 1)
    // On a narrow screen the tree is over the note rather than beside it,
    // so leaving it open would mean opening a note you cannot see.
    if (!narrow()) return
    visible = false
    writeStored(VISIBLE_KEY, visible)
    if (latest) renderSidebar(latest)
  }

  row.addEventListener("click", open)
  row.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return
    event.preventDefault()
    open(event)
  })
  menuOn(row, (x, y) => {
    if (selectable) {
      const lit = litRows()
      if (lit.length > 1 && lit.includes(path)) {
        options.onMenu(lit, x, y)
        return
      }
      // A menu on a row outside the selection is about that row alone, and
      // the selection goes, so that what is lit is what the menu acts on.
      if (selected.size) {
        selected.clear()
        if (latest) renderSidebar(latest)
      }
    }
    options.onMenu([path], x, y)
  })
}

/** The notes in the tree as shown, top to bottom. */
function treeRows(): string[] {
  return [...document.querySelectorAll<HTMLElement>(".nib-tree-pane .nib-tree-file")].map(
    (row) => row.dataset.path ?? "",
  )
}

/**
 * The selected notes with a row on screen, in the order shown: a selected
 * note in a folder shut since would otherwise be deleted or moved with
 * nothing lit.
 */
function litRows(): string[] {
  return treeRows().filter((note) => selected.has(note))
}

/**
 * Alt-click adds a note to the selection or takes it out; Shift-click
 * selects every note shown from the last row clicked to this one.
 *
 * The note open counts as selected until something else is: Alt-clicking a
 * second note selects both. Folders in a range are passed over, since what
 * a selection can do so far is delete notes.
 */
function select(path: string, range: boolean) {
  const rows = treeRows()
  const current = latest?.current ?? null
  if (range) {
    const from = rows.indexOf(anchor ?? current ?? path)
    const to = rows.indexOf(path)
    selected = new Set(from < 0 ? [path] : rows.slice(Math.min(from, to), Math.max(from, to) + 1))
  } else {
    // Alt-click on the open note itself selects it, rather than adding it
    // and taking it out again in the same click.
    if (selected.size === 0 && current !== null && current !== path && rows.includes(current)) {
      selected.add(current)
    }
    if (selected.has(path)) selected.delete(path)
    else selected.add(path)
    anchor = path
  }
  if (latest) renderSidebar(latest)
}

/**
 * Where a drop would land, marked in one place only.
 *
 * Folders nest, so more than one target contains the pointer at once. Held
 * centrally rather than toggled per element, or an outer one stays lit after
 * the pointer has moved into an inner one.
 */
let dropTarget: HTMLElement | null = null

function markDrop(element: HTMLElement | null) {
  if (dropTarget === element) return
  dropTarget?.classList.remove("is-drop-target")
  dropTarget = element
  element?.classList.add("is-drop-target")
}

/**
 * What follows the pointer while notes are dragged: the note's name, or how
 * many notes go.
 *
 * The desktop app on Linux draws no drag image of its own, so a drag showed
 * nothing at all. This is drawn by the page instead, everywhere, with the
 * browser's own image blanked so that Chromium does not show both. It is
 * moved on `dragover`, which fires wherever the pointer is over the page.
 */
let dragLabel: HTMLElement | null = null

/** A transparent pixel, loaded ahead so it is ready when a drag begins. */
const BLANK = new Image()
BLANK.src = "data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7"

function liftLabel(event: DragEvent, text: string) {
  dropLabel()
  event.dataTransfer?.setDragImage(BLANK, 0, 0)
  dragLabel = document.createElement("div")
  dragLabel.className = "nib-drag-label"
  dragLabel.textContent = text
  document.body.appendChild(dragLabel)
  moveLabel(event)
}

function moveLabel(event: DragEvent) {
  if (!dragLabel) return
  dragLabel.hidden = false
  dragLabel.style.left = `${event.clientX + 12}px`
  dragLabel.style.top = `${event.clientY + 12}px`
}

/**
 * Out of the window, where nothing moves it any more. WebKit names no
 * related target between elements either, but the `dragover` that follows
 * at once shows it again.
 */
function hideLabel(event: DragEvent) {
  if (dragLabel && event.relatedTarget === null) dragLabel.hidden = true
}

function dropLabel() {
  dragLabel?.remove()
  dragLabel = null
  heldAt = null
  draggedFolder = null
}

const EDGE_REACH = 32
const EDGE_SPEED = 600

let heldAt: { x: number; y: number } | null = null
let edgeFrame = 0
let lastEdgeFrame = 0
/** Pixels asked for but not yet scrolled, or the slow end would round up to one a frame. */
let edgeOwed = 0

/** Pixels a second to scroll `pane`, faster nearer its edge and past it. */
function edgeSpeed(pane: HTMLElement, { x, y }: { x: number; y: number }): number {
  const box = pane.getBoundingClientRect()
  if (x < box.left || x > box.right) return 0
  const fromTop = y - box.top
  const fromBottom = box.bottom - y
  const near = Math.min(fromTop, fromBottom)
  if (near >= EDGE_REACH || near <= -EDGE_REACH) return 0
  const speed = EDGE_SPEED * Math.min(1, (EDGE_REACH - near) / EDGE_REACH)
  return fromTop < fromBottom ? -speed : speed
}

/**
 * A drag held near the top or bottom of the tree scrolls it, or a folder off
 * screen could not be reached: the desktop app on Linux does not do this by
 * itself. It goes on from frame to frame, since a pointer at rest sends no
 * `dragover` to go by there, and stops at the end of the tree, so that a drag
 * called off unseen after a re-render scrolls no further than that. A
 * `dragleave` does not stop it: WebKit sends one between rows too, with no
 * related target, and no `dragover` would start it again at rest.
 */
function holdDrag(event: DragEvent) {
  if (!dragLabel) return
  heldAt = { x: event.clientX, y: event.clientY }
  if (edgeFrame) return
  lastEdgeFrame = performance.now()
  edgeOwed = 0
  edgeFrame = requestAnimationFrame(scrollAtEdge)
}

function scrollAtEdge(now: number) {
  edgeFrame = 0
  // Looked up each time: a save landing during the drag rebuilds the tree.
  const pane = document.querySelector<HTMLElement>(".nib-tree-pane")
  const speed = pane && heldAt ? edgeSpeed(pane, heldAt) : 0
  if (!pane || !heldAt || speed === 0) return
  const elapsed = Math.max(1, Math.min(now - lastEdgeFrame, 50))
  lastEdgeFrame = now
  edgeOwed += (speed * elapsed) / 1000
  const whole = Math.trunc(edgeOwed)
  if (whole !== 0) {
    edgeOwed -= whole
    const before = pane.scrollTop
    pane.scrollTop += whole
    if (pane.scrollTop === before) return
    // The rows moved under a pointer at rest, and a drop goes to the one there.
    const under = document.elementFromPoint(heldAt.x, heldAt.y)?.closest<HTMLElement>("[data-drop]")
    markDrop(under && !refused(under.dataset.drop ?? "") ? under : null)
  }
  edgeFrame = requestAnimationFrame(scrollAtEdge)
}

document.addEventListener("dragover", moveLabel, true)
document.addEventListener("dragover", holdDrag, true)
document.addEventListener("dragleave", hideLabel, true)
// A drop re-renders the tree, so the dragged row may be gone before its
// `dragend` could reach anything but the row itself.
document.addEventListener("drop", dropLabel, true)

/** What a dragged row carries besides plain text: the paths it moves, as JSON. */
const NOTES_TYPE = "application/x-nib-notes"
/** What a dragged folder's row carries: its path. */
const FOLDER_TYPE = "application/x-nib-folder"

/**
 * The folder being dragged, if one is. A drag's data cannot be read until the
 * drop, and where a folder may go has to show before then.
 */
let draggedFolder: string | null = null

/** Whether the folder being dragged cannot go into `folder`: itself, or one inside it. */
function refused(folder: string): boolean {
  return draggedFolder !== null && (folder === draggedFolder || folder.startsWith(`${draggedFolder}/`))
}

/** Let notes and folders be dropped on `element` to move them into `folder`. */
function acceptDrops(element: HTMLElement, folder: string, options: Options) {
  element.dataset.drop = folder
  element.addEventListener("dragover", (event) => {
    // The innermost target claims it, which is the folder being pointed at.
    event.stopPropagation()
    // Not passed on to the folder around it either: a drop over a folder's
    // own contents going to its parent would be a move nobody pointed at.
    if (refused(folder)) {
      if (event.dataTransfer) event.dataTransfer.dropEffect = "none"
      markDrop(null)
      return
    }
    // Without this the drop never happens: the default is to refuse.
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = "move"
    markDrop(element)
  })
  element.addEventListener("dragleave", (event) => {
    // Moving between an element's own children is not leaving it.
    if (!element.contains(event.relatedTarget as Node | null)) markDrop(null)
  })
  element.addEventListener("drop", (event) => {
    event.preventDefault()
    event.stopPropagation()
    markDrop(null)
    const notes = droppedNotes(event.dataTransfer?.getData(NOTES_TYPE))
    if (notes.length) options.onMove(notes, folder)
    const dragged = event.dataTransfer?.getData(FOLDER_TYPE)
    if (dragged) options.onMoveFolder(dragged, folder)
  })
}

/** The paths in a drop's notes type, or none if another page set it to something else. */
function droppedNotes(data: string | undefined): string[] {
  if (!data) return []
  try {
    const paths: unknown = JSON.parse(data)
    return Array.isArray(paths) && paths.every((path) => typeof path === "string") ? paths : []
  } catch {
    return []
  }
}
