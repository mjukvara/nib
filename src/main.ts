import { autocompletion } from "@codemirror/autocomplete"
import { defaultKeymap, historyKeymap, redo, redoDepth, undo, undoDepth } from "@codemirror/commands"
import { markdownLanguage } from "@codemirror/lang-markdown"
import { syntaxHighlighting } from "@codemirror/language"
import { languages } from "@codemirror/language-data"
import { Annotation, EditorState, Prec, Transaction } from "@codemirror/state"
import { EditorView, keymap, tooltips } from "@codemirror/view"
import { autoscrollFromMargins } from "./autoscroll"
import { takeBack } from "./back"
import { oneCutPerPress } from "./cut"
import { updateKeepingEnter } from "./enter"
import { followLink, noteShowing, openNoteHandler, openTagHandler, openUrlHandler } from "./follow"
import { MARKS, insertText, startLink, startWikiLink, toggleBold, toggleItalic, toggleMark, type MarkName } from "./format"
import { codeHighlighting } from "./highlight"
import {
  entriesRenamed,
  entryDeleted,
  entryGone,
  entryNow,
  inThisVault,
  leaveVault,
  pushNote,
  renameEntry,
  restartHistory,
  rewoundHere,
  startHistory,
} from "./history"
import { imageSource } from "./image"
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
  linkTo,
  loadLinks,
  resolveTarget,
  noteIndex,
  setNoteIndex,
  vaultTags,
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
import { relink, relinkTakenOut, undoableHistory } from "./relink"
import { rewriteWikiLinks, type Rewrite } from "./rewrite"
import { Saves } from "./saves"
import { tagSyntax, taggedWith } from "./tags"
import { OpenNotes } from "./openNotes"
import { mountOverview, PREVIEW_CHARS } from "./overview"
import { mountTabs, openTabs, pinnedTabs, showTabs, tabDeleted, tabRenamed } from "./tabs"
import { imageMarkdown, imageName, onImagePaste, pickedName, pickImage, safeName, type PastedImage } from "./pasteImage"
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
import { Vault } from "./vault"
import { pickVault } from "./vaultPicker"
import {
  adoptSharedVault,
  android,
  beforeClosing,
  chooseImage,
  chooseVault,
  copyImage,
  Conflict,
  currentVault,
  desktop,
  addImage,
  freeImagePath,
  hasFileDialog,
  imageUrl,
  pickedImage,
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
} from "./backend"
import { zoomOnKeys } from "./zoom"
import { steadyClick } from "./click"
import { urlTo, vaultPath } from "./vaultPath"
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

const saves = new Saves({
  write: saveNote,
  debounce: SAVE_DEBOUNCE_MS,
  onSaved: (note) => {
    showEdited()
    status(`saved ${new Date().toLocaleTimeString()}`)
    // A save can be the moment a note starts existing, and links to it stay
    // marked unresolved until the index knows about it.
    if (!vault.has(note)) void refreshIndex()
  },
  onFailed: (error) => status(error, "error"),
  onConflict: resolveConflict,
})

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
 * Write everything that is not on disk yet, before something that would lose
 * it, and finish the changes under way. What could not be written is left in
 * `saves.unsaved`.
 *
 * What is typed while a slow save is under way goes too, and what an earlier
 * save failed to write is tried once more, in whichever note it was. `before`
 * is what the status line says it waits for, if anything.
 */
async function saveEverything(before?: string): Promise<string[]> {
  if (before && (saves.underWay || saves.unsaved.size || changes.size)) status(`saving before ${before}…`, "pending")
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
  saves.retry()
  do {
    await Promise.allSettled(changes)
    await saves.flush()
  } while (saves.underWay || changes.size)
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
  for (const [note, { error }] of saves.unsaved) {
    status(`not closed, as ${note} could not be saved: ${error}`, "error")
    return false
  }
  if (failed.length) {
    status(`not closed, as a change to the vault failed: ${[...new Set(failed)].join("; ")}`, "error")
    return false
  }
  return true
}

/** The note whose text here is given up, until what is on disk is read. */
let givingUp: string | null = null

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
      saves.wrote(note, await saveNote(note, text))
      showEdited()
      status(`kept your ${note}`)
      // The dialog took the focus; typing should carry on where it left off.
      refocusNote(view)
      return
    }

    // Typed after the choice, it would still go with what was given up.
    givingUp = note
    if (note === openNotes.loaded) holdText()
    let fresh
    try {
      fresh = await loadNote(note)
    } finally {
      givingUp = null
      if (note === openNotes.loaded) noteArrived()
    }
    // With what was typed while the write that clashed was under way: part of
    // what was just given up, and no longer stopped by the stamp.
    saves.givenUp(note, fresh.stamp)
    showEdited()
    if (note === openNotes.loaded) {
      showState(buildState(fresh.text ?? ""))
      view.dispatch({ effects: setNoteIndex.of(vault.notes) })
    } else {
      openNotes.drop(note)
    }
    status(`loaded ${note} from disk`)
    refocusNote(view)
  } catch (err) {
    saves.fail(note, text, saves.stamp(note), err)
    // What was typed is still there to go on with.
    refocusNote(view)
  }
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
  if (vault.has(DEFAULT_NOTE)) return DEFAULT_NOTE
  // The index arrives in whatever order the vault was read in, which is no
  // order at all; landing on the same note each time is worth a sort.
  return [...vault.notes].sort((a, b) => a.localeCompare(b))[0] ?? DEFAULT_NOTE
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
  return recentNotes().find((note) => vault.has(note)) ?? defaultNote()
}

/** A note's title is its file name without the folder or the extension. */
const titleOf = (path: string) => (path.split("/").pop() ?? path).replace(/\.md$/, "")
/** The folder holding a note, unslashed, and "" for one at the vault's root. */
const folderOf = (path: string) => (path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "")

/** The path that a title typed above the note at `path` gives it. */
const titled = (path: string, title: string) =>
  title.includes("/") ? `${title}.md` : `${path.slice(0, path.lastIndexOf("/") + 1)}${title}.md`

/**
 * Rename the note at `path` to `title`, as typed above it.
 *
 * Not always the note showing: another can have been opened before the title
 * was left. A bare title stays in the folder the note is already in; one
 * containing a slash is taken as a path, which is how a note is moved.
 */
async function renameTitled(path: string, title: string) {
  const before = wentBeside
  // Its own name again still undoes one that waits its turn.
  if (!lastInOrder && titled(path, title) === path) return

  if (!(await moveNote(path, title))) restoreTitle()
  // A rename looks through every note for links, and something else can be
  // gone to before it is done.
  if (!keyboardTaken(before)) refocusNote(view)
}

/**
 * Once notes have moved, look at the open ones again, as any change to them
 * reported during the move was passed over, and read the vault.
 */
async function readMoved(moves: [from: string, to: string][]) {
  await rereadOpenNotes(new Set(moves.map(([, to]) => to)))
  await refreshIndex()
}

/** The names that moves under way give to notes, or the folder, with a slash, that all of them will be in. */
const namesTaken: string[] = []
/** Lets go of the text of a note open by one of them. */
let releaseTaken: (() => void) | null = null

/**
 * Make a move that gives notes these names, and settle once it is made or
 * refused.
 *
 * A note can be open by one of them with no file: one not made yet, or that
 * another program removed. It gives way to the one moved there, and what is
 * typed in it meanwhile would go with it, so it takes no typing. What was typed
 * before is written first, and then the move is refused.
 */
async function takingNames(names: string[], move: () => Promise<void>) {
  namesTaken.push(...names)
  holdTaken()
  try {
    await move()
  } finally {
    for (const name of names) namesTaken.splice(namesTaken.indexOf(name), 1)
    holdTaken()
  }
}

/**
 * Make a move to `path` in turn with saves, and return the path it was made to.
 * `taking` says which name it gives, as `takingNames` has them, and `check`
 * throws if it cannot be made.
 *
 * A folder in `path` can be renamed before the move has its turn, and moving
 * there would bring the old folder back. The move then takes another turn, with
 * the new name held and what was typed under it written first.
 *
 * That can come to `from` itself: its own folder was renamed, and the one in
 * `path` then took that name. What was to be moved is not there any more.
 */
