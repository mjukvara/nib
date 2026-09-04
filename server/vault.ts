import { mkdir, readdir, readFile, writeFile } from "node:fs/promises"
import { dirname, relative, resolve, sep } from "node:path"
import type { Plugin } from "vite"

/**
 * Dev-only file access for the editor: GET to read a note, PUT to write it.
 *
 * This is a stand-in for the real backend. It exists so the editor can edit
 * files on disk today, and so the client has a shape to keep talking to once
 * the backend moves to Tauri.
 */
export function vault(root: string): Plugin {
  const rootDir = resolve(root)

  /** Resolve a request path inside the vault, or null if it escapes. */
  function resolveNote(rel: string | null): string | null {
    if (!rel) return null
    const abs = resolve(rootDir, rel)
    if (abs !== rootDir && !abs.startsWith(rootDir + sep)) return null
    if (!abs.endsWith(".md")) return null
    return abs
  }

  /** Every note in the vault, as vault-relative paths. */
  async function listNotes(dir: string): Promise<string[]> {
    const notes: string[] = []
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue
      const abs = resolve(dir, entry.name)
      if (entry.isDirectory()) notes.push(...(await listNotes(abs)))
      else if (entry.name.endsWith(".md")) notes.push(relative(rootDir, abs))
    }
    return notes
  }

  return {
    name: "vault",
    configureServer(server) {
      server.middlewares.use("/api/notes", async (_req, res) => {
        res.setHeader("Content-Type", "application/json")
        res.end(JSON.stringify(await listNotes(rootDir)))
      })

      server.middlewares.use("/api/file", async (req, res) => {
        const url = new URL(req.url ?? "/", "http://localhost")
        const abs = resolveNote(url.searchParams.get("path"))

        if (!abs) {
          res.statusCode = 400
          res.end("bad path")
          return
        }

        try {
          if (req.method === "GET") {
            res.setHeader("Content-Type", "text/plain; charset=utf-8")
            res.end(await readFile(abs, "utf8"))
            return
          }

          if (req.method === "PUT") {
            const chunks: Buffer[] = []
            for await (const chunk of req) chunks.push(chunk as Buffer)
            // A note in a folder that does not exist yet is how a folder gets
            // made; there is nowhere else in the app to create one.
            await mkdir(dirname(abs), { recursive: true })
            await writeFile(abs, Buffer.concat(chunks).toString("utf8"), "utf8")
            res.statusCode = 204
            res.end()
            return
          }

          res.statusCode = 405
          res.end("method not allowed")
        } catch (err) {
          res.statusCode = (err as NodeJS.ErrnoException).code === "ENOENT" ? 404 : 500
          res.end(String(err))
        }
      })
    },
  }
}
