import { invoke } from "@tauri-apps/api/core"
import { open as openDialog } from "@tauri-apps/plugin-dialog"
import { openUrl } from "@tauri-apps/plugin-opener"

/**
 * The five things the app asks of a vault, over whichever transport is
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

/** Tauri v2 puts this on the window before any of our code runs. */
export const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window

async function http<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) throw new Error(`${path}: ${res.status} ${await res.text()}`)
  return (await res.json()) as T
}

export function listNotes(): Promise<string[]> {
  return desktop ? invoke("list_notes") : http("/api/notes")
}

/** The note's text, or null if the vault has no such file yet. */
export async function loadNote(path: string): Promise<string | null> {
  if (desktop) return invoke("read_note", { path })

  const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`load ${path}: ${res.status} ${await res.text()}`)
  return res.text()
}

export async function saveNote(path: string, text: string): Promise<void> {
  if (desktop) return invoke("write_note", { path, text })

  const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`, {
    method: "PUT",
    body: text,
  })
  if (!res.ok) throw new Error(`save ${path}: ${res.status} ${await res.text()}`)
}

/**
 * Show a note in the system's file manager.
 *
 * The desktop app only: a browser has no file manager to point at, and no
 * business knowing where the vault is on disk.
 */
export async function revealNote(path: string): Promise<void> {
  if (!desktop) return
  return invoke("reveal_note", { path })
}

/** Remove a note. A note that is already gone is not an error. */
export async function deleteNote(path: string): Promise<void> {
  if (desktop) return invoke("delete_note", { path })

  const res = await fetch(`/api/file?path=${encodeURIComponent(path)}`, { method: "DELETE" })
  if (!res.ok && res.status !== 404) throw new Error(await res.text())
}

/** Move a note. Rejects if `to` is taken, rather than replacing it. */
export async function renameNote(from: string, to: string): Promise<void> {
  if (desktop) return invoke("rename_note", { from, to })

  const res = await fetch("/api/rename", {
    method: "POST",
    body: JSON.stringify({ from, to }),
  })
  if (!res.ok) throw new Error(await res.text())
}

export function searchVault(query: string): Promise<Match[]> {
  return desktop
    ? invoke("search_notes", { query })
    : http(`/api/search?q=${encodeURIComponent(query)}`)
}

export function loadLinks(): Promise<LinkMap> {
  return desktop ? invoke("note_links") : http("/api/links")
}

/**
 * Hand a URL to the system browser.
 *
 * In the app there is nowhere else for it to go: navigating would replace
 * the editor with the website, and a new window would be another webview
 * rather than a browser. In a browser `newTab` decides, as it does for any
 * other link.
 */
export async function openExternal(url: string, newTab: boolean): Promise<void> {
  if (desktop) return openUrl(url)
  if (newTab) window.open(url, "_blank", "noopener,noreferrer")
  else location.href = url
}

/** Where the open vault is. In a browser it is fixed, and named for it. */
export function currentVault(): Promise<string> {
  return desktop ? invoke<string>("current_vault") : Promise.resolve("notes")
}

/**
 * Ask for a directory and open it as the vault.
 *
 * Returns the new root, or null if the picker was dismissed. The choice is
 * remembered by the app, not here: it has to survive being asked for before
 * the front end exists.
 */
export async function chooseVault(): Promise<string | null> {
  if (!desktop) return null
  const picked = await openDialog({ directory: true, multiple: false, title: "Open vault" })
  if (typeof picked !== "string") return null
  return invoke<string>("set_vault", { path: picked })
}