async function movingTo(
  from: string,
  path: string,
  taking: (to: string) => string,
  move: (to: string) => Promise<void>,
  check?: (to: string) => Promise<void>,
): Promise<string> {
  const now = followFolders(path)
  for (;;) {
    const to = path
    if (check) await check(to)
    await takingNames([taking(to)], () =>
      saves.change(async () => {
        path = await now()
        if (path === from) throw `${from} is not there any more`
        if (path === to) await move(to)
      }),
    )
    if (path === to) return to
  }
}

/**
 * Hold the note showing if its name is being given to another, and let go of it
 * if not. A hold of its own, as a note that shows lets go of `holdText`.
 */
function holdTaken() {
  const { loaded } = openNotes
  const isTaken = (name: string) => (name.endsWith("/") ? loaded!.startsWith(name) : name === loaded)
  const taken = loaded !== null && namesTaken.some(isTaken)
  if (taken) releaseTaken ??= hold("text")
  else if (releaseTaken) {
    releaseTaken()
    releaseTaken = null
    // The hold took the focus, or the note could not be given it.
    if (document.activeElement === document.body) backToNote()
  }
}

/**
 * Give a note the title typed above it, which can also move it to another folder.
 *
 * Everything that knew it under the old name follows: the links pointing at
 * it, its tab, its remembered position, its place in the history. Returns
 * whether it moved.
 *
 * If other moves are to be made first, the note is followed through them, one
 * by an earlier title included: the last title typed is the one it keeps. A
 * folder in the title is followed too.
 */
async function moveNote(from: string, title: string): Promise<boolean> {
  let rest: RestOfMove | null
  if (!lastInOrder) rest = await inOrder(() => moveNoteNow(from, titled(from, title)))
  else {
    const now = vault.follow(from)
    const typedNow = title.includes("/") ? followFolders(titled(from, title)) : null
    try {
      rest = await changing(() =>
        inOrder(async () => {
          const to = typedNow ? await typedNow() : titled(now(), title)
          return to === now() ? null : moveNoteNow(now(), to)
        }),
      )
    } catch (err) {
      status(String(err), "error")
      return false
    }
  }
  await rest?.()
  return rest !== null
}

/**
 * What is left of a move once its links are updated: to say so, and read the
 * vault again. The next move does not wait for it, as a slow disk can take long.
 */
type RestOfMove = () => Promise<void>

/** `moveNote` itself, once it is its turn. Returns null if the note was not moved. */
async function moveNoteNow(from: string, to: string): Promise<RestOfMove | null> {
  let updated: Repointed
  let failed = ""
  vault.moving([from])
  try {
    updated = await changing(async () => {
      // The index as it was before the move: the vault's own report of it can
      // read the notes again before the links are found, and then `from` is
      // gone from `vault.notes`.
      let notes: string[] = []
      // Followed at once, not once the links are found, which on a phone
      // takes seconds: what is typed meanwhile is the note's under its new
      // name, and saved under the old one it would bring that back.
      to = await movingTo(
        from,
        to,
        (name) => name,
        async (name) => {
          notes = notesNow()
          await renameNote(from, name)
          entriesRenamed(from, name)
          followRename(from, name)
        },
      )
      drawTabs(openNotes.current)
      return repointLinks(notes, from, to)
    })
  } catch (err) {
    failed = String(err)
    status(failed, "error")
    return null
  } finally {
    void movesOver([[from, to]], failed)
  }

  return async () => {
    sayMoved(to, updated)
    await readMoved([[from, to]])
  }
}

/**
 * What knew a note under its old name follows it to the new one: its
 * remembered position, its place in the history, its editor state and what
 * `saves` knows of it, its tab and pin, and the window if it is the note showing.
 */
function followRename(from: string, to: string) {
  vault.moved(from, to)
  positionRenamed(from, to)
  noteRenamed(from, to)
  saves.moved(from, to)
  const [wasCurrent, wasLoaded] = [openNotes.current, openNotes.loaded]
  openNotes.moved(from, to)
  tabRenamed(from, to)

  titleMoved(from, to, titleOf(to))
  if (from === wasCurrent) {
    // Not by assigning the hash, which would fire hashchange and reload a
    // note that is already open.
    renameEntry(to)
    showPath(vaultName(), to)
  }
  // The text of a note that was open as `to` without existing is no note's.
  if (wasLoaded === to) holdText()
  // Still being read, under the name it no longer has, or as it was before.
  if (openNotes.current === to && (openNotes.loaded !== to || wasCurrent === to)) void showLeft(to)
}

/**
 * The note `displayNote` did not show, as it was being moved: its turn, and
 * the line it was opened at and whether to be written in.
 */
let leftToMove: { turn: number; line: number | null; write: boolean } | null = null

/** Whether the note asked for last was left to a move, and nothing has shown it since. */
const isLeft = () => leftToMove?.turn === openNotes.turn

/** Show a note, and if it was left to a move, as it was first asked for. */
function showLeft(path: string): Promise<void> {
  if (leftToMove && isLeft()) {
    pendingLine ??= leftToMove.line
    pendingWrite ||= leftToMove.write
  }
  return showNote(path)
}

/** Why the last move failed, until a note is reloaded after it: that is not to cover it in the status line. */
let refusal: string | null = null

/**
 * The moves were made, with the links updated, or `failed`, which says why. A
 * note still left to one of them was not moved, and is shown as what there is
 * of it. Its name would then cover what failed, so that is said again.
 */
async function movesOver(moves: [from: string, to: string][], failed: string) {
  vault.moveDone(moves)
  if (failed) {
    refusal = failed
    // Any change to them reported meanwhile was passed over, as in `readMoved`.
    const open = moves.map(([from]) => from).filter((note) => openNotes.has(note))
    if (open.length) void vaultChanged(open)
  }
  const path = openNotes.current
  if (!isLeft() || !moves.some(([from]) => from === path)) return
  const root = vaultRoot
  await showLeft(path)
  // If it could not be read either, the status line says that.
  if (failed && openNotes.loaded === path && vaultRoot === root) status(failed, "error")
}

/** How updating the links to what was moved went. */
interface Repointed {
  /** How many links were changed. */
  changed: number
  /** Why not all of them were, if so. */
  failed?: unknown
}

/** Say where something was moved, and what became of the links to it. */
function sayMoved(to: string, { changed, failed }: Repointed) {
  // The move itself has already happened, so this is a note about the links
  // rather than a failure of the move.
  if (failed !== undefined) status(`renamed, but links were not updated: ${failed}`, "error")
  else status(changed ? `${to} - ${changed} link${changed === 1 ? "" : "s"} updated` : to)
}

/**
 * Point every link that named `from` at `to`.
 *
 * `notes` is the vault index from before the move, describing the note under
 * its old name, which is what makes a link written `[[todo]]` recognisable as
 * one that meant it.
 */
async function repointLinks(notes: string[], from: string, to: string): Promise<Repointed> {
  // The other notes by the names they have now, which the index can be behind on.
  const others = [...notes, ...vault.notes].filter((note) => note !== from).map((note) => vault.nameNow(note))
  const link = linkTo(others, to)
  const rewrite = (text: string) => rewriteWikiLinks(text, (t) => resolveTarget(notes, t) === from, link)
  let changed = 0
  try {
    rewriteTakenOut(rewrite)
    // The note itself is read under its new name, for any link it has to
    // itself.
    const { links } = await loadLinks(notes.map((note) => (note === from ? to : note)))
    for (const note of backlinksFor(links, notes, from)) {
      changed += await rewriteLinksIn(note, rewrite)
    }
  } catch (failed) {
    return { changed, failed }
  }
  return { changed }
}

/** How often a note is read again when another program keeps changing it before its links are written. */
const REWRITE_TRIES = 3

/**
 * Change the links in a note, on disk and where it is open. Returns how many
 * were changed.
 *
 * In a turn of `saves`, as a save landing between the read and the write would
 * be written over. What is typed meanwhile gets the same change, in the editor
 * too, or the next save would put the old links back, or ask whose text to keep.
 */
function rewriteLinksIn(note: string, rewrite: (text: string) => Rewrite): Promise<number> {
  return saves.change(async () => {
    for (let tries = 1; ; tries++) {
      const { text, stamp } = await loadNote(note)
      if (text === null) return 0
      const rewritten = rewrite(text)
      if (!rewritten.changed) return 0
      try {
        const written = await saveNote(note, rewritten.text, stamp)
        if (saves.rewritten(note, stamp, written, (typed) => rewrite(typed).text)) rewriteOpen(note, rewrite)
        return rewritten.changed
      } catch (err) {
        if (!(err instanceof Conflict) || tries === REWRITE_TRIES) throw err
      }
    }
  })
}

