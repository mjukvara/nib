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
import { linkClose } from "./wikilink"

type Edits = Rewrite["edits"]
/** What to change in a text, for the links in it that lead to the renamed note. */
type FindLinks = (text: string) => Edits

/** The undo history of a note, where `relink` can replace it. */
const undoable = new Compartment()
export const undoableHistory: Extension = undoable.of(history())

/** An event of the history, as the change from the text before it to the one after. */
interface Step {
  before: EditorState
  after: EditorState
  changes: ChangeSet
}

/** A step, with the links in the text before it and after it. */
interface LinkedStep {
  step: Step
  before: Edits
  after: Edits
}

/** What can be undone and what can be done again, the nearest first. */
interface History {
  done: LinkedStep[]
  undone: LinkedStep[]
}

/**
 * The transactions that change links in an open note, for a note they lead to
 * that was renamed, each marked with `mark`.
 *
 * The change itself is not one to undo. Nor can the history be left to
 * CodeMirror, which carries it over such a change as over one by another
 * author: undoing the typing of a link takes only what was typed, and leaves
 * the new name behind as loose text. So the history is made again, as if the
 * links had led to the new name all along, those that are in the text now and
 * those that undoing or redoing brings back.
 */
export function relink(state: EditorState, find: FindLinks, mark: Annotation<unknown>): Transaction[] {
  const edits = find(state.doc.toString())
  return relinked(state, edits, linksInHistory(state, edits, find), mark)
}

/**
 * The same for a note without such a link in its text, but where undoing or
 * redoing can bring one back. None for any other note.
 */
export function relinkTakenOut(state: EditorState, find: FindLinks, mark: Annotation<unknown>): Transaction[] {
  const past = linksInHistory(state, [], find)
  const any = [...past.done, ...past.undone].some(({ before, after }) => before.length || after.length)
  // The text is looked through last, as that takes the longest.
  return any && !find(state.doc.toString()).length ? relinked(state, [], past, mark) : []
}

function relinked(state: EditorState, edits: Edits, past: History, mark: Annotation<unknown>): Transaction[] {
  const annotations = [mark, Transaction.addToHistory.of(false)]
  if (!past.done.length && !past.undone.length) return [state.update({ changes: edits, annotations })]

  const made = relinkedHistory(state, edits, past)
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

/** The steps of the history of `state`, whose text has the links `edits`. */
function linksInHistory(state: EditorState, edits: Edits, find: FindLinks): History {
  let links = edits
  const done = walk(state, undo).map((step) => {
    const after = links
    links = follow(after, step.changes.invert(step.before.doc), step.before.doc, find)
    return { step, before: links, after }
  })
  links = edits
  const undone = walk(state, redo).map((step) => {
    const before = links
    links = follow(before, step.changes, step.after.doc, find)
    return { step, before, after: links }
  })
  return { done, undone }
}

/** The history that leads to `state` with `edits` made. */
function relinkedHistory(state: EditorState, edits: Edits, { done, undone }: History): unknown {
  const first = done.at(-1)
  const doc = first?.step.before.doc ?? state.doc
  const start = ChangeSet.of(first?.before ?? edits, doc.length)

  let now = EditorState.create({
    doc: start.apply(doc),
    extensions: history(),
  })
  const make = ({ step, before, after }: LinkedStep) => {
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
 * The links in `doc`, the text after a change, from those in the text before
 * it. The whole text is looked through only when the change brought one back,
 * as that takes long in a long note.
 */
function follow(links: Edits, changes: ChangeSet, doc: Text, find: FindLinks): Edits {
  const left = links.flatMap(({ from, to, insert }) => {
    let changed = false
    changes.iterChangedRanges((fromA, toA) => {
      if (fromA < to && toA > from) changed = true
    })
    if (changed) return []
    const [start, end] = [changes.mapPos(from, 1), changes.mapPos(to, -1)]
    // Text put right beside the target is part of it, unless it is a label.
    const line = doc.lineAt(start)
    const closes = () => line.from + linkClose((at) => line.text.charCodeAt(at), start - line.from, line.length) === end
    const linked = doc.sliceString(start - 2, start) === "[[" && (/^\\?\|/.test(doc.sliceString(end, end + 2)) || closes())
    return linked ? [{ from: start, to: end, insert }] : []
  })
  return bringsBack(left, changes, doc, find) ? find(doc.toString()) : left
}

/** Whether there is a link where the text was changed, other than those `left` as they were. */
function bringsBack(left: Edits, changes: ChangeSet, doc: Text, find: FindLinks): boolean {
  let found = false
  changes.iterChangedRanges((_fromA, _toA, fromB, toB) => {
    if (found) return
    const start = doc.lineAt(fromB).from
    for (const { 0: link, index } of doc.sliceString(start, doc.lineAt(toB).to).matchAll(/\[\[.+?\]\]+/g)) {
      const [from, to] = [start + index, start + index + link.length]
      if (to < fromB || from > toB || left.some((edit) => edit.from > from && edit.to < to)) continue
      if (find(link).length) found = true
    }
  })
  return found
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
