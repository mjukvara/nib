/**
 * The vault as a tree, down the side.
 *
 * The tree is derived from the note index rather than fetched separately, so
 * it is never out of step with what the palette offers. A directory holding
 * no notes therefore does not appear, which in a notes app is the same thing
 * as not existing.
 */

export interface TreeNode {
  name: string
  path: string
  isDirectory: boolean
  children: TreeNode[]
}

const stripExtension = (path: string) => path.replace(/\.md$/, "")

export function buildTree(paths: string[]): TreeNode[] {
  const root: TreeNode = { name: "", path: "", isDirectory: true, children: [] }

  for (const path of paths) {
    const parts = path.split("/").filter(Boolean)
    let node = root
    parts.forEach((part, index) => {
      const isDirectory = index < parts.length - 1
      const here = parts.slice(0, index + 1).join("/")
      let child = node.children.find((c) => c.name === part && c.isDirectory === isDirectory)
      if (!child) {
        child = { name: part, path: here, isDirectory, children: [] }
        node.children.push(child)
      }
      node = child
    })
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

const EXPANDED_KEY = "md:sidebar:expanded"
const VISIBLE_KEY = "md:sidebar:visible"

function read<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    return raw === null ? fallback : (JSON.parse(raw) as T)
  } catch {
    return fallback
  }
}

function write(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value))
  } catch {
    // Not worth failing over.
  }
}

const expanded = new Set<string>(read<string[]>(EXPANDED_KEY, []))
let visible = read<boolean>(VISIBLE_KEY, true)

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
    '<rect class="md-toggle-fill" x="2.3" y="3.3" width="3" height="9.4" rx="1"' +
    ' fill="currentColor"/></svg>'
  button.addEventListener("click", () => {
    toggleSidebar()
    document.querySelector<HTMLElement>(".cm-content")?.focus()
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
  document.body.classList.toggle("md-with-sidebar", visible)
  const host = document.querySelector<HTMLElement>("#sidebar")
  if (host) host.hidden = !visible

  const button = toggleButton()
  button.classList.toggle("is-open", visible)
  button.setAttribute("aria-expanded", String(visible))
  button.title = `${visible ? "Hide" : "Show"} the file tree (Mod-B)`
  button.setAttribute("aria-label", button.title)
}

// --- rendering ------------------------------------------------------------

interface Options {
  notes: string[]
  current: string
  /** Notes that link to the one open, shown under the tree. */
  backlinks: string[]
  onOpen: (path: string) => void
}

let latest: Options | null = null

export function toggleSidebar(): boolean {
  visible = !visible
  write(VISIBLE_KEY, visible)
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

  const list = document.createElement("ul")
  list.className = "md-tree"
  for (const node of buildTree(options.notes)) list.appendChild(item(node, options))

  const heading = document.createElement("div")
  heading.className = "md-tree-heading"
  heading.textContent = "notes"

  // The tree scrolls; the backlinks stay put at the bottom. Below a long
  // tree they would be off screen, which is the same as not being there.
  const tree = document.createElement("div")
  tree.className = "md-tree-pane"
  tree.append(heading, list)

  host.replaceChildren(tree, backlinkSection(options))
}

function item(node: TreeNode, options: Options): HTMLLIElement {
  const li = document.createElement("li")

  if (!node.isDirectory) {
    const row = document.createElement("button")
    row.type = "button"
    row.className = "md-tree-file"
    row.textContent = stripExtension(node.name)
    if (node.path === options.current) row.classList.add("is-current")
    row.addEventListener("click", () => options.onOpen(node.path))
    li.appendChild(row)
    return li
  }

  const isOpen = expanded.has(node.path)
  const row = document.createElement("button")
  row.type = "button"
  row.className = "md-tree-dir"
  row.setAttribute("aria-expanded", String(isOpen))
  // A caret rather than an icon font: it has to survive a missing font.
  row.textContent = `${isOpen ? "▾" : "▸"} ${node.name}`
  row.addEventListener("click", () => {
    if (isOpen) expanded.delete(node.path)
    else expanded.add(node.path)
    write(EXPANDED_KEY, [...expanded])
    if (latest) renderSidebar(latest)
  })
  li.appendChild(row)

  if (isOpen) {
    const children = document.createElement("ul")
    children.className = "md-tree"
    for (const child of node.children) children.appendChild(item(child, options))
    li.appendChild(children)
  }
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
  section.className = "md-backlinks"

  const heading = document.createElement("div")
  heading.className = "md-tree-heading"
  heading.textContent = `linked from ${options.backlinks.length}`
  section.appendChild(heading)

  if (!options.backlinks.length) {
    const empty = document.createElement("div")
    empty.className = "md-backlinks-empty"
    empty.textContent = "No note links here yet"
    section.appendChild(empty)
    return section
  }

  const list = document.createElement("ul")
  list.className = "md-tree"
  for (const path of options.backlinks) {
    const li = document.createElement("li")
    const row = document.createElement("button")
    row.type = "button"
    row.className = "md-tree-file"
    row.textContent = stripExtension(path)
    row.addEventListener("click", () => options.onOpen(path))
    li.appendChild(row)
    list.appendChild(li)
  }
  section.appendChild(list)
  return section
}
