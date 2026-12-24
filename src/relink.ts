import { history, historyField, isolateHistory, redo, undo, undoDepth } from "@codemirror/commands"
import {
  type Annotation,
  ChangeSet,
  type ChangeSpec,
  Compartment,
  EditorState,
  type Extension,
  type Text,
  Transaction,
} from "@codemirror/state"
import type { Rewrite } from "./rewrite"

type Edits = Rewrite["edits"]

/** The undo history of a note, where `relink` can replace it. */
const undoable = new Compartment()
export const undoableHistory: Extension = undoable.of(history())

/** An event of the history, as the change from the text before it to the one after. */
interface Step {
  before: EditorState
  after: EditorState
  changes: ChangeSet
}

/**
 * The transactions that change links in an open note, for a note they lead to
 * that was renamed, each marked with `mark`.
 *
 * The change itself is not one to undo. Nor can the history be left to
 * CodeMirror, which carries it over such a change as over one by another
 * author: undoing the typing of a link takes only what was typed, and leaves
 * the new name behind as loose text. So the history is made again, as if the
 * links had led to the new name all along.
 */
export function relink(state: EditorState, edits: Edits, mark: Annotation<unknown>): Transaction[] {
  const annotations = [mark, Transaction.addToHistory.of(false)]
  const steps = edits.length ? { done: walk(state, undo), undone: walk(state, redo) } : { done: [], undone: [] }
  if (!steps.done.length && !steps.undone.length) return [state.update({ changes: edits, annotations })]

  const made = relinkedHistory(state, edits, steps.done, steps.undone)
  // A field takes a new first value only where there was none.
  const without = state.update({ changes: edits, effects: undoable.reconfigure([]), annotations })
  const again = [history(), historyField.init(() => made)]
  return [without, without.state.update({ effects: undoable.reconfigure(again), annotations })]
}

/** Undo or redo all there is, on the text and its history alone, and give each step. */
function walk(state: EditorState, command: typeof undo): Step[] {
  let now = EditorState.create({
    doc: state.doc,
    selection: state.selection,
    extensions: [history(), historyField.init(() => state.field(historyField))],
  })
  const steps: Step[] = []
  const dispatch = (tr: Transaction) => {
    steps.push(
      command === undo
        ? { before: tr.state, after: tr.startState, changes: tr.changes.invert(tr.startState.doc) }
        : { before: tr.startState, after: tr.state, changes: tr.changes },
    )
    now = tr.state
  }
  while (command({ state: now, dispatch }));
  return steps
}

/** The history that leads to `state` with `edits` made, from its steps, those nearest to `state` first. */
function relinkedHistory(state: EditorState, edits: Edits, done: Step[], undone: Step[]): unknown {
  // The links as they were in the text at each step, followed from where they
  // are now.
  const at = new Map<Step, { before: Edits; after: Edits }>()
  let links = edits
  for (const step of done) {
    const before = follow(links, step.changes.invert(step.before.doc), step.before.doc)
    at.set(step, { before, after: links })
    links = before
  }
  const first = done.at(-1)?.before ?? state
  const start = ChangeSet.of(links, first.doc.length)
  links = edits
  for (const step of undone) {
    const after = follow(links, step.changes, step.after.doc)
    at.set(step, { before: links, after })
    links = after
  }

  let now = EditorState.create({
    doc: start.apply(first.doc),
    extensions: history(),
  })
  const make = (step: Step) => {
    const { before, after } = at.get(step)!
    const was = ChangeSet.of(before, step.before.doc.length)
    const is = ChangeSet.of(after, step.after.doc.length)
    // What undoing the step goes back to.
    now = now.update({ selection: step.before.selection.map(was), annotations: Transaction.addToHistory.of(false) }).state
    now = now.update({
      changes: withoutSame(was.invert(step.before.doc).compose(step.changes).compose(is), now.doc),
      selection: step.after.selection.map(is),
      // Each a step of its own, however soon after the last, and what is typed next too.
      annotations: isolateHistory.of("full"),
    }).state
  }
  ;[...done].reverse().forEach(make)
  const depth = undoDepth(now)
  undone.forEach(make)
  while (undoDepth(now) > depth) undo({ state: now, dispatch: (tr) => (now = tr.state) })
  return now.field(historyField)
}

/**
 * The links a change left as they were, by where they are in `doc`, the text
 * after it. One it made, took away or gave another target is not among them.
 */
function follow(links: Edits, changes: ChangeSet, doc: Text): Edits {
  return links.flatMap(({ from, to, insert }) => {
    let changed = false
    changes.iterChangedRanges((fromA, toA) => {
      if (fromA < to && toA > from) changed = true
    })
    if (changed) return []
    const [start, end] = [changes.mapPos(from, 1), changes.mapPos(to, -1)]
    // Text put right beside the target is part of it, unless it is a label.
    const linked = doc.sliceString(start - 2, start) === "[[" && /^(\]\]|\|)/.test(doc.sliceString(end, end + 2))
    return linked ? [{ from: start, to: end, insert }] : []
  })
}

/** `changes` to `doc`, less the text it would replace with the same. */
function withoutSame(changes: ChangeSet, doc: Text): ChangeSpec {
  const specs: ChangeSpec[] = []
  changes.iterChanges((from, to, _fromB, _toB, inserted) => {
    const [old, insert] = [doc.sliceString(from, to), inserted.toString()]
    const most = Math.min(old.length, insert.length)
    let start = 0
    while (start < most && old[start] === insert[start]) start++
    let end = 0
    while (end < most - start && old[old.length - 1 - end] === insert[insert.length - 1 - end]) end++
    if (start + end === old.length && old.length === insert.length) return
    specs.push({ from: from + start, to: to - end, insert: insert.slice(start, insert.length - end) })
  }, true)
  return specs
}
