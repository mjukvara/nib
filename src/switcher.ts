/**
 * Open-note palette.
 *
 * Plain DOM rather than an editor widget: it is chrome around the document,
 * not part of it, and it has to keep working when no note is open.
 */

const stripExtension = (path: string) => path.replace(/\.md$/, "")

/**
 * Whether the pointer actually moved. A row rebuilt or scrolled under a
 * resting pointer gets `mouseenter`, and in some engines a `mousemove` that
 * did not move, and neither should take the highlight from the keyboard.
 */
export const pointerMoved = (event: MouseEvent) => event.movementX !== 0 || event.movementY !== 0

/**
 * The field at the top of the palette and of search, with a button that
 * closes the panel. Escape and a press outside close it too, but a phone has
 * no Escape, and with the keyboard up and a list of hits there is little
 * outside to press, and nothing says it is there. So the button shows on a
 * touch screen only, as the stylesheet has it; a mouse has the other two.
 */
export function fieldWithClose(input: HTMLInputElement, dismiss: () => void): HTMLElement {
  const row = document.createElement("div")
  row.className = "nib-switcher-field"
  const button = document.createElement("button")
  button.type = "button"
  button.className = "nib-switcher-close"
  button.textContent = "✕"
  button.title = "Close (Escape)"
  button.setAttribute("aria-label", "Close")
  button.addEventListener("click", dismiss)
  row.append(input, button)
  return row
}

/**
 * Subsequence match, scored so that tighter and better-anchored matches win.
 *
 * Returns null when the query does not appear in order at all.
 */
export function fuzzyScore(query: string, text: string): number | null {
  if (!query) return 0
  const needle = query.toLowerCase()
  const hay = text.toLowerCase()

  let score = 0
  let from = 0
  let run = 0
  for (const char of needle) {
    const at = hay.indexOf(char, from)
    if (at < 0) return null
    run = at === from ? run + 1 : 0
    const afterBoundary = at === 0 || /[\s/_.-]/.test(hay[at - 1] ?? "")
    score += 1 + run * 2 + (afterBoundary ? 4 : 0) - Math.min(at - from, 8) * 0.25
    from = at + 1
  }
  return score
}

/**
 * How much being recently opened is worth, for the most recent note.
 *
 * It decays fast with age. Sized to settle ties and lift a near match, not
 * to outrank a clearly better one: a four character prefix match already
 * scores around twenty.
 */
const RECENT_WEIGHT = 5

/** Enough to outrank the recency bonus: typing a name in full is deliberate. */
const EXACT_WEIGHT = RECENT_WEIGHT + 3

interface Scored {
  note: string
  score: number
}

function score(query: string, notes: string[], recent: string[]): Scored[] {
  const boost = new Map(recent.map((note, index) => [note, RECENT_WEIGHT / (index + 1)]))
  return notes
    .map((note) => {
      const name = stripExtension(note)
      const score = fuzzyScore(query, name)
      if (score === null) return { note, score: null }
      const exact = query.length > 0 && name.toLowerCase() === query.toLowerCase()
      return { note, score: score + (boost.get(note) ?? 0) + (exact ? EXACT_WEIGHT : 0) }
    })
    .filter((entry): entry is Scored => entry.score !== null)
}

// Shorter wins a tie: "todo" matches "TODO" and "todos-archive" equally
// well by position, but the exact one is what was meant.
const byLength = (a: Scored, b: Scored) =>
  stripExtension(a.note).length - stripExtension(b.note).length || a.note.localeCompare(b.note)

export function rank(query: string, notes: string[], recent: string[] = []): string[] {
  return score(query, notes, recent)
    .sort((a, b) => b.score - a.score || byLength(a, b))
    .map((entry) => entry.note)
}

/** Something the palette can do besides opening a note. */
export interface Command {
  name: string
  run: () => void
}

/** Whether each word typed starts a word of the command's name. */
function namesCommand(query: string, name: string): boolean {
  const words = name.toLowerCase().split(" ")
  return query.split(/\s+/).every((typed) => words.some((word) => word.startsWith(typed)))
}

/**
 * Put the names of the commands that `query` names among `entries`, below each
 * that has the query in it as it was typed. So a command never takes Enter from
 * a note that was being typed, but is above those that only have its letters
 * somewhere. None for an empty query, which is there for the recent notes.
 */
export function withCommands(query: string, entries: string[], commands: string[]): string[] {
  const typed = query.trim().toLowerCase()
  if (!typed) return entries
  const named = commands.filter((name) => namesCommand(typed, name))
  const at = entries.map((entry) => stripExtension(entry).toLowerCase().includes(typed)).lastIndexOf(true) + 1
  return [...entries.slice(0, at), ...named, ...entries.slice(at)]
}

/**
 * What the palette lists for `query`: the notes, ranked, and once something
 * is typed, the folders among them, as `folder/`.
 *
 * Not before: an empty palette is the recent notes, and folders carry no
 * recency, so short folder names would push the notes down for nothing.
 * Typed, a folder competes on its path like a note, but loses every tie to
 * a note. A folder's path is a prefix of its notes' paths, so they often
 * score the same, and the shorter folder would win on length: `proj` and
 * Enter would reveal `Projects/` where it used to open the note in it.
 */
