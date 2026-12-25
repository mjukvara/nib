import type { Index, LinkMap, Links, TagMap } from "./backend"

interface Options {
  /** Walk the vault. */
  index: () => Promise<Index>
  /** Read the links and tags of these notes. */
  links: (notes: string[]) => Promise<Links>
}

/**
 * What was last read of the vault: its notes and folders, the links and tags
 * in its notes, and the moves that were not read back yet.
 *
 * What holds, and `test/unit/vault.test.ts` checks:
 *
 * - Reads overlap, and can be answered in any order. What counts is when one
 *   began: it never replaces what a read that began after it brought.
 * - That goes note by note for links and tags, since a note that changed is
 *   read on its own, also while every note is being read.
 * - A deleted note is not brought back by a read that began before `without`
 *   took it out, though what else that read brings counts.
 * - Nothing read of one vault is kept in the next, also when it is answered
 *   after that was opened.
 * - What is here is only replaced, never changed in place: what is worked out
 *   from a list or a map is kept for as long as that is the same one.
 * - A moved note's old name leads to it until a read that began after the move
 *   was done, links and all, has landed. Until then the old name can still be
 *   in the tree, the palette or a link. If that read fails, it goes on doing so.
 * - A note that is followed is found by the name it has, however many moves and
 *   reads later, and not taken for a new note with its old name.
 */
export class Vault {
  private noteList: string[] = []
  private folderList: string[] = []
  private linkMap: LinkMap = {}
  private tagMap: TagMap = {}

  /** Counts reads as they begin, so a higher number is a later one. */
  private clock = 0
  /** The read that `notes` and `folders` are from. */
  private indexRead = 0
  /** The notes taken out by hand, and the last read to begin before that. */
  private readonly deleted = new Map<string, number>()
  /** The last read of every note's links that landed. */
  private linksRead = 0
  /** The notes whose links are from a later read than that, and which. */
  private readonly readAlone = new Map<string, number>()
  /** Reads of links still running, settled once what they bring is here. */
  private readonly linkReads = new Set<Promise<unknown>>()

  /** The names of notes being moved, from before the move is asked for until it is done. */
  private readonly leaving = new Set<string>()
  /** Where moved notes are, by the name they had, and the last read to begin before the move was done. */
  private readonly movedTo = new Map<string, { to: string; done: number }>()
  /** Every move made in this vault, in order, for those who follow a note. */
  private moves: [from: string, to: string][] = []

  constructor(private readonly options: Options) {}

  get notes(): string[] {
    return this.noteList
  }

  /** Including the ones holding no notes. */
  get folders(): string[] {
    return this.folderList
  }

  /** What each note links to, as written there. */
  get links(): LinkMap {
    return this.linkMap
  }

  get tags(): TagMap {
    return this.tagMap
  }

  has(note: string): boolean {
    return this.noteList.includes(note)
  }

  /** Whether the note is there, or was moved there and the vault not read since. */
  expects(note: string): boolean {
    return this.has(note) || [...this.movedTo.values()].some(({ to }) => to === note)
  }

  /** Read the notes and folders. Says whether they are here now, or were out of date by the time they came. */
  async readIndex(): Promise<boolean> {
    const read = ++this.clock
    const { notes, folders } = await this.options.index()
    if (read < this.indexRead) return false
    this.indexRead = read
    for (const [note, last] of this.deleted) if (last < read) this.deleted.delete(note)
    this.noteList = this.deleted.size ? notes.filter((note) => !this.deleted.has(note)) : notes
    this.folderList = folders
    for (const [from, move] of this.movedTo) if (move.done < read) this.movedTo.delete(from)
    return true
  }

  /** Read the links and tags of `only`, or of every note. Says whether any of them were news. */
  readLinks(only?: string[]): Promise<boolean> {
    const read = ++this.clock
    const landed = this.options.links(only ?? this.noteList).then((found) => {
      if (read < this.linksRead) return false
      if (only) this.takeAlone(read, only, found)
      else this.takeAll(read, found)
      return true
    })
    this.linkReads.add(landed)
    void landed.finally(() => this.linkReads.delete(landed)).catch(() => {})
    return landed
  }

