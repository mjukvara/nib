import { execFile } from "node:child_process"
import { createHash } from "node:crypto"
import { copyFileSync, mkdirSync, readdirSync, watch, type FSWatcher } from "node:fs"
import { mkdir, readdir, readFile, rename, rm, stat, unlink, writeFile } from "node:fs/promises"
import type { ServerResponse } from "node:http"
import { dirname, extname, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"
import type { Plugin } from "vite"
import { tagsIn } from "../src/tags.ts"
import { IMAGE_POLICY, rustRoutes } from "./rust-vault.ts"

/** How long changes are collected for before the app is told about them. */
const SETTLE_MS = 120

/** How many notes the links are read from at a time. */
const READ_AT_ONCE = 32

/**
 * Watch a tree, and call `onChange` when anything in it moves, with the path
 * that moved, or null when the watch did not say.
 *
 * Each directory gets its own watch rather than one recursive watch of the
 * root: recursive watching is not implemented everywhere this server runs --
 * under bun on Linux it reports the top level and nothing below it -- and a
 * vault is mostly subfolders. Directories that appear are picked up by the
 * watch on the one holding them, and ones that go away take their watches
 * with them.
 */
function watchTree(root: string, onChange: (path: string | null) => void): () => void {
  const watchers = new Map<string, FSWatcher>()
  let closed = false

  /** Forget a directory's watch, and those of everything under it. */
  function drop(dir: string) {
    for (const [path, watcher] of watchers) {
      if (path === dir || path.startsWith(dir + sep)) {
        watcher.close()
        watchers.delete(path)
      }
    }
  }

  /** Match the watches under `dir` to the directories that are there now. */
  async function sweep(dir: string) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch {
      drop(dir)
      return
    }

    const present = new Set<string>()
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.name.startsWith(".") || entry.name === "node_modules") {
        continue
      }
      present.add(resolve(dir, entry.name))
    }
    for (const path of watchers.keys()) {
      if (dirname(path) === dir && !present.has(path)) drop(path)
    }
    for (const path of present) await follow(path)
  }

  async function follow(dir: string) {
    if (closed || watchers.has(dir)) return
    let watcher: FSWatcher
    try {
      watcher = watch(dir, (_event, name) => {
        // Dotted names are the ones the vault does not list, and are where
        // other editors put their lock and swap files while writing the note
        // beside them; the note itself arrives as an event of its own.
        // node_modules is not listed either, so it coming or going changes
        // nothing.
        if (typeof name === "string" && (name.startsWith(".") || name === "node_modules")) return
        // A name is not always reported, and without one all that is known
        // is that something in this directory moved.
        void sweep(dir)
        onChange(typeof name === "string" ? resolve(dir, name) : null)
      })
    } catch {
      // It went away between being listed and being watched.
      return
    }
    // A watch that fails is one directory's worth of blindness, not the
    // server's: drop it and carry on.
    watcher.on("error", () => drop(dir))
    watchers.set(dir, watcher)
    await sweep(dir)
  }

  void follow(root)
  return () => {
    closed = true
    for (const watcher of watchers.values()) watcher.close()
    watchers.clear()
  }
}

/**
 * The notes `paths` are, relative to `root`, when notes are all they are.
 *
 * A note whose text changed is all a save is, and the app answers one by
 * reading that note again. Anything else -- a path that is not there any
 * more, a folder, a file that is not a note -- may have changed the index,
 * and is null: read the vault again. As the desktop app's `changed_notes`.
 */
async function changedNotes(paths: Iterable<string>, root: string): Promise<string[] | null> {
  const notes: string[] = []
  for (const path of paths) {
    if (!path.endsWith(".md") || !path.startsWith(root + sep)) return null
    const file = await stat(path).catch(() => null)
    if (!file?.isFile()) return null
    notes.push(relative(root, path).split(sep).join("/"))
  }
  return notes
}

/** The images a note may show, by extension, as the Rust vault's `image_type`. */
const IMAGE_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  avif: "image/avif",
  svg: "image/svg+xml",
  bmp: "image/bmp",
  ico: "image/x-icon",
}

