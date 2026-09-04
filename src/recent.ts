import { readStored, vaultKey, writeStored } from "./storage"

/** Notes in the order they were last opened, most recent first. */
const LIMIT = 50

export function recentNotes(): string[] {
  const list = readStored<unknown>(vaultKey("recent"), [])
  return Array.isArray(list) ? list.filter((n): n is string => typeof n === "string") : []
}

export function noteOpened(path: string) {
  const list = [path, ...recentNotes().filter((note) => note !== path)].slice(0, LIMIT)
  writeStored(vaultKey("recent"), list)
}
