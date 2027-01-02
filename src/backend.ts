import { convertFileSrc, invoke as invokeCommand } from "@tauri-apps/api/core"
import { listen } from "@tauri-apps/api/event"
import { getCurrentWebview } from "@tauri-apps/api/webview"
import { getCurrentWindow } from "@tauri-apps/api/window"
import { open as openDialog } from "@tauri-apps/plugin-dialog"
import { openUrl } from "@tauri-apps/plugin-opener"
import { trackCall } from "./stall"

/**
 * The things the app asks of a vault, over whichever transport is
 * available.
 *
 * In the browser that is the dev server's middleware; in the desktop app it
 * is a Tauri command backed by the same Rust the middleware mimics. Nothing
 * above this file knows which.
 */

export interface Match {
  path: string
  line: number
  text: string
}

export type LinkMap = Record<string, string[]>

/** Each note's tags, without the `#`. A note with none is left out. */
export type TagMap = Record<string, string[]>

/** What reading the notes' links brings back: their links and their tags. */
export interface Links {
  links: LinkMap
  tags: TagMap
}

/** Tauri v2 puts this on the window before any of our code runs. */
export const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window

/**
 * Android, where there is no modifier to hold and no middle button.
 *
 * Read from the user agent rather than asked of the shell: it is known
 * before anything can be asked, every Android webview says so, and a
 * browser on a phone is the same place with the same missing gestures.
 */
export const android = typeof navigator !== "undefined" && /Android/i.test(navigator.userAgent)

/**
 * Time a call to the vault, under the name the desktop command goes by.
 *
 * Both transports use the same names, so a freeze reported in a browser and
 * one reported in the app read the same. What is measured is the whole round
 * trip rather than the work at the far end: the wait to be heard is part of
 * what the window felt, and the shell prints its own side to stderr.
 */
async function timed<T>(name: string, run: () => Promise<T>): Promise<T> {
  const done = trackCall(name)
  try {
    return await run()
  } finally {
    done()
  }
}

/**
 * The desktop shell's commands: what each is asked with, and answers.
 *
 * The other half is the functions of the same names in
 * `src-tauri/src/lib.rs`. `ipcSamples.ts` holds the two together.
 */
export interface Commands {
  list_index(): Index
  read_note(args: { path: string }): Note
  write_note(args: { path: string; text: string; expected: string | null; check: boolean }): string
  free_image_path(args: { path: string }): string
  add_image(args: { path: string; data: string }): void
  picked_image(args: { path: string }): PickedImage
  copy_image(args: { from: string; path: string }): void
  rename_note(args: { from: string; to: string }): void
  rename_folder(args: { from: string; to: string }): void
  delete_note(args: { path: string }): void
  reveal_note(args: { path: string }): void
  open_url(args: { url: string }): void
  list_folders(): string[]
  create_folder(args: { path: string }): void
  delete_folder(args: { path: string }): void
  search_notes(args: { query: string }): Match[]
  note_links(args: { paths: string[] }): Links
  current_vault(): string
  browse_folders(args: { path: string | null }): Browse
  set_vault(args: { path: string }): string
  shared_vault_waits(): boolean
  adopt_shared_vault(): string | null
}

/** What the shell tells the page unasked, and what comes with it. */
export interface Events {
  "vault-changed": string[] | null
}

function invoke<C extends keyof Commands>(
  command: C,
  ...[args]: Parameters<Commands[C]>
): Promise<ReturnType<Commands[C]>> {
  return timed(command, () => invokeCommand(command, args))
}

function listenTo<E extends keyof Events>(event: E, heard: (payload: Events[E]) => void): Promise<() => void> {
  return listen<Events[E]>(event, ({ payload }) => heard(payload))
}

