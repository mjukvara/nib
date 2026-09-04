import { autocompletion } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyKeymap } from "@codemirror/commands"
import { markdown, markdownLanguage } from "@codemirror/lang-markdown"
import { syntaxHighlighting } from "@codemirror/language"
import { languages } from "@codemirror/language-data"
import { EditorState, Prec } from "@codemirror/state"
import { EditorView, keymap } from "@codemirror/view"
import { followLink, openNoteHandler, openUrlHandler } from "./follow"
import { codeHighlighting } from "./highlight"
import { emptyItemOutdent, indentListItem } from "./indent"
import { livePreview } from "./livePreview"
import {
  backlinksFor,
  completeWikiLink,
  loadLinks,
  loadNoteIndex,
  resolveTarget,
  noteIndex,
  noteIndexField,
  setNoteIndex,
  type LinkMap,
} from "./notes"
import { positionRenamed, restorePosition, savePosition } from "./position"
import { openSearch } from "./search"
import { applySidebarLayout, reloadSidebarState, renderSidebar, toggleSidebar } from "./sidebar"
import { noteOpened, noteRenamed, recentNotes } from "./recent"
import { setStorageNamespace } from "./storage"
import { rewriteWikiLinks } from "./rewrite"
import { mountTitle, showTitle } from "./title"
import { openSwitcher } from "./switcher"
import {
  chooseVault,
  currentVault,
  desktop,
  loadNote,
  openExternal,
  renameNote,
  saveNote,
} from "./backend"
import { wikiLink } from "./wikilink"

const SAVE_DEBOUNCE_MS = 500
const DEFAULT_NOTE = "TODO.md"

const statusEl = document.querySelector<HTMLElement>("#status")!

function status(text: string, state: "idle" | "pending" | "error" = "idle") {
  statusEl.textContent = text
  statusEl.dataset.state = state
}

// --- saving ---------------------------------------------------------------

let saveTimer: ReturnType<typeof setTimeout> | undefined
// The note is carried alongside the text: a save can still be pending when
// navigation changes which note is open, and it belongs to the old one.
let pending: { note: string; text: string } | null = null

async function flushSave() {
  clearTimeout(saveTimer)
  saveTimer = undefined
  const job = pending
  if (!job) return
  pending = null
  try {
    await saveNote(job.note, job.text)
    status(`saved ${new Date().toLocaleTimeString()}`)
    // A save can be the moment a note starts existing, and links to it stay
    // marked unresolved until the index knows about it.
    if (!knownNotes.includes(job.note)) void refreshIndex()
  } catch (err) {
    status(String(err), "error")
  }
}

function scheduleSave(note: string, text: string) {
  pending = { note, text }
  status("unsaved", "pending")
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => void flushSave(), SAVE_DEBOUNCE_MS)
}

// --- navigation -----------------------------------------------------------

const noteFromHash = () => decodeURIComponent(location.hash.slice(1)) || DEFAULT_NOTE

/** A note's title is its file name without the folder or the extension. */
const titleOf = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/, "")

/**
 * Rename the open note to `title`.
 *
 * A bare title stays in the folder the note is already in; one containing a
 * slash is taken as a path, which is how a note is moved.
 */
async function renameCurrent(title: string) {
  const folder = currentNote.includes("/")
    ? currentNote.slice(0, currentNote.lastIndexOf("/") + 1)
    : ""
  const target = title.includes("/") ? `${title}.md` : `${folder}${title}.md`
  if (target === currentNote) return

  try {
    // The pending save belongs to the old name, and would recreate it.
    await flushSave()
    await renameNote(currentNote, target)
  } catch (err) {
    status(String(err), "error")
    showTitle(titleOf(currentNote))
    return
  }

  const updated = await repointLinks(currentNote, target)

  positionRenamed(currentNote, target)
  noteRenamed(currentNote, target)
  currentNote = target
  loadedNote = target
  // `replaceState` rather than assigning the hash: assigning it would fire
  // hashchange and reload a note that is already open.
  window.history.replaceState(null, "", `#${encodeURIComponent(target)}`)

  showTitle(titleOf(target))
  status(updated ? `${target} - ${updated} link${updated === 1 ? "" : "s"} updated` : target)
  await refreshIndex()
  view.focus()
}

