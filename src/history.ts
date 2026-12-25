/**
 * Back and forward, kept within the vault that is open.
 *
 * The history is the one the address bar keeps: every open adds an entry
 * whose hash names the note. A path means something only in its own vault,
 * so an entry from before the vault was switched would open the old vault's
 * path in the new one. Entries cannot be taken out, so each carries which
 * opening of a vault it belongs to and where it is in the history.
 *
 * Switching goes back to the first entry and gives it to the new vault. What
 * is left of the old one is then all further forward, and the next note
 * opened drops it. Until then, or if the first entry was out of reach,
 * arriving at an old entry goes straight back to where one was. Starting at
 * the first entry also lets Android's back leave the app, as it does when
 * there is nothing to go back to.
 *
 * Nor can the entries be renamed, but for the one showing. So the renames made
 * here are kept for as long as the entries are, and each entry carries how
 * many there had been when it was named: those since say what its note is
 * called now. A note made later under the old name is thus not taken for it.
 */
interface Place {
  /** Counts the vaults opened in this window, so a vault opened again is new. */
  opening: number
  index: number
  /** How many of `renames` there were when the entry was named. */
  renames: number
  /** Set when the entry's note was deleted while it was the one showing. */
  gone?: true
}

/** A note's old path and new one, or a folder's, which end in a slash. */
export type Rename = [from: string, to: string]

/** How long to wait for the way back to the first entry. */
const REWIND_MS = 1000

let here: Place = { opening: 0, index: 0, renames: 0 }
/** The renames made in the vault that is open, oldest first. */
let renames: Rename[] = []
/** Of the window, not of the browser: it goes with the entries, and a reload keeps both. */
const RENAMES_KEY = "md:renames"
/** The hash of the entry shown last. */
let hash = ""
/** Called on arriving at the first entry, while a switch is on its way there. */
let rewound: (() => void) | null = null
/**
 * Set when arriving at the first entry changed the address, so that a
 * `hashchange` follows. The note it names is the one `restartHistory` was
 * given, which the vault being opened shows itself.
 */
let rewoundHash = false

function placeNow(): Place | null {
  const state = window.history.state as Partial<Place> | null
  return typeof state?.opening === "number" && typeof state.index === "number" ? (state as Place) : null
}

function keepRenames(kept: Rename[]) {
  renames = kept
  try {
    sessionStorage.setItem(RENAMES_KEY, JSON.stringify(renames))
  } catch {
    // They then last until a reload.
  }
}

/** Mark the entry showing as `here`, named after `path` if one is given. */
function mark(path?: string) {
  if (path !== undefined) here = { ...here, renames: renames.length, gone: undefined }
  try {
    window.history.replaceState(here, "", path === undefined ? undefined : `#${encodeURIComponent(path)}`)
  } catch {
    // WebKit refuses more than a hundred of these in half a minute, which
    // holding down a tab key can reach. The note still opens.
  }
  hash = location.hash
}

/** Take up the history where a reload left it, or start one. Call it once. */
export function startHistory() {
  try {
    renames = JSON.parse(sessionStorage.getItem(RENAMES_KEY) ?? "[]") as Rename[]
  } catch {
    // None are known, as in a new window.
  }
  here = placeNow() ?? { ...here, renames: renames.length }
  mark()
  window.addEventListener("popstate", () => {
    if (rewound) return rewound()
    const place = placeNow()
    if (!place) {
      // A hash typed by hand: an entry nib did not add.
      here = { ...here, index: here.index + 1, renames: renames.length, gone: undefined }
      mark()
    } else if (place.opening === here.opening) {
      // One note can have had the name the other has now. The browser sees no
      // change of hash between their entries, and says nothing.
      const unsaid = location.hash === hash && place.renames !== here.renames && place.index !== here.index
      here = place
      hash = location.hash
      if (unsaid) window.dispatchEvent(new HashChangeEvent("hashchange"))
    } else if (place.index !== here.index) {
      window.history.go(here.index - place.index)
    }
  })
}

/** Whether the entry showing belongs to the vault that is open. */
export function inThisVault(): boolean {
  const place = placeNow()
  return !place || place.opening === here.opening
}

/**
 * Whether a `hashchange` comes of `restartHistory` going back to the first
 * entry, rather than of a note asked for. Call it on every one.
 */
export function rewoundHere(): boolean {
  const rewinding = rewoundHash
  rewoundHash = false
  return rewinding
}

/** Add an entry for `path`. The `hashchange` that follows shows the note. */
export function pushNote(path: string) {
  const index = here.index + 1
  location.hash = encodeURIComponent(path)
  here = { ...here, index, renames: renames.length, gone: undefined }
  mark()
}

/** Name the entry showing after `path`, without opening anything. */
export function renameEntry(path: string) {
  mark(path)
}

/**
 * The note the entry showing names was deleted. Until another is opened, a
 * reload comes back to this entry, and `entryGone` then says not to go by it.
 */
export function entryDeleted() {
  here = { ...here, gone: true }
  mark()
}

/** Whether the note the entry showing names was deleted while it showed. */
export function entryGone(): boolean {
  return placeNow()?.gone === true
}

/** A note was renamed or moved, or a folder, both of whose paths then end in a slash. */
export function entriesRenamed(from: string, to: string) {
  keepRenames([...renames, [from, to]])
}

/** What `path` is called after `made`, renames in the order they were made. */
export function nameAfter(path: string, made: Rename[]): string {
  for (const [from, to] of made) {
    if (path === from) path = to
    else if (from.endsWith("/") && path.startsWith(from)) path = to + path.slice(from.length)
  }
  return path
}

/** What the note the entry showing names, as `path`, has been renamed to since. */
export function entryNow(path: string): string {
  const place = placeNow()
  return place ? nameAfter(path, renames.slice(place.renames)) : path
}

/** From here on, every entry there is belongs to a vault no longer open. */
export function leaveVault() {
  keepRenames([])
  here = { ...here, opening: here.opening + 1 }
}

/** Start the new vault's history, at the first entry, with `path`. */
export async function restartHistory(path: string) {
  if (here.index > 0) {
    await new Promise<void>((resolve) => {
      const done = (index: number) => {
        clearTimeout(timer)
        rewound = null
        here = { ...here, index }
        // Now, not once the promise is taken up: the `hashchange` of this
        // arrival comes next, and would read the old vault's path.
        mark(path)
        resolve()
      }
      // A browser keeps only so many entries, so the first may be gone, and
      // then going to it does nothing at all.
      const timer = setTimeout(() => done(here.index), REWIND_MS)
      const from = location.hash
      rewound = () => {
        rewoundHash = location.hash !== from
        done(0)
      }
      window.history.go(-here.index)
    })
  } else mark(path)
}
