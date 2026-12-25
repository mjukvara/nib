import { expect, test } from "bun:test"
import type { Index, Links } from "../../src/backend.ts"
import { Vault } from "../../src/vault.ts"

/** A vault whose reads are answered by hand, in any order, numbered from 0 as they begin. */
function vaultRead() {
  const indexes: PromiseWithResolvers<Index>[] = []
  const linkReads: (PromiseWithResolvers<Links> & { notes: string[] })[] = []
  const vault = new Vault({
    index: () => {
      const read = Promise.withResolvers<Index>()
      indexes.push(read)
      return read.promise
    },
    links: (notes) => {
      const read = Promise.withResolvers<Links>()
      linkReads.push({ ...read, notes })
      return read.promise
    },
  })
  /** Read the index and have it answered at once. */
  const read = (...notes: string[]) => {
    const landed = vault.readIndex()
    indexes.at(-1)!.resolve({ notes, folders: [] })
    return landed
  }
  return { vault, indexes, linkReads, read }
}

/** Notes that each link to, and are tagged with, one word. */
const found = (words: Record<string, string>): Links => {
  const each = () => Object.fromEntries(Object.entries(words).map(([note, word]) => [note, [word]]))
  return { links: each(), tags: each() }
}

test("an index read that began earlier does not replace a later one", async () => {
  const { vault, indexes } = vaultRead()
  const [early, late] = [vault.readIndex(), vault.readIndex()]
  indexes[1]!.resolve({ notes: ["new"], folders: ["f"] })
  expect(await late).toBe(true)
  indexes[0]!.resolve({ notes: ["old"], folders: [] })
  expect(await early).toBe(false)
  expect(vault.notes).toEqual(["new"])
  expect(vault.folders).toEqual(["f"])
})

test("reads answered in the order they began each count", async () => {
  const { vault, read } = vaultRead()
  expect(await read("a")).toBe(true)
  expect(await read("a", "b")).toBe(true)
  expect(vault.has("b")).toBe(true)
})

test("a later read that fails leaves room for an earlier one", async () => {
  const { vault, indexes } = vaultRead()
  const [early, late] = [vault.readIndex(), vault.readIndex()]
  indexes[1]!.reject("busy")
  await expect(late).rejects.toBe("busy")
  indexes[0]!.resolve({ notes: ["a"], folders: [] })
  expect(await early).toBe(true)
  expect(vault.notes).toEqual(["a"])
})

test("a note read on its own keeps its links when a read of all that began before lands", async () => {
  const { vault, linkReads, read } = vaultRead()
  await read("a", "b")
  const all = vault.readLinks()
  expect(linkReads[0]!.notes).toEqual(["a", "b"])
  const alone = vault.readLinks(["a"])
  linkReads[1]!.resolve(found({ a: "new" }))
  await alone
  linkReads[0]!.resolve(found({ a: "old", b: "old" }))
  await all
  expect(vault.links).toEqual({ a: ["new"], b: ["old"] })
  expect(vault.tags).toEqual({ a: ["new"], b: ["old"] })
})

test("a note that lost its last link does not get it back from an earlier read", async () => {
  const { vault, linkReads } = vaultRead()
  const all = vault.readLinks()
  const alone = vault.readLinks(["a"])
  linkReads[1]!.resolve(found({}))
  await alone
  linkReads[0]!.resolve(found({ a: "old" }))
  await all
  expect(vault.links).toEqual({})
})

test("a read of every note's links replaces what was read on its own before it began", async () => {
  const { vault, linkReads } = vaultRead()
  const alone = vault.readLinks(["a"])
  linkReads[0]!.resolve(found({ a: "old" }))
  await alone
  const all = vault.readLinks()
  linkReads[1]!.resolve(found({ b: "new" }))
  await all
  expect(vault.links).toEqual({ b: ["new"] })
})

test("links read earlier, of all or of one, do not replace those of a later read of all", async () => {
  const { vault, linkReads } = vaultRead()
  const early = [vault.readLinks(), vault.readLinks(["a"])]
  const late = vault.readLinks()
  linkReads[2]!.resolve(found({ a: "new" }))
  expect(await late).toBe(true)
  linkReads[0]!.resolve(found({ a: "old", gone: "old" }))
  linkReads[1]!.resolve(found({ a: "old" }))
  expect(await Promise.all(early)).toEqual([false, false])
  expect(vault.links).toEqual({ a: ["new"] })
})

test("a note read on its own twice keeps what the later read brought", async () => {
  const { vault, linkReads } = vaultRead()
  const [early, late] = [vault.readLinks(["a", "b"]), vault.readLinks(["a"])]
  linkReads[1]!.resolve(found({ a: "new" }))
  await late
  linkReads[0]!.resolve(found({ a: "old", b: "old" }))
  await early
  expect(vault.links).toEqual({ a: ["new"], b: ["old"] })
  expect(vault.tags).toEqual({ a: ["new"], b: ["old"] })
})