  private takeAlone(read: number, notes: string[], { links, tags }: Links) {
    const news = notes.filter((note) => (this.readAlone.get(note) ?? 0) < read)
    for (const note of news) this.readAlone.set(note, read)
    this.linkMap = withNewer(this.linkMap, links, news)
    this.tagMap = withNewer(this.tagMap, tags, news)
  }

  private takeAll(read: number, { links, tags }: Links) {
    this.linksRead = read
    for (const [note, alone] of this.readAlone) if (alone < read) this.readAlone.delete(note)
    this.linkMap = withNewer(links, this.linkMap, this.readAlone.keys())
    this.tagMap = withNewer(tags, this.tagMap, this.readAlone.keys())
  }

  /** Whether links and tags are being read, so that what is here may be behind. */
  get readingLinks(): boolean {
    return this.linkReads.size > 0
  }

  /** Settles once the reads of links under way now have, not ones that begin meanwhile. */
  async linksSettled() {
    await Promise.allSettled([...this.linkReads])
  }

  /** The notes were deleted, and the vault cannot be read to see it. */
  without(gone: string[]) {
    this.noteList = this.noteList.filter((note) => !gone.includes(note))
    this.linkMap = withNewer(this.linkMap, {}, gone)
    this.tagMap = withNewer(this.tagMap, {}, gone)
    for (const note of gone) {
      this.deleted.set(note, this.clock)
      // As if read on its own by now, and found to hold nothing.
      this.readAlone.set(note, this.clock)
    }
  }

  /**
   * The notes are about to be moved. On disk they can be gone before nib hears
   * that they are, so one missing from what is read is no sign of a delete.
   */
  moving(notes: string[]) {
    for (const note of notes) this.leaving.add(note)
  }

  isMoving(note: string): boolean {
    return this.leaving.has(note)
  }

  /** The note is called `to` on disk now. The links to it may still have its old name. */
  moved(from: string, to: string) {
    this.movedTo.delete(to)
    this.movedTo.set(from, { to, done: Number.POSITIVE_INFINITY })
    this.moves.push([from, to])
  }

  /** The moves are over, with the links updated, or failed. */
  moveDone(moves: [from: string, to: string][]) {
    for (const [from, to] of moves) {
      this.leaving.delete(from)
      const move = this.movedTo.get(from)
      if (move?.to === to) move.done = this.clock
    }
  }

  /** What the note shown as `note` is called on disk by now. */
  nameNow(note: string): string {
    for (let move = this.movedTo.get(note); move; move = this.movedTo.get(note)) note = move.to
    return note
  }

  /**
   * Follow the note shown as `note` from now on. What this returns says what it
   * is called on disk by then, however long after: `nameNow` forgets the old
   * name once the vault has been read again, and whoever waits, for a turn or
   * for somebody to choose, can still have that one.
   */
  follow(note: string): () => string {
    const { moves } = this
    let next = moves.length
    note = this.nameNow(note)
    return () => {
      for (; next < moves.length; next++) {
        const [from, to] = moves[next]!
        if (from === note) note = to
      }
      return note
    }
  }

  /** A new note has this name now, whichever had it before. */
  made(note: string) {
    this.movedTo.delete(note)
  }

  /** Another vault is open, and nothing here is about it, nor is what is still being read. */
  clear() {
    this.indexRead = this.linksRead = ++this.clock
    this.deleted.clear()
    this.readAlone.clear()
    this.movedTo.clear()
    // A new list: who follows a note of the vault before keeps the old one.
    this.moves = []
    this.noteList = []
    this.folderList = []
    this.linkMap = {}
    this.tagMap = {}
  }
}

/** `base`, with what `newer` has for `notes`, which may be nothing. */
function withNewer(base: Record<string, string[]>, newer: Record<string, string[]>, notes: Iterable<string>) {
  const next = { ...base }
  for (const note of notes) {
    if (newer[note]) next[note] = newer[note]
    else delete next[note]
  }
  return next
}
