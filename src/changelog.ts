/**
 * What changed since nib last started, from its own `CHANGELOG.md`.
 *
 * The version does not say: every build is 0.1.0, and the APK the skipper
 * installs from CI is a commit, not a release. The changelog does, since
 * every change adds its line there. So an update is told apart by diffing
 * the changelog bundled into this build against the entries the last start
 * had, kept as a hash per entry. An entry is its text, not its day, so one
 * moved under another day is not news; one reworded is, which is rare and
 * harmless.
 *
 * The very first start, with nothing kept, says nothing and only records
 * what is there: a fresh install has no "since", and a list of everything
 * ever done is not what changed for anyone.
 */
import changelog from "../CHANGELOG.md?raw"
import { changelogEntries, KINDS, type Entry } from "./changelogEntries"
import { readStored, writeStored } from "./storage"

/** Not per vault: what the app last was is the same whichever vault is open. */
const SEEN = "md:changelog:seen"
/** The "Never show the changelog again" box, once ticked. */
export const NEVER = "md:changelog:never"

/** FNV-1a, enough to tell a hundred-odd entries apart without keeping their text. */
function idOf(text: string): string {
  let hash = 0x811c9dc5
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193)
  }
  return (hash >>> 0).toString(36)
}

/**
 * The entries `markdown` has that the last start did not, and records them
 * as seen. Null on the first start, and always once the box was ticked.
 */
export function unseenEntries(markdown: string): Entry[] | null {
  const entries = changelogEntries(markdown)
  const ids = entries.map((entry) => idOf(entry.text))
  const seen = readStored<string[] | null>(SEEN, null)
  // Before the dialog, not after it: an app closed with it showing should
  // not show it again, and nothing it fails at should come back each start.
  writeStored(SEEN, ids)
  if (!Array.isArray(seen) || readStored<boolean>(NEVER, false) === true) return null
  const known = new Set(seen)
  return entries.filter((_, index) => !known.has(ids[index]!))
}

/** Text with its `code` spans drawn as code; nothing else in it is markup worth drawing. */
function inline(text: string): Node[] {
  return text.split(/`([^`]+)`/).map((part, index) => {
    if (index % 2 === 0) return document.createTextNode(part)
    const code = document.createElement("code")
    code.textContent = part
    return code
  })
}

/**
 * Show what changed since the last start, if anything did. Resolves once
 * it is closed, to whether it was shown, or at once when there is nothing
 * to show.
 */
export function showChangelog(markdown: string = changelog): Promise<boolean> {
  const fresh = unseenEntries(markdown)
  if (!fresh?.length) return Promise.resolve(false)
  return new Promise((resolve) => {
    const backdrop = document.createElement("div")
    backdrop.className = "nib-switcher-backdrop"

    const panel = document.createElement("div")
    panel.className = "nib-switcher nib-confirm nib-changelog"
    panel.setAttribute("role", "dialog")
    panel.setAttribute("aria-label", "What's new")

    const title = document.createElement("h2")
    title.className = "nib-changelog-title"
    title.textContent = "What's new"

    const list = document.createElement("div")
    list.className = "nib-changelog-list"
    // By kind and not by day, as in the text of a release: an update can span
    // many days, and what is new in it should not be looked for between fixes.
    for (const { kind, heading } of KINDS) {
      const entries = fresh.filter((entry) => entry.kind === kind)
      if (!entries.length) continue
      if (heading) {
        const above = document.createElement("h3")
        above.className = "nib-changelog-kind"
        above.textContent = heading
        list.append(above)
      }
      const items = document.createElement("ul")
      for (const entry of entries) {
        const item = document.createElement("li")
        item.append(...inline(entry.text))
        items.append(item)
      }
      list.append(items)
    }

    const never = document.createElement("label")
    never.className = "nib-changelog-never"
    const box = document.createElement("input")
    box.type = "checkbox"
    never.append(box, " Never show the changelog again")

    const buttons = document.createElement("div")
    buttons.className = "nib-confirm-buttons"
    const close = document.createElement("button")
    close.type = "button"
    close.className = "nib-choice-button"
    close.textContent = "Close"
    buttons.append(close)

    const finish = () => {
      if (box.checked) writeStored(NEVER, true)
      backdrop.remove()
      document.removeEventListener("keydown", onKey, true)
      resolve(true)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape" || event.key === "Enter") {
        event.preventDefault()
        finish()
      }
    }
    close.addEventListener("click", finish)
    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) finish()
    })
    document.addEventListener("keydown", onKey, true)

    panel.append(title, list, never, buttons)
    backdrop.appendChild(panel)
    document.body.appendChild(backdrop)
    close.focus()
  })
}