export function choices(query: string, notes: string[], folders: string[], recent: string[] = []): string[] {
  if (!query) return rank(query, notes, recent)
  const isFolder = new Set(folders.map((folder) => `${folder}/`))
  return score(query, [...notes, ...isFolder], recent)
    .sort(
      (a, b) =>
        b.score - a.score || Number(isFolder.has(a.note)) - Number(isFolder.has(b.note)) || byLength(a, b),
    )
    .map((entry) => entry.note)
}

interface Options {
  /** What to pick from: the notes, or the folders when moving notes. */
  notes: string[]
  /**
   * Folders offered beside the notes. Picking one hands it to `onFolder`
   * and leaves the palette open, to go on looking from there.
   */
  folders?: string[]
  onFolder?: (folder: string) => void
  /** Offered once what is typed names them. */
  commands?: Command[]
  /** Most recently opened first. The open note belongs elsewhere: see main. */
  recent: string[]
  /** What the field says while empty. */
  placeholder?: string
  /** Whether a query nothing matches is offered as a new note. */
  create?: boolean
  /**
   * Whether the field takes the focus. The keys work either way; on a phone
   * a focused field raises the keyboard over a list that is there to tap.
   */
  focus?: boolean
  onPick: (path: string, newTab: boolean) => void
  /** Hand focus back. Without it the editor's own bindings stay dead. */
  onClose: () => void
}

let close: (() => void) | null = null

export function openSwitcher({
  notes,
  recent,
  placeholder = "Open note…",
  create = true,
  focus = true,
  folders = [],
  onFolder,
  commands = [],
  onPick,
  onClose,
}: Options) {
  close?.()

  const backdrop = document.createElement("div")
  backdrop.className = "nib-switcher-backdrop"

  const panel = document.createElement("div")
  panel.className = "nib-switcher"
  backdrop.appendChild(panel)

  const input = document.createElement("input")
  input.className = "nib-switcher-input"
  input.placeholder = placeholder
  input.spellcheck = false
  panel.appendChild(fieldWithClose(input, () => dismiss()))

  const list = document.createElement("ul")
  list.className = "nib-switcher-list"
  panel.appendChild(list)

  let matches: string[] = []
  let active = 0
  // By what was offered, not by a trailing slash: the palette that moves
  // notes lists the vault's root as `/`, and that is a pick like any other.
  const offeredFolders = new Set(onFolder ? folders.map((folder) => `${folder}/`) : [])

  const offeredCommands = new Map(commands.map(({ name, run }) => [name, run]))

  /** The path a bare query would create, when nothing matches it exactly. */
  const newNote = (query: string) =>
    create &&
    query.trim() && !notes.some((n) => stripExtension(n).toLowerCase() === query.trim().toLowerCase())
      ? `${query.trim()}.md`
      : null

  function render() {
    const query = input.value
    matches = withCommands(query, choices(query, notes, onFolder ? folders : [], recent), [...offeredCommands.keys()])
    const creating = newNote(query)
    if (creating) matches = [...matches, creating]
    active = Math.min(active, Math.max(matches.length - 1, 0))

    list.replaceChildren(
      ...matches.map((note, index) => {
        const item = document.createElement("li")
        item.className = `nib-switcher-item${index === active ? " is-active" : ""}`
        item.textContent = stripExtension(note)
        const kind = creating && note === creating ? "new" : offeredCommands.has(note) ? "command" : null
        if (kind) {
          const hint = document.createElement("span")
          hint.className = "nib-switcher-hint"
          hint.textContent = kind
          item.appendChild(hint)
        }
        // Moving the pointer onto a row moves the highlight, so the mouse and
        // the keyboard agree on what Enter would pick. The class is moved
        // rather than the list rebuilt: rebuilding under the pointer flickers.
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
        return item
      }),
    )
    list.children[active]?.scrollIntoView({ block: "nearest" })
  }

  function pick(index: number, newTab = false) {
    const note = matches[index]
    if (note && offeredFolders.has(note)) {
      // Shown, not gone to: the palette stays, with what was typed, so the
      // note being looked for can still be picked once the tree is there.
      active = index
      onFolder?.(note.slice(0, -1))
      render()
      return
    }
    dismiss()
    if (!note) return
    const run = offeredCommands.get(note)
    if (run) run()
    else onPick(note, newTab)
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
    } else if (event.key === "ArrowDown" || (event.key === "n" && event.ctrlKey)) {
      event.preventDefault()
      active = matches.length ? (active + 1) % matches.length : 0
      render()
    } else if (event.key === "ArrowUp" || (event.key === "p" && event.ctrlKey)) {
      event.preventDefault()
      active = matches.length ? (active - 1 + matches.length) % matches.length : 0
      render()
    } else if (event.key === "Enter") {
      event.preventDefault()
      pick(active, event.metaKey || event.ctrlKey)
    }
  }

  backdrop.addEventListener("mousedown", (event) => {
    if (event.target === backdrop) dismiss()
  })
  input.addEventListener("input", () => {
    active = 0
    render()
  })
  // Capture, so the editor's own bindings do not see these first.
  document.addEventListener("keydown", onKey, true)

  document.body.appendChild(backdrop)
  render()
  if (focus) input.focus()
  close = dismiss
}