/** Make a change nib made to a note on disk where its text is open too, keeping the cursor and what can be undone. */
function rewriteOpen(note: string, rewrite: (text: string) => Rewrite) {
  const change = (state: EditorState) => relink(state, (text) => rewrite(text).edits, fromDisk.of(true))
  if (note === openNotes.loaded) view.dispatch(change(view.state))
  else openNotes.changeHeld(note, (state) => change(state).at(-1)!.state)
  if (note === openNotes.current) showEdited()
}

/**
 * Change the links that undo or redo can bring back in the open notes that have
 * none now. Nothing on disk says that they had, so `rewriteLinksIn` is not
 * asked to change them.
 */
function rewriteTakenOut(rewrite: (text: string) => Rewrite) {
  const change = (state: EditorState) => relinkTakenOut(state, (text) => rewrite(text).edits, fromDisk.of(true))
  for (const note of openNotes.withText()) {
    if (note === openNotes.loaded) {
      const made = change(view.state)
      if (made.length) view.dispatch(made)
    } else openNotes.changeHeld(note, (state) => change(state).at(-1)?.state ?? state)
  }
}

/**
 * How many tabs stay open. Opening one more closes the one looked at
 * longest ago, so tabs do not pile up; a closed note is still among the
 * recent ones, in the palette and the phone's overview.
 */
const TAB_LIMIT = 8
const openNotes = new OpenNotes<EditorState>(noteFromHash())
/**
 * Say in the path when the note showing last changed on disk.
 *
 * Read from its stamp, so it moves whenever the stamp does: on opening, on
 * every save, and when the note is changed somewhere else.
 */
function showEdited() {
  showModified(stampTime(saves.stamp(openNotes.current)))
}
const vault = new Vault({ index: listIndex, links: loadLinks })
let vaultRoot = "notes"
// Consumed by the next note that opens, so a search hit lands on its line.
let pendingLine: number | null = null
// Consumed by the next note that opens: it was opened to be written in, so
// the cursor goes into it even where that raises a keyboard.
let pendingWrite = false
// Lets the note be typed in, once one shows: at startup, in a vault just opened,
// after the one showing was closed or deleted, and while its text is given up
// for what is on disk.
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
  path = vault.nameNow(path)
  // On Android every open takes a new tab. Asking for one means holding a
  // modifier or clicking a middle button, and a phone has neither, so
  // without this a second tab could not be opened at all -- and following a
  // link would be a one-way trip out of the note you were reading.
  openNotes.place(path, newTab || android)

  const encoded = encodeURIComponent(path)
  if (location.hash.slice(1) === encoded) void showNote(path)
  else {
    pushNote(path) // the hashchange listener does the rest
    onItsWay = path
  }
}

async function openUrl(url: string, newTab: boolean) {
  // In a browser, following in this tab leaves the page, so a debounced save
  // has to land first or the last half second of typing goes with it. The
  // desktop app never leaves, so there is nothing to race.
  if (!desktop && !newTab) await saves.flush()
  await openExternal(url, newTab)
}

/** The note `openNote` put in the address, until the `hashchange` of that asks for it. */
let onItsWay: string | null = null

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

/**
 * The note `displayNote` is reading, and whether it was reported changed since
 * the read began. The read can then have its text from before the change, and
 * the sweep for that report passes over a note whose text is not here yet.
 */
let reading: { note: string; changed: boolean } | null = null

