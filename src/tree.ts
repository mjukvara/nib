/**
 * The vault's notes and folders as a tree, for the sidebar to draw.
 *
 * Kept apart from `sidebar.ts`, which reads the window when it loads, so
 * that it can be checked without a page.
 */

export interface TreeNode {
  name: string
  path: string
  isDirectory: boolean
  children: TreeNode[]
}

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
