/**
 * Full-text search across the vault.
 *
 * The matching is the vault's (`Vault::search` in the vault crate), which
 * walks the notes on disk rather than the page's copies of them.
 */

import { searchVault, type Match } from "./backend"
import { fieldWithClose, pointerMoved } from "./switcher"

const stripExtension = (path: string) => path.replace(/\.md$/, "")

/** Split `text` around every case-insensitive occurrence of `query`. */
export function highlight(text: string, query: string): { text: string; hit: boolean }[] {
  if (!query) return [{ text, hit: false }]
  const parts: { text: string; hit: boolean }[] = []
  const haystack = text.toLowerCase()
  const needle = query.toLowerCase()
  let at = 0
  for (;;) {
    const found = haystack.indexOf(needle, at)
    if (found < 0) break
    if (found > at) parts.push({ text: text.slice(at, found), hit: false })
    parts.push({ text: text.slice(found, found + needle.length), hit: true })
    at = found + needle.length
  }
  if (at < text.length) parts.push({ text: text.slice(at), hit: false })
  return parts
}

interface Options {
  onOpen: (path: string, line: number, newTab: boolean) => void
  onClose: () => void
}

const DEBOUNCE_MS = 140
let close: (() => void) | null = null

export function openSearch({ onOpen, onClose }: Options) {
  close?.()

  const backdrop = document.createElement("div")
  backdrop.className = "nib-switcher-backdrop"
  const panel = document.createElement("div")
  panel.className = "nib-switcher nib-search"
  backdrop.appendChild(panel)

  const input = document.createElement("input")
  input.className = "nib-switcher-input"
  input.placeholder = "Search the vault…"
  input.spellcheck = false
  panel.appendChild(fieldWithClose(input, () => dismiss()))

  const list = document.createElement("ul")
  list.className = "nib-switcher-list"
  panel.appendChild(list)

  let matches: Match[] = []
  let active = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let sequence = 0

  function render(query: string, note?: string) {
    list.replaceChildren()
    if (note) {
      const empty = document.createElement("li")
      empty.className = "nib-search-empty"
      empty.textContent = note
      list.appendChild(empty)
      return
    }
    matches.forEach((match, index) => {
      const item = document.createElement("li")
      item.className = `nib-switcher-item nib-search-hit${index === active ? " is-active" : ""}`

      const where = document.createElement("span")
      where.className = "nib-search-where"
      where.textContent = `${stripExtension(match.path)}:${match.line}`

      const line = document.createElement("span")
      line.className = "nib-search-line"
      for (const part of highlight(match.text.trim(), query)) {
        const span = document.createElement(part.hit ? "mark" : "span")
        span.textContent = part.text
        line.appendChild(span)
      }

      item.append(line, where)
      item.addEventListener("mousemove", (event) => {
        if (active === index || !pointerMoved(event)) return
        active = index
        list.querySelector(".is-active")?.classList.remove("is-active")
        item.classList.add("is-active")
      })
      item.addEventListener("mousedown", (event) => {
        if (event.button !== 0 && event.button !== 1) return
        event.preventDefault()
        pick(index, event.button === 1 || event.metaKey || event.ctrlKey)
      })
      list.appendChild(item)
    })
    list.children[active]?.scrollIntoView({ block: "nearest" })
  }

  async function update() {
    const query = input.value.trim()
    if (!query) {
      matches = []
      render(query, "Type to search")
      return
    }
    const mine = ++sequence
    try {
      const found = await searchVault(query)
      // A slower earlier query must not overwrite a later one's results.
      if (mine !== sequence) return
      matches = found
      active = 0
      render(query, found.length ? undefined : "No matches")
    } catch (err) {
      if (mine === sequence) render(query, String(err))
    }
  }

  function pick(index: number, newTab = false) {
    const match = matches[index]
    if (!match) return
    dismiss()
    onOpen(match.path, match.line, newTab)
  }

  function dismiss() {
    close = null
    backdrop.remove()
    document.removeEventListener("keydown", onKey, true)
    onClose()
  }

  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault()
      dismiss()
    } else if (event.key === "ArrowDown") {
      event.preventDefault()
      active = matches.length ? (active + 1) % matches.length : 0
      render(input.value.trim())
    } else if (event.key === "ArrowUp") {
      event.preventDefault()
      active = matches.length ? (active - 1 + matches.length) % matches.length : 0
      render(input.value.trim())
    } else if (event.key === "Enter") {
      event.preventDefault()
      pick(active, event.metaKey || event.ctrlKey)
    }
  }

  input.addEventListener("input", () => {
    clearTimeout(timer)
    timer = setTimeout(() => void update(), DEBOUNCE_MS)
  })
  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) dismiss()
  })
  document.addEventListener("keydown", onKey, true)

  document.body.appendChild(backdrop)
  render("", "Type to search")
  input.focus()
  close = dismiss
}
