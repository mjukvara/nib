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
 */
interface Place {
  /** Counts the vaults opened in this window, so a vault opened again is new. */
  opening: number
  index: number
}

/** How long to wait for the way back to the first entry. */
const REWIND_MS = 1000

let here: Place = { opening: 0, index: 0 }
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

/** Mark the entry showing as `here`, named after `path` if one is given. */
function mark(path?: string) {
  try {
    window.history.replaceState(here, "", path === undefined ? undefined : `#${encodeURIComponent(path)}`)
  } catch {
    // WebKit refuses more than a hundred of these in half a minute, which
    // holding down a tab key can reach. The note still opens.
  }
}

/** Take up the history where a reload left it, or start one. Call it once. */
export function startHistory() {
  here = placeNow() ?? here
  mark()
  window.addEventListener("popstate", () => {
    if (rewound) return rewound()
    const place = placeNow()
    if (!place) {
      // A hash typed by hand: an entry nib did not add.
      here = { ...here, index: here.index + 1 }
      mark()
    } else if (place.opening === here.opening) {
      here = place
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
  here = { ...here, index }
  mark()
}

/** Name the entry showing after `path`, without opening anything. */
export function renameEntry(path: string) {
  mark(path)
}

/** From here on, every entry there is belongs to a vault no longer open. */
export function leaveVault() {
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