async function http<T>(name: string, path: string, init?: RequestInit): Promise<T> {
  return timed(name, async () => {
    const res = await fetch(path, init)
    if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`)
    return (await res.json()) as T
  })
}

/** What the vault holds, from one walk of it. */
export interface Index {
  notes: string[]
  /** Including the ones holding no notes. */
  folders: string[]
}

export function listIndex(): Promise<Index> {
  return desktop ? invoke("list_index") : http("list_index", "/api/index")
}

/**
 * Where the page loads an image in the vault from: the shell's `vault:`
 * scheme in the app, the dev server's route in a browser. Both refuse
 * anything that is not an image inside the vault.
 */
export function imageUrl(path: string): string {
  return desktop ? convertFileSrc(path, "vault") : `/api/image?path=${encodeURIComponent(path)}`
}

export interface Note {
  /** null for a note that does not exist yet: opening one is how it is made. */
  text: string | null
  /** What it looked like when read, for the write that follows to check. */
  stamp: string | null
}

/**
 * When the note a stamp describes was last changed on disk.
 *
 * A stamp is opaque to everything that only compares them, but both vaults
 * write it the same way, starting with the modification time in milliseconds,
 * so the time can be read back out of it rather than asked for separately.
 * null for a note that is not on disk, or a time not known.
 */
export function stampTime(stamp: string | null): Date | null {
  const millis = Number(stamp?.match(/^(\d+)-/)?.[1] ?? 0)
  return millis > 0 ? new Date(millis) : null
}

/** Raised when a note changed on disk since it was read. */
export class Conflict extends Error {
  constructor(readonly path: string) {
    super(`${path} changed on disk since it was opened`)
    this.name = "Conflict"
  }
}

export async function loadNote(path: string): Promise<Note> {
  if (desktop) return invoke("read_note", { path })

  return timed("read_note", async () => {
    const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`)
    if (res.status === 404) return { text: null, stamp: null }
    if (!res.ok) throw new Error(`load ${path}: ${res.status} ${await res.text()}`)
    return { text: await res.text(), stamp: res.headers.get("X-Stamp") || null }
  })
}

/**
 * Write a note, and say what it looks like afterwards.
 *
 * `expected` is what the writer last saw -- null meaning it believed there
 * was no such note -- and a note that moved on since raises `Conflict`
 * rather than being written over. Omitting it writes unconditionally, which
 * is what keeping one's own side of a conflict wants. `leaving` is for a page
 * that is unloading, whose request has to outlive it.
 */
export async function saveNote(
  path: string,
  text: string,
  expected?: string | null,
  { leaving = false } = {},
): Promise<string> {
  const check = expected !== undefined

  if (desktop) {
    try {
      return await invoke("write_note", { path, text, expected: expected ?? null, check })
    } catch (err) {
      if (String(err).includes("changed on disk")) throw new Conflict(path)
      throw err
    }
  }

  return timed("write_note", async () => {
    const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`, {
      method: "PUT",
      body: text,
      headers: check ? { "X-Expect-Stamp": expected ?? "none" } : undefined,
      // Lets the request outlive the page; a browser takes up to 64 kB so.
      keepalive: leaving,
    })
    if (res.status === 409) throw new Conflict(path)
    if (!res.ok) throw new Error(`save ${path}: ${res.status} ${await res.text()}`)
    return res.headers.get("X-Stamp") || ""
  })
}

/** The path to give `addImage` for an image that would be at `path`: that, or with a number when it is taken. */
export async function freeImagePath(path: string): Promise<string> {
  if (desktop) return invoke("free_image_path", { path })

  return timed("free_image_path", async () => {
    const res = await fetch(`/api/free-image-path?path=${encodeURIComponent(path)}`)
    if (!res.ok) throw new Error(await res.text())
    return res.text()
  })
}

/** Save an image as a new file. Rejects if `path` is taken, rather than replacing it. */
export async function addImage(path: string, image: Blob): Promise<void> {
  if (desktop) return invoke("add_image", { path, data: await base64Of(image) })

  await timed("add_image", async () => {
    const res = await fetch(`/api/image?path=${encodeURIComponent(path)}`, { method: "PUT", body: image })
    if (!res.ok) throw new Error(await res.text())
  })
}

/** An image file picked anywhere on the disk. */
export interface PickedImage {
  name: string
  /** Its path in the vault, or null for one that is not in there. */
  inside: string | null
}

/** Both cases, as the dialog on Linux tells `a.JPG` from `a.jpg`. */
const IMAGE_FILES = ["png", "jpg", "jpeg", "gif", "webp", "avif", "svg", "bmp", "ico"].flatMap((extension) => [
  extension,
  extension.toUpperCase(),
])

/** Whether `chooseImage` has a dialog to ask with. Elsewhere the page's own file field asks. */
export const hasFileDialog = desktop && !android

/** Ask for an image with the system's file dialog. Returns its path, or null if the dialog was dismissed. */
export function chooseImage(): Promise<string | null> {
  return openDialog({
    directory: false,
    multiple: false,
    title: "Insert image",
    filters: [{ name: "Images", extensions: IMAGE_FILES }],
  })
}

/** Look at the image at `path`, which `chooseImage` gave. Rejects for a kind nib cannot show. */
export const pickedImage = (path: string): Promise<PickedImage> => invoke("picked_image", { path })

/** Save a copy of the image at `from`, which `chooseImage` gave, as `addImage` does. */
export const copyImage = (from: string, path: string): Promise<void> => invoke("copy_image", { from, path })

/** Read by the browser rather than letter by letter here, which a large screenshot would be felt in. */
function base64Of(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    // After the comma of `data:image/png;base64,`.
    reader.onload = () => resolve((reader.result as string).replace(/^[^,]*,?/, ""))
    reader.onerror = () => reject(reader.error)
    reader.readAsDataURL(blob)
  })
}

/**
 * Show a note in the system's file manager.
 *
 * The desktop app only: a browser has no file manager to point at and no
 * business knowing where the vault is on disk, and a phone has nothing that
 * answers to being pointed at a file either.
 */
export async function revealNote(path: string): Promise<void> {
  if (!desktop || android) return
  return invoke("reveal_note", { path })
}

/** Every folder in the vault, including the ones holding no notes. */
export function listFolders(): Promise<string[]> {
  return desktop ? invoke("list_folders") : http("list_folders", "/api/folders")
}

/** Make a folder. Refuses if something is already there. */
export async function createFolder(path: string): Promise<void> {
  if (desktop) return invoke("create_folder", { path })

  await timed("create_folder", async () => {
    const res = await fetch(`/api/dir?path=${encodeURIComponent(path)}`, { method: "PUT" })
    if (!res.ok) throw new Error(await res.text())
  })
}

/** Remove a folder and everything under it. Asking first is the caller's job. */
export async function deleteFolder(path: string): Promise<void> {
  if (desktop) return invoke("delete_folder", { path })

  await timed("delete_folder", async () => {
    const res = await fetch(`/api/dir?path=${encodeURIComponent(path)}`, { method: "DELETE" })
    if (!res.ok) throw new Error(await res.text())
  })
}

/**
 * Rename a folder and everything in it. Rejects if `to` is taken, or is
 * inside `from`.
 */
export async function renameFolder(from: string, to: string): Promise<void> {
  if (desktop) return invoke("rename_folder", { from, to })

  await timed("rename_folder", async () => {
    const res = await fetch("/api/rename-dir", {
      method: "POST",
      body: JSON.stringify({ from, to }),
    })
    if (!res.ok) throw new Error(await res.text())
  })
}

/** Remove a note. A note that is already gone is not an error. */
export async function deleteNote(path: string): Promise<void> {
  if (desktop) return invoke("delete_note", { path })

  await timed("delete_note", async () => {
    const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`, { method: "DELETE" })
    if (!res.ok && res.status !== 404) throw new Error(await res.text())
  })
}

