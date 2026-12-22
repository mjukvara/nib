import { autocompletion } from "@codemirror/autocomplete"
import { defaultKeymap, history, historyKeymap, redo, redoDepth, undo, undoDepth } from "@codemirror/commands"
import { markdownLanguage } from "@codemirror/lang-markdown"
import { syntaxHighlighting } from "@codemirror/language"
import { languages } from "@codemirror/language-data"
import { Annotation, EditorState, Prec, Transaction } from "@codemirror/state"
import { EditorView, keymap, tooltips } from "@codemirror/view"
import { autoscrollFromMargins } from "./autoscroll"
import { takeBack } from "./back"
import { oneCutPerPress } from "./cut"
import { updateKeepingEnter } from "./enter"
import { followLink, openNoteHandler, openTagHandler, openUrlHandler } from "./follow"
import { MARKS, insertText, startLink, startWikiLink, toggleBold, toggleItalic, toggleMark, type MarkName } from "./format"
import { codeHighlighting } from "./highlight"
import { inThisVault, leaveVault, pushNote, renameEntry, restartHistory, rewoundHere, startHistory } from "./history"
import { imagePath, imageSource } from "./image"
import { shownCursor } from "./inSight"
import { continueListItem, deleteListMark, emptyItemOutdent, indentListItem } from "./indent"
import { LINK_PREVIEW_CHARS, linkPreview, noteStartSource } from "./linkPreview"
import { livePreview } from "./livePreview"
import { noteMarkdown } from "./markdown"
import { clickPlacesCursor } from "./margin"
import { pasteOnlyWhereClicked } from "./middle"
import {
  backlinksFor,
  completeTag,
  completeWikiLink,
  loadLinks,
  resolveTarget,
  noteIndex,
  noteIndexField,
  setNoteIndex,
  vaultTags,
  type LinkMap,
} from "./notes"
import { positionRenamed, restorePosition, savePosition } from "./position"
import { keepScrollInSync } from "./scrollSync"
import { openSearch } from "./search"
import { canPinNotes, followShortcuts, pinNote } from "./shortcut"
import { findInNote, findTyped, openFind, resumeFind } from "./find"
import {
  applySidebarLayout,
  closeDrawer,
  folderRenamed,
  narrowScreen,
  reloadSidebarState,
  renderSidebar,
  revealFolder,
  toggleSidebar,
} from "./sidebar"
import { noteOpened, noteRenamed, recentNotes } from "./recent"
import { refocusNote } from "./refocus"
import { setStorageNamespace } from "./storage"
import { describeStall, watchForStalls } from "./stall"
import { askText, chooseAction, clearPanels, confirmAction, openMenu } from "./menu"
import { showChangelog } from "./changelog"
import { rewriteWikiLinks } from "./rewrite"
import { tagSyntax, taggedWith } from "./tags"
import { mountOverview, PREVIEW_CHARS } from "./overview"
import { mountTabs, openTabs, pinnedTabs, showTabs } from "./tabs"
import { mountPath, pathMargin, showModified, showPath } from "./path"
import { cycleHeading, toggleList, toggleTask } from "./prefix"
import { keyBarMargin, keyBarSpace, mountKeyBar, showHistory, showKeyBar } from "./keybar"
import { dailyNote, dateAndTime } from "./daily"
import {
  abandonTitle,
  focusTitle,
  leaveTitle,
  mountTitle,
  restoreTitle,
  showTitle,
  titleIsFocused,
  titleMoved,
} from "./title"
import { openSwitcher } from "./switcher"
import { pickVault } from "./vaultPicker"
import {
  adoptSharedVault,
  android,
  beforeClosing,
  chooseVault,
  Conflict,
  currentVault,
  desktop,
  imageUrl,
  loadNote,
  openExternal,
  openVaultAt,
  renameNote,
  renameFolder,
  createFolder,
  deleteFolder,
  listFolders,
  listIndex,
  deleteNote,
  revealNote,
  saveNote,
  sharedVaultWaits,
  stampTime,
  watchVault,
  zoomable,
  zoomWindow,
  type TagMap,
} from "./backend"
import { zoomOnKeys } from "./zoom"
import { steadyClick } from "./click"
import { wikiLink } from "./wikilink"
import { mac, modHeld } from "./keys"

const SAVE_DEBOUNCE_MS = 500
const DEFAULT_NOTE = "TODO.md"

const statusEl = document.querySelector<HTMLElement>("#status")!

function status(text: string, state: "idle" | "pending" | "error" = "idle") {
  statusEl.textContent = text
  statusEl.dataset.state = state
}

// --- saving ---------------------------------------------------------------

let saveTimer: ReturnType<typeof setTimeout> | undefined
// What is typed and not yet handed to a write, by note. A note can be left
// with its save still due, or behind another note's slow write, and the next
// note's typing must not take its place.
const pending = new Map<string, string>()
/**
 * The note being written right now, if any.
 *
 * A write is also a change to the vault, and the watcher reports it like any
 * other. Between handing the text over and hearing back, what is on disk is
 * neither what was there before nor what is about to be there, so the note
 * is left alone until the write lands -- and the write's own event brings
 * the reader back to look again.
 */
let saving: string | null = null
/**
 * Every write asked for so far, settled once all of them and any conflict
 * they raised are done.
 *
 * One at a time: a write says what the note looked like when last written, so
 * one sent before the last had answered would find this window's own change
 * on disk and ask whose to keep. The debounce does not wait, so typing on
 * through a slow save does ask for the next one early.
 */
let writing: Promise<void> = Promise.resolve()
/**
 * What did not reach the disk, by note, until a later save of the note does.
 *
 * `expected` is what that write took the note on disk to look like. Opening
 * the note again moves its stamp on, and trying again with that one would
 * write over a change made elsewhere without asking.
 */
const unsaved = new Map<string, { text: string; expected: string | null; error: string }>()

/**
 * Changes to the vault's files under way, other than saves of what is typed:
 * a delete, a move, a rename and the links it updates. Each step goes to
 * whichever vault is open when it is asked for, so another is not to be opened
 * between two.
 */
const changes = new Set<Promise<unknown>>()

/**
 * Android's move of the notes to shared storage, from when the shell is asked
 * for it until the vault they moved to is the one open here. It settles with
 * that vault, or null when there was nothing to move.
 */
let adopting: Promise<string | null> | null = null

/**
 * Run a change that has to be done before the vault is left.
 *
 * One asked for while the shell moves the notes waits to hear whether it did,
 * and is refused then: its note can have got another name, with another note
 * at the old one.
 */
function changing<T>(change: () => Promise<T>): Promise<T> {
  const inThisVault = async () => {
    if (await adopting) throw "the vault moved meanwhile"
    return change()
  }
  const done = (adopting ? inThisVault() : change())
    .catch((err) => {
      for (const failed of changeFailures) failed.push(String(err))
      throw err
    })
    .finally(() => changes.delete(done))
  changes.add(done)
  return done
}

/**
 * Where each `saveEverything` under way hears of the changes that fail while
 * it waits, nested ones too: moving several notes is a change made of one for
 * each, and the outer one does not fail with them.
 */
const changeFailures = new Set<string[]>()

/**
 * Write what is typed, and settle once it and every write before it is done.
 *
 * One already under way is waited for also when nothing more is to be written:
 * a note can be left before its save lands, and moving or deleting it ahead of
 * that save would have the save meet a file that is not there.
 */
function flushSave(): Promise<void> {
  clearTimeout(saveTimer)
  saveTimer = undefined
  if (!pending.size) return writing
  // Each note's text is taken when its own write starts, not now: what is
  // typed meanwhile goes with it, and until then `pending` says that the note
  // has text disk does not.
  writing = writing.then(async () => {
    for (const note of [...pending.keys()]) {
      const text = pending.get(note)
      if (text === undefined) continue
      pending.delete(note)
      await write({ note, text })
    }
  })
  return writing
}

async function write(job: { note: string; text: string }, expected = stamps.get(job.note) ?? null) {
  saving = job.note
  try {
    const stamp = await saveNote(job.note, job.text, expected)
    stamps.set(job.note, stamp)
    unsaved.delete(job.note)
    showEdited()
    status(`saved ${new Date().toLocaleTimeString()}`)
    // A save can be the moment a note starts existing, and links to it stay
    // marked unresolved until the index knows about it.
    if (!knownNotes.includes(job.note)) void refreshIndex()
  } catch (err) {
    if (err instanceof Conflict) await resolveConflict(job.note, job.text)
    else saveFailed(job.note, job.text, expected, err)
  } finally {
    if (saving === job.note) saving = null
  }
}

function saveFailed(note: string, text: string, expected: string | null, err: unknown) {
  unsaved.set(note, { text, expected, error: String(err) })
  status(String(err), "error")
}

/**
 * Write everything that is not on disk yet, before something that would lose
 * it, and finish the changes under way. What could not be written is left in
 * `unsaved`.
 *
 * What is typed while a slow save is under way goes too, and what an earlier
 * save failed to write is tried once more, in whichever note it was. `before`
 * is what the status line says it waits for, if anything.
 */
async function saveEverything(before?: string): Promise<string[]> {
  if (before && (pending.size || saving || unsaved.size || changes.size)) status(`saving before ${before}…`, "pending")
  // What fails is said by whoever asked for the change, and is returned too,
  // for whoever waits to know.
  const failed: string[] = []
  changeFailures.add(failed)
  try {
    await settle()
  } finally {
    changeFailures.delete(failed)
  }
  return failed
}

async function settle() {
  // First, as a rename takes what failed to be saved along to the new name.
  await Promise.allSettled(changes)
  for (const [note, failed] of unsaved) {
    // In turn with other writes, and not where newer text of the note is to
    // be written, or was by then.
    writing = writing.then(() =>
      unsaved.get(note) === failed && !pending.has(note)
        ? write({ note, text: failed.text }, failed.expected)
        : undefined,
    )
  }
  do {
    await Promise.allSettled(changes)
    await flushSave()
    await writing
  } while (pending.size || changes.size)
}

/**
 * Write what is typed before the window closes, and say whether it may. If
 * any of it fails the window stays, since the text is nowhere but in it.
 *
 * So does any change to the vault under way that fails meanwhile, such as a
 * delete or a new note, as its error would otherwise go with the window, and
 * what it left half done unseen. Asked again, the window closes.
 */
async function savedForClosing(): Promise<boolean> {
  const failed = await saveEverything("closing")
  for (const [note, { error }] of unsaved) {
    status(`not closed, as ${note} could not be saved: ${error}`, "error")
    return false
  }
  if (failed.length) {
    status(`not closed, as a change to the vault failed: ${[...new Set(failed)].join("; ")}`, "error")
    return false
  }
  return true
}

/**
 * A note was edited here and somewhere else since it was opened.
 *
 * There is no answer that keeps both, so the choice is put to whoever is
 * typing rather than guessed at. Whichever way it goes, the note stops
 * being in conflict: one side is written, the other is read back.
 */
