/**
 * The note for a day.
 *
 * `Daily/2026-09-26.md`: a folder of its own, and a name that is the date
 * and nothing else.
 *
 * The folder, because a note a day fills a vault's root within a month and
 * the notes written on purpose get lost among them. The name, because
 * `YYYY-MM-DD` sorts as a date wherever it is sorted by name -- the tree,
 * the palette -- and cannot collide with a note somebody meant to call
 * something.
 *
 * Nothing here is configurable. A template or a folder of one's own would be
 * a setting, and a setting lives in a file somewhere, which a vault is not
 * the place for.
 */

/** The folder the days go in. */
export const DAILY_FOLDER = "Daily"

/**
 * The note `when` belongs in, as a vault-relative path.
 *
 * The day is read off the local clock rather than through
 * `toISOString`, which is UTC and so names the wrong day either side of
 * midnight: an hour after it east of UTC, an hour before it west of UTC --
 * both of them times somebody is writing in today's note.
 */
export function dailyNote(when: Date = new Date()): string {
  const pad = (part: number) => String(part).padStart(2, "0")
  const day = `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())}`
  return `${DAILY_FOLDER}/${day}.md`
}
