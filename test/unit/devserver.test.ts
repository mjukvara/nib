import { afterAll, expect, test } from "bun:test"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { vault, watchTree } from "../../server/vault.ts"

const root = fileURLToPath(new URL("../..", import.meta.url))
const scratch = mkdtempSync(join(tmpdir(), "nib-devserver-"))
afterAll(() => rmSync(scratch, { recursive: true, force: true }))

// The checks and the screenshots start their servers this way, without
// `vite.config.ts`, so the plugin is all they share with `bun run dev`.
test("a dev server does not watch src-tauri, where Rust's target is", async () => {
  const server = await createServer({
    configFile: false,
    root,
    logLevel: "silent",
    plugins: [vault(join(scratch, "notes"))],
    server: { middlewareMode: true },
  })
  try {
    // Its first scan may be over before `createServer` returns, so its
    // "ready" is not waited for. Instead the scan counts as done once it has
    // reached `src`, which sits beside `src-tauri`, and what it watches has
    // stopped growing for half a second.
    const watched = () => Object.keys(server.watcher.getWatched())
    const size = () =>
      Object.values(server.watcher.getWatched()).reduce((sum, names) => sum + names.length + 1, 0)
    for (let last = -1, still = 0, tries = 0; still < 5 && tries < 400; tries++) {
      await new Promise((wait) => setTimeout(wait, 100))
      const now = watched().includes(join(root, "src")) ? size() : -1
      still = now >= 0 && now === last ? still + 1 : 0
      last = now
    }
    expect(watched()).toContain(join(root, "src"))
    expect(watched().filter((dir) => dir.startsWith(join(root, "src-tauri")))).toEqual([])
  } finally {
    await server.close()
  }
}, 30_000)

/** Watch a new directory, and return what is told of it and a wait for that. */
async function watched(name: string) {
  const dir = join(scratch, name)
  mkdirSync(join(dir, "folder"), { recursive: true })
  const told = new Set<string>()
  const stop = watchTree(dir, (paths) => {
    for (const path of paths ?? []) told.add(path.slice(dir.length + 1))
  })
  // What is written before it has looked at a directory is not told of, so
  // write in both until it tells of that.
  const probes = ["probe.md", "folder/probe.md"]
  for (let tries = 0; tries < 200 && !probes.every((name) => told.has(name)); tries++) {
    for (const name of probes) writeFileSync(join(dir, name), `${tries}\n`)
    // Longer than the watch waits for quiet, or it would never tell.
    await Bun.sleep(200)
  }
  const tells = async (names: string[]) => {
    for (let tries = 0; tries < 100 && !names.every((name) => told.has(name)); tries++) await Bun.sleep(50)
    const missing = names.filter((name) => !told.has(name))
    told.clear()
    return { missing }
  }
  return { dir, tells, stop }
}

// Bun drops some of the events that come within a millisecond of each other, so
// a note written just after another went unseen until something else changed.
test("the dev server hears of every note in a burst", async () => {
  const { dir, tells, stop } = await watched("burst")
  try {
    const names = Array.from({ length: 30 }, (_, i) => `${i % 2 ? "folder/" : ""}note ${i}.md`)
    for (const text of ["made\n", "written again\n"]) {
      for (const name of names) writeFileSync(join(dir, name), text)
      expect(await tells(names)).toEqual({ missing: [] })
    }
    for (const name of names) rmSync(join(dir, name))
    expect(await tells(names)).toEqual({ missing: [] })
  } finally {
    stop()
  }
}, 30_000)