async function resolveConflict(note: string, text: string) {
  status(`${note} changed on disk`, "error")
  const answer = await chooseAction(
    `"${note}" was changed somewhere else since you opened it. ` +
      `Keeping yours writes over that change; loading theirs discards what you have typed.`,
    "Keep mine",
    "Load theirs",
  )

  try {
    if (answer === "first") {
      stamps.set(note, await saveNote(note, text))
      unsaved.delete(note)
      showEdited()
      status(`kept your ${note}`)
      // The dialog took the focus; typing should carry on where it left off.
      refocusNote(view)
      return
    }

    const fresh = await loadNote(note)
    stamps.set(note, fresh.stamp)
    unsaved.delete(note)
    showEdited()
    // Typed while the write that clashed was under way: part of what was just
    // given up, and no longer stopped by the stamp.
    pending.delete(note)
    if (note === loadedNote) {
      states.delete(note)
      loadedNote = null
      showState(buildState(fresh.text ?? ""))
      view.dispatch({ effects: setNoteIndex.of(knownNotes) })
      loadedNote = note
    } else {
      states.delete(note)
    }
    status(`loaded ${note} from disk`)
    refocusNote(view)
  } catch (err) {
    saveFailed(note, text, stamps.get(note) ?? null, err)
  }
}

function scheduleSave(note: string, text: string) {
  pending.set(note, text)
  status("unsaved", "pending")
  clearTimeout(saveTimer)
  saveTimer = setTimeout(() => void flushSave(), SAVE_DEBOUNCE_MS)
}

// --- navigation -----------------------------------------------------------

/** The note the address bar names, or "" when it names none. */
const noteFromHash = () => decodeURIComponent(location.hash.slice(1))

/**
 * Where to land when the address bar names no note and the vault's own
 * history offers none either.
 *
 * `DEFAULT_NOTE` is this app's convention rather than a promise the vault
 * made: a vault with no `TODO.md` should open a note that is really there
 * instead of a blank one named after somebody else's roadmap. Only a vault
 * holding nothing at all falls through to it, and there opening it is how
 * the first note gets made.
 */
function defaultNote(): string {
  if (knownNotes.includes(DEFAULT_NOTE)) return DEFAULT_NOTE
  // The index arrives in whatever order the vault was read in, which is no
  // order at all; landing on the same note each time is worth a sort.
  return [...knownNotes].sort((a, b) => a.localeCompare(b))[0] ?? DEFAULT_NOTE
}

/**
 * Where to land when the app arrives at a vault rather than at a note:
 * starting up, or switching to another vault.
 *
 * The note last worked in, which is where you left off. The history is kept
 * per vault but not pruned, so it names notes that have since been deleted
 * or renamed -- here or by anything else that can reach the files -- and
 * only a note the vault still has is worth opening.
 *
 * Closing or deleting the note showing has to land somewhere too, and not
 * through here: the most recently opened note is the one just left, which is
 * the one place those must not go.
 */
function startupNote(): string {
  return recentNotes().find((note) => knownNotes.includes(note)) ?? defaultNote()
}

/** A note's title is its file name without the folder or the extension. */
const titleOf = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/, "")
/** The folder holding a note, unslashed, and "" for one at the vault's root. */
const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "")

/**
 * Rename the note at `path` to `title`, as typed above it.
 *
 * Not always the note showing: another can have been opened before the title
 * was left. A bare title stays in the folder the note is already in; one
 * containing a slash is taken as a path, which is how a note is moved.
 */
async function renameTitled(path: string, title: string) {
  const before = wentBeside
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : ""
  const target = title.includes("/") ? `${title}.md` : `${folder}${title}.md`
  if (target === path) return

  if (!(await moveNote(path, target))) restoreTitle()
  // A rename looks through every note for links, and something else can be
  // gone to before it is done.
  if (!keyboardTaken(before)) refocusNote(view)
}

// The old paths of notes being moved, until what knew them there follows. On
// disk they are gone already, so an index read meanwhile does not have them.
const moving = new Set<string>()

/**
 * Move a note, which is renaming it and also what dragging it somewhere is.
 *
 * Everything that knew it under the old name follows: the links pointing at
 * it, its tab, its remembered position, its place in the history. Returns
 * whether it moved.
 */
async function moveNote(from: string, to: string): Promise<boolean> {
  if (from === to) return false
  // The index as it was before the move: the vault's own report of it can
  // read the notes again before the links are found, and then `from` is
  // gone from `knownNotes`.
  const notes = knownNotes

  let updated: number
  moving.add(from)
  try {
    updated = await changing(async () => {
      // A pending save belongs to the old name, and would recreate it.
      await flushSave()
      await renameNote(from, to)
      const links = await repointLinks(notes, from, to)
      followRename(from, to)
      return links
    })
  } catch (err) {
    status(String(err), "error")
    return false
  } finally {
    moving.delete(from)
  }

  drawTabs(currentNote)
  status(updated ? `${to} - ${updated} link${updated === 1 ? "" : "s"} updated` : to)
  await refreshIndex()
  return true
}

/**
 * What knew a note under its old name follows it to the new one: its
 * remembered position, its place in the history, its editor state and
 * stamp, its tab and pin, and the window if it is the note showing.
 */
function followRename(from: string, to: string) {
  positionRenamed(from, to)
  noteRenamed(from, to)
  const held = states.get(from)
  states.delete(from)
  if (held) states.set(to, held)
  stamps.delete(from)
  stamps.set(to, null)
  const failed = unsaved.get(from)
  unsaved.delete(from)
  if (failed) unsaved.set(to, failed)
  tabs = tabs.map((tab) => (tab === from ? to : tab))
  pinned = pinned.map((tab) => (tab === from ? to : tab))

  titleMoved(from, to, titleOf(to))
  if (from === loadedNote) loadedNote = to
  if (from === currentNote) {
    currentNote = to
    // Not by assigning the hash, which would fire hashchange and reload a
    // note that is already open.
    renameEntry(to)
    showPath(vaultName(), to)
    // Still being read, under the name it no longer has.
    if (loadedNote !== to) void showNote(to)
  }
}

/**
 * Point every link that named `from` at `to`.
 *
 * `notes` is the vault index from before the move, describing the note under
 * its old name, which is what makes a link written `[[todo]]` recognisable as
 * one that meant it. Returns how many links were changed.
 */
