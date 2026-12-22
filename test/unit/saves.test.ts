import { expect, test } from "bun:test"
import { Conflict } from "../../src/backend.ts"
import { Saves } from "../../src/saves.ts"

/**
 * `Saves` on a disk held in a map, whose stamps are the text itself. Each
 * write waits for `land` before it reaches the disk, or fails with `refuse`.
 */
function setup() {
  const disk = new Map<string, string>()
  const log: string[] = []
  const waiting: { go: () => void; refuse: (err: unknown) => void }[] = []
  const conflicts: string[] = []
  const saves = new Saves({
    debounce: 1_000_000,
    write: async (note, text, expected) => {
      log.push(`write ${note}`)
      await new Promise<void>((go, refuse) => waiting.push({ go, refuse }))
      if ((disk.get(note) ?? null) !== expected) throw new Conflict(note)
      disk.set(note, text)
      return text
    },
    onSaved: () => {},
    onFailed: () => {},
    onConflict: async (note) => void conflicts.push(note),
  })
  const reached = async () => {
    for (let i = 0; i < 50 && !waiting.length; i++) await Promise.resolve()
    const next = waiting.shift()
    if (!next) throw new Error("no write under way")
    return next
  }
  return {
    saves,
    disk,
    log,
    conflicts,
    land: async () => (await reached()).go(),
    refuse: async (err: unknown) => (await reached()).refuse(err),
    move: (from: string, to: string) => async () => {
      log.push(`move ${from}`)
      disk.set(to, disk.get(from)!)
      disk.delete(from)
      saves.moved(from, to)
    },
  }
}

test("writes go one at a time, each expecting what the one before left", async () => {
  const { saves, disk, log, conflicts, land } = setup()
  saves.typed("a", "one")
  void saves.flush()
  await Promise.resolve()
  saves.typed("a", "one two")
  const done = saves.flush()
  await Promise.resolve()
  expect(log).toEqual(["write a"])
  await land()
  await land()
  await done
  expect(disk.get("a")).toBe("one two")
  expect(conflicts).toEqual([])
  expect(saves.underWay).toBe(false)
})

test("each note keeps its own text, and is busy until it is written", async () => {
  const { saves, disk, land } = setup()
  saves.typed("a", "A")
  saves.typed("b", "B")
  const done = saves.flush()
  await land()
  expect([saves.busy("a"), saves.busy("b"), saves.busy("c")]).toEqual([true, true, false])
  await land()
  await done
  expect([...disk]).toEqual([["a", "A"], ["b", "B"]])
  expect([saves.busy("a"), saves.busy("b")]).toEqual([false, false])
})

test("a move waits for what was typed, and what is typed during it goes to the new name", async () => {
  const { saves, disk, log, conflicts, land, move } = setup()
  saves.typed("a", "one")
  const moved = saves.change(async () => {
    saves.typed("a", "one two")
    void saves.flush()
    await move("a", "b")()
  })
  await land()
  await moved
  const done = saves.flush()
  await land()
  await done
  expect(log).toEqual(["write a", "move a", "write b"])
  expect([...disk]).toEqual([["b", "one two"]])
  expect(conflicts).toEqual([])
})

test("what is typed in a note being deleted is not written", async () => {
  const { saves, disk, log } = setup()
  disk.set("a", "one")
  saves.seen("a", "one")
  await saves.change(async () => {
    saves.typed("a", "one two")
    disk.delete("a")
    saves.gone("a")
  })
  await saves.flush()
  expect(log).toEqual([])
  expect(saves.stamp("a")).toBe(null)
})

test("a change that fails is told to whoever asked, and holds up nothing after it", async () => {
  const { saves, disk, land } = setup()
  await expect(saves.change(() => Promise.reject("taken"))).rejects.toBe("taken")
  saves.typed("a", "one")
  const done = saves.flush()
  await land()
  await done
  expect(disk.get("a")).toBe("one")
})

