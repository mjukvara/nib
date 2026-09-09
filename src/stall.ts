import { readStored, vaultKey, writeStored } from "./storage"

/**
 * A record of the moments the window stopped answering.
 *
 * A freeze is the hardest thing in the app to chase: by the time it lets go,
 * whatever caused it has finished and left nothing behind, and the one
 * person who saw it has only "it froze for a while" to report. This keeps
 * the two facts that name it -- how long the main thread was blocked, and
 * what the app was in the middle of while it was -- and puts them somewhere
 * they can be read without a debugger attached.
 *
 * The other half of the answer is on stderr: the desktop shell prints how
 * long a slow vault operation took in Rust, which separates the disk being
 * slow from the window being busy.
 */

/** How often the watchdog checks in. Also the resolution of what it reports. */
const TICK_MS = 200
/**
 * A tick this late means the main thread was busy, not merely that the timer
 * drifted. Ordinary scheduling is tens of milliseconds out; a quarter of a
 * second is the point where typing visibly stops keeping up.
 */
const STALL_MS = 400
/** A backend call slower than this is worth naming in the record. */
const SLOW_CALL_MS = 100
/** Freezes kept per vault. The oldest go first: recent ones are the useful ones. */
const KEPT = 20

export interface Stall {
  /** Wall clock, so a freeze can be matched to what you were doing at the time. */
  at: string
  /** How long the main thread did not come back, in milliseconds. */
  ms: number
  /** Backend calls outstanding while it froze, and how long each had been waiting. */
  waiting: string[]
  /** Calls that had just finished slowly, which is the other way to be caught in one. */
  recent: string[]
  /** Whatever the app can say about itself: the note showing, and how big it is. */
  doing: string
}

interface Call {
  name: string
  at: number
}

let nextId = 1
const inFlight = new Map<number, Call>()
/** The slowest handful of calls to have finished lately, newest last. */
let finished: string[] = []
let describe: () => string = () => ""
let onStall: ((stall: Stall) => void) | null = null

/**
 * Time a call to the vault.
 *
 * Returns the function to call when it comes back. What this measures is the
 * whole round trip -- the wait to be heard as well as the work -- because
 * that is what the app experiences, and a call that was quick in Rust but
 * slow here is itself the finding.
 */
export function trackCall(name: string): () => void {
  const id = nextId++
  const at = performance.now()
  inFlight.set(id, { name, at })
  return () => {
    inFlight.delete(id)
    const took = Math.round(performance.now() - at)
    if (took < SLOW_CALL_MS) return
    finished = [...finished, `${name} ${took}ms`].slice(-5)
  }
}

const waitingNow = () =>
  [...inFlight.values()].map((call) => `${call.name} ${Math.round(performance.now() - call.at)}ms`)

/** Every freeze this vault has seen, oldest first. */
export function recentStalls(): Stall[] {
  const kept = readStored<unknown>(vaultKey("stalls"), [])
  return Array.isArray(kept) ? (kept as Stall[]) : []
}

/**
 * Watch for the main thread going away, and record it when it does.
 *
 * The watchdog is a timer that expects to be called every `TICK_MS` and
 * notices when it was not. Nothing else can see a freeze from inside: while
 * it lasts no code of ours runs at all, so the only evidence is how late the
 * next thing to run turned out to be.
 */
export function watchForStalls(options: {
  /** What the app is doing, asked for only when something froze. */
  doing: () => string
  /** Somewhere to say so. The status line, so a freeze is visible without devtools. */
  onStall: (stall: Stall) => void
}): void {
  describe = options.doing
  onStall = options.onStall

  let last = performance.now()
  setInterval(() => {
    const now = performance.now()
    const late = now - last - TICK_MS
    last = now
    // A hidden tab has its timers throttled on purpose, which is not a
    // freeze and would otherwise be recorded as one every few seconds.
    if (late < STALL_MS || document.visibilityState === "hidden") return

    const stall: Stall = {
      at: new Date().toISOString(),
      ms: Math.round(late),
      waiting: waitingNow(),
      recent: finished,
      doing: describe(),
    }
    finished = []
    writeStored(vaultKey("stalls"), [...recentStalls(), stall].slice(-KEPT))
    // In a build with devtools, this is where the detail is.
    console.warn(
      `nib: the window did not answer for ${(stall.ms / 1000).toFixed(1)}s`,
      stall,
    )
    onStall?.(stall)
  }, TICK_MS)

  // A handle for reading the record back where devtools are available, and
  // for a check to drive.
  Object.assign(window, { __stalls: recentStalls })
}

/** What to show for a freeze in one line: how long, and what it was waiting on. */
export function describeStall(stall: Stall): string {
  const seconds = `${(stall.ms / 1000).toFixed(1)}s`
  if (stall.waiting.length) return `froze ${seconds} waiting on ${stall.waiting.join(", ")}`
  if (stall.recent.length) return `froze ${seconds} after ${stall.recent.join(", ")}`
  return `froze ${seconds}`
}