/**
 * Point every link that named `from` at `to`.
 *
 * The vault index still describes the note under its old name at this point,
 * which is what makes a link written `[[todo]]` recognisable as one that
 * meant it. Returns how many links were changed.
 */
async function repointLinks(from: string, to: string): Promise<number> {
  const name = titleOf(to)
  let changed = 0
  try {
    const links = await loadLinks()
    for (const note of backlinksFor(links, knownNotes, from)) {
      const text = await loadNote(note)
      if (text === null) continue
      const rewritten = rewriteWikiLinks(text, (t) => resolveTarget(knownNotes, t) === from, name)
      if (!rewritten.changed) continue
      await saveNote(note, rewritten.text)
      changed += rewritten.changed
    }
  } catch (err) {
    // The rename itself has already happened, so this is a note about the
    // links rather than a failure of the rename.
    status(`renamed, but links were not updated: ${err}`, "error")
  }
  return changed
}

let currentNote = noteFromHash()
// Distinct from `currentNote`: nothing is worth remembering about a note
// whose content has not been put in the editor yet.
let loadedNote: string | null = null
let knownNotes: string[] = []
let knownLinks: LinkMap = {}
let vaultRoot = "notes"
// Consumed by the next note that opens, so a search hit lands on its line.
let pendingLine: number | null = null
let view: EditorView

function openAt(path: string, line: number) {
  pendingLine = line
  openNote(path)
}

function openNote(path: string, newTab = false) {
  const encoded = encodeURIComponent(path)
  if (newTab) {
    window.open(`#${encoded}`, "_blank", "noopener")
    return
  }
  if (location.hash.slice(1) === encoded) void showNote(path)
  else location.hash = encoded // the hashchange listener does the rest
}

async function openUrl(url: string, newTab: boolean) {
  // In a browser, following in this tab leaves the page, so a debounced save
  // has to land first or the last half second of typing goes with it. The
  // desktop app never leaves, so there is nothing to race.
  if (!desktop && !newTab) await flushSave()
  await openExternal(url, newTab)
}

async function showNote(path: string) {
  await flushSave()
  if (loadedNote !== null) savePosition(loadedNote, view)
  currentNote = path

  let doc: string | null
  try {
    doc = await loadNote(path)
  } catch (err) {
    status(String(err), "error")
    return
  }

  view.setState(buildState(doc ?? ""))
  // setState discards the old field values, so the index has to be put back.
  view.dispatch({ effects: setNoteIndex.of(knownNotes) })
  loadedNote = path
  noteOpened(path)
  drawSidebar()
  showTitle(titleOf(path))
  // Focus first: focusing scrolls the caret into view, which would undo a
  // scroll position restored before it.
  view.focus()

  if (pendingLine !== null) {
    // Arriving from a search hit: that line wins over where the note was left.
    const line = view.state.doc.line(Math.min(pendingLine, view.state.doc.lines))
    pendingLine = null
    view.dispatch({ selection: { anchor: line.from }, effects: EditorView.scrollIntoView(line.from, { y: "center" }) })
  } else {
    restorePosition(path, view)
  }
  status(doc === null ? `${path} (new)` : path)
  void refreshIndex()
}

async function showSwitcher() {
  // The vault can change without this tab doing anything -- another window,
  // another program -- so the list is fetched when the palette opens rather
  // than whenever a note last happened to be opened.
  await refreshIndex()
  openSwitcher({
    notes: knownNotes,
    // The note already on screen is the least useful thing to offer, and it
    // is always the newest entry, so it would otherwise sit at the top.
    recent: recentNotes().filter((note) => note !== currentNote),
    onPick: (path) => openNote(path),
    onClose: () => view.focus(),
  })
}

/**
 * Point the app at another vault and start again in it.
 *
 * The note that was open belongs to the old vault, so the new one opens at
 * whatever it has: the same path if it happens to exist, else its first
 * note, else nothing yet written.
 */
async function switchVault() {
  const chosen = await chooseVault()
  if (!chosen) return

  await flushSave()
  vaultRoot = chosen
  setStorageNamespace(chosen)
  reloadSidebarState()
  knownLinks = {}
  loadedNote = null

  await refreshIndex()
  const next = knownNotes.includes(currentNote) ? currentNote : (knownNotes[0] ?? DEFAULT_NOTE)
  openNote(next)
}

