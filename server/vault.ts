import { copyFileSync, mkdirSync, readdirSync, watch, type FSWatcher } from "node:fs"
import { readdir, stat } from "node:fs/promises"
import type { ServerResponse } from "node:http"
import { dirname, relative, resolve, sep } from "node:path"
import { fileURLToPath } from "node:url"
import type { Plugin } from "vite"
import { rustRoutes } from "./rust-vault.ts"

/** How long changes are collected for before the app is told about them. */
const SETTLE_MS = 120

/** Names the vault does not list, so that them coming or going changes nothing. */
const unlisted = (name: string) => name.startsWith(".") || name === "node_modules"

/** What is in a directory, by name, with what is different once it has changed. */
type Listing = Map<string, string>

/**
 * What `dir` holds that the vault lists. A file's text changes its times or its
 * size; a folder counts only as being there, the same one, since what changes in
 * it is for its own watch to say. Throws when the directory cannot be read.
 */
async function list(dir: string): Promise<Listing> {
  const listing: Listing = new Map()
  const entries = (await readdir(dir, { withFileTypes: true })).filter(({ name }) => !unlisted(name))
  await Promise.all(
    entries.map(async (entry) => {
      const file = await stat(resolve(dir, entry.name)).catch(() => null)
      if (entry.isDirectory()) listing.set(entry.name, `folder ${file?.ino}`)
      else if (file) listing.set(entry.name, `${file.ino} ${file.size} ${file.mtimeMs} ${file.ctimeMs}`)
    }),
  )
  return listing
}

/**
 * Watch a tree, and call `onChange` once what moves in it has settled, with the
 * paths that moved, or null when that is not known.
 *
 * Each directory gets its own watch rather than one recursive watch of the
 * root: recursive watching is not implemented everywhere this server runs --
 * under bun on Linux it reports the top level and nothing below it -- and a
 * vault is mostly subfolders. Directories that appear are picked up by the
 * watch on the one holding them, and ones that go away take their watches
 * with them.
 *
 * The name an event has is not all that moved: of events within a millisecond
 * or so, bun on Linux drops some, so that of two notes written one after the
 * other the second can go unnamed. So an event says that something in its
 * directory moved, and what did is found by comparing the directory with how
 * it was.
 */
export function watchTree(root: string, onChange: (paths: string[] | null) => void | Promise<void>): () => void {
  const watchers = new Map<string, FSWatcher>()
  /** Each watched directory as it was when last looked at. */
  const listings = new Map<string, Listing>()
  let closed = false

  // One save in another program is several events, and a directory being
  // copied in is a great many; they are collected rather than told of one at a
  // time.
  let settle: ReturnType<typeof setTimeout> | undefined
  /** The directories to look at once the burst is over. */
  let stirred = new Set<string>()
  /** The paths named in the burst; null once an event did not say. */
  let named: Set<string> | null = new Set()
  /** One look at a time, so that each compares with the one before. */
  let looking = Promise.resolve()

  /** Forget a directory's watch, and those of everything under it. */
  function drop(dir: string) {
    for (const [path, watcher] of watchers) {
      if (path === dir || path.startsWith(dir + sep)) {
        watcher.close()
        watchers.delete(path)
        listings.delete(path)
      }
    }
  }

  /**
   * Match the watches under `dir` to the directories that are there now, and
   * return the paths in it that moved since it was last looked at.
   */
  async function sweep(dir: string): Promise<string[]> {
    let now: Listing
    try {
      now = await list(dir)
    } catch {
      drop(dir)
      return []
    }
    if (closed || !watchers.has(dir)) return []
    const before = listings.get(dir)
    listings.set(dir, now)

    // One made again under the same name is another folder, and the watch is
    // on the one that went.
    for (const [name, was] of before ?? []) {
      if (was.startsWith("folder") && now.get(name) !== was) drop(resolve(dir, name))
    }
    for (const [name, is] of now) if (is.startsWith("folder")) await follow(resolve(dir, name))

    // Not looked at before: whoever found it says that it is new.
    if (!before) return []
    return [...new Set([...before.keys(), ...now.keys()])]
      .filter((name) => before.get(name) !== now.get(name))
      .map((name) => resolve(dir, name))
  }

  /** Tell what moved in the burst that is over. */
  async function look() {
    const dirs = stirred
    const paths = named
    stirred = new Set()
    named = new Set()
    const moved = new Set(paths)
    for (const dir of dirs) for (const path of await sweep(dir)) moved.add(path)
    if (closed) return
    if (paths === null) await onChange(null)
    // Nothing when it was only names the vault does not list.
    else if (moved.size) await onChange([...moved])
  }

  async function follow(dir: string) {
    if (closed || watchers.has(dir)) return
    let watcher: FSWatcher
    try {
      watcher = watch(dir, (_event, name) => {
        // Dotted names are where other editors, and nib itself, put a note's
        // text before it takes the note's place. They are not told of, but the
        // event of the note itself may be the one that was dropped.
        // A name is not always reported, and without one all that is known
        // is that something in this directory moved.
        if (typeof name !== "string") named = null
        else if (!unlisted(name)) named?.add(resolve(dir, name))
        stirred.add(dir)
        clearTimeout(settle)
        settle = setTimeout(() => {
          looking = looking.then(look).catch((err) => console.error("could not tell what moved in the vault:", err))
        }, SETTLE_MS)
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

  looking = follow(root)
  return () => {
    closed = true
    clearTimeout(settle)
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
      const stopWatching = watchTree(rootDir, async (paths) => {
        const notes = paths && (await changedNotes(paths, rootDir))
        for (const res of listeners) res.write(`data: ${JSON.stringify(notes)}\n\n`)
      })

      // Something between here and the browser may sit on a quiet
      // connection; a comment every half minute keeps it open. `EventSource`
      // reconnects on its own if it is closed anyway.
      const keepalive = setInterval(() => {
        for (const res of listeners) res.write(":\n\n")
      }, 30_000)

      server.httpServer?.on("close", () => {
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
