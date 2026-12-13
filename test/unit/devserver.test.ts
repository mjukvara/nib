import { afterAll, expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { createServer } from "vite"
import { vault } from "../../server/vault.ts"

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
