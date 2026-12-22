import { Conflict } from "./backend"

/** What did not reach the disk of a note, and why. */
export interface Unsaved {
  text: string
  /**
   * What that write took the note on disk to look like. Opening the note
   * again moves its stamp on, and trying again with that one would write over
   * a change made elsewhere without asking.
   */
  expected: string | null
  error: string
}

interface Options {
  /** Write a note that should look like `expected` on disk, and say what it looks like then. */
  write: (note: string, text: string, expected: string | null) => Promise<string>
  onSaved: (note: string) => void
  onFailed: (error: string) => void
  /** The note was changed somewhere else too. Nothing more is written until this settles. */
  onConflict: (note: string, text: string) => Promise<void>
  /** How long typing has to pause before it is written. */
  debounce: number
}

/**
 * What is typed, on its way to disk, and what the notes there look like.
 *
 * What holds, and `test/unit/saves.test.ts` checks:
 *
 * - One thing at a time. A write says what the note looked like when last
 *   written, so one sent before the last had answered would find this window's
 *   own change on disk and ask whose to keep. Moves and deletes take their
 *   turn too: a write that met one would find the note gone.
 * - Text typed is in one place until it is on disk: waiting, being written, or
 *   in `unsaved`. A note's text is taken when its write starts, so what is
 *   typed until then goes with it.
 * - Everything known of a note is under the name it has on disk. It follows
 *   a move, and goes with a delete, in the same turn.
 * - While a note is `busy`, what is on disk is older than what was typed, so
 *   it is neither read nor its stamp replaced.
 */
export class Saves {
  /** What is typed and not yet handed to a write, by note. */
  private readonly pending = new Map<string, string>()
  /** The note being written right now, if any. */
  private writing: string | null = null
  /** Everything asked for so far, settled once all of it is done. */
  private turns: Promise<void> = Promise.resolve()
  private timer: ReturnType<typeof setTimeout> | undefined
  /** What each note looked like on disk when it was last read or written; null for no note. */
  private readonly stamps = new Map<string, string | null>()
  private readonly failed = new Map<string, Unsaved>()

  constructor(private readonly options: Options) {}

  /** What did not reach the disk, by note, until a later save of the note does. */
  get unsaved(): ReadonlyMap<string, Unsaved> {
    return this.failed
  }

  /** Whether anything typed is waiting to be written, or being written. */
  get underWay(): boolean {
    return this.pending.size > 0 || this.writing !== null
  }

  /** Whether the note has text that disk does not have yet, other than in `unsaved`. */
  busy(note: string): boolean {
    return this.pending.has(note) || this.writing === note
  }

  stamp(note: string): string | null {
    return this.stamps.get(note) ?? null
  }

  /** The notes that have been read or written here. */
  known(): Iterable<string> {
    return this.stamps.keys()
  }

  /** The note was read, or written past the queue, and looks like this on disk. */
  seen(note: string, stamp: string | null) {
    this.stamps.set(note, stamp)
  }

  /** Write `text` to the note once typing pauses. */
  typed(note: string, text: string) {
    this.pending.set(note, text)
    clearTimeout(this.timer)
    this.timer = setTimeout(() => void this.flush(), this.options.debounce)
  }

  /**
   * Write what is typed, and settle once it and everything asked for before it
   * is done, also when nothing more is to be written.
   */
  flush(): Promise<void> {
    clearTimeout(this.timer)
    this.timer = undefined
    if (this.pending.size) {
      this.turns = this.turns.then(async () => {
        for (const note of [...this.pending.keys()]) {
          const text = this.pending.get(note)
          if (text === undefined) continue
          this.pending.delete(note)
          await this.write(note, text, this.stamp(note))
        }
      })
    }
    return this.turns
  }

  /**
   * Write what is typed and then move or delete notes, with no write in
   * between or meanwhile. `change` calls `moved` or `gone` before it settles.
   */
  change<T>(change: () => Promise<T>): Promise<T> {
    const done = this.flush().then(change)
    this.turns = done.then(
      () => {},
      () => {},
    )
    return done
  }

  /** Try what failed once more, but not where newer text of the note is to be written, or was by then. */
  retry() {
    for (const [note, failed] of this.failed) {
      this.turns = this.turns.then(() =>
        this.failed.get(note) === failed && !this.pending.has(note)
          ? this.write(note, failed.text, failed.expected)
          : undefined,
      )
    }
  }

  private async write(note: string, text: string, expected: string | null) {
    this.writing = note
    try {
      this.wrote(note, await this.options.write(note, text, expected))
      this.options.onSaved(note)
    } catch (err) {
      if (err instanceof Conflict) await this.options.onConflict(note, text)
      else this.fail(note, text, expected, err)
    } finally {
      this.writing = null
    }
  }

  /** The note is on disk as it was typed. */
  wrote(note: string, stamp: string) {
    this.stamps.set(note, stamp)
    this.failed.delete(note)
  }

  /** What was typed in the note is given up for what is on disk. */
  givenUp(note: string, stamp: string | null) {
    this.stamps.set(note, stamp)
    this.failed.delete(note)
    this.pending.delete(note)
  }

  fail(note: string, text: string, expected: string | null, err: unknown) {
    this.failed.set(note, { text, expected, error: String(err) })
    this.options.onFailed(String(err))
  }

  /** The note is called `to` on disk now. Its text is the same, and so its stamp. */
  moved(from: string, to: string) {
    for (const byNote of [this.pending, this.stamps, this.failed] as Map<string, unknown>[]) {
      const known = byNote.get(from)
      const had = byNote.delete(from)
      if (had) byNote.set(to, known)
      else byNote.delete(to)
    }
  }

  /**
   * nib itself changed the note on disk, by `rewrite`, from what looked like
   * `was` to what looks like `now`. What is typed and not there yet is changed
   * the same way, and goes on top of it. Returns false, with nothing done, when
   * what is known here is not the note as it was, but as another program left
   * it or as it is now.
   */
  rewritten(note: string, was: string | null, now: string, rewrite: (text: string) => string): boolean {
    if (!this.stamps.has(note) || this.stamp(note) !== was) return false
    this.stamps.set(note, now)
    const typed = this.pending.get(note)
    if (typed !== undefined) this.pending.set(note, rewrite(typed))
    const failed = this.failed.get(note)
    if (failed?.expected === was) {
      this.failed.set(note, { ...failed, text: rewrite(failed.text), expected: now })
    }
    return true
  }

  /** The note was deleted, and what was typed in it meanwhile with it. */
  gone(note: string) {
    for (const byNote of [this.pending, this.stamps, this.failed]) byNote.delete(note)
  }

  /** Another vault is open, and nothing known here is about its notes. */
  clear() {
    clearTimeout(this.timer)
    for (const byNote of [this.pending, this.stamps, this.failed]) byNote.clear()
  }

  /** Hand over what is typed to a page that is leaving, which cannot wait for a turn. */
  takeAll(): { note: string; text: string; expected: string | null }[] {
    const all = [...this.pending].map(([note, text]) => ({ note, text, expected: this.stamp(note) }))
    this.pending.clear()
    return all
  }
}
