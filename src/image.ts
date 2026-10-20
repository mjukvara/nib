import { Facet } from "@codemirror/state"

/**
 * What an image's URL in a note loads from. Supplied by the shell, which
 * knows the note and where the vault's files are served; the default
 * leaves the URL as written.
 */
export const imageSource = Facet.define<(url: string) => string, (url: string) => string>({
  combine: (sources) => sources[0] ?? ((url) => url),
})

/** A scheme, or `//` for another host: an image from somewhere else. */
const ELSEWHERE = /^([a-z][a-z0-9+.-]*:|\/\/)/i

/**
 * The vault path an image's URL names, from the note it is written in, or
 * null for an image from elsewhere -- `https:`, `data:` and the like.
 *
 * A relative URL is from the note's own folder, as it is on the web and in
 * other markdown editors, so a folder of notes keeps its images beside it.
 * One starting with `/` is from the top of the vault. The URL is decoded,
 * so `my%20photo.png` is the file with a space in it, and a `..` with
 * nowhere left to go is kept for the vault to refuse.
 */
export function imagePath(note: string, url: string): string | null {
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