async function repointLinks(notes: string[], from: string, to: string): Promise<number> {
  const name = titleOf(to)
  let changed = 0
  try {
    // The note itself is read under its new name, for any link it has to
    // itself.
    const { links } = await loadLinks(notes.map((note) => (note === from ? to : note)))
    for (const note of backlinksFor(links, notes, from)) {
      const { text } = await loadNote(note)
      if (text === null) continue
      const rewritten = rewriteWikiLinks(text, (t) => resolveTarget(notes, t) === from, name)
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
// The note whose text the editor holds. Distinct from `currentNote`, the one
// asked for: until that has been read, the editor still holds the one before,
// and what is typed there is that note's.
let loadedNote: string | null = null
/** Counts the notes asked for, so a slow one can tell that it is not the last. */
let opens = 0
/** The notes that are open, in the order their tabs appear. */
let tabs: string[] = []
/** The open notes that opening more never closes. */
let pinned: string[] = []
/**
 * How many tabs stay open. Opening one more closes the one looked at
 * longest ago, so tabs do not pile up; a closed note is still among the
 * recent ones, in the palette and the phone's overview.
 */
const TAB_LIMIT = 8
/**
 * The editor state of every open note.
 *
 * Reloading a note from disk on every tab switch would work, but it would
 * throw away the undo history each time, and switching tabs is exactly what
 * one does constantly.
 */
const states = new Map<string, EditorState>()
/**
 * What each open note looked like on disk when it was last read or written.
 *
 * Sent with every save so that a note edited elsewhere in between is
 * refused rather than written over.
 */
const stamps = new Map<string, string | null>()

/**
 * Say in the path when the note showing last changed on disk.
 *
 * Read from its stamp, so it moves whenever the stamp does: on opening, on
 * every save, and when the note is changed somewhere else. A rename leaves
 * the stamp unknown, so it leaves this alone; the watcher reports the
 * rename and brings the stamp back, which keeps the same time.
 */
function showEdited() {
  showModified(stampTime(stamps.get(currentNote) ?? null))
}
let knownNotes: string[] = []
let knownLinks: LinkMap = {}
let knownTags: TagMap = {}
// One set per read of every note's links still running: the notes whose links
// were read on their own after it began.
const fullLinkReads = new Set<Set<string>>()
// Every read of links still running, full or of a few notes, so that
// following a tag can wait for what they bring instead of counting too soon.
const linkReads = new Set<Promise<unknown>>()
/** `read`, which stores what it reads, counted among `linkReads` until it settles. */
function trackLinkRead(read: Promise<void>): Promise<void> {
  linkReads.add(read)
  void read.finally(() => linkReads.delete(read)).catch(() => {})
  return read
}
let knownFolders: string[] = []
let vaultRoot = "notes"
// Consumed by the next note that opens, so a search hit lands on its line.
let pendingLine: number | null = null
// Consumed by the next note that opens: it was opened to be written in, so
// the cursor goes into it even where that raises a keyboard.
let pendingWrite = false
// Lets the note be typed in, once one shows: at startup, in a vault just opened,
// and after the one showing was closed or deleted.
let noteArriving: (() => void) | null = null
let view: EditorView

/**
 * Whether typing means a keyboard that comes up over the note.
 *
 * Where it does, putting the cursor in a note is not free: half the screen
 * goes, and a note opened to be read is then read through the gap above the
 * keyboard. A touch screen is the test rather than Android or a narrow
 * window, since a phone's browser has the same keyboard and a narrow
 * desktop window has none.
 */
const keyboardOnScreen = () => matchMedia("(pointer: coarse)").matches

/**
 * Whether the palette, search or a question lies over the note and has the
 * keyboard. They all lie on the same backdrop.
 */
const askingSomething = () => document.querySelector(".nib-switcher-backdrop") !== null

/** The title, the tree's filter or a field of find, if that has the keyboard. */
function typingBesideNote(): Element | null {
  const focused = document.activeElement
  return focused?.matches("#note-title, .nib-tree-filter, .nib-find input") ? focused : null
}

/** How many times one of those was gone to. */
let wentBeside = 0
document.addEventListener("focusin", () => {
  if (typingBesideNote()) wentBeside++
})

/**
 * Whether what is typed goes somewhere that was gone to while the note was
 * waited for, and is not to be taken from there. `before` is what
 * `wentBeside` was when the wait began: a field left for the note by opening
 * it gives the keyboard up, unless it was gone back to since.
 */
function keyboardTaken(before: number): boolean {
  return askingSomething() || (typingBesideNote() !== null && wentBeside !== before)
}

/**
 * Put the cursor back in the note, unless that would raise a keyboard.
 *
 * For whatever hands the note back after being somewhere else, the palette
 * or the tree: on a touch screen, tapping the text is how typing starts.
 */
function backToNote() {
  if (!keyboardOnScreen()) refocusNote(view)
}

function openAt(path: string, line: number, newTab = false) {
  pendingLine = line
  openNote(path, newTab)
}

/**
 * Open a note, in the tab that is showing or in a new one.
 *
 * Plain opening replaces what is showing, the way following a link does
 * anywhere; asking for a new tab keeps it. A note that is already open is
 * brought forward rather than opened twice.
 */
function openNote(path: string, newTab = false) {
  // On Android every open takes a new tab. Asking for one means holding a
  // modifier or clicking a middle button, and a phone has neither, so
  // without this a second tab could not be opened at all -- and following a
  // link would be a one-way trip out of the note you were reading.
  placeTab(path, newTab || android)

  const encoded = encodeURIComponent(path)
  if (location.hash.slice(1) === encoded) void showNote(path)
  else pushNote(path) // the hashchange listener does the rest
}

async function openUrl(url: string, newTab: boolean) {
  // In a browser, following in this tab leaves the page, so a debounced save
  // has to land first or the last half second of typing goes with it. The
  // desktop app never leaves, so there is nothing to race.
  if (!desktop && !newTab) await flushSave()
  await openExternal(url, newTab)
}

/**
 * Decide which tab a note is about to be shown in.
 *
 * A note that is already open is shown in the tab holding it. Otherwise it
 * takes over the tab that is showing, unless a new one was asked for.
 */
function placeTab(path: string, newTab: boolean) {
  if (tabs.includes(path)) return

  const showing = tabs.indexOf(currentNote)
  if (newTab || showing < 0) {
    // Next to the one it was opened from, not at the far end.
    tabs =
      showing < 0
        ? [...tabs, path]
        : [...tabs.slice(0, showing + 1), path, ...tabs.slice(showing + 1)]
  } else {
    tabs = tabs.map((tab, index) => (index === showing ? path : tab))
  }
}

/** Who is waiting for a note to be shown, by its path. */
const showWaiters = new Map<string, Array<() => void>>()

/**
 * Settles once `path` has been shown, or has failed to load. Ask before
 * opening the note, since the hash change shows it a task later.
 */
function shown(path: string): Promise<void> {
  return new Promise((resolve) => {
    showWaiters.set(path, [...(showWaiters.get(path) ?? []), resolve])
  })
}

/** The note asked for last, shown by now or not. */
let asked = ""

async function showNote(path: string) {
  asked = path
  const showing = displayNote(path)
  const turn = opens
  try {
    await showing
  } finally {
    // Asked for again meanwhile: whoever waits for it, waits for that.
    const again = turn !== opens && asked === path
    const waiting = again ? [] : (showWaiters.get(path) ?? [])
    if (!again) showWaiters.delete(path)
    for (const resolve of waiting) resolve()
  }
}

async function displayNote(path: string) {
  // Taken before anything can return early: a note that fails to load must
  // not leave them for the next one, which would then raise the keyboard, or
  // go to a line of another note.
  const opened = pendingWrite
  pendingWrite = false
  const hitLine = pendingLine
  pendingLine = null
  const before = wentBeside
  const turn = ++opens
  let held: EditorState | undefined
  let doc: string | null = null
  // What was typed in the note before is written behind this, not waited
  // for: it stays that note's in `pending` until its write starts, also when
  // it is typed while this one is read.
  void flushSave()
  currentNote = path
  // The one in the editor already, as on going back to it before the next
  // one was read, is newer there than what is held for its tab.
  held = path === loadedNote ? view.state : states.get(path)
  if (!held) {
    // The one in the editor was closed, so its text is nobody's.
    if (loadedNote === null) holdText()
    // A write of this very note still to land would make what is read from
    // disk older than what was typed, and its stamp would refuse the next save.
    while (pending.has(path) || saving === path) {
      await flushSave()
      // Another note was asked for meanwhile, and that is the one to show.
      if (turn !== opens) return
    }
    try {
      const note = await loadNote(path)
      if (turn !== opens) return
      doc = note.text
      stamps.set(path, note.stamp)
    } catch (err) {
      // With the old vault's note still showing, which may have the same name,
      // the path alone would not say which of them it is.
      const where = oldNoteShows() ? `${vaultRoot}/${path}` : path
      if (turn !== opens) return
      status(`could not read ${where}: ${err}`, "error")
      // The tab of the note that was closed or deleted may still be drawn.
      if (loadedNote === null) drawTabs(path)
      return
    }
  }

  // Only now, with nothing left to wait for, so that it has all that was
  // typed there.
  if (loadedNote !== null) {
    savePosition(loadedNote, view)
    // Hold on to the state so going back to this tab is where it was left,
    // unless the tab it belonged to has just been replaced.
    if (tabs.includes(loadedNote)) states.set(loadedNote, view.state)
    else states.delete(loadedNote)
  }

  // Asked before the new state is shown, which takes the find panel away, or
  // brings back one left open there.
  const taken = keyboardTaken(before)
  const finding = taken ? findTyped(view) : null
  // A find panel brought back takes the keyboard as it is drawn, which is not
  // going to it.
  const went = wentBeside
  showState(held ?? buildState(doc ?? ""))
  wentBeside = went
  // setState discards the old field values, so the index has to be put back.
  view.dispatch({ effects: setNoteIndex.of(knownNotes) })
  loadedNote = path
  // Before the note is given the focus, which it cannot take until then.
  noteArriving?.()
  noteArriving = null
  // A hash typed by hand can name a note no tab is holding.
  if (!tabs.includes(path)) tabs = [...tabs, path]
  closeOldTabs(path)
  drawTabs(path)
  noteOpened(path)
  drawSidebar()
  showTitle(path, titleOf(path))
  showPath(vaultName(), path)
  showEdited()
  // Focus first: focusing scrolls the caret into view, which would undo a
  // scroll position restored before it. Not where that raises a keyboard,
  // unless the note was opened to be written in -- one just made, or one
  // that does not exist yet -- since otherwise it is there to be read.
  // Nor while the palette, search or a question is open, or the title, the
  // tree's filter or find was gone to since: none of them waits for a note
  // still being read, and what is typed is theirs.
  const toWrite = opened || (doc === null && !held)
  if (!taken && (toWrite || !keyboardOnScreen())) refocusNote(view)

  if (held) {
    // A held state already has its selection; only the scroll needs putting
    // back, and only when nothing more specific is asked for.
    if (hitLine === null) restorePosition(path, view)
  }

  if (hitLine !== null) {
    // Arriving from a search hit: that line wins over where the note was left.
    const line = view.state.doc.line(Math.min(hitLine, view.state.doc.lines))
    view.dispatch({
      selection: { anchor: line.from },
      // Where the effect puts it; the flag is what `shownCursor` goes by.
      effects: EditorView.scrollIntoView(line.from, { y: "center" }),
      scrollIntoView: true,
    })
  } else if (!held) {
    restorePosition(path, view)
  }
  // Find opened while the note was read goes on in it, from where it opened.
  if (finding) resumeFind(view, finding)
  status(doc === null && !held ? `${path} (new)` : path)
  // The index and the links are not read again here: on a phone's storage
  // that is a walk of the vault and a read of every note, seconds for a tab
  // switch. What they hold is kept current by the watcher, which reports
  // every change to the vault, this window's saves among them.
}

async function showSwitcher() {
  // The list is the index the watcher keeps current, not a fresh walk. Only
  // a walk already under way is waited for, so that the palette opened just
  // after startup or a vault switch lists the vault rather than nothing.
  await indexing
  openSwitcher({
    notes: knownNotes,
    // The note already on screen is the least useful thing to offer, and it
    // is always the newest entry, so it would otherwise sit at the top.
    recent: recentNotes().filter((note) => note !== currentNote),
    folders: knownFolders,
    onFolder: revealFolder,
    onPick: (path, newTab) => void createNote(path, newTab),
    onClose: backToNote,
  })
}

/**
 * The notes tagged `tag`, in the palette, which already lists notes to pick
 * from on the desktop and the phone and narrows them as one types. The
 * note on screen is among them if it has the tag, as it was saved last.
 */
async function showTag(tag: string) {
  // Until the reads of tags already out are back, the count would be wrong
  // rather than late; on a phone the first read of every note takes seconds.
  // Only those: reads that start meanwhile, as during a sync, would keep it
  // waiting for as long as changes arrive.
  const from = currentNote
  if (linkReads.size) {
    await Promise.allSettled([...linkReads])
    // Moved on meanwhile: the palette would open over something else.
    if (currentNote !== from || askingSomething()) return
  }
  const notes = taggedWith(knownTags, tag)
  openSwitcher({
    notes,
    recent: recentNotes().filter((note) => note !== currentNote),
    placeholder: `#${tag}: ${notes.length === 1 ? "1 note" : `${notes.length} notes`}`,
    create: false,
    // On a phone the keyboard would cover the list, which is there to tap.
    focus: !keyboardOnScreen(),
    onPick: (path, newTab) => openNote(path, newTab),
    onClose: backToNote,
  })
}

function noteMenu(paths: string[], x: number, y: number) {
  const [path] = paths
  if (!path) return
  // Duplicating or renaming several notes at once means nothing yet.
  if (paths.length > 1) {
    openMenu(x, y, [
      { label: `Move ${paths.length} notes to…`, run: () => void moveFromMenu(paths) },
      { label: `Delete ${paths.length} notes`, destructive: true, run: () => void removeNotes(paths) },
    ])
    return
  }
  openMenu(x, y, [
    { label: "Duplicate", run: () => void duplicateNote(path) },
    { label: "Rename", run: () => void renameFromMenu(path) },
    // Only where there is a file manager to show it in.
    ...(desktop && !android
      ? [
          {
            label: "Show in file manager",
            run: () => {
              revealNote(path).catch((err) => status(String(err), "error"))
            },
          },
        ]
      : []),
    { label: "Move to…", run: () => void moveFromMenu([path]) },
    // Asked each time the menu opens: the launcher can change while nib runs.
    ...(canPinNotes() ? [{ label: "Add to home screen", run: () => pinToHome(path) }] : []),
    { label: "Delete", destructive: true, run: () => void removeNotes([path]) },
  ])
}

/**
 * Ask Android to put the note on the home screen. The launcher shows its
 * own question, so nothing more is said here unless it could not be asked.
 */
function pinToHome(path: string) {
  if (!pinNote(path, titleOf(path))) status("the home screen did not take the note", "error")
}

/**
 * Open the note a pinned shortcut names. The shortcut keeps the path it was
 * pinned with, so the note may have been renamed or deleted since; then say
 * so, rather than open an empty note under the old name.
 *
 * Asking for the note itself rather than walking the vault: on a phone's
 * storage a walk takes seconds, and every tap on the icon would wait for it.
 */
async function openPinned(path: string) {
  const asked = opens
  let found = path === loadedNote || states.has(path)
  if (!found) {
    try {
      found = (await loadNote(path)).text !== null
    } catch (err) {
      status(String(err), "error")
      return
    }
    // Another note was opened while this one was looked for.
    if (opens !== asked) return
  }
  if (found) openNote(path)
  else status(`${path} is not in the vault any more`, "error")
}

/** How the palette names the vault's root among the folders to move to. */
const ROOT = "/"

/**
 * Pick a folder in the palette and move the notes there.
 *
 * The palette rather than a submenu: a vault can have more folders than a
 * menu has room for, and a fuzzy match finds one by a few letters. A folder
 * every note is already in is left out, since moving there does nothing.
 */
async function moveFromMenu(paths: string[]) {
  const root = vaultRoot
  let folders: string[]
  try {
    // Fetched now, as the palette fetches the notes: the tree's can be behind.
    folders = await listFolders()
  } catch (err) {
    if (vaultRoot === root) status(String(err), "error")
    return
  }
  // Another vault was opened meanwhile, and these are not its notes.
  if (vaultRoot !== root) return
  const from = new Set(paths.map(folderOf))
  const choices = [ROOT, ...folders].filter(
    (folder) => !(from.size === 1 && from.has(folder === ROOT ? "" : folder)),
  )
  openSwitcher({
    notes: choices,
    recent: [],
    placeholder: paths.length > 1 ? `Move ${paths.length} notes to…` : `Move "${titleOf(paths[0])}" to…`,
    create: false,
    onPick: (folder) => void changing(() => moveInto(paths, folder === ROOT ? "" : folder)),
    onClose: backToNote,
  })
}

/**
 * Notes moved into a folder, dragged or from the menu, keep their names and
 * change their paths.
 *
 * One at a time, stopping at the first that cannot move -- a name already
 * taken there, say -- so that its error is the one left showing.
 */
async function moveInto(notes: string[], folder: string) {
  let moved = 0
  for (const note of notes) {
    const name = note.split("/").pop()
    if (!name) continue
    const target = folder ? `${folder}/${name}` : name
    if (target === note) continue
    if (!(await moveNote(note, target))) return
    moved++
  }
  if (moved > 1) status(`moved ${moved} notes to ${folder || "the vault's root"}`)
}

/**
 * Right click on a folder, or on the tree's empty space, where the folder
 * is the vault's own root: nothing to delete there, and on the desktop
 * another vault to open instead.
 */
function folderMenu(path: string, x: number, y: number) {
  openMenu(x, y, [
    { label: "New note", run: () => void newNoteIn(path) },
    { label: "New folder", run: () => void newFolderIn(path) },
    ...(path
      ? [
          { label: "Rename folder", run: () => void renameFolderFromMenu(path) },
          {
            label: "Delete folder",
            destructive: true,
            run: () => void removeFolder(path),
          },
        ]
      : []),
    // Not in a browser, where the vault is the one the dev server serves.
    ...(!path && desktop ? [{ label: "Open another vault…", run: () => void switchVault() }] : []),
  ])
}

async function newNoteIn(folder: string) {
  // Holding the modifier over Create -- or over the Enter that stands in for
  // it -- puts the note in a tab of its own, the way it does everywhere a
  // note is opened. Worth having on the note you are about to write: the one
  // you are writing next to is usually why you are writing it.
  const asked = await askNewIn("note", folder)
  if (!asked) {
    backToNote()
    return
  }
  await createNote(`${asked.folder ? `${asked.folder}/` : ""}${asked.text}.md`, asked.mod)
}

/**
 * Ask for the name of a new note or folder, in `folder` unless another is
 * chosen.
 *
 * The folder is the one being worked in, which is usually right, so it is
 * the default and costs nothing to keep. Clicking it picks another in the
 * palette, as "Move to…" does, and then the question comes back with what
 * was typed still there: a name is often typed before noticing where it
 * would go. Escape in the palette keeps the folder there was.
 */
async function askNewIn(what: "note" | "folder", folder: string) {
  const root = vaultRoot
  let typed = ""
  for (;;) {
    const answer = await askText(`New ${what} in`, "Create", typed, folder || ROOT)
    if (!answer) return null
    if (!answer.elsewhere) return { ...answer, folder }
    typed = answer.text
    const picked = await pickFolder(`New ${what} in…`, folder)
    // Closed as another vault opened: not to be asked again in that one.
    if (vaultRoot !== root) return null
    if (picked !== null) folder = picked
  }
}

/** Pick a folder in the palette, the one given first. Null if dismissed. */
async function pickFolder(placeholder: string, current: string): Promise<string | null> {
  const root = vaultRoot
  let folders: string[]
  try {
    // Fetched now, as moving to a folder does: the tree's can be behind.
    folders = await listFolders()
  } catch (err) {
    if (vaultRoot === root) status(String(err), "error")
    return null
  }
  if (vaultRoot !== root) return null
  return new Promise((resolve) =>
    openSwitcher({
      notes: [ROOT, ...folders],
      recent: [current || ROOT],
      placeholder,
      create: false,
      onPick: (picked) => resolve(picked === ROOT ? "" : picked),
      // The palette closes before it hands over the pick, so a dismissal
      // waits a moment for one: the first answer is the one that counts.
      onClose: () => queueMicrotask(() => resolve(null)),
    }),
  )
}

/**
 * Write an empty note, unless it is there already.
 *
 * The index can be behind: a note made a moment ago, here or elsewhere, is not
 * in it until the vault has been walked again. The vault then refuses the
 * write, and the note is there to be opened as it is.
 *
 * Where case does not count in a file's name, as on a phone or a Mac, it also
 * refuses when the file is another note's. Opening that one under this name
 * would have it open twice, so then the refusal stands.
 */
async function writeNew(path: string) {
  try {
    stamps.set(path, await saveNote(path, "", null))
  } catch (err) {
    const differsInCase = (note: string) => note !== path && note.toLowerCase() === path.toLowerCase()
    if (!(err instanceof Conflict) || [...knownNotes, ...stamps.keys()].some(differsInCase)) throw err
  }
}

/**
 * Write an empty note and open it.
 *
 * Asking for a note is asking for it to exist. Following a link to one that
 * does not is not, which is why that stays lazy: looking at a link should
 * not leave a file behind.
 */
async function createNote(path: string, newTab = false, write = false) {
  if (!knownNotes.includes(path)) {
    const root = vaultRoot
    try {
      await changing(() => writeNew(path))
    } catch (err) {
      if (vaultRoot === root) status(String(err), "error")
      return
    }
    // Another vault was opened while this one was written to.
    if (vaultRoot !== root) return
    // Shown once it is written, not once the vault has been walked again:
    // with a busy disk, or a phone's storage, that walk takes seconds, and
    // a note that is not in the index yet opens as a link to one does. The
    // tree and the links to it catch up when the read lands.
    refreshIndex().catch((err) => {
      if (vaultRoot === root) status(`could not read ${root}: ${err}`, "error")
    })
    write = true
  }
  pendingWrite = write
  openNote(path, newTab)
}

/**
 * Open today's note, writing it if this is the first time today.
 *
 * Written rather than left until something is typed, unlike a link followed
 * to a note that is not there: the key is pressed to go and write today
 * down, and a day that turns up in the tree and in the palette from the
 * moment it is opened is what makes the folder a record rather than a
 * surprise. It starts empty for the same reason nothing else here has a
 * template -- a template is a setting, and the vault is not where settings
 * live.
 */
async function openDailyNote(newTab = false) {
  // Written in whether or not it was there already: today's note is opened
  // to put something down, not to read back.
  await createNote(dailyNote(), newTab, true)
}

async function newFolderIn(folder: string) {
  const answer = await askNewIn("folder", folder)
  if (!answer) {
    backToNote()
    return
  }
  const parent = answer.folder

  try {
    await changing(() => createFolder(`${parent ? `${parent}/` : ""}${answer.text}`))
  } catch (err) {
    status(String(err), "error")
    return
  }
  // The folder list is its own walk of the vault, so it has to be asked
  // again: nothing about a new folder reaches the tree otherwise.
  const root = vaultRoot
  await refreshIndex()
  if (vaultRoot === root) status(`made ${parent ? `${parent}/` : ""}${answer.text}`)
}

/**
 * Rename a folder in place, from its menu.
 *
 * The name only, in the folder it is already in: a folder is moved by
 * dragging it, and a slash here would make a rename into a move.
 */
async function renameFolderFromMenu(path: string) {
  const parent = folderOf(path)
  const name = path.slice(parent ? parent.length + 1 : 0)
  const answer = await askText(`Rename folder "${path}"`, "Rename", name)
  const wanted = answer?.text.trim()
  if (!wanted || wanted === name) {
    backToNote()
    return
  }
  if (wanted.includes("/")) {
    status("a folder's name cannot have a slash in it", "error")
    return
  }
  await moveFolder(path, parent ? `${parent}/${wanted}` : wanted)
}

/**
 * A folder dragged into another, or onto the vault's root, keeps its name.
 * Into itself or a folder inside it is refused, as the vaults refuse it.
 */
async function moveFolderInto(path: string, into: string) {
  if (into === path || into.startsWith(`${path}/`)) return
  const name = path.slice(path.lastIndexOf("/") + 1)
  const to = into ? `${into}/${name}` : name
  if (to !== path) await moveFolder(path, to)
}

/**
 * Give a folder a new path, renamed or moved. The notes inside follow as a
 * renamed note does, and so do the links that name them by path; a link by
 * title alone still finds them, since their titles stay the same.
 */
async function moveFolder(path: string, to: string) {
  // The index from before: the watcher can read the vault again before the
  // links are found, and then the old paths are gone from `knownNotes`.
  const notes = knownNotes
  const held = notes.filter((note) => note.startsWith(`${path}/`))
  let updated: number | null
  for (const note of held) moving.add(note)
  try {
    updated = await changing(async () => {
      // Fetched now, as moving to a folder does: the tree's can be behind.
      // The folder itself is left out, so that a change of case alone goes
      // through, as it does for a note.
      const same = (other: string) => other.toLowerCase() === to.toLowerCase()
      const taken = (await listFolders()).some((folder) => folder !== path && same(folder))
      const inside = (note: string) => note.toLowerCase().startsWith(`${to.toLowerCase()}/`)
      if (taken || notes.some((note) => !held.includes(note) && inside(note))) return null
      // A pending save belongs to the old path, and would recreate it.
      await flushSave()
      await renameFolder(path, to)
      const links = await repointFolderLinks(notes, new Set(held), path, to)
      for (const note of held) followRename(note, to + note.slice(path.length))
      return links
    })
    if (updated === null) {
      status(`there is already a folder called ${to}`, "error")
      return
    }
  } catch (err) {
    status(String(err), "error")
    return
  } finally {
    for (const note of held) moving.delete(note)
  }

  folderRenamed(path, to)
  drawTabs(currentNote)
  status(updated ? `${to} - ${updated} link${updated === 1 ? "" : "s"} updated` : to)
  await refreshIndex()
}

/**
 * Point the links that name a note in a renamed folder by its path at the
 * new path, written as they were otherwise: `[[old/Note.md|label]]` becomes
 * `[[new/Note.md|label]]`. Returns how many links were changed.
 */
async function repointFolderLinks(
  notes: string[],
  held: Set<string>,
  from: string,
  to: string,
): Promise<number> {
  const renamed = (note: string) => (held.has(note) ? to + note.slice(from.length) : note)
  const names = (target: string) => target.includes("/") && held.has(resolveTarget(notes, target) ?? "")
  let changed = 0
  try {
    // Read under the new paths, which is where the notes are now.
    const { links } = await loadLinks(notes.map(renamed))
    for (const [note, targets] of Object.entries(links)) {
      if (!targets.some(names)) continue
      const { text } = await loadNote(note)
      if (text === null) continue
      // The path is matched without regard to case, as links are, so
      // only its length is taken from `from`.
      const rewritten = rewriteWikiLinks(text, names, (target) => to + target.slice(from.length))
      if (!rewritten.changed) continue
      await saveNote(note, rewritten.text)
      changed += rewritten.changed
    }
  } catch (err) {
    status(`renamed, but links were not updated: ${err}`, "error")
  }
  return changed
}

async function removeFolder(path: string) {
  const held = knownNotes.filter((note) => note.startsWith(`${path}/`))
  const ok = await confirmAction(
    held.length
      ? `Delete "${path}" and the ${held.length} note${held.length === 1 ? "" : "s"} in it? This cannot be undone.`
      : `Delete "${path}"? This cannot be undone.`,
    "Delete",
  )
  if (!ok) {
    backToNote()
    return
  }

  try {
    await changing(async () => {
      await flushSave()
      await deleteFolder(path)
    })
  } catch (err) {
    status(String(err), "error")
    return
  }

  // Whatever was in it is gone, so nothing may still be holding it open.
  const showingWentAway = held.includes(currentNote)
  for (const note of held) {
    states.delete(note)
    stamps.delete(note)
    unsaved.delete(note)
  }
  const index = tabs.findIndex((tab) => held.includes(tab))
  tabs = tabs.filter((tab) => !held.includes(tab))
  if (loadedNote !== null && held.includes(loadedNote)) {
    loadedNote = null
    holdText()
  }

  const failed = await indexWithout(held)
  if (failed === null) return
  if (showingWentAway) {
    await openAfterDelete(tabs[Math.max(0, index - 1)] ?? defaultNote(), failed)
  } else {
    drawTabs(currentNote)
  }
  if (!failed) status(`deleted ${path}`)
  else if (!showingWentAway) status(failed, "error")
}

/**
 * Read the vault again after `gone` were deleted. Returns what to say when it
 * cannot be read: the next note is opened all the same, or nothing could be
 * typed in, and that must not be one of those. Returns null when another vault
 * was opened meanwhile, which has its own note to show.
 */
async function indexWithout(gone: string[]): Promise<string | null> {
  const root = vaultRoot
  let failed = ""
  try {
    await refreshIndex()
  } catch (err) {
    failed = `could not read ${root}: ${err}`
  }
  if (vaultRoot !== root) return null
  if (failed) knownNotes = knownNotes.filter((note) => !gone.includes(note))
  return failed
}

/** Open the note after one deleted, and say what `failed` once its name would cover it. */
async function openAfterDelete(next: string, failed: string) {
  const root = vaultRoot
  const arrived = shown(next)
  openNote(next)
  if (!failed) return
  await arrived
  // If it could not be read either, the status line says that.
  if (loadedNote === next && vaultRoot === root) status(failed, "error")
}

/** `name`, `name 2`, `name 3` -- the first that is not taken. */
function freeName(path: string): string {
  const folder = path.includes("/") ? path.slice(0, path.lastIndexOf("/") + 1) : ""
  const base = titleOf(path)
  for (let n = 2; ; n++) {
    const candidate = `${folder}${base} ${n}.md`
    if (!knownNotes.includes(candidate)) return candidate
  }
}

async function duplicateNote(path: string) {
  const root = vaultRoot
  try {
    const copy = await changing(async () => {
      // Its text can be waiting to be written also when another note shows.
      if (pending.has(path) || saving === path) await flushSave()
      const { text } = await loadNote(path)
      const free = freeName(path)
      await saveNote(free, text ?? "")
      return free
    })
    await refreshIndex()
    if (vaultRoot === root) openNote(copy)
  } catch (err) {
    if (vaultRoot === root) status(String(err), "error")
  }
}

/**
 * Renaming happens in the title field, which is the only place a note's
 * name is edited. A note that is not open has to be opened to reach it.
 */
async function renameFromMenu(path: string) {
  // The one opened last may still be on its way, with the title of the note
  // before it above the text.
  if (path !== currentNote || path !== loadedNote) {
    // Not a fixed wait: a note can take far longer than that to read on a
    // phone, and showing it gives the editor the cursor, after the title had it.
    const arrived = shown(path)
    const before = wentBeside
    openNote(path)
    await arrived
    // Another note opened meanwhile, or this one failed to load: the title
    // on screen is not this note's.
    if (loadedNote !== path) return
    // Something else was gone to while waiting, perhaps the title while it
    // was still that of the note before: what is typed there is not this name.
    if (keyboardTaken(before)) return
  }
  focusTitle()
}

async function removeNotes(paths: string[]) {
  const asked =
    paths.length === 1
      ? `Delete "${titleOf(paths[0])}"? This cannot be undone.`
      : `Delete ${paths.length} notes? This cannot be undone.`
  const ok = await confirmAction(asked, "Delete")
  if (!ok) {
    backToNote()
    return
  }

  // One at a time, and what went before a failure is still gone: the tabs
  // and the tree have to hear about those.
  const gone: string[] = []
  let failed = ""
  try {
    await changing(async () => {
      await flushSave()
      for (const path of paths) {
        await deleteNote(path)
        unsaved.delete(path)
        gone.push(path)
      }
    })
  } catch (err) {
    failed = String(err)
  }
  if (!gone.length) {
    status(failed, "error")
    return
  }

  for (const path of gone) states.delete(path)
  const wasShowing = gone.includes(currentNote)
  const index = tabs.indexOf(currentNote)
  const left = tabs.filter((tab) => !gone.includes(tab))
  // The tab before the one showing, as closing it would, or else the first.
  const before = tabs.slice(0, Math.max(0, index)).filter((tab) => !gone.includes(tab))
  tabs = left
  if (loadedNote !== null && gone.includes(loadedNote)) {
    loadedNote = null
    holdText()
  }

  const unlisted = await indexWithout(gone)
  if (unlisted === null) return
  failed ||= unlisted
  if (wasShowing) {
    await openAfterDelete(before.at(-1) ?? left[0] ?? defaultNote(), failed)
  } else {
    drawTabs(currentNote)
  }
  if (failed) {
    if (!wasShowing) status(failed, "error")
  } else status(gone.length === 1 ? `deleted ${gone[0]}` : `deleted ${gone.length} notes`)
}

/**
 * Move the note showing one place along the strip.
 *
 * Clamped rather than wrapped, unlike stepping between tabs: a tab pushed
 * off one end and back on the other is a tab lost track of, and the end of
 * the strip is where a hand doing this is aiming anyway.
 */
function moveTab(step: number) {
  const from = tabs.indexOf(currentNote)
  if (from < 0 || tabs.length < 2) return
  const to = Math.min(Math.max(from + step, 0), tabs.length - 1)
  if (to === from) return
  const next = [...tabs]
  const [moved] = next.splice(from, 1)
  if (moved !== undefined) next.splice(to, 0, moved)
  tabs = next
  drawTabs(currentNote)
}

/** Show the tabs, with a closed one no longer pinned. */
function drawTabs(current: string) {
  pinned = pinned.filter((tab) => tabs.includes(tab))
  showTabs(tabs, current, pinned)
}

/**
 * Past `TAB_LIMIT`, close the tabs looked at longest ago, never the one
 * showing or a pinned one. One never looked at in this vault's history
 * counts as longest ago, and of those the leftmost goes first.
 */
function closeOldTabs(showing: string) {
  const looked = recentNotes()
  const age = (tab: string) => {
    const at = looked.indexOf(tab)
    return at < 0 ? Number.POSITIVE_INFINITY : at
  }
  while (tabs.length > TAB_LIMIT) {
    const closable = tabs.filter((tab) => tab !== showing && !pinned.includes(tab))
    const oldest = closable.reduce<string | null>(
      (found, tab) => (found === null || age(tab) > age(found) ? tab : found),
      null,
    )
    if (oldest === null) return
    // Not the one showing, so nothing typed is held only here: what is not on
    // disk yet is in `pending`, being written, or in `unsaved`.
    tabs = tabs.filter((tab) => tab !== oldest)
    states.delete(oldest)
  }
}

function tabMenu(path: string, x: number, y: number) {
  const isPinned = pinned.includes(path)
  openMenu(x, y, [
    {
      label: isPinned ? "Unpin tab" : "Pin tab",
      run: () => {
        pinned = isPinned ? pinned.filter((tab) => tab !== path) : [...pinned, path]
        drawTabs(currentNote)
      },
    },
  ])
}

/** Move `step` tabs along, wrapping. */
function cycleTab(step: number) {
  if (tabs.length < 2) return
  const showing = tabs.indexOf(currentNote)
  const next = tabs[(showing + step + tabs.length) % tabs.length]
  if (next) openNote(next)
}

async function closeTab(path: string) {
  const index = tabs.indexOf(path)
  if (index < 0) return

  if (path === currentNote) await flushSave()
  states.delete(path)
  tabs = tabs.filter((tab) => tab !== path)

  if (path !== currentNote) {
    drawTabs(currentNote)
    return
  }

  // Its state is gone, so nothing to save from it. Not so when it was still
  // being read: the editor then holds the note before, which stays open.
  if (loadedNote === path) loadedNote = null
  // Land on the neighbour to the left, the way closing a tab usually does.
  const next = tabs[Math.max(0, index - 1)] ?? defaultNote()
  openNote(next)
}

/**
 * Ask for another vault, and open what comes back.
 *
 * Two pickers, because a phone has no system one to ask. Either way the
 * vault is named in the status line afterwards, since a tree headed `notes`
 * cannot say which `notes` it is.
 *
 * Everything is written before the shell is told: from then on a save goes
 * to the new vault, under the old note's name.
 */
async function switchVault() {
  let release = () => {}
  try {
    const chosen = android ? await pickVault() : await chooseVault()
    if (chosen && (await savedForSwitching())) {
      release = hold("page")
      status(`opening ${chosen}…`, "pending")
      const opened = await openVaultAt(chosen)
      await openVault(opened, `vault is now ${opened}`)
      return
    }
  } catch (err) {
    status(String(err), "error")
  }
  release()
  // Still in the old vault: nothing else is going to take the focus back,
  // since what usually does is a note being opened.
  refocusNote(view)
}

/**
 * What takes no typing, clicks or shortcuts while the vault changes.
 *
 * The `page` is all of it, from when the shell is told of another vault until
 * it has changed, and while Android's shell moves the notes: what is done to
 * the old vault's notes would be done to the new one's. The `note` is the
 * editor and what is above it, until the new vault has a note to show. The
 * tree stays in reach then, since reading a vault too big to want open takes
 * long, and its button is the way out.
 *
 * The `text` is the editor and the title alone, until nib has a note to show,
 * its first or the one after a note closed or deleted: what is typed there has
 * no note to be saved in. Tabs and shortcuts work, since no other vault's note
 * is there for them to act on.
 *
 * Nothing that may ask a question is to be waited for while the page is held,
 * as it could not be answered.
 */
type Held = "page" | "note" | "text"
let held: Held | null = null
let holds: { what: Held }[] = []
/** Whether the note in the editor is still that of the vault before. */
const oldNoteShows = () => held === "note"

/**
 * Hold the page, the note or its text until what this returns is called.
 *
 * Letting go of the page goes back to what was held before it: the note, when
 * a folder is refused while another vault is still being read. A hold of the
 * note ends all earlier ones, as it is for a vault opened in their place.
 */
function hold(what: Held): () => void {
  const mine = { what }
  const set = (to: typeof holds) => {
    holds = to
    held = holds.at(-1)?.what ?? null
    document.body.inert = held === "page"
    for (const part of document.querySelectorAll<HTMLElement>("#tabs, #note-path")) part.inert = held === "note"
    document.querySelector<HTMLElement>("#app")!.inert = held === "note" || held === "text"
    // At once: the browser takes the focus out of what turned inert only
    // after a style update and a task of its own, which can come after the
    // next note's error is shown, and WebKit is not bound to do it the same.
    const focused = document.activeElement
    if (focused instanceof HTMLElement && focused.closest("[inert]")) focused.blur()
  }
  set(what === "note" ? [mine] : [...holds, mine])
  return () => set(holds.filter((other) => other !== mine))
}

/** Hold the text until a note is shown, unless one is waited for already. */
function holdText() {
  noteArriving ??= hold("text")
}

// Ahead of every other listener, so registered as the module loads.
window.addEventListener(
  "keydown",
  (event) => {
    // Reloading harms nothing: all that was typed is saved before a hold.
    if (!held || held === "text" || reloads(event)) return
    // The tree's filter, and what its buttons open.
    if (held === "note" && (askingSomething() || typingBesideNote())) return
    event.preventDefault()
    event.stopImmediatePropagation()
  },
  true,
)

/** Whether a key is one that reloads the page, hard or not. */
const reloads = (event: KeyboardEvent) =>
  event.key === "F5" || ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "r")

/**
 * Write everything, a name being typed in the title too: it renames the note
 * once it is left, which has to be in this vault. The title can be gone to
 * again while a slow save is waited for.
 */
async function leaveTitleAndSave(before: string) {
  do {
    leaveTitle()
    await saveEverything(before)
  } while (titleIsFocused())
}

/**
 * Write what is typed before another vault opens, and say whether it may.
 *
 * Unlike a window that is to close, a vault that cannot be written to has no
 * second way out, so whether to leave the text behind is asked.
 */
async function savedForSwitching(): Promise<boolean> {
  // Nothing typed from here on would have a vault to go to.
  view.contentDOM.blur()
  await leaveTitleAndSave("opening the other vault")
  // Again, as a clash answered meanwhile gives the note the focus back.
  view.contentDOM.blur()
  if (!unsaved.size) return true
  const notes = [...unsaved.keys()].map((note) => `"${note}"`).join(", ")
  const errors = [...new Set([...unsaved.values()].map(({ error }) => error))].join("; ")
  const leave = await confirmAction(
    `${notes} could not be saved: ${errors}. Opening another vault loses what you typed there.`,
    "Open anyway",
    { enterOnFocused: true },
  )
  if (!leave) {
    status(`still in this vault, with ${notes} not saved`, "error")
    return false
  }
  // The title can be gone to with Tab while that is asked.
  do {
    leaveTitle()
    await Promise.allSettled(changes)
  } while (titleIsFocused() || changes.size)
  return true
}

/**
 * Point the app at another vault and start again in it.
 *
 * Everything keyed by the vault starts again: what is stored under its name,
 * the tree, the links, the tabs, and back and forward, which belong to the
 * vault they were opened in rather than to the window. The note that was open
 * belongs to the old vault too, so the new one opens at whatever it has: the
 * same path if it happens to exist, else its first note, else nothing yet
 * written.
 *
 * A question, menu or palette still open is closed with nothing done: it is
 * about the old vault's notes, and its answer would be carried out in the new.
 * So is a name being typed in the title, where the vault changed by itself.
 *
 * `said` goes in the status line once that note is shown, since showing it
 * writes the note's name there. An error from reading it, or the vault, stays
 * instead, and so does the hold: the text in the editor is still the old
 * vault's, and what is typed there would be saved nowhere. Any note shown
 * later lets go of it, as does another vault opened.
 */
async function openVault(root: string, said: string) {
  await flushSave()
  abandonTitle()
  noteArriving = hold("note")
  leaveVault()
  // A note of the old vault still being read is not to be shown in this one.
  opens++
  vaultRoot = root
  adopting = null
  clearPanels()
  setStorageNamespace(root)
  reloadSidebarState()
  knownLinks = {}
  knownTags = {}
  loadedNote = null
  states.clear()
  unsaved.clear()
  tabs = []
  pinned = []
  knownNotes = []
  knownFolders = []
  drawSidebar()

  try {
    await refreshIndex()
  } catch (err) {
    if (vaultRoot === root) status(`could not read ${root}: ${err}`, "error")
    return
  }
  // Yet another vault was opened, rather than wait for this one.
  if (vaultRoot !== root) return
  const next = knownNotes.includes(currentNote) ? currentNote : startupNote()
  await restartHistory(next)
  const arrived = shown(next)
  openNote(next)
  await arrived
  if (loadedNote === next) status(said)
}

// The latest read of the index, settled once it is in `knownNotes`.
let indexing: Promise<void> = Promise.resolve()

function refreshIndex(): Promise<void> {
  const read = readIndex()
  indexing = read.catch(() => {})
  return read
}

async function readIndex() {
  // The notes and the folders come from one walk of the vault: on a phone's
  // storage a walk takes seconds, and this runs after every save.
  const tabsBefore = new Set(tabs)
  const root = vaultRoot
  const index = await listIndex()
  // A big vault can be left before it has been read.
  if (root !== vaultRoot) return
  view.dispatch({ effects: setNoteIndex.of(index.notes) })
  knownNotes = view.state.field(noteIndexField)
  knownFolders = index.folders

  // Tabs are remembered across restarts, and a note can be deleted or moved
  // in between. Keep the ones that still exist, the one showing, and any
  // whose text is only in the editor because it has not been saved yet. A
  // note being moved is not gone, and a tab that came or was renamed during
  // the read may name a note the read was too early to find.
  const live = tabs.filter(
    (tab) =>
      knownNotes.includes(tab) ||
      tab === currentNote ||
      states.has(tab) ||
      moving.has(tab) ||
      !tabsBefore.has(tab),
  )
  if (live.length !== tabs.length) {
    tabs = live
    drawTabs(currentNote)
  }

  drawSidebar()
  // Links mean opening every note, so they are not waited on: the tree is
  // useful before the backlinks arrive. A note whose links are read on their
  // own meanwhile has newer ones than this read brings back, so those stay.
  const readSince = new Set<string>()
  fullLinkReads.add(readSince)
  void trackLinkRead(
    loadLinks(knownNotes)
      .then(({ links, tags }) => {
        if (root !== vaultRoot) return
        knownLinks = keepNewer(links, knownLinks, readSince)
        knownTags = keepNewer(tags, knownTags, readSince)
        drawSidebar()
      })
      .finally(() => fullLinkReads.delete(readSince)),
  )
}

/** The vault's own name: the last part of wherever it is. */
const vaultName = () => vaultRoot.split("/").filter(Boolean).pop() ?? vaultRoot

function drawSidebar() {
  // Drawing the tree again gives the filter back a keyboard it had, which is
  // not going to it.
  const went = wentBeside
  renderSidebar({
    notes: knownNotes,
    folders: knownFolders,
    current: currentNote,
    backlinks: backlinksFor(knownLinks, knownNotes, currentNote),
    onOpen: (path, newTab) => {
      openNote(path, newTab)
      backToNote()
    },
    onMenu: (path, x, y) => noteMenu(path, x, y),
    onFolderMenu: (path, x, y) => folderMenu(path, x, y),
    onMove: (notes, folder) => void changing(() => moveInto(notes, folder)),
    onMoveFolder: (folder, into) => void moveFolderInto(folder, into),
    // Where Mod-N puts one, and for the same reason.
    onNewNote: () => void newNoteIn(folderOf(currentNote)),
    onNewFolder: () => void newFolderIn(folderOf(currentNote)),
    onOpenVault: desktop ? () => void switchVault() : undefined,
  })
  wentBeside = went
}

// --- the vault changing underneath ----------------------------------------

/**
 * Set on a change that came from disk, so the editor does not save it
 * straight back and does not offer it to undo. Undoing a change made
 * somewhere else would put back text no file has, and the save after it
 * would then write that over the change.
 */
const fromDisk = Annotation.define<boolean>()

// One sweep at a time. Events arrive in bursts, and a burst is answered by
// one look at the vault rather than by one apiece; anything that lands while
// a sweep is running is gathered here and looked at after.
let sweeping = false
// The notes the next sweep reads again, or "all" for the whole vault.
let unswept: Set<string> | "all" | null = null

/**
 * Something in the vault moved: `notes` are the notes that changed, or null
 * when something else moved too.
 *
 * A note whose text changed -- every save of this window's own, most of
 * another program's -- is read again on its own, along with its links. Only
 * when something else moved, or a note this window has not heard of
 * appeared, are the index, the tree and every open note read again, which
 * is what makes a note or a folder added elsewhere appear.
 */
async function vaultChanged(notes: string[] | null) {
  unswept = notes && unswept !== "all" ? new Set([...(unswept ?? []), ...notes]) : "all"
  if (sweeping) return
  sweeping = true
  try {
    while (unswept) {
      const changed = unswept
      unswept = null
      if (changed === "all" || [...changed].some((note) => !knownNotes.includes(note))) {
        await rereadOpenNotes()
        await refreshIndex()
      } else {
        await rereadOpenNotes(changed)
        await refreshLinks([...changed])
      }
    }
  } finally {
    sweeping = false
  }
}

/** `base`, with what `newer` has for `notes`, which may be nothing. */
function keepNewer(base: Record<string, string[]>, newer: Record<string, string[]>, notes: Iterable<string>) {
  const next = { ...base }
  for (const note of notes) {
    if (newer[note]) next[note] = newer[note]
    else delete next[note]
  }
  return next
}

/** Read the links and tags of `notes` again, keeping everyone else's. */
function refreshLinks(notes: string[]) {
  const olderReads = [...fullLinkReads]
  return trackLinkRead(
    loadLinks(notes).then(({ links, tags }) => {
      for (const readSince of olderReads) for (const note of notes) readSince.add(note)
      knownLinks = keepNewer(knownLinks, links, notes)
      knownTags = keepNewer(knownTags, tags, notes)
      drawSidebar()
    }),
  )
}

/**
 * Bring the open notes back in line with what is on disk.
 *
 * The note showing is replaced where it stands, keeping the cursor; one held
 * in another tab is dropped instead, so that switching to it reads it again
 * -- reloading it now would cost its undo history for a note nobody is
 * looking at.
 *
 * A note with unsaved text is left alone whichever tab it is in: it is the
 * one case where the editor holds something disk does not, and that is what
 * the conflict question is for.
 *
 * `only`, when given, is the notes known to have changed; the others are
 * not read.
 */
async function rereadOpenNotes(only?: Set<string>) {
  for (const path of new Set([...tabs, currentNote])) {
    if (only && !only.has(path)) continue
    let showing = path === loadedNote
    if (pending.has(path) || saving === path) continue
    // Nothing is held for a tab that has not been opened yet; it will be
    // read when it is.
    if (!showing && !states.has(path)) continue

    const stampBefore = stamps.get(path) ?? null
    let fresh
    try {
      fresh = await loadNote(path)
    } catch {
      continue // unreadable for the moment: the next event asks again
    }
    // A save that started or landed during the read is this window's own
    // change, and the read may have caught the file from before it. The
    // save's own event brings the reader back to look again.
    if (pending.has(path) || saving === path) continue
    if ((stamps.get(path) ?? null) !== stampBefore) continue
    // Navigation can also have moved on while it was read.
    showing = path === loadedNote
    // The same stamp is the usual answer: most events are this window's own
    // writes coming back.
    if (fresh.stamp === (stamps.get(path) ?? null)) continue
    stamps.set(path, fresh.stamp)
    if (path === currentNote) showEdited()

    if (fresh.text === null) {
      // Deleted somewhere else. What the editor holds is the only copy left,
      // so it stays; the stamp now says the note is gone, which is what lets
      // the next save write it back rather than ask about a clash.
      if (!showing) states.delete(path)
      continue
    }

    if (showing) replaceShowing(fresh.text)
    else states.delete(path)
  }
}

/** Put `text` in the editor as the note showing, keeping where the cursor is. */
function replaceShowing(text: string) {
  if (text === view.state.doc.toString()) return
  const head = Math.min(view.state.selection.main.head, text.length)
  view.dispatch({
    changes: { from: 0, to: view.state.doc.length, insert: text },
    selection: { anchor: head },
    annotations: [fromDisk.of(true), Transaction.addToHistory.of(false)],
  })
  status(`${loadedNote} reloaded`)
}

// --- editor ---------------------------------------------------------------

/**
 * The start of a note, from what is held where there is something, so a
 * preview shows the note as it is being edited, and from disk otherwise.
 * Null for a note that cannot be read.
 */
async function startOf(path: string, chars: number): Promise<string | null> {
  const held = path === loadedNote ? view.state : states.get(path)
  if (held) return held.doc.sliceString(0, chars)
  const { text } = await loadNote(path)
  return text === null ? null : text.slice(0, chars)
}

/**
 * Put another note's state in the editor.
 *
 * On Android, CodeMirror (6.43) takes typing through Chrome's EditContext,
 * which keeps its own copy of the text, and `setState` leaves that copy as
 * it was. The keyboard then edits the note before: a tap after opening a
 * note from a shortcut put a word of the previous note into this one, and
 * saved it. Resetting the copy is CodeMirror's own step for a context that
 * has drifted, reached past its public API since it offers none.
 */
function showState(state: EditorState) {
  view.setState(state)
  ;(view as unknown as { observer?: { editContext?: { reset(state: EditorState): void } | null } }).observer
    ?.editContext?.reset(view.state)
}

/**
 * End what the keyboard is composing, keeping the text, before or after nib
 * changes the text itself.
 *
 * The keyboard's composition covers a range of the EditContext's copy, and
 * a change nib makes there does not move it: a link picked while `[[TOD`
 * was composing wrote `[[TODO`, and the space typed next replaced the old
 * three letters, leaving `[[ O`. Taking the context off the note and
 * putting it back ends the composition as leaving the note would, without
 * taking the cursor, and so the keyboard, away. Only where CodeMirror uses
 * an EditContext, which is on Android.
 */
function endComposition(view: EditorView) {
  const content = view.contentDOM as HTMLElement & { editContext?: unknown }
  if (!view.compositionStarted || !content.editContext) return
  const context = content.editContext
  content.editContext = null
  content.editContext = context
}

function buildState(doc: string) {
  return EditorState.create({
    doc,
    extensions: [
      history(),
      autocompletion(),
      EditorView.lineWrapping,
      // GFM, so strikethrough and task lists, and without HTML. This also
      // installs markdownKeymap, whose Enter continues a list, though nib's
      // own Enter below sits in front.
      noteMarkdown({ codeLanguages: languages, extensions: [wikiLink, tagSyntax] }),
      markdownLanguage.data.of({ autocomplete: completeWikiLink }),
      markdownLanguage.data.of({ autocomplete: completeTag }),
      vaultTags.of(() => ({ tags: knownTags, note: currentNote })),
      syntaxHighlighting(codeHighlighting),
      noteIndex,
      livePreview,
      shownCursor,
      steadyClick,
      findInNote,
      followLink,
      linkPreview,
      // One more character than shown, so the preview knows it was cut.
      noteStartSource.of((path) => startOf(path, LINK_PREVIEW_CHARS + 1)),
      openNoteHandler.of(openNote),
      openUrlHandler.of(openUrl),
      openTagHandler.of(showTag),
      // Asked when an image is drawn, which is only ever in the note showing.
      imageSource.of((url) => {
        const path = imagePath(currentNote, url)
        return path === null ? url : imageUrl(path)
      }),
      EditorView.updateListener.of((update) => {
        // A change that came from disk is already what the file says, so
        // writing it back would be a save with nothing in it -- and one more
        // event for the watcher to answer.
        const typed = !update.transactions.some((tr) => tr.annotation(fromDisk))
        // No note is loaded when the one showing was closed or deleted, and
        // the next is still being read: its text is nobody's then, least of
        // all the next note's.
        if (update.docChanged && typed && loadedNote !== null) scheduleSave(loadedNote, update.state.doc.toString())
        if (update.selectionSet && loadedNote !== null) savePosition(loadedNote, update.view)
        // The typing keys are on the keyboard while the note has the
        // cursor. On a desktop there is no such bar and this does nothing.
        if (update.focusChanged) showKeyBar(update.view.hasFocus)
        // A picked link or tag changes the word the keyboard is composing.
        if (update.transactions.some((tr) => tr.isUserEvent("input.complete"))) endComposition(update.view)
        // Every transaction, since opening a note replaces the history and
        // is followed by one. Two numbers read, and the buttons are touched
        // only when one of them crosses zero.
        if (update.transactions.length > 0) {
          showHistory(undoDepth(update.state) > 0, redoDepth(update.state) > 0)
        }
      }),
      // A line scrolled into view should not end up behind the keyboard,
      // which the page is drawn under rather than shrunk by.
      EditorView.coveredMargins.of(keyBarMargin),
      // Nor behind the bars at the top, which are fixed over the page.
      EditorView.coveredMargins.of(pathMargin),
      tooltips({ tooltipSpace: keyBarSpace }),
      // noteMarkdown() installs markdownKeymap at high precedence, so leaving
      // a list, continuing one without blank lines, and deleting a mark in a
      // note not parsed yet have to sit above that.
      Prec.highest(keymap.of([emptyItemOutdent, continueListItem, deleteListMark])),
      keymap.of([
        // Tab nests list items, shifts a selection, and otherwise types an
        // indent at the cursor. It takes every Tab, so focus stays in the
        // note instead of moving to whatever the browser thinks is next.
        indentListItem,
      ]),
      // Less `Mod-[` and `Mod-]`, which the default keymap spends on
      // indenting. In nib they go back and forward through the notes, from
      // the window, which hears them after the editor: kept here, they
      // dedented a nested list item and then went back as well. Tab and
      // Shift-Tab indent. Less `Mod-i` too, which selected the paragraph
      // around the cursor before the window put the italics on.
      keymap.of([
        ...defaultKeymap.filter((b) => b.key !== "Mod-[" && b.key !== "Mod-]" && b.key !== "Mod-i"),
        ...historyKeymap,
      ]),
    ],
  })
}

async function main() {
  // First, so the window is at its size before there is anything to show.
  // A level the webview refuses is said in the status line, not dropped.
  if (zoomable) zoomOnKeys((level) => zoomWindow(level).catch((err) => status(String(err), "error")))
  // Before anything reads stored state: it is keyed by which vault is open.
  vaultRoot = await currentVault()
  setStorageNamespace(vaultRoot)
  reloadSidebarState()

  // Before the view exists: the editor's width depends on it.
  applySidebarLayout()
  const page = document.querySelector<HTMLElement>("#app")!
  view = new EditorView({ state: buildState(""), parent: page, dispatchTransactions: updateKeepingEnter })
  // Empty, and nobody's text, until a note is shown, which may be never.
  holdText()
  clickPlacesCursor(view, page)
  pasteOnlyWhereClicked()
  // After it: the press that ends a scroll refuses its paste once that has reset.
  autoscrollFromMargins(page)
  keepScrollInSync()
  oneCutPerPress()
  // As soon as there is a page to close things in: back with the changelog
  // up, or a question, should not reach the history behind it. The tree's
  // drawer is over the note too, under whatever Escape closes.
  takeBack(closeDrawer)
  // Touching the note is the end of whatever the tree was opened for, and
  // on a phone the tree is over the note being touched.
  view.contentDOM.addEventListener("focus", () => closeDrawer())
  // Before a note is opened, so that a freeze while one is opening is caught
  // too. The status line is where it is said: the phone's app has no devtools,
  // and on a desktop nobody has them open when a freeze comes.
  watchForStalls({
    doing: () =>
      `${currentNote}, ${view.state.doc.length} chars` + (pending.size ? ", unsaved" : ""),
    onStall: (stall) => status(describeStall(stall), "error"),
  })
  // A handle on the editor, for the browser checks, and for the devtools of
  // the installed desktop app, so that a bug can be looked into where it shows
  // up. Not in the phone's app, which is built without devtools.
  if (import.meta.env.DEV || !android) Object.assign(window, { __view: view })
  // On the document, not in the editor's keymap. A binding there only fires
  // while the editor has focus, so clicking the tree and pressing the tree's
  // own shortcut gave you the browser's bookmark bar instead.
  // Going back and forward through the notes that have been opened. The
  // history is the one the address bar already keeps -- every open pushes a
  // hash -- so this is a way to reach it rather than a record of its own.
  // Going back and forward, and carrying a tab along the strip when shifted.
  //
  // In the capture phase, ahead of the editor rather than behind it: the
  // editor binds `Alt-Arrow` to moving by syntax node and the shifted pair
  // to selecting by it, and a binding on the way back up runs after that has
  // already happened -- the tab moved, and the selection went with it.
  // Claimed outright, so the editor never sees these at all.
  //
  // Not on macOS, where Option-Arrow is moving by word, as Ctrl-Arrow is
  // here, and the editor's keymap binds it to that. There the history is
  // `Cmd-[` and `Cmd-]` below, as in Safari, and the tab moves on
  // `Mod-Shift-PageUp` and `Mod-Shift-PageDown`.
  window.addEventListener(
    "keydown",
    (event) => {
      if (mac || !event.altKey || event.ctrlKey || event.metaKey) return
      if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
      event.preventDefault()
      event.stopPropagation()
      // Not `Mod-Shift-Arrow`, which is the editor's own select-by-word and
      // worth more than this is.
      if (event.shiftKey) moveTab(event.key === "ArrowLeft" ? -1 : 1)
      else if (event.key === "ArrowLeft") window.history.back()
      else window.history.forward()
    },
    true,
  )

  window.addEventListener("keydown", (event) => {
    if (!(event.metaKey || event.ctrlKey) || event.altKey) return
    // Before anything else looks at Tab: the editor binds it too, for
    // indenting. And before `modHeld`: the tabs are on Ctrl on macOS too.
    //
    // PageUp and PageDown do the same thing, because Ctrl-Shift-Tab is not
    // reliably ours -- a browser keeps it for its own tabs, and a webview
    // may take it before the page sees it. `code` as well as `key`, since
    // the two disagree on some layouts.
    if (event.key === "Tab" || event.code === "Tab") {
      event.preventDefault()
      cycleTab(event.shiftKey ? -1 : 1)
      return
    }
    // Shifted, they carry the tab showing along the strip instead, as they
    // do in Firefox, on every system. On macOS it is the only key for it.
    if (event.key === "PageDown" || event.key === "PageUp") {
      event.preventDefault()
      const step = event.key === "PageDown" ? 1 : -1
      if (event.shiftKey) moveTab(step)
      else cycleTab(step)
      return
    }
    if (!modHeld(event)) return
    if (event.key === "[" || event.key === "]") {
      event.preventDefault()
      if (event.key === "[") window.history.back()
      else window.history.forward()
      return
    }
    const key = event.key.toLowerCase()
    if (key === "w" && !event.shiftKey) {
      event.preventDefault()
      void closeTab(currentNote)
      return
    }
    if (key === "b") {
      // Bold and the file tree, on the same letter and told apart by shift.
      //
      // Both live here rather than in the editor's keymap because that
      // keymap cannot tell them apart: a shifted letter is matched to its
      // unshifted binding -- shift is what makes the letter -- so a `Mod-b`
      // binding fires for `Mod-Shift-B` too, and the tree's shortcut bolded
      // the note behind it. The event knows, and here we have the event.
      event.preventDefault()
      if (event.shiftKey) toggleSidebar()
      // Only what the editor is for: the title field and the palette have
      // their own idea of what typing means.
      else if (view.hasFocus) toggleBold(view)
    } else if (key === "i" && !event.shiftKey) {
      if (!view.hasFocus) return
      event.preventDefault()
      toggleItalic(view)
    } else if (key === "o" && !event.shiftKey) {
      event.preventDefault()
      void showSwitcher()
    } else if (key === "d") {
      // Today's note. Taken from the browser's bookmark dialog the way
      // `Mod-O` is taken from its file picker: inside an editor, the letter
      // belongs to the day being written rather than to the page it is in.
      // Shifted, in a new tab, as a modifier on a link does, so the note
      // being written stays open beside it.
      event.preventDefault()
      void openDailyNote(event.shiftKey)
    } else if (key === "n" && !event.shiftKey) {
      event.preventDefault()
      // Beside the note showing rather than at the root: a new note usually
      // belongs with the one it is being written next to, and the question
      // names the folder, so where it is going is never a guess.
      void newNoteIn(folderOf(currentNote))
    } else if (key === "f") {
      event.preventDefault()
      // Shifted is the vault, unshifted the note in front of you. The
      // browser's own find is the one being taken over by the second, and
      // it is no loss: the editor draws the lines around the viewport and
      // nothing else, so a match further down the note is not in the page
      // for the browser to find.
      if (event.shiftKey) openSearch({ onOpen: openAt, onClose: backToNote })
      else openFind(view)
    } else if (key === "h" && !event.shiftKey) {
      event.preventDefault()
      openFind(view, true)
    }
  })

  mountTitle({ onRename: (path, title) => void renameTitled(path, title) })
  mountPath({
    onFolder: (folder) => {
      revealFolder(folder)
      // The tree is being pointed at, not moved into: typing carries on
      // where it left off. Except on a phone, where the tree is over the
      // note and focusing it would raise the keyboard over that.
      if (!narrowScreen()) refocusNote(view)
    },
    onDaily: () => void openDailyNote(),
    onPalette: () => void showSwitcher(),
    onSearch: () => openSearch({ onOpen: openAt, onClose: backToNote }),
    onFind: () => openFind(view),
  })
  // Only shown while the note has the cursor, which the buttons leave there.
  mountKeyBar({
    onPress: () => endComposition(view),
    onFormat: (mark: MarkName) => void toggleMark(MARKS[mark])(view),
    onLink: () => void startWikiLink(view),
    // What Tab and Shift-Tab do, list items and all.
    onIndent: () => void indentListItem.run(view),
    onOutdent: () => void indentListItem.shift(view),
    onHeading: () => void cycleHeading(view),
    onList: () => void toggleList(view),
    onTask: () => void toggleTask(view),
    onWebLink: () => void startLink(view),
    onDate: () => void insertText(dateAndTime())(view),
    onUndo: () => void undo(view),
    onRedo: () => void redo(view),
  })
  mountOverview({
    onSelect: (path) => openNote(path),
    onMenu: tabMenu,
    onClose: closeTab,
    preview: async (path) => (await startOf(path, PREVIEW_CHARS)) ?? "",
    // The history outlives deletes and renames made elsewhere, as
    // `startupNote` says; only a note the vault still has gets a tile.
    recent: () => recentNotes().filter((note) => knownNotes.includes(note)),
    onDismiss: backToNote,
  })
  mountTabs({
    onSelect: (path) => openNote(path),
    onClose: (path) => void closeTab(path),
    onMenu: tabMenu,
    onReorder: (order) => {
      tabs = order
      drawTabs(currentNote)
    },
  })
  // Reopen what was open, with the address deciding which is showing. The
  // stored order is kept: tabs do not rearrange themselves on a restart.
  // An address naming no note leaves which one shows until the vault is
  // read, and gives no tab of its own.
  const stored = openTabs()
  tabs = !currentNote || stored.includes(currentNote) ? stored : [...stored, currentNote]
  pinned = pinnedTabs()
  // Going back is navigation like any other: it belongs in the tab that is
  // showing, or in the one already holding that note. Without this it
  // arrived at `showNote` with no tab decided and opened a new one.
  // The mouse's side buttons. A browser acts on these itself, on the
  // release, so the release is claimed or the history moves two steps at
  // once; a webview does not, which is the case this exists for. One press
  // is a `mousedown`, a `mouseup` and an `auxclick`, and only the `mouseup`
  // moves: acting on the other two as well went three notes back.
  const SIDE_BACK = 3
  const SIDE_FORWARD = 4
  const sideButton = (event: MouseEvent) => {
    if (event.button !== SIDE_BACK && event.button !== SIDE_FORWARD) return
    event.preventDefault()
    if (event.type !== "mouseup") return
    if (event.button === SIDE_BACK) window.history.back()
    else window.history.forward()
  }
  window.addEventListener("mousedown", sideButton)
  window.addEventListener("mouseup", sideButton)
  window.addEventListener("auxclick", sideButton)

  startHistory()
  window.addEventListener("hashchange", () => {
    // The vault just opened shows its first note itself. Showing it again
    // would put its name over what the status line says of the vault.
    if (rewoundHere()) return
    // Another vault's note, which back and forward are already leaving.
    if (!inThisVault()) return
    // Empty means going back to an entry from before the app named the one
    // it started on, which is the same question as starting up again.
    const path = noteFromHash() || startupNote()
    placeTab(path, false)
    void showNote(path)
  })
  // Leaving the page is the case this exists for, and it is the one moment
  // there is no chance to save asynchronously.
  window.addEventListener("beforeunload", () => {
    if (loadedNote !== null) savePosition(loadedNote, view)
    // A reload that did not come from the keys below, such as the browser's
    // own button. The page is gone before an answer could arrive, so this
    // is handed over and not waited for, and a conflict goes unasked.
    for (const [note, text] of pending) {
      void saveNote(note, text, stamps.get(note) ?? null, { leaving: true }).catch(() => {})
    }
    pending.clear()
  })
  // The app's window closing is not left to `beforeunload`: the shell ends
  // with its window, and takes a save handed over then with it.
  void beforeClosing(savedForClosing)
  // Reloading by the keys waits for the note to be written first: up to
  // half a second of typing is still waiting on the save debounce, and a
  // reload that went ahead would drop it. In the capture phase and claimed
  // outright, so neither the editor nor the browser acts on the key first.
  window.addEventListener(
    "keydown",
    (event) => {
      if (!reloads(event)) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      // A hard reload, with Shift, saves first too. This relies on write
      // catching its own errors: were writing to reject, no reload would come.
      void flushSave()
        .then(() => writing)
        .then(() => location.reload())
    },
    true,
  )

  let scrollTimer: ReturnType<typeof setTimeout> | undefined
  const remember = () => {
    clearTimeout(scrollTimer)
    scrollTimer = setTimeout(() => {
      if (loadedNote !== null) savePosition(loadedNote, view)
    }, 250)
  }
  view.scrollDOM.addEventListener("scroll", remember, { passive: true })
  window.addEventListener("scroll", remember, { passive: true })

  // The vault is a directory, and directories are written to by other
  // programs. Watching it is what makes a note edited elsewhere, a file
  // dropped in or a folder made outside the app show up here without a
  // reload. It stays listening for the life of the window: the desktop app
  // points its own watcher at whichever vault is open.
  watchVault((notes) => void vaultChanged(notes))

  // A phone starts in the app's own storage and moves to the shared one the
  // moment it is allowed to, which is a permission given in Android's
  // settings rather than here. Coming back to the front is when that can
  // have changed, and is the only moment worth asking at.
  if (android) {
    const lookForTheVault = async () => {
      // Written first, as the shell moves the notes as they are on disk, and
      // one whose name is taken there gets another. While something cannot be
      // written the vault stays, since the text is nowhere but here; the next
      // time nib comes to the front tries again.
      const from = vaultRoot
      await saveEverything()
      if (unsaved.size) return
      if (!(await sharedVaultWaits())) return
      // Again, for what was typed while the shell was asked.
      const focused = document.activeElement
      await leaveTitleAndSave("moving the notes")
      if (unsaved.size) return
      // Asked already, by the other of the two events below.
      if (adopting || vaultRoot !== from) return
      // At once after the save, so that nothing is typed in between: a note
      // can get another name as it moves, with another note at the old one.
      const release = hold("page")
      status("moving the notes to shared storage…", "pending")
      adopting = adoptSharedVault()
        .then(async (root) => {
          // Nothing to move is no failure when another vault, picked just
          // before, was opened first.
          if (!root && (await sharedVaultWaits())) status("the notes could not be moved to shared storage", "error")
          return root
        })
        .catch((err) => {
          status(String(err), "error")
          return null
        })
      const root = await adopting
      // Both vaults are called `notes`, so the tree's heading cannot say
      // which one this is, and this is the one moment where which of them
      // is open is worth a line.
      if (root) return openVault(root, `vault moved to ${root}`)
      adopting = null
      release()
      if (focused === view.contentDOM) refocusNote(view)
      else if (focused instanceof HTMLElement) focused.focus()
    }
    // Both events, because what a webview counts as hidden while a settings
    // screen is over it is not something to lean on. Asking twice costs a
    // syscall, and the second answer is that nothing changed.
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible") void lookForTheVault()
    })
    window.addEventListener("focus", () => void lookForTheVault())
  }

  // Nothing below can say what is in the vault until it has been read, and
  // reading it is a walk of however big it is. Both of these are so that a
  // slow vault looks like one, rather than like a window that never
  // arrives: the tree's heading is where "change" lives, which is the way
  // out of a vault that turns out to be too big to want open.
  status("reading the vault…", "pending")
  drawSidebar()

  const root = vaultRoot
  const unreadable = (err: unknown) => {
    // Another vault may have been opened rather than wait for this one.
    if (vaultRoot === root) status(`could not read ${root}: ${err}`, "error")
    return false
  }
  const named = noteFromHash()
  if (named) {
    await showNote(named)
    void refreshIndex().catch(unreadable)
  } else if (await refreshIndex().then(() => vaultRoot === root, unreadable)) {
    // Nothing named: which note to open depends on what the vault holds, so
    // the index has to be read before there is an answer. Only this branch
    // waits for it -- a named note is on screen sooner without it.
    const opening = startupNote()
    // Name it in the address bar, so that coming back to this first history
    // entry later asks for a note rather than for nothing.
    renameEntry(opening)
    await showNote(opening)
  }

  // Once the note is there to read behind it, and before a shortcut that
  // started the app opens anything over it. Shown at most once per update.
  if (await showChangelog()) backToNote()

  // Last, so a shortcut that started the app acts on an editor that is there.
  followShortcuts({
    today: () => void openDailyNote(),
    new: () => void newNoteIn(folderOf(currentNote)),
    search: () => openSearch({ onOpen: openAt, onClose: backToNote }),
    note: (path) => void openPinned(path),
  })
}

void main()