/** Move a note. Rejects if `to` is taken, rather than replacing it. */
export async function renameNote(from: string, to: string): Promise<void> {
  if (desktop) return invoke("rename_note", { from, to })

  await timed("rename_note", async () => {
    const res = await fetch("/api/rename", {
      method: "POST",
      body: JSON.stringify({ from, to }),
    })
    if (!res.ok) throw new Error(await res.text())
  })
}

export function searchVault(query: string): Promise<Match[]> {
  return desktop
    ? invoke("search_notes", { query })
    : http("search_notes", `/api/search?q=${encodeURIComponent(query)}`)
}

/**
 * The links and tags in `notes`, which are the index the caller already
 * holds: the vault does not walk itself again to find them.
 */
export function loadLinks(notes: string[]): Promise<Links> {
  return desktop
    ? invoke("note_links", { paths: notes })
    : http("note_links", "/api/links", { method: "POST", body: JSON.stringify({ notes }) })
}

/**
 * Hand a URL to the system browser.
 *
 * In the app there is nowhere else for it to go: navigating would replace
 * the editor with the website, and a new window would be another webview
 * rather than a browser. A phone hands it to another app through the opener
 * plugin; a desktop through the shell's own `open_url`. In a browser `newTab`
 * decides, as it does for any other link.
 */
export async function openExternal(url: string, newTab: boolean): Promise<void> {
  if (desktop && android) return openUrl(url)
  if (desktop) return invoke("open_url", { url })
  if (newTab) window.open(url, "_blank", "noopener,noreferrer")
  else location.href = url
}

/**
 * Call `onChange` whenever the vault changes: a note saved, here or in
 * another program, a file dropped in, a folder made.
 *
 * It is handed the notes that changed when notes are all that changed, and
 * null when something else moved too, which is the app's cue to read the
 * whole vault again. Every save of the app's own comes back this way, so
 * telling the two apart is what keeps a save from costing a walk of the
 * vault.
 *
 * Returns a function that stops listening.
 */