test("links being read can be waited for, also when they fail", async () => {
  const { vault, linkReads } = vaultRead()
  expect(vault.readingLinks).toBe(false)
  const read = vault.readLinks(["a"])
  expect(vault.readingLinks).toBe(true)
  const settled = vault.linksSettled()
  linkReads[0]!.reject("busy")
  await expect(read).rejects.toBe("busy")
  await settled
  expect(vault.readingLinks).toBe(false)
})

test("nothing read of one vault is kept in the next", async () => {
  const { vault, indexes, linkReads, read } = vaultRead()
  await read("a")
  vault.moved("a", "b")
  const reads = [vault.readIndex(), vault.readLinks(), vault.readLinks(["a"])]
  vault.clear()
  expect([vault.notes, vault.links, vault.nameNow("a")]).toEqual([[], {}, "a"])
  indexes[1]!.resolve({ notes: ["a"], folders: [] })
  linkReads[0]!.resolve(found({ a: "old" }))
  linkReads[1]!.resolve(found({ a: "old" }))
  expect(await Promise.all(reads)).toEqual([false, false, false])
  expect([vault.notes, vault.links, vault.tags]).toEqual([[], {}, {}])
  await read("c")
  expect(vault.notes).toEqual(["c"])
})

test("a moved note's old name leads to it until the vault is read after the move", async () => {
  const { vault, indexes, read } = vaultRead()
  await read("a")
  vault.moving(["a"])
  expect(vault.isMoving("a")).toBe(true)
  vault.moved("a", "b")
  const during = vault.readIndex()
  vault.moveDone([["a", "b"]])
  expect(vault.isMoving("a")).toBe(false)
  indexes[1]!.resolve({ notes: ["b"], folders: [] })
  await during
  // The links that name it were still being updated when that read began.
  expect(vault.nameNow("a")).toBe("b")

  const failing = vault.readIndex()
  indexes[2]!.reject("busy")
  await expect(failing).rejects.toBe("busy")
  expect(vault.nameNow("a")).toBe("b")

  await read("b")
  expect(vault.nameNow("a")).toBe("a")
})

test("an old name leads through several moves, there and back too", () => {
  const { vault } = vaultRead()
  vault.moved("a", "b")
  vault.moved("b", "c")
  expect(vault.nameNow("a")).toBe("c")
  vault.moved("c", "a")
  expect(vault.nameNow("b")).toBe("a")
  expect(vault.nameNow("a")).toBe("a")
})

test("a move that failed leads nowhere, and a new note takes back an old name", () => {
  const { vault } = vaultRead()
  vault.moving(["a"])
  vault.moveDone([["a", "b"]])
  expect([vault.nameNow("a"), vault.isMoving("a")]).toEqual(["a", false])
  vault.moved("a", "b")
  vault.made("a")
  expect(vault.nameNow("a")).toBe("a")
})

test("a note that is followed is found after the vault is read, through moves made since", async () => {
  const { vault, read } = vaultRead()
  await read("a", "other")
  vault.moving(["a"])
  const before = vault.follow("a")
  vault.moved("a", "b")
  const during = vault.follow("a")
  vault.moveDone([["a", "b"]])
  await read("b", "other")
  expect(vault.nameNow("a")).toBe("a")
  expect([before(), during()]).toEqual(["b", "b"])

  // A new note with the old name is another one, and moves on its own.
  vault.made("a")
  const another = vault.follow("a")
  vault.moved("a", "c")
  vault.moved("b", "a")
  expect([before(), during(), another()]).toEqual(["a", "a", "c"])

  // Nor is a note of the next vault the one that was followed.
  vault.clear()
  vault.moved("a", "d")
  expect([before(), another()]).toEqual(["a", "c"])
})

test("deleted notes go with their links and tags when the vault cannot be read", async () => {
  const { vault, linkReads, read } = vaultRead()
  await read("a", "b")
  const links = vault.readLinks()
  linkReads[0]!.resolve(found({ a: "x", b: "y" }))
  await links
  const before = vault.notes
  vault.without(["a"])
  expect([vault.notes, vault.links, vault.tags]).toEqual([["b"], { b: ["y"] }, { b: ["y"] }])
  expect(before).toEqual(["a", "b"])
})

test("a deleted note is not brought back by a read that began before, but by one that began after", async () => {
  const { vault, indexes, linkReads, read } = vaultRead()
  await read("a", "b")
  const early = [vault.readIndex(), vault.readLinks(), vault.readLinks(["a"])]
  vault.without(["a"])
  indexes[1]!.resolve({ notes: ["a", "b", "c"], folders: [] })
  linkReads[0]!.resolve(found({ a: "old", b: "new" }))
  linkReads[1]!.resolve(found({ a: "old" }))
  await Promise.all(early)
  expect([vault.notes, vault.links, vault.tags]).toEqual([["b", "c"], { b: ["new"] }, { b: ["new"] }])

  await read("a", "b")
  const again = vault.readLinks()
  linkReads[2]!.resolve(found({ a: "again" }))
  await again
  expect([vault.notes, vault.links]).toEqual([["a", "b"], { a: ["again"] }])
})
