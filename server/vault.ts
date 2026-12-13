import { copyFileSync, mkdirSync, readdirSync, watch, type FSWatcher } from "node:fs"
import { readdir, stat } from "node:fs/promises"
import type { ServerResponse } from "node:http"
import { dirname, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import type { Plugin } from "vite"
import { rustRoutes } from "./rust-vault.ts"

/** How long changes are collected for before the app is told about them. */
const SETTLE_MS = 120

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
 * The vault over HTTP, for the editor in a browser.
 *
 * Every operation is the Rust vault's, the one the app ships, run as a
 * helper (`rust-vault.ts`). What is here is what the app's shell does around
 * it: giving an empty vault its welcome note, and telling the page when the
 * vault changes under it.
 */
export function vault(root: string): Plugin {
  const rootDir = resolve(root)

  return {
    name: "vault",
    // Vite watches everything under the root for changes, and `src-tauri`
    // holds Rust's `target`, tens of thousands of directories: a watch each
    // took over half the user's inotify watches, so a second server, or the
    // vault's own watch below, ran out and failed. Nothing the page loads is
    // there. Set here rather than in `vite.config.ts`, since every server nib
    // starts, the checks' and the screenshots' too, has this plugin and no
    // config file.
    config: () => ({ server: { watch: { ignored: ["**/src-tauri/**"] } } }),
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

      rustRoutes(server, rootDir)
    },
  }
}