async function showNote(path: string) {
  asked = path
  const showing = displayNote(path)
  const turn = openNotes.turn
  try {
    await showing
  } finally {
    // Asked for again meanwhile: whoever waits for it, waits for that.
    const again = turn !== openNotes.turn && asked === path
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
  let held: EditorState | undefined
  let doc: string | null = null
  // Stays null for a note that is held, which is not read.
  let read: typeof reading = null
  // What was typed in the note before is written behind this, not waited
  // for: it stays that note's in `saves` until its write starts, also when
  // it is typed while this one is read.
  void saves.flush()
  const turn = openNotes.ask(path)
  // The one in the editor already, as on going back to it before the next
  // one was read, is newer there than what is held for its tab.
  held = path === openNotes.loaded ? view.state : openNotes.heldState(path)
  if (!held) {
    // The one in the editor was closed, so its text is nobody's.
    if (openNotes.loaded === null) holdText()
    // A write of this very note still to land would make what is read from
    // disk older than what was typed, and its stamp would refuse the next save.
    while (saves.busy(path)) {
      await saves.flush()
      // Another note was asked for meanwhile, and that is the one to show.
      if (turn !== openNotes.turn) return
    }
    reading = read = { note: path, changed: false }
    try {
      const note = await loadNote(path)
      if (turn !== openNotes.turn) return
      // Not gone, but moved on disk before nib has heard so. Shown empty, what
      // is typed there could write over all of it. `followRename` shows it by
      // its new name, or `movesOver` as it is if the move fails.
      if (note.text === null && vault.isMoving(path)) {
        leftToMove = { turn, line: hitLine, write: opened }
        return
      }
      doc = note.text
      saves.seen(path, note.stamp)
    } catch (err) {
      // With the old vault's note still showing, which may have the same name,
      // the path alone would not say which of them it is.
      const where = oldNoteShows() ? `${vaultRoot}/${path}` : path
      if (turn !== openNotes.turn) return
      status(`could not read ${where}: ${err}`, "error")
      // The tab of the note that was closed or deleted may still be drawn.
      if (openNotes.loaded === null) drawTabs(path)
      return
    }
  }

  // Only now, with nothing left to wait for, so that it has all that was
  // typed there.
  if (openNotes.loaded !== null) savePosition(openNotes.loaded, view)
  const leaving = view.state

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
  view.dispatch({ effects: setNoteIndex.of(vault.notes) })
  openNotes.show(path, leaving)
  // Before the note is given the focus, which it cannot take until then.
  noteArrived()
  if (path === givingUp) holdText()
  holdTaken()
  // Nothing typed is held only in a tab: what is not on disk yet is in `saves`.
  openNotes.closeOldest(TAB_LIMIT, recentNotes())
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

  // Not read again before it is shown: while a sync goes on, reports can keep
  // coming, and the note would not show until it is done. Asked for as a
  // report would, so that it takes its turn: of two reads of the note at once,
  // the one that ends last is dropped, and can be the one with the newer text.
  if (read?.changed) void vaultChanged([path])
}

async function showSwitcher() {
  // The list is the index the watcher keeps current, not a fresh walk. Only
  // a walk already under way is waited for, so that the palette opened just
  // after startup or a vault switch lists the vault rather than nothing.
  await indexing
  openSwitcher({
    notes: vault.notes,
    // The note already on screen is the least useful thing to offer, and it
    // is always the newest entry, so it would otherwise sit at the top.
    recent: recentNotes().filter((note) => note !== openNotes.current),
    folders: vault.folders,
    onFolder: revealFolder,
    // Only with a note showing to put it in.
    commands:
      openNotes.loaded === null || held ? [] : [{ name: "Insert image…", run: () => void insertPickedImage() }],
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
  const from = openNotes.current
  if (vault.readingLinks) {
    await vault.linksSettled()
    // Moved on meanwhile: the palette would open over something else.
    if (openNotes.current !== from || askingSomething()) return
  }
  const notes = taggedWith(vault.tags, tag)
  openSwitcher({
    notes,
    recent: recentNotes().filter((note) => note !== openNotes.current),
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
  // The note can be renamed while the menu is open, as by leaving its title
  // for the menu.
  const now = vault.follow(path)
  openMenu(x, y, [
    { label: "Duplicate", run: () => void duplicateNote(now()) },
    { label: "Rename", run: () => void renameFromMenu(now()) },
    // Only where there is a file manager to show it in.
    ...(desktop && !android
      ? [
          {
            label: "Show in file manager",
            run: () => {
              revealNote(now()).catch((err) => status(String(err), "error"))
            },
          },
        ]
      : []),
    { label: "Move to…", run: () => void moveFromMenu([now()]) },
    // Asked each time the menu opens: the launcher can change while nib runs.
    ...(canPinNotes() ? [{ label: "Add to home screen", run: () => pinToHome(now()) }] : []),
    { label: "Delete", destructive: true, run: () => void removeNotes([now()]) },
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
  const asked = openNotes.turn
  let found = openNotes.has(path)
  if (!found) {
    try {
      found = (await loadNote(path)).text !== null
    } catch (err) {
      status(String(err), "error")
      return
    }
    // Another note was opened while this one was looked for.
    if (openNotes.turn !== asked) return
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
  // They can be renamed before a folder is picked, or after that and before their turn.
  const notesNow = paths.map((path) => vault.follow(path))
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
  const intoNow = new Map(folders.map((folder) => [folder, followFolders(`${folder}/`)]))
  const choices = [ROOT, ...folders].filter(
    (folder) => !(from.size === 1 && from.has(folder === ROOT ? "" : folder)),
  )
  openSwitcher({
    notes: choices,
    recent: [],
    placeholder: paths.length > 1 ? `Move ${paths.length} notes to…` : `Move "${titleOf(paths[0])}" to…`,
    create: false,
    onPick: (folder) =>
      void changing(() =>
        moveInto(
          notesNow.map((now) => async () => now()),
          intoNow.get(folder),
        ),
      ),
    onClose: backToNote,
  })
}

/**
 * Notes moved into a folder, dragged or from the menu, keep their names and
 * change their paths.
 *
 * One at a time, stopping at the first that cannot move -- a name already
 * taken there, say -- so that its error is the one left showing. All in one
 * turn, or a folder deleted after they were dragged out of it would take those
 * after the first with it.
 *
 * `notes` say what each is called by its turn, or throw if it is not to be
 * moved. `intoNow` follows the folder, with a slash, as it can be renamed
 * before the last of them is moved. Without it, they go to the vault's root.
 */
async function moveInto(notes: (() => Promise<string>)[], intoNow = async () => "") {
  const rests: Promise<void>[] = []
  let into = ""
  let stopped = false
  try {
    // A change of its own, so that closing the window hears of it if it throws.
    await changing(() =>
      inOrder(async () => {
        for (const now of notes) {
          into = await intoNow()
          const note = await now()
          const target = into + note.split("/").pop()
          if (target === note) continue
          const rest = await moveNoteNow(note, target)
          if (!rest) {
            stopped = true
            return
          }
          rests.push(rest())
        }
      }),
    )
  } catch (err) {
    status(String(err), "error")
    stopped = true
  }
  await Promise.all(rests)
  if (!stopped && rests.length > 1) status(`moved ${rests.length} notes to ${folderOf(into) || "the vault's root"}`)
}

/** Follow a note that is dragged. One given another name before its turn is to keep that, and stays. */
function followDragged(path: string): () => Promise<string> {
  // From the name it has now: the tree has the old one until the vault is read again.
  const [now, inFolders] = [vault.follow(path), followFolders(vault.nameNow(path))]
  return async () => {
    if (now() !== (await inFolders())) throw `${path} is not there any more`
    return now()
  }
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

/** A folder being renamed, moved or deleted. */
interface FolderGoing {
  path: string
  /** Its new path, or null if it is being deleted. It changes if a folder in it is renamed first. */
  to: string | null
  /** Whether it went, once that is known. */
  over: Promise<boolean>
}

/**
 * The folders on their way: one being deleted until that is done or refused,
 * and one being renamed until the tree has its new name too.
 */
const foldersGoing = new Set<FolderGoing>()
/** Every folder that was given a new path, in order, for `followFolders`. */
const foldersMoved: { going: FolderGoing; from: string; to: string }[] = []
/** The empty notes and folders being made, which take no turn of `saves`, so as not to wait for a slow one. */
const beingMade = new Set<Promise<unknown>>()

/** Whether `path` is in the folder. Case is left out, as it does not count in a name on a phone or a Mac. */
const isInside = (path: string, folder: string) => path.toLowerCase().startsWith(`${folder.toLowerCase()}/`)

/**
 * What a path in the folder `from` is now that this is called `to`.
 *
 * A folder that is there by the very name in `path` is another one, or was made
 * since, and is not left for the renamed one.
 */
async function inNewPlace(path: string, from: string, to: string): Promise<string> {
  if (!isInside(path, from)) return path
  // Asked of the disk, as the tree's can be behind.
  const isThere = (await listFolders()).includes(path.slice(0, from.length))
  return isThere ? path : to + path.slice(from.length)
}

/**
 * Follow the folders that `path` is in from now on, those included whose new
 * name the tree does not have yet. What this returns says what the path is by
 * then, without waiting for a rename that has not had its turn.
 */
function followFolders(path: string): () => Promise<string> {
  const unseen = foldersMoved.findIndex(({ going }) => foldersGoing.has(going))
  let next = unseen === -1 ? foldersMoved.length : unseen
  return async () => {
    while (next < foldersMoved.length) {
      const { from, to } = foldersMoved[next++]!
      path = await inNewPlace(path, from, to)
    }
    return path
  }
}

/**
 * Settles once no folder that `path` is in is on its way, with the path to use
 * then. What is made there before that would go too, unknown to nib. In a
 * folder that was renamed, it is made under the new name. One that was deleted
 * it brings back.
 */
async function folderSettled(path: string): Promise<string> {
  // One added while this waits is come to as well.
  for (const going of foldersGoing) {
    if (!isInside(path, going.path)) continue
    const went = await going.over
    if (went && going.to !== null) path = await inNewPlace(path, going.path, going.to)
  }
  return path
}

/** The last move or folder delete asked for, until it is over, or null. Never rejects. */
let lastInOrder: Promise<unknown> | null = null

/**
 * Make a move, or delete a folder, once those asked for before it are over: at
 * once if there are none.
 *
 * A move is over when the links are updated too. Until then they can have a
 * name from before it, in a note that is itself about to be moved, and the next
 * move would not find them. Which moves have links in common is not known until
 * the notes are read, so each waits for all.
 *
 * `make` is not to ask for another in order, which would wait for itself.
 */
function inOrder<T>(make: () => Promise<T>): Promise<T> {
  const made = lastInOrder ? lastInOrder.then(make) : make()
  const over: Promise<unknown> = made
    .catch(() => {})
    .then(() => {
      if (lastInOrder === over) lastInOrder = null
    })
  lastInOrder = over
  return made
}

/** Make a move in order when others are to be made first, with what `from` and `to` are by then. */
function afterOthers<T>(
  from: string,
  to: string,
  move: (from: string, to: string) => Promise<T>,
): Promise<T> {
  // From now on, as a folder can be there before it is this one's turn.
  const [fromNow, toNow] = [followFolders(from), followFolders(to)]
  return changing(() => inOrder(async () => move(await fromNow(), await toNow())))
}

/**
 * Make a note or a folder at `path` once no folder it is in is on its way.
 * Returns the path it was made at.
 */
async function makeAt(path: string, make: (path: string) => Promise<unknown>): Promise<string> {
  const now = await folderSettled(path)
  const made = make(now)
  beingMade.add(made)
  try {
    await made
  } finally {
    beingMade.delete(made)
  }
  return now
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
    saves.seen(path, await saveNote(path, "", null))
    // Another note's name now, whichever had it before.
    vault.made(path)
  } catch (err) {
    const differsInCase = (note: string) => note !== path && note.toLowerCase() === path.toLowerCase()
    if (!(err instanceof Conflict) || [...vault.notes, ...saves.known()].some(differsInCase)) throw err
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
  if (!vault.has(path)) {
    const root = vaultRoot
    try {
      path = await changing(() => makeAt(path, writeNew))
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
  let path = `${parent ? `${parent}/` : ""}${answer.text}`

  try {
    path = await changing(() => makeAt(path, createFolder))
  } catch (err) {
    status(String(err), "error")
    return
  }
  // The folder list is its own walk of the vault, so it has to be asked
  // again: nothing about a new folder reaches the tree otherwise.
  const root = vaultRoot
  await refreshIndex()
  if (vaultRoot === root) status(`made ${path}`)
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

/** The notes of the index, by the names they have now. */
const notesNow = () => vault.notes.map((note) => vault.nameNow(note))

/**
 * Every note nib knows of in the folder, by the name it has now. The index can
 * be behind: a note just made, renamed or moved there is not in it yet, but is
 * open or was written here.
 */
function notesUnder(folder: string): string[] {
  const open = [...openNotes.tabs, ...openNotes.withText(), openNotes.current]
  const known = [...notesNow(), ...open, ...saves.known()]
  return [...new Set(known)].filter((note) => note.startsWith(`${folder}/`))
}

/**
 * Give a folder a new path, renamed or moved. The notes inside follow as a
 * renamed note does, and so do the links that name them by path; a link by
 * title alone still finds them, since their titles stay the same.
 */
async function moveFolder(path: string, to: string) {
  let rest: RestOfMove | null
  if (!lastInOrder) rest = await inOrder(() => moveFolderNow(path, to))
  else {
    // With the slash, a move of the folder itself is followed too.
    const now = followFolders(`${path}/`)
    try {
      rest = await afterOthers(path, to, async (there, into) => {
        // Moved on its own too, and another can have the name by now.
        if ((await now()) !== `${there}/`) throw `${path} is not there any more`
        return moveFolderNow(there, into)
      })
    } catch (err) {
      status(String(err), "error")
      return
    }
  }
  await rest?.()
}

/** `moveFolder` itself, once it is its turn. Returns null if the folder was not moved. */
async function moveFolderNow(path: string, to: string): Promise<RestOfMove | null> {
  let settle = (_went: boolean) => {}
  const going: FolderGoing = {
    path,
    to,
    over: new Promise<boolean>((over) => (settle = over)),
  }
  foldersGoing.add(going)
  const rest = await renameAndRepoint(path, to, (now) => {
    going.to = now
    foldersMoved.push({ going, from: path, to: now })
    settle(true)
  })
  // Does nothing if it moved.
  settle(false)
  if (!rest) {
    foldersGoing.delete(going)
    return null
  }
  return () => rest().finally(() => foldersGoing.delete(going))
}

/**
 * Rename the folder, call `moved` with its new path as soon as it has it, and
 * update the links. Returns null if it was not renamed, having said why.
 */
async function renameAndRepoint(
  path: string,
  to: string,
  moved: (to: string) => void,
): Promise<RestOfMove | null> {
  // The index from before: the watcher can read the vault again before the
  // links are found, and then the old paths are gone from `vault.notes`.
  let notes = notesNow()
  let held = notesUnder(path)
  const movesOf = (held: string[]) => held.map((note): [string, string] => [note, to + note.slice(path.length)])
  let moves = movesOf(held)
  let updated: Repointed
  let failed = ""
  vault.moving(held)
  try {
    updated = await changing(async () => {
      const checkFree = async (to: string) => {
        // Fetched now, as moving to a folder does: the tree's can be behind.
        // The folder itself is left out, so that a change of case alone goes
        // through, as it does for a note.
        const same = (other: string) => other.toLowerCase() === to.toLowerCase()
        const taken = (await listFolders()).some((folder) => folder !== path && same(folder))
        if (taken || notes.some((note) => !held.includes(note) && isInside(note, to))) {
          throw `there is already a folder called ${to}`
        }
      }
      // Followed at once, as in `moveNote`.
      await movingTo(
        path,
        to,
        (name) => `${name}/`,
        async (name) => {
          to = name
          // One made there after the rename would bring the old folder back.
          await Promise.allSettled(beingMade)
          // Again now that it is its turn: a note in the folder can have been
          // renamed, or moved in or out, while this waited.
          notes = notesNow()
          held = notesUnder(path)
          vault.moving(held)
          moves = movesOf([...new Set([...moves.map(([from]) => from), ...held])])
          await renameFolder(path, to)
          entriesRenamed(`${path}/`, `${to}/`)
          for (const [from, now] of movesOf(held)) followRename(from, now)
          moved(to)
        },
        checkFree,
      )
      drawTabs(openNotes.current)
      // With those the index does not have yet, for the links to them and in them.
      return repointFolderLinks([...new Set([...notes, ...held])], new Set(held), path, to)
    })
  } catch (err) {
    failed = String(err)
    status(failed, "error")
    return null
  } finally {
    void movesOver(moves, failed)
  }

  return async () => {
    folderRenamed(path, to)
    sayMoved(to, updated)
    await readMoved(moves)
  }
}

/**
 * Point the links that name a note in a renamed folder by its path at the
 * new path, written as they were otherwise: `[[old/Note.md|label]]` becomes
 * `[[new/Note.md|label]]`.
 */
async function repointFolderLinks(
  notes: string[],
  held: Set<string>,
  from: string,
  to: string,
): Promise<Repointed> {
  const renamed = (note: string) => (held.has(note) ? to + note.slice(from.length) : note)
  const names = (target: string) => target.includes("/") && held.has(resolveTarget(notes, target) ?? "")
  // The path is matched without regard to case, as links are, so only its
  // length is taken from `from`.
  const rewrite = (text: string) => rewriteWikiLinks(text, names, (target) => to + target.slice(from.length))
  let changed = 0
  try {
    rewriteTakenOut(rewrite)
    // Read under the new paths, which is where the notes are now.
    const { links } = await loadLinks(notes.map(renamed))
    for (const [note, targets] of Object.entries(links)) {
      if (!targets.some(names)) continue
      changed += await rewriteLinksIn(note, rewrite)
    }
  } catch (failed) {
    return { changed, failed }
  }
  return { changed }
}

/**
 * Let go of a note just deleted, in the same turn, so that nothing typed in it
 * is written after. Its tab goes once it is known which note to show instead.
 */
function forgetNote(path: string) {
  saves.gone(path)
  openNotes.forget(path)
  if (openNotes.loaded === null) holdText()
  // The page can be reloaded before the next note is opened, as by F5, which
  // waits for the delete and no longer.
  tabDeleted(path)
  if (noteFromHash() === path) entryDeleted()
}

/**
 * The notes in the folder that the index has, and those with text not on disk
 * yet. Not every other note read or written here is still there: another
 * program can have removed or renamed it since.
 */
function writtenUnder(folder: string): string[] {
  const inIndex = new Set(notesNow())
  return notesUnder(folder).filter((note) => inIndex.has(note) || saves.busy(note) || saves.unsaved.has(note))
}

/**
 * Delete a folder, with the notes in it that the question counted. One that
 * came there since, such as by a move still under way, is not among those, so
 * the folder then stays.
 */
async function removeFolder(path: string) {
  const asked = writtenUnder(path)
  // They can be renamed before the folder's turn.
  const askedNow = asked.map((note) => vault.follow(note))
  // Images and other files go too, and the index knows only of notes.
  const notes = asked.length ? `, including ${asked.length} note${asked.length === 1 ? "" : "s"}` : ""
  const ok = await confirmAction(
    `Delete "${path}" and everything in it${notes}? This cannot be undone.`,
    "Delete",
  )
  if (!ok) {
    backToNote()
    return
  }

  let held: string[] = []
  // In order, so that a note moved out of it before the yes is out by then.
  const deleted = changing(() =>
    inOrder(() =>
      saves.change(async () => {
        // A note asked for before the yes is there by then, or was refused.
        await Promise.allSettled(beingMade)
        // The vault takes a folder that is gone for one deleted, and this one
        // can have been renamed while it waited.
        if (!(await listFolders()).includes(path)) throw `${path} is not there any more`
        const counted = new Set(askedNow.map((now) => now()))
        const written = new Set(writtenUnder(path))
        for (const note of notesUnder(path)) {
          if (counted.has(note)) continue
          // The index lacks one just made, and one another program removed.
          // Which of them it is only disk can tell.
          const there = written.has(note) || (saves.stamp(note) !== null && (await loadNote(note)).stamp !== null)
          if (there) throw `${path} was not deleted: ${titleOf(note)} is in it now too`
        }
        await deleteFolder(path)
        // By the names they have now, and those with no file too.
        held = notesUnder(path)
        held.forEach(forgetNote)
      }),
    ),
  )
  const over = deleted.then(
    () => true,
    () => false,
  )
  const going: FolderGoing = { path, to: null, over }
  foldersGoing.add(going)
  try {
    await deleted
  } catch (err) {
    status(String(err), "error")
    return
  } finally {
    foldersGoing.delete(going)
  }

  // Whatever was in it is gone, so nothing may still be holding it open.
  const index = openNotes.tabs.findIndex((tab) => held.includes(tab))
  openNotes.close(...held)

  const failed = await indexWithout(held)
  if (failed === null) return
  const nothingShows = showingDeleted(held)
  if (nothingShows) {
    await openAfterDelete(openNotes.tabs[Math.max(0, index - 1)] ?? defaultNote(), failed)
  } else {
    drawTabs(openNotes.current)
  }
  if (!failed) status(`deleted ${path}`)
  else if (!nothingShows) status(failed, "error")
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
  if (failed) vault.without(gone)
  return failed
}

/**
 * Whether the note opened last is one of `gone`, just deleted, so that another
 * is to be opened. Ask once the vault has been read again: a note can be opened
 * meanwhile, also a new one with the name of one that went.
 */
function showingDeleted(gone: string[]): boolean {
  const last = onItsWay ?? openNotes.current
  return gone.includes(last) && saves.stamp(last) === null
}

/** Open the note after one deleted, and say what `failed` once its name would cover it. */
async function openAfterDelete(next: string, failed: string) {
  const root = vaultRoot
  const arrived = shown(next)
  openNote(next)
  if (!failed) return
  await arrived
  // If it could not be read either, the status line says that.
  if (openNotes.loaded === next && vaultRoot === root) status(failed, "error")
}

/**
 * Write a copy of a note beside it, as `name 2`, `name 3` -- the first that is
 * not taken -- and say which.
 *
 * The index can be behind, as in `writeNew`, so a name can be free there and a
 * note's on disk. The vault then refuses it, and the next one is tried.
 */
async function writeCopy(of: string, text: string): Promise<string> {
  const folder = of.includes("/") ? of.slice(0, of.lastIndexOf("/") + 1) : ""
  const base = titleOf(of)
  for (let n = 2; ; n++) {
    const copy = `${folder}${base} ${n}.md`
    if (vault.has(copy)) continue
    try {
      saves.seen(copy, await saveNote(copy, text, null))
    } catch (err) {
      if (err instanceof Conflict) continue
      throw err
    }
    vault.made(copy)
    return copy
  }
}

async function duplicateNote(path: string) {
  const root = vaultRoot
  // From here on, as its turn can come long after a rename that was under way.
  const now = vault.follow(path)
  try {
    // In turn with saves and moves: what is typed in it is on disk by then,
    // and a rename under way is done, so that it is found by its new name.
    const copy = await changing(() =>
      saves.change(async () => {
        const { text } = await loadNote(now())
        if (text === null) throw `${now()} is not there any more`
        return writeCopy(now(), text)
      }),
    )
    await refreshIndex()
    if (vaultRoot === root) openNote(copy)
  } catch (err) {
    if (vaultRoot === root) status(String(err), "error")
  }
}

/** Put text at the cursor as a paste does. */
const insertPasted = (text: string) =>
  view.dispatch(view.state.replaceSelection(text), { userEvent: "input.paste", scrollIntoView: true })

/** Put a pasted image in the note showing, named by the time. */
async function pasteImage(image: PastedImage) {
  const note = openNotes.loaded
  if (note === null || held) return
  if ("address" in image) {
    insertPasted(imageMarkdown(image.address))
    status("the image is linked to where it is on the web, not saved")
    return
  }
  const name = imageName(new Date(), image.extension)
  await putImage(note, name, imageMarkdown(name), image.bytes)
}

/** An image to save: what is in it, or the path of a file outside the vault to copy. */
type ImageToSave = Promise<Blob> | { copyOf: string }

/**
 * Ask for an image with whatever the system has for it. Returns what to call it
 * and what to save, or where it is in the vault already; null if none is picked.
 */
async function askForImage(): Promise<{ inside: string } | { name: string; image: ImageToSave } | null> {
  if (!hasFileDialog) {
    const file = await pickImage()
    return file && { name: pickedName(file), image: Promise.resolve(file) }
  }
  const from = await chooseImage()
  if (from === null) return null
  const { name, inside } = await pickedImage(from)
  return inside === null ? { name: safeName(name), image: { copyOf: from } } : { inside }
}

/**
 * Ask for an image, and put it in the note showing: a copy of it, under its own
 * name, or a link to where it is when that is in the vault.
 */
async function insertPickedImage() {
  const note = openNotes.loaded
  if (note === null || held) return
  const root = vaultRoot
  const now = vault.follow(note)
  try {
    const picked = await askForImage()
    if (!picked) return
    const folder = folderOf(now())
    const path =
      "inside" in picked ? picked.inside : await freeImagePath(folder ? `${folder}/${picked.name}` : picked.name)
    // A shortcut on the home screen can open another note over the picker.
    if (vaultRoot !== root || openNotes.loaded !== now() || held) throw new Error("its note is not showing any more")
    const name = path.slice(path.lastIndexOf("/") + 1)
    if ("inside" in picked) insertPasted(imageMarkdown(urlTo(now(), path), name))
    else await putImage(now(), name, imageMarkdown(name, name), picked.image)
  } catch (err) {
    status(`the image was not saved: ${err instanceof Error ? err.message : err}`, "error")
  }
}

/**
 * Put `link` in `note`, the one showing, at once, as anything pasted, and the
 * image it shows in a file called `name` beside the note.
 *
 * Not the other way round, as a slow disk would then have the link land wherever
 * the cursor had got to, or in no note at all once another is open. A link whose
 * image could not be saved is taken out again, or said to be left when another
 * note is open by then.
 */
async function putImage(note: string, name: string, link: string, image: ImageToSave) {
  const root = vaultRoot
  insertPasted(link)
  // From here on, as its turn can come long after a rename that was under way.
  const now = vault.follow(note)
  try {
    await changing(async () => {
      const bytes = "copyOf" in image ? null : await image
      // Android gives an empty file for an image it can no longer read, such as
      // one since deleted by the app it was copied in.
      if (bytes?.size === 0) throw new Error("there is nothing in it")
      // In turn with saves and moves, so that it goes beside the note where that is by then.
      await saves.change(async () => {
        const folder = folderOf(now())
        const path = folder ? `${folder}/${name}` : name
        if ("copyOf" in image) await copyImage(image.copyOf, path)
        else await addImage(path, bytes!)
        // Drawn before its file was there, it stays broken until asked for again,
        // and WebKit does not ask again for the address that just failed unless
        // it was taken away in between.
        const url = imageUrl(path)
        for (const drawn of document.querySelectorAll<HTMLImageElement>(".cm-md-image")) {
          if (drawn.getAttribute("src") !== url) continue
          drawn.removeAttribute("src")
          drawn.src = url
        }
      })
    })
  } catch (err) {
    if (vaultRoot !== root) return
    const at = openNotes.loaded === now() ? view.state.doc.toString().indexOf(link) : -1
    if (at !== -1) view.dispatch({ changes: { from: at, to: at + link.length } })
    // After the save of that, which would be said over it.
    await saves.flush()
    const text = await startOf(now(), Infinity).catch(() => null)
    const left = text?.includes(link) ? `the image linked to in ${now()}` : "the image"
    if (vaultRoot === root) status(`${left} was not saved: ${err instanceof Error ? err.message : err}`, "error")
  }
}

/**
 * Renaming happens in the title field, which is the only place a note's
 * name is edited. A note that is not open has to be opened to reach it.
 */
async function renameFromMenu(path: string) {
  path = vault.nameNow(path)
  // The one opened last may still be on its way, with the title of the note
  // before it above the text.
  if (path !== openNotes.current || path !== openNotes.loaded) {
    // Not a fixed wait: a note can take far longer than that to read on a
    // phone, and showing it gives the editor the cursor, after the title had it.
    const arrived = shown(path)
    const before = wentBeside
    openNote(path)
    await arrived
    // Another note opened meanwhile, or this one failed to load: the title
    // on screen is not this note's.
    if (openNotes.loaded !== path) return
    // Something else was gone to while waiting, perhaps the title while it
    // was still that of the note before: what is typed there is not this name.
    if (keyboardTaken(before)) return
  }
  focusTitle()
}

async function removeNotes(paths: string[]) {
  // They can be renamed before the answer, or be about to be when it comes.
  const notesNow = paths.map((path) => vault.follow(path))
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
      for (const now of notesNow) {
        await saves.change(async () => {
          const path = now()
          await deleteNote(path)
          forgetNote(path)
          gone.push(path)
        })
      }
    })
  } catch (err) {
    failed = String(err)
  }
  if (!gone.length) {
    status(failed, "error")
    return
  }

  const index = openNotes.tabs.indexOf(openNotes.current)
  // The tab before the one showing, as closing it would, or else the first.
  const before = openNotes.tabs.slice(0, Math.max(0, index)).filter((tab) => !gone.includes(tab))
  openNotes.close(...gone)
  const left = openNotes.tabs

  const unlisted = await indexWithout(gone)
  if (unlisted === null) return
  failed ||= unlisted
  const nothingShows = showingDeleted(gone)
  if (nothingShows) {
    await openAfterDelete(before.at(-1) ?? left[0] ?? defaultNote(), failed)
  } else {
    drawTabs(openNotes.current)
  }
  if (failed) {
    if (!nothingShows) status(failed, "error")
  } else status(gone.length === 1 ? `deleted ${gone[0]}` : `deleted ${gone.length} notes`)
}

/** Move the note showing one place along the strip. */
function moveTab(step: number) {
  if (openNotes.shift(step)) drawTabs(openNotes.current)
}

function drawTabs(current: string) {
  showTabs([...openNotes.tabs], current, [...openNotes.pinned])
}

function tabMenu(path: string, x: number, y: number) {
  openMenu(x, y, [
    {
      label: openNotes.pinned.includes(path) ? "Unpin tab" : "Pin tab",
      run: () => {
        openNotes.togglePin(path)
        drawTabs(openNotes.current)
      },
    },
  ])
}

/** Move `step` tabs along, wrapping. */
function cycleTab(step: number) {
  if (openNotes.tabs.length < 2) return
  const showing = openNotes.tabs.indexOf(openNotes.current)
  const next = openNotes.tabs[(showing + step + openNotes.tabs.length) % openNotes.tabs.length]
  if (next) openNote(next)
}

async function closeTab(path: string) {
  if (path === openNotes.current) {
    await saves.flush()
    // Pressing the tab's close button takes the cursor out of the title, and
    // the rename that makes is done by now.
    path = vault.nameNow(path)
  }
  const index = openNotes.tabs.indexOf(path)
  if (index < 0) return
  const inEditor = path === openNotes.loaded
  openNotes.close(path)

  if (path !== openNotes.current) {
    drawTabs(openNotes.current)
    return
  }

  // Land on the neighbour to the left, the way closing a tab usually does.
  const next = openNotes.tabs[Math.max(0, index - 1)] ?? defaultNote()
  if (inEditor) {
    // Now, not once the hash change shows the next note, a task later: what is
    // typed in between would be no note's. Asked for first, as this takes the
    // cursor out of the title too, and a rename that makes would otherwise
    // take the note closed for the one showing, and bring it back.
    openNotes.ask(next)
    holdText()
  }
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
 * its first or the one after a note closed or deleted, or the text on disk in
 * place of the one given up for it, while another note is being given the name
 * of the one showing, and until a reload is done: what is typed there would not
 * be saved.
 * Tabs and shortcuts work, since no other vault's note is there for them to act
 * on.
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

/** Hold the text until there is a note to type in, unless one is waited for already. */
function holdText() {
  noteArriving ??= hold("text")
}

/** The editor has a note to type in. */
function noteArrived() {
  noteArriving?.()
  noteArriving = null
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
 * Reload once everything is on disk, a name being typed in the title too.
 *
 * The page stays until the new one arrives, and what is typed in it by then
 * would be saved nowhere, so the note takes no typing from the key on. The hold
 * is one of its own, as a note still being read can show at any time and lets
 * go of `holdText`. Going back or forward calls the reload off, in Chromium at
 * least, and then the note can be typed in again. So does the browser's Stop
 * button, but nothing tells the page: the note stays held until another reload,
 * or until going back or forward.
 */
async function saveAndReload() {
  const release = hold("text")
  await saveEverything("reloading")
  const moved = (event: PopStateEvent) => {
    // Another note was opened, as after a delete: its entry is new, with no
    // state yet. The reload under way would come back to the one before.
    if (!event.state) return location.reload()
    // No reload is under way any more, so a note opened later asks for none.
    window.removeEventListener("popstate", moved)
    release()
  }
  window.addEventListener("popstate", moved)
  location.reload()
}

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
  if (!saves.unsaved.size) return true
  const notes = [...saves.unsaved.keys()].map((note) => `"${note}"`).join(", ")
  const errors = [...new Set([...saves.unsaved.values()].map(({ error }) => error))].join("; ")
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
  await saves.flush()
  abandonTitle()
  noteArriving = hold("note")
  leaveVault()
  vaultRoot = root
  adopting = null
  clearPanels()
  setStorageNamespace(root)
  reloadSidebarState()
  openNotes.clear()
  saves.clear()
  vault.clear()
  drawSidebar()

  try {
    await refreshIndex()
  } catch (err) {
    if (vaultRoot === root) status(`could not read ${root}: ${err}`, "error")
    return
  }
  // Yet another vault was opened, rather than wait for this one.
  if (vaultRoot !== root) return
  const next = vault.has(openNotes.current) ? openNotes.current : startupNote()
  await restartHistory(next)
  const arrived = shown(next)
  openNote(next)
  await arrived
  if (openNotes.loaded === next) status(said)
}

// The latest read of the index, settled once it is in `vault`.
let indexing: Promise<void> = Promise.resolve()

function refreshIndex(): Promise<void> {
  const read = readIndex()
  indexing = read.catch(() => {})
  return read
}

async function readIndex() {
  // The notes and the folders come from one walk of the vault: on a phone's
  // storage a walk takes seconds, and this runs after every save.
  const tabsBefore = new Set(openNotes.tabs)
  // A big vault can be left before it has been read, and a read that began
  // later can have been answered first: it has all that this one does.
  if (!(await vault.readIndex())) return
  view.dispatch({ effects: setNoteIndex.of(vault.notes) })

  // Tabs are remembered across restarts, and a note can be deleted or moved
  // in between. Keep the ones that still exist, the one showing, and any
  // whose text is here, which may be the only copy. A note being moved is
  // not gone, and a tab that came or was renamed during the read may name a
  // note the read was too early to find.
  const gone = openNotes.tabs.filter(
    (tab) =>
      !vault.has(tab) &&
      tab !== openNotes.current &&
      !openNotes.has(tab) &&
      !vault.isMoving(tab) &&
      tabsBefore.has(tab),
  )
  if (gone.length) {
    openNotes.close(...gone)
    drawTabs(openNotes.current)
  }

  drawSidebar()
  // Links mean opening every note, so they are not waited on: the tree is
  // useful before the backlinks arrive.
  void readLinks().catch((err) => console.warn("could not read the links of the vault:", err))
}

/** Read the links and tags of `notes`, or of every note, and show them. */
async function readLinks(notes?: string[]) {
  if (await vault.readLinks(notes)) drawSidebar()
}

/** The vault's own name: the last part of wherever it is. */
const vaultName = () => vaultRoot.split("/").filter(Boolean).pop() ?? vaultRoot

function drawSidebar() {
  // Drawing the tree again gives the filter back a keyboard it had, which is
  // not going to it.
  const went = wentBeside
  renderSidebar({
    notes: vault.notes,
    folders: vault.folders,
    current: openNotes.current,
    backlinks: backlinksFor(vault.links, vault.notes, openNotes.current),
    onOpen: (path, newTab) => {
      openNote(path, newTab)
      backToNote()
    },
    onMenu: (path, x, y) => noteMenu(path, x, y),
    onFolderMenu: (path, x, y) => folderMenu(path, x, y),
    onMove: (notes, folder) =>
      void changing(() => moveInto(notes.map(followDragged), folder ? followFolders(`${folder}/`) : undefined)),
    onMoveFolder: (folder, into) => void moveFolderInto(folder, into),
    // Where Mod-N puts one, and for the same reason.
    onNewNote: () => void newNoteIn(folderOf(openNotes.current)),
    onNewFolder: () => void newFolderIn(folderOf(openNotes.current)),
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
  if (reading && (!notes || notes.includes(reading.note))) reading.changed = true
  unswept = notes && unswept !== "all" ? new Set([...(unswept ?? []), ...notes]) : "all"
  if (sweeping) return
  sweeping = true
  try {
    while (unswept) {
      const changed = unswept
      unswept = null
      if (changed === "all" || [...changed].some((note) => !vault.has(note))) {
        await rereadOpenNotes()
        await refreshIndex()
      } else {
        await rereadOpenNotes(changed)
        await readLinks([...changed])
      }
    }
  } finally {
    sweeping = false
  }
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
 * the conflict question is for. So is one being moved, which is not at its
 * old path any more: its stamp would say that it is gone.
 *
 * `only`, when given, is the notes known to have changed; the others are
 * not read.
 */
async function rereadOpenNotes(only?: Set<string>) {
  // A tab that has not been opened yet has no text here; it will be read when
  // it is.
  for (const path of openNotes.withText()) {
    if (only && !only.has(path)) continue
    // Let go of while the ones before it were read.
    if (!openNotes.has(path)) continue
    if (saves.busy(path) || vault.isMoving(path)) continue

    const stampBefore = saves.stamp(path)
    let fresh
    try {
      fresh = await loadNote(path)
    } catch {
      continue // unreadable for the moment: the next event asks again
    }
    // A save that started or landed during the read is this window's own
    // change, and the read may have caught the file from before it. The
    // save's own event brings the reader back to look again.
    if (saves.busy(path) || vault.isMoving(path)) continue
    if (saves.stamp(path) !== stampBefore) continue
    // Navigation can also have moved on while it was read.
    const showing = path === openNotes.loaded
    // The same stamp is the usual answer: most events are this window's own
    // writes coming back.
    if (fresh.stamp === stampBefore) continue
    saves.seen(path, fresh.stamp)
    if (path === openNotes.current) showEdited()

    if (fresh.text === null) {
      // Deleted somewhere else. What the editor holds is the only copy left,
      // so it stays; the stamp now says the note is gone, which is what lets
      // the next save write it back rather than ask about a clash.
      if (!showing) openNotes.drop(path)
      continue
    }

    if (showing) replaceShowing(fresh.text)
    else openNotes.drop(path)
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
  if (statusEl.textContent !== refusal) status(`${openNotes.loaded} reloaded`)
  refusal = null
}

// --- editor ---------------------------------------------------------------

/**
 * The start of a note, from what is held where there is something, so a
 * preview shows the note as it is being edited, and from disk otherwise.
 * Null for a note that cannot be read.
 */
async function startOf(path: string, chars: number): Promise<string | null> {
  const held = path === openNotes.loaded ? view.state : openNotes.heldState(path)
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
 *
 * Elsewhere the browser drops a word still being composed along with the
 * text it was in, and sends no `compositionend`. CodeMirror would then take
 * the next key for the keyboard's own and leave it to the browser, whose
 * Enter breaks the line twice and does not continue a list. So it is told.
 */
function showState(state: EditorState) {
  view.setState(state)
  if (view.compositionStarted) view.contentDOM.dispatchEvent(new CompositionEvent("compositionend"))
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
      undoableHistory,
      autocompletion(),
      EditorView.lineWrapping,
      // GFM, so strikethrough and task lists, and without HTML. This also
      // installs markdownKeymap, whose Enter continues a list, though nib's
      // own Enter below sits in front.
      noteMarkdown({ codeLanguages: languages, extensions: [wikiLink, tagSyntax] }),
      markdownLanguage.data.of({ autocomplete: completeWikiLink }),
      markdownLanguage.data.of({ autocomplete: completeTag }),
      vaultTags.of(() => ({ tags: vault.tags, note: openNotes.current })),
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
      // Not the one asked for, which may still be on its way or never come.
      noteShowing.of(() => openNotes.loaded ?? openNotes.current),
      openUrlHandler.of(openUrl),
      openTagHandler.of(showTag),
      // Asked when an image is drawn, which is only ever in the note showing.
      imageSource.of((url) => {
        const path = vaultPath(openNotes.current, url)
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
        if (update.docChanged && typed && openNotes.loaded !== null) {
          saves.typed(openNotes.loaded, update.state.doc.toString())
          status("unsaved", "pending")
        }
        if (update.selectionSet && openNotes.loaded !== null) savePosition(openNotes.loaded, update.view)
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
  onImagePaste(view.contentDOM, {
    hasSilentImages: !android,
    paste: (image) => void pasteImage(image),
    refocus: () => view.focus(),
  })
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
      `${openNotes.current}, ${view.state.doc.length} chars` + (saves.underWay ? ", unsaved" : ""),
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
      void closeTab(openNotes.current)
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
      void newNoteIn(folderOf(openNotes.current))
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
    onImage: () => void insertPickedImage(),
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
    recent: () => recentNotes().filter((note) => vault.has(note)),
    onDismiss: backToNote,
  })
  mountTabs({
    onSelect: (path) => openNote(path),
    onClose: (path) => void closeTab(path),
    onMenu: tabMenu,
    onReorder: (order) => {
      openNotes.reorder(order)
      drawTabs(openNotes.current)
    },
  })
  // Reopen what was open, with the address deciding which is showing. The
  // stored order is kept: tabs do not rearrange themselves on a restart.
  // An address naming no note leaves which one shows until the vault is
  // read, and gives no tab of its own. So does one naming a note that was
  // deleted just before a reload.
  const stored = openTabs()
  const named = entryGone() ? "" : noteFromHash()
  openNotes.restore(!named || stored.includes(named) ? stored : [...stored, named], pinnedTabs())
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
    onItsWay = null
    // The vault just opened shows its first note itself. Showing it again
    // would put its name over what the status line says of the vault.
    if (rewoundHere()) return
    // Another vault's note, which back and forward are already leaving.
    if (!inThisVault()) return
    // Empty means going back to an entry from before the app named the one
    // it started on, which is the same question as starting up again.
    const named = noteFromHash()
    // By an entry from before the note was renamed, or asked for just before.
    const now = vault.nameNow(entryNow(named))
    // Unless another program has given it its old name back since.
    const back = now !== named && !vault.expects(now) && vault.has(named)
    const path = named ? (back ? named : now) : vault.nameNow(startupNote())
    if (now !== named) renameEntry(path)
    openNotes.place(path, false)
    void showNote(path)
  })
  // Leaving the page is the case this exists for, and it is the one moment
  // there is no chance to save asynchronously.
  window.addEventListener("beforeunload", () => {
    if (openNotes.loaded !== null) savePosition(openNotes.loaded, view)
    // A reload that did not come from the keys below, such as the browser's
    // own button. The page is gone before an answer could arrive, so this
    // is handed over and not waited for, and a conflict goes unasked.
    for (const { note, text, expected } of saves.takeAll()) {
      void saveNote(note, text, expected, { leaving: true }).catch(() => {})
    }
  })
  // The app's window closing is not left to `beforeunload`: the shell ends
  // with its window, and takes a save handed over then with it.
  void beforeClosing(savedForClosing)
  // Reloading by the keys, hard or not, waits for the note to be written
  // first: up to half a second of typing is still waiting on the save
  // debounce, and a reload that went ahead would drop it. In the capture
  // phase and claimed outright, so neither the editor nor the browser acts on
  // the key first.
  window.addEventListener(
    "keydown",
    (event) => {
      if (!reloads(event)) return
      event.preventDefault()
      event.stopPropagation()
      if (event.repeat) return
      void saveAndReload()
    },
    true,
  )

  let scrollTimer: ReturnType<typeof setTimeout> | undefined
  const remember = () => {
    clearTimeout(scrollTimer)
    scrollTimer = setTimeout(() => {
      if (openNotes.loaded !== null) savePosition(openNotes.loaded, view)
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
      if (saves.unsaved.size) return
      if (!(await sharedVaultWaits())) return
      // Again, for what was typed while the shell was asked.
      const focused = document.activeElement
      await leaveTitleAndSave("moving the notes")
      if (saves.unsaved.size) return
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
  const toShow = entryGone() ? "" : noteFromHash()
  if (toShow) {
    await showNote(toShow)
    void refreshIndex().catch(unreadable)
  } else if (await refreshIndex().then(() => vaultRoot === root, unreadable)) {
    // Nothing named: which note to open depends on what the vault holds, so
    // the index has to be read before there is an answer. Only this branch
    // waits for it -- a named note is on screen sooner without it.
    // A note deleted can have been made again since, by going back to it.
    const opening = vault.has(noteFromHash()) ? noteFromHash() : startupNote()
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
    new: () => void newNoteIn(folderOf(openNotes.current)),
    search: () => openSearch({ onOpen: openAt, onClose: backToNote }),
    note: (path) => void openPinned(path),
  })
}

void main()
