/**
 * The vault as a tree, down the side.
 *
 * The tree is derived from the note index rather than fetched separately, so
 * it is never out of step with what the palette offers. A directory holding
 * no notes therefore does not appear, which in a notes app is the same thing
 * as not existing.
 */

import { readStored, vaultKey, writeStored } from "./storage"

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

/** How long a finger has to stay put for a press to be a menu and not a tap. */
const LONG_PRESS_MS = 500
/** How far it may drift in that time before it is a scroll instead. */
const PRESS_SLOP_PX = 10
/** When a long press last opened a menu, so the tap it ends on is ignored. */
let pressedAt = 0
const endingALongPress = () => performance.now() - pressedAt < 700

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
 * Open `element`'s menu on a right click, and on a long press.
 *
 * A phone has no second button. Holding still for half a second is what it
 * has instead, and it has to be told apart from the two gestures that start
 * the same way: a tap, which is over before the timer, and a scroll, which
 * moves. The tap the finger ends on is swallowed, or lifting it would open
 * the note the menu is about.
 */
function menuOn(element: HTMLElement, open: (x: number, y: number) => void) {
  element.addEventListener("contextmenu", (event) => {
    event.preventDefault()
    // Or it reaches whatever is behind, whose menu would open second and
    // replace this one.
    event.stopPropagation()
    open(event.clientX, event.clientY)
  })

  let timer: ReturnType<typeof setTimeout> | undefined
  let from: { x: number; y: number } | null = null
  const forget = () => {
    clearTimeout(timer)
    timer = undefined
    from = null
  }

  element.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return
    // This row's press, not the pane's behind it.
    event.stopPropagation()
    const { clientX: x, clientY: y } = event
    from = { x, y }
    timer = setTimeout(() => {
      forget()
      pressedAt = performance.now()
      open(x, y)
    }, LONG_PRESS_MS)
  })
  element.addEventListener("pointermove", (event) => {
    if (!from) return
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > PRESS_SLOP_PX) forget()
  })
  element.addEventListener("pointerup", forget)
  element.addEventListener("pointercancel", forget)
}

let expanded = new Set<string>(readStored<string[]>(expandedKey(), []))
// Open by default, except where it would cover the note it is next to.
let visible = readStored<boolean>(VISIBLE_KEY, !narrow())

