import { execFile } from "node:child_process"
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises"
import { dirname, relative, resolve, sep } from "node:path"
import { promisify } from "node:util"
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

  /**
   * What a note looked like when last written, as an opaque token.
   *
   * Modification time and length together, matching what the Rust vault
   * produces: either alone misses a class of change.
   */
  async function stampOf(abs: string): Promise<string | null> {
    try {
      const info = await stat(abs)
      return `${Math.floor(info.mtimeMs)}-${info.size}`
    } catch {
      return null
    }
  }

  /**
   * Every folder in the vault, as vault-relative paths.
   *
   * Reported rather than inferred from where the notes are: a folder with
   * nothing in it is still a folder.
   */
  async function listFolders(dir: string): Promise<string[]> {
    const found: string[] = []
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue
      if (!entry.isDirectory()) continue
      const abs = resolve(dir, entry.name)
      found.push(relative(rootDir, abs))
      found.push(...(await listFolders(abs)))
    }
    return found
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

  const run = promisify(execFile)

  /**
   * Search the vault with ripgrep.
   *
   * The query is passed as an argument rather than through a shell, and
   * after `--`, so a note can be searched for text that looks like a flag.
   */
  async function search(query: string, limit: number) {
    if (!query.trim()) return []
    try {
      const { stdout } = await run(
        "rg",
        [
          "--line-number",
          "--no-heading",
          "--color=never",
          "--fixed-strings",
          "--smart-case",
          // The vault is gitignored, and ripgrep honours that: without this
          // it walks the directory it was handed but refuses to descend into
          // any subdirectory of it.
          "--no-ignore",
          "--max-columns=400",
          "--glob=*.md",
          "--",
          query,
          rootDir,
        ],
        { maxBuffer: 8 << 20 },
      )
      return stdout
        .split("\n")
        .filter(Boolean)
        .slice(0, limit)
        .flatMap((row) => {
          // path:line:text, and a path can contain a colon.
          const match = /^(.*?):(\d+):(.*)$/.exec(row)
          if (!match) return []
          return [{ path: relative(rootDir, match[1]!), line: Number(match[2]), text: match[3]! }]
        })
    } catch (err) {
      // ripgrep exits 1 when nothing matched, which is not an error here.
      if ((err as { code?: number }).code === 1) return []
      throw err
    }
  }

  /** Every `[[wiki link]]` in the vault, as note -> targets. */
  async function links(): Promise<Record<string, string[]>> {
    try {
      const { stdout } = await run(
        "rg",
        [
          "--no-heading",
          "--color=never",
          "--only-matching",
          "--no-ignore",
          "--glob=*.md",
          "--",
          "\\[\\[[^\\]\\n|]+",
          rootDir,
        ],
        { maxBuffer: 8 << 20 },
      )
      const out: Record<string, string[]> = {}
      for (const row of stdout.split("\n")) {
        if (!row) continue
        const match = /^(.*?):\[\[(.*)$/.exec(row)
        if (!match) continue
        const from = relative(rootDir, match[1]!)
        ;(out[from] ??= []).push(match[2]!.trim())
      }
      return out
    } catch (err) {
      if ((err as { code?: number }).code === 1) return {}
      throw err
    }
  }

  return {
    name: "vault",
    configureServer(server) {
      server.middlewares.use("/api/dir", async (req, res) => {
        const url = new URL(req.url ?? "/", "http://localhost")
        const relative = url.searchParams.get("path") ?? ""
        // A folder, unlike a note, has no extension to check, so the guard
        // is the resolved path staying under the root -- and the root
        // itself is not a folder this can be asked to make or remove.
        const abs = relative.trim() ? resolve(rootDir, relative) : null
        if (!abs || (abs !== rootDir && !abs.startsWith(rootDir + sep)) || abs === rootDir) {
          res.statusCode = 400
          res.end("bad path")
          return
        }

        try {
          if (req.method === "PUT") {
            if (await stat(abs).then(() => true, () => false)) {
              res.statusCode = 409
              res.end("already there")
              return
            }
            await mkdir(abs, { recursive: true })
            res.statusCode = 204
            res.end()
            return
          }
          if (req.method === "DELETE") {
            // Recursive: a folder of notes is deleted as a folder. Asking
            // first is the front end's job.
            await rm(abs, { recursive: true, force: true })
            res.statusCode = 204
            res.end()
            return
          }
          res.statusCode = 405
          res.end("method not allowed")
        } catch (err) {
          res.statusCode = 500
          res.end(String(err))
        }
      })

      server.middlewares.use("/api/rename", async (req, res) => {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        let body: { from?: string; to?: string }
        try {
          body = JSON.parse(Buffer.concat(chunks).toString("utf8"))
        } catch {
          res.statusCode = 400
          res.end("bad body")
          return
        }

        const from = resolveNote(body.from ?? null)
        const to = resolveNote(body.to ?? null)
        if (!from || !to) {
          res.statusCode = 400
          res.end("bad path")
          return
        }
        if (from === to) {
          res.statusCode = 204
          res.end()
          return
        }

        try {
          // Refuse to write over an existing note: a rename that replaced
          // one would lose it with no way back.
          if (await stat(to).then(() => true, () => false)) {
            res.statusCode = 409
            res.end("a note is already called that")
            return
          }
          await mkdir(dirname(to), { recursive: true })
          await rename(from, to)
          res.statusCode = 204
          res.end()
        } catch (err) {
          res.statusCode = (err as NodeJS.ErrnoException).code === "ENOENT" ? 404 : 500
          res.end(String(err))
        }
      })

      server.middlewares.use("/api/search", async (req, res) => {
        const url = new URL(req.url ?? "/", "http://localhost")
        res.setHeader("Content-Type", "application/json")
        try {
          res.end(JSON.stringify(await search(url.searchParams.get("q") ?? "", 200)))
        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(err) }))
        }
      })

      server.middlewares.use("/api/links", async (_req, res) => {
        res.setHeader("Content-Type", "application/json")
        try {
          res.end(JSON.stringify(await links()))
        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(err) }))
        }
      })

      server.middlewares.use("/api/folders", async (_req, res) => {
        res.setHeader("Content-Type", "application/json")
        res.end(JSON.stringify((await listFolders(rootDir)).sort()))
      })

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
            const text = await readFile(abs, "utf8")
            res.setHeader("X-Stamp", (await stampOf(abs)) ?? "")
            res.end(text)
            return
          }

          if (req.method === "PUT") {
            const chunks: Buffer[] = []
            for await (const chunk of req) chunks.push(chunk as Buffer)

            // `X-Expect-Stamp` is what the writer last saw: a stamp, or
            // `none` for a note it believed did not exist. Absent means it
            // is not checking, which copying and link rewriting are not.
            const expected = req.headers["x-expect-stamp"]
            if (typeof expected === "string") {
              const current = (await stampOf(abs)) ?? "none"
              if (current !== expected) {
                res.statusCode = 409
                res.end("changed on disk since it was opened")
                return
              }
            }

            // A note in a folder that does not exist yet is how a folder gets
            // made; there is nowhere else in the app to create one.
            await mkdir(dirname(abs), { recursive: true })
            await writeFile(abs, Buffer.concat(chunks).toString("utf8"), "utf8")
            res.setHeader("X-Stamp", (await stampOf(abs)) ?? "")
            res.statusCode = 204
            res.end()
            return
          }

          if (req.method === "DELETE") {
            // Already gone is what was asked for.
            await unlink(abs).catch((err: NodeJS.ErrnoException) => {
              if (err.code !== "ENOENT") throw err
            })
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