export function watchVault(onChange: (notes: string[] | null) => void): () => void {
  if (desktop) {
    // `listen` resolves to the function that undoes it, and that can land
    // after the caller has already given up listening.
    let off: (() => void) | null = null
    let stopped = false
    void listenTo("vault-changed", onChange).then((undo) => {
      if (stopped) undo()
      else off = undo
    })
    return () => {
      stopped = true
      off?.()
    }
  }

  const stream = new EventSource("/api/watch")
  stream.onmessage = (event) => onChange(JSON.parse(event.data) as string[] | null)
  return () => stream.close()
}

/** Where the open vault is. In a browser it is fixed, and named for it. */
export function currentVault(): Promise<string> {
  return desktop ? invoke("current_vault") : Promise.resolve("notes")
}

/**
 * Take up the shared vault, if the phone has started letting us have it.
 *
 * Android keeps the notes in the app's own storage until it is allowed
 * outside it, and that permission is given in Settings -- somewhere the app
 * is not, and long after startup asked for it. So the question is asked
 * again whenever the window comes back to the front. Returns the new root
 * when the vault moved, and null when nothing changed.
 */
export async function adoptSharedVault(): Promise<string | null> {
  if (!desktop || !android) return null
  return invoke("adopt_shared_vault")
}

/**
 * Whether `adoptSharedVault` has a move to make, which happens once: what the
 * page does to get ready for one would be in the way each time nib comes back
 * to the front.
 */
export async function sharedVaultWaits(): Promise<boolean> {
  if (!desktop || !android) return false
  return invoke("shared_vault_waits")
}

/** A directory that could become the vault, as the picker sees it. */
export interface Browse {
  /** The directory listed. */
  path: string
  /** The one above it, or null at the top of what can be browsed. */
  parent: string | null
  folders: { name: string; path: string }[]
  /** Whether notes saved here would land. */
  writable: boolean
}

/**
 * List the directories inside `path`, for picking a vault by hand.
 *
 * What a phone has instead of a system picker -- see `vaultPicker.ts` for
 * why it has none -- and so the app only: a browser cannot see a filesystem,
 * and has no vault to change.
 *
 * `path` absent leaves the starting point to the shell, which knows where a
 * phone keeps things and where the open vault is.
 */
export function browseFolders(path?: string): Promise<Browse> {
  if (!desktop) return Promise.reject(new Error("no filesystem to browse here"))
  return invoke("browse_folders", { path: path ?? null })
}

/**
 * Open `path` as the vault. Returns where it landed.
 *
 * The choice is remembered by the app, not here: it has to survive being
 * asked for before the front end exists.
 */
export function openVaultAt(path: string): Promise<string> {
  return invoke("set_vault", { path })
}

/**
 * Ask for a directory to open as the vault, with `openVaultAt`.
 *
 * Returns null if the picker was dismissed.
 *
 * The system's picker, which a phone does not have: Tauri's dialog plugin
 * answers `FolderPickerNotImplemented` on mobile, and Android's own picker
 * hands back a `content://` tree rather than a path. There the app browses
 * the filesystem itself instead -- `vaultPicker.ts`.
 */
export async function chooseVault(): Promise<string | null> {
  if (!desktop || android) return null
  const picked = await openDialog({ directory: true, multiple: false, title: "Open vault" })
  return typeof picked === "string" ? picked : null
}

/**
 * Name the window after the note showing.
 *
 * `document.title` is what a browser tab reads. The app's window is a native
 * one whose title the webview's does not reach, so it is set through Tauri
 * as well, rather than staying at the name the config gave it.
 */
export async function nameWindow(title: string): Promise<void> {
  document.title = title
  if (!desktop) return
  try {
    await getCurrentWindow().setTitle(title)
  } catch {
    // A phone's window has no title bar to put this in, and asking for one
    // there fails rather than doing nothing.
  }
}

/**
 * Ask `ready` before the window closes, and leave it open on a no.
 *
 * The desktop app only. The shell ends as soon as its window is gone, and
 * takes a save that has not reached the disk with it. Once this listens, the
 * window closes only when told to from here, or when asked a second time
 * while there is still no answer: see `Closing` in the shell.
 */
export async function beforeClosing(ready: () => Promise<boolean>): Promise<void> {
  if (!desktop || android) return
  await getCurrentWindow().onCloseRequested(async (event) => {
    if (!(await ready())) event.preventDefault()
  })
}

/**
 * Zoom the window's page, where the window is ours to zoom.
 *
 * Only the desktop app: a browser zooms with these keys itself, and a phone
 * zooms with a pinch.
 */
export const zoomable = desktop && !android

export async function zoomWindow(level: number): Promise<void> {
  if (!zoomable) return
  await getCurrentWebview().setZoom(level)
}