test("a failed save follows its note, and is tried again with the stamp it had", async () => {
  const { saves, disk, conflicts, land, refuse, move } = setup()
  disk.set("a", "one")
  saves.seen("a", "one")
  saves.typed("a", "mine")
  const failed = saves.flush()
  await refuse("disk full")
  await failed
  expect(saves.unsaved.get("a")).toEqual({ text: "mine", expected: "one", error: "disk full" })

  await saves.change(move("a", "b"))
  expect([...saves.unsaved.keys()]).toEqual(["b"])
  // Changed elsewhere and opened again since: the new stamp must not have the
  // old text written over that change.
  disk.set("b", "theirs")
  saves.seen("b", "theirs")
  saves.retry()
  const done = saves.flush()
  await land()
  await done
  expect(conflicts).toEqual(["b"])
  expect(disk.get("b")).toBe("theirs")
})

test("a failed save is not tried again over newer text", async () => {
  const { saves, disk, log, land, refuse } = setup()
  saves.typed("a", "old")
  const failed = saves.flush()
  await refuse("disk full")
  await failed
  saves.typed("a", "new")
  saves.retry()
  const done = saves.flush()
  await land()
  await done
  expect(log).toEqual(["write a", "write a"])
  expect(disk.get("a")).toBe("new")
  expect(saves.unsaved.size).toBe(0)
})

test("what is typed while nib rewrites the note gets the same change, and is saved on top of it", async () => {
  const { saves, disk, conflicts, land } = setup()
  disk.set("a", "old")
  saves.seen("a", "old")
  const change = (text: string) => text.replace("old", "new")
  await saves.change(async () => {
    saves.typed("a", "old and on")
    disk.set("a", "new")
    expect(saves.rewritten("a", "old", "new", change)).toBe(true)
  })
  const done = saves.flush()
  await land()
  await done
  expect(disk.get("a")).toBe("new and on")
  expect(conflicts).toEqual([])
})

test("so does what an earlier save failed to write", async () => {
  const { saves, disk, conflicts, land, refuse } = setup()
  disk.set("a", "old")
  saves.seen("a", "old")
  saves.typed("a", "old and on")
  const failed = saves.flush()
  await refuse("disk full")
  await failed
  disk.set("a", "new")
  saves.rewritten("a", "old", "new", (text) => text.replace("old", "new"))
  saves.retry()
  const done = saves.flush()
  await land()
  await done
  expect(disk.get("a")).toBe("new and on")
  expect(conflicts).toEqual([])
})

test("a note another program changed before nib rewrote it is left to clash", () => {
  const { saves } = setup()
  saves.seen("a", "old")
  saves.typed("a", "old and on")
  expect(saves.rewritten("a", "theirs", "theirs, new", (text) => text.replace("old", "new"))).toBe(false)
  expect(saves.rewritten("never seen", null, "new", (text) => text)).toBe(false)
  expect(saves.takeAll()).toEqual([{ note: "a", text: "old and on", expected: "old" }])
})

test("a page that is leaving is handed what is typed, with the stamps, once", async () => {
  const { saves, log } = setup()
  saves.seen("a", "one")
  saves.typed("a", "one two")
  saves.typed("b", "new")
  expect(saves.takeAll()).toEqual([
    { note: "a", text: "one two", expected: "one" },
    { note: "b", text: "new", expected: null },
  ])
  expect(saves.takeAll()).toEqual([])
  await saves.flush()
  expect(log).toEqual([])
})

test("nothing typed in one vault is written into the next", async () => {
  const { saves, log, refuse } = setup()
  saves.typed("a", "failed")
  const failed = saves.flush()
  await refuse("disk full")
  await failed
  saves.typed("b", "waiting")
  saves.clear()
  saves.retry()
  await saves.flush()
  expect(log).toEqual(["write a"])
  expect([saves.unsaved.size, saves.underWay, saves.stamp("a")]).toEqual([0, false, null])
})
