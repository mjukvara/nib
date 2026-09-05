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
}

let options: Options | null = null
let open: string[] = []
let active = ""

export function openTabs(): string[] {
  return readStored<string[]>(vaultKey("tabs"), [])
}

export function mountTabs(handlers: Options) {
  options = handlers
}

export function showTabs(paths: string[], current: string) {
  open = paths
  active = current
  writeStored(vaultKey("tabs"), paths)
  render()
}

function render() {
  const host = document.querySelector<HTMLElement>("#tabs")
  if (!host || !options) return

  // A lone tab is not a choice, so it is not worth the strip of screen.
  const showing = open.length > 1
  document.body.classList.toggle("nib-with-tabs", showing)
  host.hidden = !showing
  if (!showing) {
    host.replaceChildren()
    return
  }

  host.replaceChildren(
    ...open.map((path) => {
      const tab = document.createElement("div")
      tab.className = `nib-tab${path === active ? " is-active" : ""}`

      const label = document.createElement("button")
      label.type = "button"
      label.className = "nib-tab-label"
      label.textContent = titleOf(path)
      label.title = path
      label.addEventListener("click", () => options?.onSelect(path))
      // Middle click closes, as it does on a tab anywhere else.
      label.addEventListener("auxclick", (event) => {
        if (event.button !== 1) return
        event.preventDefault()
        options?.onClose(path)
      })

      const close = document.createElement("button")
      close.type = "button"
      close.className = "nib-tab-close"
      close.textContent = "×"
      close.title = `Close ${titleOf(path)}`
      close.setAttribute("aria-label", close.title)
      close.addEventListener("click", (event) => {
        event.stopPropagation()
        options?.onClose(path)
      })

      tab.append(label, close)
      return tab
    }),
  )

  host.querySelector(".nib-tab.is-active")?.scrollIntoView({ block: "nearest", inline: "nearest" })
}