/** The note an empty vault is given: the desktop app's, so there is one. */
const DEMO = fileURLToPath(new URL("../src-tauri/demo.md", import.meta.url))
const DEMO_NAME = "Welcome to nib.md"

/**
 * Give an empty vault the welcome note, as the desktop app does.
 *
 * Empty means nothing at all in the directory, note or not, which is the
 * desktop's rule too. A vault that is not there yet is made, since the
 * watch needs a directory to hold on to.
 */
export function seed(root: string) {
  mkdirSync(root, { recursive: true })
  if (readdirSync(root).length > 0) return
  try {
    copyFileSync(DEMO, resolve(root, DEMO_NAME))
  } catch {
    // A vault that cannot be written to says so the first time a note is
    // saved; there is nothing to add to that here.
  }
}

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
   * Modification time, length and a hash of the text, matching what the Rust
   * vault produces. Only the length and hash decide whether a note changed
   * (`sameText`); the time is there to be shown. `read` is the note's bytes
   * as just read or written, to save reading it again. Bytes rather than
   * text: decoding a note that is not valid UTF-8 changes them, and its
   * stamp would then never match the one taken before a save.
   */
  async function stampOf(abs: string, read?: Buffer): Promise<string | null> {
    try {
      const info = await stat(abs)
      const bytes = read ?? (await readFile(abs))
      const hash = createHash("sha1").update(bytes).digest("hex").slice(0, 16)
      return `${Math.floor(info.mtimeMs)}-${bytes.length}-${hash}`
    } catch {
      return null
    }
  }

  /** Whether two stamps describe the same text, whenever it was written. */
  function sameText(a: string, b: string): boolean {
    const text = (stamp: string) => stamp.slice(stamp.indexOf("-") + 1)
    return text(a) === text(b)
  }

  /**
   * Every note and every folder in the vault, as vault-relative paths, from
   * one walk, as the desktop's vault does.
   *
   * Folders are reported rather than inferred from where the notes are: a
   * folder with nothing in it is still a folder.
   *
   * A folder below the root that cannot be read, or that was deleted after
   * its parent listed it, holds nothing, as in the desktop's walk. Throwing
   * there would fail the whole walk for one folder.
   */
  async function index(dir: string, found = { notes: [] as string[], folders: [] as string[] }) {
    let entries
    try {
      entries = await readdir(dir, { withFileTypes: true })
    } catch (err) {
      if (dir !== rootDir || (err as NodeJS.ErrnoException).code === "ENOENT") return found
      throw err
    }
    for (const entry of entries) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue
      const abs = resolve(dir, entry.name)
      if (entry.isDirectory()) {
        found.folders.push(relative(rootDir, abs))
        await index(abs, found)
      } else if (entry.name.endsWith(".md")) found.notes.push(relative(rootDir, abs))
    }
    return found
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
          // The walks above leave it out, and so does the desktop's vault.
          "--glob=!node_modules",
          "--",
          query,
          rootDir,
        ],
        { maxBuffer: 8 << 20 },
      )
      // ripgrep's threads report files as they finish, so the order changes
      // from one search to the next. Sorted here by path, as the desktop's
      // vault sorts its notes, rather than with `--sort=path`: that walks on
      // one thread, and sorts each folder's entries as it goes, which puts
      // `x/b.md` before `x-c.md` where the desktop puts it after. A sort is
      // stable, so a note's own lines keep ripgrep's order, which is theirs.
      // Compared as UTF-8 bytes, as Rust compares strings: `<` compares
      // UTF-16 code units, which order some characters differently.
      return stdout
        .split("\n")
        .filter(Boolean)
        .flatMap((row) => {
          // path:line:text, and a path can contain a colon.
          const match = /^(.*?):(\d+):(.*)$/.exec(row)
          if (!match) return []
          return [{ path: relative(rootDir, match[1]!), line: Number(match[2]), text: match[3]! }]
        })
        .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)))
        .slice(0, limit)
    } catch (err) {
      // ripgrep exits 1 when nothing matched, which is not an error here.
      if ((err as { code?: number }).code === 1) return []
      throw err
    }
  }

  /**
   * Every `[[wiki link]]` and `#tag` in `notes`, as note -> targets and
   * note -> tags.
   *
   * The notes are the page's index rather than a walk of the vault's own,
   * as in the desktop's vault, and the tags are read in the same pass. A
   * note that has gone since, or a path that leaves the vault, has neither.
   */
  async function links(notes: string[]) {
    const out = { links: {} as Record<string, string[]>, tags: {} as Record<string, string[]> }
    // Several at a time, as ripgrep read them, but not the whole vault at
    // once.
    for (let i = 0; i < notes.length; i += READ_AT_ONCE) {
      const batch = notes.slice(i, i + READ_AT_ONCE)
      const texts = await Promise.all(
        batch.map(async (note) => {
          const abs = resolveNote(note)
          if (!abs) return undefined
          return readFile(abs, "utf8").catch(() => undefined)
        }),
      )
      batch.forEach((note, j) => {
        const text = texts[j]
        if (text === undefined) return
        for (const match of text.matchAll(/\[\[([^\]\n|]+)/g)) (out.links[note] ??= []).push(match[1]!.trim())
        const tags = tagsIn(text)
        if (tags.length) out.tags[note] = tags
      })
    }
    return out
  }

  return {
    name: "vault",
    configureServer(server) {
      seed(rootDir)

      // --- the vault changing under the app ---------------------------
      //
      // Notes are files, and files are edited by other programs, moved in a
      // file manager, or written by whatever else can reach them. The app
      // holds an index and a copy of what is open, so it has to be told.
      //
      // Each message is the notes that changed, or null when more than
      // notes moved, as the desktop app's watch sends them: a save is
      // answered by reading the note again, anything else by reading the
      // vault again.
      const listeners = new Set<ServerResponse>()
      let settle: ReturnType<typeof setTimeout> | undefined
      // What moved in the burst so far; null once something did not say.
      let moved: Set<string> | null = new Set()

      const stopWatching = watchTree(rootDir, (path) => {
        // One save in another program is several events, and a directory
        // being copied in is a great many; they are collected rather than
        // sent one at a time.
        if (path === null) moved = null
        else moved?.add(path)
        clearTimeout(settle)
        settle = setTimeout(async () => {
          const burst = moved
          moved = new Set()
          const notes = burst && (await changedNotes(burst, rootDir))
          for (const res of listeners) res.write(`data: ${JSON.stringify(notes)}\n\n`)
        }, SETTLE_MS)
      })

      // Something between here and the browser may sit on a quiet
      // connection; a comment every half minute keeps it open. `EventSource`
      // reconnects on its own if it is closed anyway.
      const keepalive = setInterval(() => {
        for (const res of listeners) res.write(":\n\n")
      }, 30_000)

      server.httpServer?.on("close", () => {
        clearTimeout(settle)
        clearInterval(keepalive)
        stopWatching()
        for (const res of listeners) res.end()
        listeners.clear()
      })

      server.middlewares.use("/api/watch", (req, res) => {
        res.writeHead(200, {
          "Content-Type": "text/event-stream",
          "Cache-Control": "no-cache",
          Connection: "keep-alive",
          // Vite is not behind a proxy here, but a tunnelled dev server may
          // be, and buffering an event stream holds every event back.
          "X-Accel-Buffering": "no",
        })
        res.write("retry: 1000\n\n")
        listeners.add(res)
        req.on("close", () => listeners.delete(res))
      })

      // `NIB_VAULT=rust` answers the routes below with the Rust vault the app
      // ships instead, ahead of them, so they never see a request.
      if (process.env.NIB_VAULT === "rust") rustRoutes(server, rootDir)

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

      server.middlewares.use("/api/rename-dir", async (req, res) => {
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

        // As for /api/dir: under the root, and not the root itself. Like the
        // Rust vault's `resolve_folder`, no `.` or `..` parts either.
        const inside = (rel: string | undefined) => {
          const parts = rel?.split(/[\\/]/) ?? []
          if (parts.some((part) => part === "." || part === "..")) return null
          const abs = rel?.trim() ? resolve(rootDir, rel) : null
          return abs && abs.startsWith(rootDir + sep) ? abs : null
        }
        const from = inside(body.from)
        const to = inside(body.to)
        if (!from || !to || to.startsWith(from + sep)) {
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
          if (!(await stat(from)).isDirectory()) {
            res.statusCode = 404
            res.end("no such folder")
            return
          }
          // Refuse to replace anything: the rename would take it with it.
          if (await stat(to).then(() => true, () => false)) {
            res.statusCode = 409
            res.end("something is already called that")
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

      server.middlewares.use("/api/links", async (req, res) => {
        const chunks: Buffer[] = []
        for await (const chunk of req) chunks.push(chunk as Buffer)
        let notes: unknown
        try {
          notes = JSON.parse(Buffer.concat(chunks).toString("utf8")).notes
        } catch {
          notes = undefined
        }
        if (!Array.isArray(notes) || !notes.every((note) => typeof note === "string")) {
          res.statusCode = 400
          res.end("bad body")
          return
        }
        res.setHeader("Content-Type", "application/json")
        try {
          res.end(JSON.stringify(await links(notes)))
        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(err) }))
        }
      })

      // A walk that throws still answers. Unanswered, the request would hang,
      // and the window waits on it before it looks at the vault again.
      server.middlewares.use("/api/folders", async (_req, res) => {
        res.setHeader("Content-Type", "application/json")
        try {
          res.end(JSON.stringify((await index(rootDir)).folders.sort()))
        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(err) }))
        }
      })

      server.middlewares.use("/api/index", async (_req, res) => {
        res.setHeader("Content-Type", "application/json")
        try {
          const found = await index(rootDir)
          res.end(JSON.stringify({ notes: found.notes.sort(), folders: found.folders.sort() }))
        } catch (err) {
          res.statusCode = 500
          res.end(JSON.stringify({ error: String(err) }))
        }
      })

      // An image a note shows, as the desktop's `vault:` scheme serves it:
      // only images, and only from inside the vault.
      server.middlewares.use("/api/image", async (req, res) => {
        const url = new URL(req.url ?? "/", "http://localhost")
        const rel = url.searchParams.get("path")
        const abs = rel ? resolve(rootDir, rel) : rootDir
        const kind = IMAGE_TYPES[extname(abs).slice(1).toLowerCase()]
        if (!abs.startsWith(rootDir + sep) || !kind) {
          res.statusCode = 400
          res.end("bad path")
          return
        }
        try {
          const bytes = await readFile(abs)
          res.setHeader("Content-Type", kind)
          res.setHeader("Cache-Control", "no-cache")
          res.setHeader("X-Content-Type-Options", "nosniff")
          // An SVG opened on its own, outside an <img>, runs its scripts in
          // the page's origin, which can write notes. This keeps it inert.
          res.setHeader("Content-Security-Policy", IMAGE_POLICY)
          res.end(bytes)
        } catch (err) {
          res.statusCode = (err as NodeJS.ErrnoException).code === "ENOENT" ? 404 : 500
          res.end(String(err))
        }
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
            const bytes = await readFile(abs)
            res.setHeader("X-Stamp", (await stampOf(abs, bytes)) ?? "")
            res.end(bytes.toString("utf8"))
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
              if (!sameText(current, expected)) {
                res.statusCode = 409
                res.end("changed on disk since it was opened")
                return
              }
            }

            // A note in a folder that does not exist yet is how a folder gets
            // made; there is nowhere else in the app to create one.
            await mkdir(dirname(abs), { recursive: true })
            const text = Buffer.concat(chunks).toString("utf8")
            await writeFile(abs, text, "utf8")
            res.setHeader("X-Stamp", (await stampOf(abs, Buffer.from(text, "utf8"))) ?? "")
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
