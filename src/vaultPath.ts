/** A scheme, or `//` for another host: something outside the vault. */
const ELSEWHERE = /^([a-z][a-z0-9+.-]*:|\/\/)/i

/**
 * The URL that leads from `note` to the file at `path` in the vault, relative
 * as `vaultPath` reads it back.
 */
export function urlTo(note: string, path: string): string {
  const from = note.split("/").slice(0, -1)
  const to = path.split("/")
  let shared = 0
  while (shared < from.length && shared < to.length - 1 && from[shared] === to[shared]) shared++
  const url = [...from.slice(shared).map(() => ".."), ...to.slice(shared)]
    .join("/")
    // What would end the path early or not be read as it is written.
    .replace(/[%?#<>\\\x00-\x1f]/g, encodeURIComponent)
  return ELSEWHERE.test(url) ? `./${url}` : url
}

/**
 * The vault path the URL of an image or a link names, from the note it is
 * written in, or null for one that leads elsewhere -- `https:`, `data:` and
 * the like.
 *
 * A relative URL is from the note's own folder, as it is on the web and in
 * other markdown editors, so a folder of notes keeps its images beside it and
 * can be moved whole. One starting with `/` is from the top of the vault. The
 * URL is decoded, so `my%20photo.png` is the file with a space in it, and a
 * `..` with nowhere left to go is kept for the vault to refuse.
 */
export function vaultPath(note: string, url: string): string | null {
  const written = url.trim().replace(/^<(.*)>$/, "$1")
  if (ELSEWHERE.test(written)) return null
  const bare = written.replace(/[?#].*$/, "")
  let decoded = bare
  try {
    decoded = decodeURIComponent(bare)
  } catch {
    // A stray `%` is a file with one in its name.
  }

  const parts = decoded.startsWith("/") ? [] : note.split("/").slice(0, -1)
  for (const part of decoded.split("/")) {
    if (part === "" || part === ".") continue
    if (part === ".." && parts.length > 0 && parts[parts.length - 1] !== "..") parts.pop()
    else parts.push(part)
  }
  return parts.join("/")
}
