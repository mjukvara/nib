import { invoke } from "@tauri-apps/api/core"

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
const desktop = typeof window !== "undefined" && "__TAURI_INTERNALS__" in window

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

export function searchVault(query: string): Promise<Match[]> {
  return desktop
    ? invoke("search_notes", { query })
    : http(`/api/search?q=${encodeURIComponent(query)}`)
}

export function loadLinks(): Promise<LinkMap> {
  return desktop ? invoke("note_links") : http("/api/links")
}