/** Reload the per-vault state after the vault has changed. */
export function reloadSidebarState() {
  expanded = new Set(readStored<string[]>(expandedKey(), []))
  shown = null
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
  /** The vault's own name, shown above the tree. */
  vault: string
  /** Absent in a browser, where the vault cannot be changed. */
  onChangeVault?: () => void
  /** Notes that link to the one open, shown under the tree. */
  backlinks: string[]
  onOpen: (path: string, newTab: boolean) => void
  /** Right click on a note. */
  onMenu: (path: string, x: number, y: number) => void
  /** Right click on a folder, or on the empty space below the tree. */
  onFolderMenu: (path: string, x: number, y: number) => void
  /** A note dragged onto a folder; the vault's root is "". */
  onMove: (note: string, folder: string) => void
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

  if (options.current !== shown) {
    shown = options.current
    pendingReveal = options.current
    // Open the folders it is in, or there is nothing to scroll to.
    const parts = options.current.split("/")
    for (let depth = 1; depth < parts.length; depth++) {
      expanded.add(parts.slice(0, depth).join("/"))
    }
    writeStored(expandedKey(), [...expanded])
  }

  const list = document.createElement("ul")
  list.className = "nib-tree"
  for (const node of buildTree(options.notes, options.folders)) list.appendChild(item(node, options))

  const heading = document.createElement("div")
  heading.className = "nib-tree-heading nib-vault-heading"
  // The vault's root is the heading rather than a row of its own.
  if (marked === "") heading.classList.add("is-revealed")

  const name = document.createElement("span")
  name.className = "nib-vault-name"
  name.textContent = options.vault
  name.title = options.vault
  heading.appendChild(name)

  if (options.onChangeVault) {
    const change = document.createElement("button")
    change.type = "button"
    change.className = "nib-vault-change"
    change.textContent = "change"
    change.title = "Open another vault"
    change.addEventListener("click", options.onChangeVault)
    heading.appendChild(change)
  }

  // The tree scrolls; the backlinks stay put at the bottom. Below a long
  // tree they would be off screen, which is the same as not being there.
  const tree = document.createElement("div")
  tree.className = "nib-tree-pane"
  tree.append(heading, list)
  // The empty space below the tree is the vault's own root, which is how a
  // folder gets made when there is no folder to make it in.
  menuOn(tree, (x, y) => options.onFolderMenu("", x, y))
  // Dropping on the space below the tree moves a note to the vault's root,
  // which is otherwise somewhere a note can be dragged out of but not into.
  acceptDrops(tree, "", options)

  host.replaceChildren(tree, backlinkSection(options))

  tree.scrollTop = scrolled

  // A folder asked for by name wins over the note showing: it was asked for
  // just now, and the note is where the tree already was.
  if (pendingFolder !== null) {
    const wanted = pendingFolder
    pendingFolder = null
    // The vault's own root is the heading rather than a row, and the top of
    // the tree rather than somewhere in it.
    const row = wanted
      ? tree.querySelector<HTMLElement>(`.nib-tree-dir[data-path="${CSS.escape(wanted)}"]`)
      : tree.querySelector<HTMLElement>(".nib-vault-heading")
    if (row) {
      if (!wanted) tree.scrollTop = 0
      else revealInPane(tree, row)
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
    if (node.path === options.current) row.classList.add("is-current")
    openOn(row, node.path, options)
    // Dragging a note is how it is moved. The path travels as plain text,
    // which is what a drop handler can read back.
    row.draggable = true
    row.addEventListener("dragstart", (event) => {
      event.dataTransfer?.setData("text/plain", node.path)
      if (event.dataTransfer) event.dataTransfer.effectAllowed = "move"
    })
    li.appendChild(row)
    return li
  }

  const isOpen = expanded.has(node.path)
  const row = document.createElement("button")
  row.type = "button"
  row.className = "nib-tree-dir"
  if (marked === node.path) row.classList.add("is-revealed")
  row.dataset.path = node.path
  row.setAttribute("aria-expanded", String(isOpen))
  // A caret rather than an icon font: it has to survive a missing font.
  row.textContent = `${isOpen ? "▾" : "▸"} ${node.name}`
  row.addEventListener("click", () => {
    if (endingALongPress()) return
    if (isOpen) expanded.delete(node.path)
    else expanded.add(node.path)
    writeStored(expandedKey(), [...expanded])
    if (latest) renderSidebar(latest)
  })
  menuOn(row, (x, y) => options.onFolderMenu(node.path, x, y))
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
  heading.textContent = `linked from ${options.backlinks.length}`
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
 * A middle click is an `auxclick`, not a `click`, and the press before it
 * would otherwise start the pointer's autoscroll.
 */
function openOn(row: HTMLElement, path: string, options: Options) {
  const open = (event: MouseEvent) => {
    // The tap that ends a long press: its menu is already open, and this
    // would open the note underneath it.
    if (endingALongPress()) return
    options.onOpen(path, event.metaKey || event.ctrlKey || event.button === 1)
    // On a narrow screen the tree is over the note rather than beside it,
    // so leaving it open would mean opening a note you cannot see.
    if (!narrow()) return
    visible = false
    writeStored(VISIBLE_KEY, visible)
    if (latest) renderSidebar(latest)
  }

  row.addEventListener("click", open)
  row.addEventListener("mousedown", (event) => {
    if (event.button === 1) event.preventDefault()
  })
  row.addEventListener("auxclick", (event) => {
    if (event.button !== 1) return
    event.preventDefault()
    open(event)
  })
  menuOn(row, (x, y) => options.onMenu(path, x, y))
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

/** Let a note be dropped on `element` to move it into `folder`. */
function acceptDrops(element: HTMLElement, folder: string, options: Options) {
  element.addEventListener("dragover", (event) => {
    // Without this the drop never happens: the default is to refuse. The
    // innermost target claims it, which is the folder being pointed at.
    event.preventDefault()
    event.stopPropagation()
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
    const note = event.dataTransfer?.getData("text/plain")
    if (note) options.onMove(note, folder)
  })
}
