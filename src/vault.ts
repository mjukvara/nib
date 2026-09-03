const ENDPOINT = "/api/file"

/** The note's text, or null if the vault has no such file yet. */
export async function loadNote(path: string): Promise<string | null> {
  const res = await fetch(`${ENDPOINT}?path=${encodeURIComponent(path)}`)
  if (res.status === 404) return null
  if (!res.ok) throw new Error(`load ${path}: ${res.status} ${await res.text()}`)
  return res.text()
}

export async function saveNote(path: string, text: string): Promise<void> {
  const res = await fetch(`${ENDPOINT}?path=${encodeURIComponent(path)}`, {
    method: "PUT",
    body: text,
  })
  if (!res.ok) throw new Error(`save ${path}: ${res.status} ${await res.text()}`)
}