async function refreshIndex() {
  await loadNoteIndex(view)
  knownNotes = view.state.field(noteIndexField)
  drawSidebar()
  // Links are a second walk of the vault, so they are not waited on: the
  // tree is useful before the backlinks arrive.
  void loadLinks().then((links) => {
    knownLinks = links
    drawSidebar()
  })
}

function drawSidebar() {
  renderSidebar({
    notes: knownNotes,
    current: currentNote,
    vault: vaultRoot.split("/").filter(Boolean).pop() ?? vaultRoot,
    onChangeVault: desktop ? () => void switchVault() : undefined,
    backlinks: backlinksFor(knownLinks, knownNotes, currentNote),
    onOpen: (path) => {
      openNote(path)
      view.focus()
    },
  })
}

// --- editor ---------------------------------------------------------------

function buildState(doc: string) {
  return EditorState.create({
    doc,
    extensions: [
      history(),
      autocompletion(),
      EditorView.lineWrapping,
      // `base` matters: the default is plain CommonMark, without GFM
      // strikethrough or task lists. This also installs markdownKeymap, which
      // gives list continuation on Enter for free.
      markdown({
        base: markdownLanguage,
        codeLanguages: languages,
        extensions: [wikiLink],
      }),
      markdownLanguage.data.of({ autocomplete: completeWikiLink }),
      syntaxHighlighting(codeHighlighting),
      noteIndex,
      livePreview,
      followLink,
      openNoteHandler.of(openNote),
      openUrlHandler.of(openUrl),
      EditorView.updateListener.of((update) => {
        if (update.docChanged) scheduleSave(currentNote, update.state.doc.toString())
        if (update.selectionSet && loadedNote !== null) savePosition(loadedNote, update.view)
      }),
      // markdown() installs its Enter binding at high precedence, so leaving
      // a list has to sit above that.
      Prec.highest(keymap.of([emptyItemOutdent])),
      keymap.of([
        // Tab nests list items. It deliberately does nothing to a plain
        // line: indenting one changes what the markdown means.
        indentListItem,
      ]),
      keymap.of([...defaultKeymap, ...historyKeymap]),
    ],
  })
}

async function main() {
  // Before anything reads stored state: it is keyed by which vault is open.
  vaultRoot = await currentVault()
  setStorageNamespace(vaultRoot)
  reloadSidebarState()

  // Before the view exists: the editor's width depends on it.
  applySidebarLayout()
  view = new EditorView({ state: buildState(""), parent: document.querySelector("#app")! })
  // Handle for driving the editor from a browser test. Dev builds only.
  if (import.meta.env.DEV) Object.assign(window, { __view: view })
  // On the document, not in the editor's keymap. A binding there only fires
  // while the editor has focus, so clicking the tree and pressing Mod-B gave
  // you the browser's bookmark bar instead.
  window.addEventListener("keydown", (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return
    const key = event.key.toLowerCase()
    if (key === "b" && !event.shiftKey) {
      event.preventDefault()
      toggleSidebar()
    } else if (key === "o" && !event.shiftKey) {
      event.preventDefault()
      void showSwitcher()
    } else if (key === "f" && event.shiftKey) {
      event.preventDefault()
      openSearch({ onOpen: openAt, onClose: () => view.focus() })
    }
  })

  mountTitle({ onRename: (title) => void renameCurrent(title) })
  window.addEventListener("hashchange", () => void showNote(noteFromHash()))
  // Leaving the page is the case this exists for, and it is the one moment
  // there is no chance to save asynchronously.
  window.addEventListener("beforeunload", () => {
    if (loadedNote !== null) savePosition(loadedNote, view)
  })

  let scrollTimer: ReturnType<typeof setTimeout> | undefined
  const remember = () => {
    clearTimeout(scrollTimer)
    scrollTimer = setTimeout(() => {
      if (loadedNote !== null) savePosition(loadedNote, view)
    }, 250)
  }
  view.scrollDOM.addEventListener("scroll", remember, { passive: true })
  window.addEventListener("scroll", remember, { passive: true })
  await showNote(currentNote)
}

void main()
