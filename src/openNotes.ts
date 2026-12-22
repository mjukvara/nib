/**
 * The open notes: their tabs, and where the text of each is.
 *
 * What holds, and `test/unit/openNotes.test.ts` checks:
 *
 * - `current` is the note asked for last, `loaded` the one whose text the
 *   editor has. They differ while the one asked for is read, and stay so when
 *   it cannot be. What is typed is always the loaded note's.
 * - `loaded` is null when the text in the editor is no note's: before the
 *   first is shown, and once the one there was closed or deleted.
 * - A note's text is in one place here: in the editor, or held for its tab. A
 *   tab whose note has neither is read from disk when it is shown.
 * - Only a note with a tab is held. The loaded one can be without, when the
 *   note asked for took its tab, and is let go of as that one is shown.
 * - A note has one tab at most, and only a note with a tab is pinned.
 * - Everything here is under the name the note has on disk. What was known of
 *   another note by a name goes when a note is moved to that name.
 *
 * `State` is what the editor needs to show a note as it was left.
 */
export class OpenNotes<State> {
  private strip: string[] = []
  private pins: string[] = []
  /**
   * Reading a note again on every switch of tabs would work, but it would
   * throw away the undo history each time.
   */
  private readonly held = new Map<string, State>()
  private inEditor: string | null = null
  private asked: string
  private turns = 0

  constructor(current: string) {
    this.asked = current
  }

  /** The notes with a tab, in the order of the tabs. */
  get tabs(): readonly string[] {
    return this.strip
  }

  /** The tabs that opening more notes never closes. */
  get pinned(): readonly string[] {
    return this.pins.filter((note) => this.strip.includes(note))
  }

  get current(): string {
    return this.asked
  }

  get loaded(): string | null {
    return this.inEditor
  }

  /** Changes whenever a note is asked for, so that a slow one can tell that it is not the last. */
  get turn(): number {
    return this.turns
  }

  /** The state held for a note's tab. The loaded note's is in the editor instead. */
  heldState(note: string): State | undefined {
    return this.held.get(note)
  }

  /** Whether the note's text is here, in the editor or held. */
  has(note: string): boolean {
    return note === this.inEditor || this.held.has(note)
  }

  /** Every note whose text is here. */
  withText(): string[] {
    return this.inEditor === null ? [...this.held.keys()] : [this.inEditor, ...this.held.keys()]
  }

  /** The tabs and pins from before a restart. */
  restore(tabs: string[], pinned: string[]) {
    this.strip = [...new Set(tabs)]
    this.pins = pinned
  }

  /**
   * Decide which tab a note is about to be shown in.
   *
   * A note that is already open is shown in the tab holding it. Otherwise it
   * takes over the tab that is showing, unless a new one was asked for.
   */
  place(note: string, newTab: boolean) {
    if (this.strip.includes(note)) return
    const showing = this.strip.indexOf(this.asked)
    const next = [...this.strip]
    if (showing < 0) next.push(note)
    // Next to the one it was opened from, not at the far end.
    else if (newTab) next.splice(showing + 1, 0, note)
    else next[showing] = note
    this.strip = next
  }

  /** The note is to be shown once it is read. Returns its turn. */
  ask(note: string): number {
    this.asked = note
    return ++this.turns
  }

  /**
   * The note is in the editor now. `leaving` is the state of the one that was,
   * held for its tab unless that was closed or taken over.
   */
  show(note: string, leaving: State) {
    if (this.inEditor !== null && this.strip.includes(this.inEditor)) this.held.set(this.inEditor, leaving)
    this.inEditor = note
    this.held.delete(note)
    // An address typed by hand can name a note no tab is holding.
    if (!this.strip.includes(note)) this.strip = [...this.strip, note]
    this.pins = [...this.pinned]
  }

  /** Change the state held for a note's tab, if there is one. */
  changeHeld(note: string, change: (state: State) => State) {
    const state = this.held.get(note)
    if (state !== undefined) this.held.set(note, change(state))
  }

  /** Read the note from disk when it is next shown, if it is not in the editor. */
  drop(note: string) {
    this.held.delete(note)
  }

  /** The note was deleted: its text is no note's. Its tab stays until it is closed. */
  forget(note: string) {
    this.held.delete(note)
    if (note === this.inEditor) this.inEditor = null
  }

  /**
   * Close the notes' tabs. One that was left for a note still being read stays
   * in the editor until that is shown, as what is typed there is still its.
   */
  close(...notes: string[]) {
    this.strip = this.strip.filter((tab) => !notes.includes(tab))
    this.pins = this.pins.filter((tab) => !notes.includes(tab))
    for (const note of notes) {
      if (note === this.asked) this.forget(note)
      else this.drop(note)
    }
  }

  /**
   * Past `limit`, close the tabs looked at longest ago, never the current one
   * or a pinned one. `looked` is the notes looked at, latest first; one not
   * among them counts as longest ago, and of those the leftmost goes first.
   */
  closeOldest(limit: number, looked: string[]) {
    const age = (tab: string) => {
      const at = looked.indexOf(tab)
      return at < 0 ? Number.POSITIVE_INFINITY : at
    }
    while (this.strip.length > limit) {
      const closable = this.strip.filter((tab) => tab !== this.asked && !this.pins.includes(tab))
      if (!closable.length) return
      this.close(closable.reduce((oldest, tab) => (age(tab) > age(oldest) ? tab : oldest)))
    }
  }

  togglePin(note: string) {
    this.pins = this.pins.includes(note) ? this.pins.filter((tab) => tab !== note) : [...this.pins, note]
  }

  /** Put the tabs in this order. */
  reorder(order: string[]) {
    this.strip = order
  }

  /**
   * Move the current note's tab along the strip, and say whether it moved.
   *
   * Clamped rather than wrapped, unlike stepping between tabs: a tab pushed
   * off one end and back on the other is a tab lost track of, and the end of
   * the strip is where a hand doing this is aiming anyway.
   */
  shift(step: number): boolean {
    const from = this.strip.indexOf(this.asked)
    if (from < 0) return false
    const to = Math.min(Math.max(from + step, 0), this.strip.length - 1)
    if (to === from) return false
    const next = this.strip.filter((tab) => tab !== this.asked)
    next.splice(to, 0, this.asked)
    this.strip = next
    return true
  }

  /**
   * The note is called `to` on disk now. A note open under that name already
   * was one that did not exist, so its text and its tab give way.
   */
  moved(from: string, to: string) {
    if (from === to) return
    const state = this.held.get(from)
    this.forget(to)
    this.held.delete(from)
    if (state !== undefined) this.held.set(to, state)
    if (this.inEditor === from) this.inEditor = to
    if (this.asked === from) this.asked = to
    if (!this.strip.includes(from)) return
    const follow = (notes: string[]) =>
      notes.filter((note) => note !== to).map((note) => (note === from ? to : note))
    this.strip = follow(this.strip)
    this.pins = follow(this.pins)
  }

  /** Another vault is open, and nothing here is about its notes. A note still being read is not to be shown. */
  clear() {
    this.turns++
    this.strip = []
    this.pins = []
    this.held.clear()
    this.inEditor = null
  }
}
