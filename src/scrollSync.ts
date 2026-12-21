/**
 * Keeps what WebKit draws and where it takes a click to be together.
 *
 * WebKit scrolls the picture in a thread of its own. When the page scrolls
 * itself with `scrollBy` while a turn of the wheel is still gliding, that
 * thread can lose the step: the note is then drawn some rows from where it is
 * laid out, and a click lands on the line that is laid out under the pointer.
 * The editor does scroll itself then, when lines above the window turn out to
 * be higher or lower than it guessed. It lasts until the next turn of the
 * wheel, and neither another `scrollBy` nor drawing the page again helps.
 *
 * Nothing in the page tells that it has happened, so once a turn of the wheel
 * has come to rest, WebKit is told where the page is. `scrollTo` gives it the
 * place and not a step. Seen in WebKitGTK 2.52, on a page without the editor
 * too.
 */

/** How long nothing may have scrolled: a glide told of its place stops there. */
const AT_REST_MS = 200

/**
 * The place to give `scrollTo` for the page to stay where it is.
 *
 * With the window zoomed, WebKit rounds `scrollY` down to a whole pixel of the
 * page, and what `scrollTo` is given down again to one of the screen, so
 * `scrollY` itself would move the note up a little each time. Rounded up, it
 * comes out where it was. Only above full size can the wheel stop between two
 * places `scrollTo` can reach; the note then moves down by less than one pixel
 * of the page. The hundredth is for what a float leaves over.
 */
function placeNow(): number {
  // An engine that keeps the fraction takes it back as well.
  if (!Number.isInteger(window.scrollY)) return window.scrollY
  return Math.ceil(-document.documentElement.getBoundingClientRect().top - 0.01)
}

export function keepScrollInSync() {
  let timer: ReturnType<typeof setTimeout> | undefined
  const sync = () => {
    timer = undefined
    // Pulled past an end, as on a Mac, it is still on its way back.
    const end = document.documentElement.scrollHeight - window.innerHeight
    if (window.scrollY < 0 || window.scrollY > Math.max(0, end)) return
    window.scrollTo(window.scrollX, placeNow())
  }
  const wait = () => {
    clearTimeout(timer)
    timer = setTimeout(sync, AT_REST_MS)
  }
  window.addEventListener("wheel", wait, { passive: true })
  window.addEventListener("scroll", () => timer !== undefined && wait(), { passive: true })
}
