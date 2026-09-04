/** Notes in the order they were last opened, most recent first. */
const KEY = "md:recent"
const LIMIT = 50

export function recentNotes(): string[] {
  try {
    const raw = localStorage.getItem(KEY)
    const list: unknown = raw ? JSON.parse(raw) : []
    return Array.isArray(list) ? list.filter((n): n is string => typeof n === "string") : []
  } catch {
    return []
  }
}

export function noteOpened(path: string) {
  const list = [path, ...recentNotes().filter((note) => note !== path)].slice(0, LIMIT)
  try {
    localStorage.setItem(KEY, JSON.stringify(list))
  } catch {
    // Not worth failing an open over.
  }
}
