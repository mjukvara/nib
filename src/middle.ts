/**
 * A middle click pastes only where it lands in something editable.
 *
 * On Linux a middle click pastes the primary selection into whatever has the
 * focus, and the focus is usually the editor -- or becomes it during the
 * click, when a tree row, a palette row or a search hit opens a note. So a
 * middle click on a row, a tab or the page around the note pasted into the
 * note. Engines differ on when. Some paste on the press, so the press is
 * claimed; Chromium pastes after the release, once `auxclick` has already
 * opened the note, however the press was claimed. So the paste itself is
 * refused here, once, for every middle click that did not start in a text
 * field, rather than on each thing that reacts to one.
 *
 * A middle click on a link in the note starts in the editor, yet opens the
 * link in a new tab rather than pasting, so following one refuses its paste
 * too, through `refuseThisPaste`.
 */

const MIDDLE = 1

/** Where a middle click means "paste here". */
const EDITABLE = '.cm-editor, input, textarea, [contenteditable]:not([contenteditable="false"])'

// From the press until the click is over, a paste is this click's. A
// release that never arrives, such as one over another window, must not
// leave every later paste refused, so the next press or a lost focus ends
// it too.
let refusing = false
// The same span, for any middle click.
let clicking = false

/** Whether a paste now comes of a middle click, and so brings the primary selection. */
export const byMiddleClick = () => clicking

/** Refuse the paste of the middle click being pressed, which is taken for something else. */
export function refuseThisPaste() {
  refusing = true
}

export function pasteOnlyWhereClicked() {
  window.addEventListener(
    "mousedown",
    (event) => {
      refusing = false
      clicking = event.button === MIDDLE
      if (!clicking) return
      if (event.target instanceof Element && event.target.closest(EDITABLE)) return
      // Also stops the engine's own autoscroll, where there is one;
      // `autoscroll.ts` has nib's.
      event.preventDefault()
      refusing = true
    },
    true,
  )
  window.addEventListener(
    "mouseup",
    (event) => {
      if (event.button !== MIDDLE) return
      // The paste after a release comes in this same task, after `auxclick`.
      setTimeout(() => (refusing = clicking = false))
    },
    true,
  )
  window.addEventListener("blur", () => (refusing = clicking = false))
  window.addEventListener(
    "paste",
    (event) => {
      if (!refusing) return
      event.preventDefault()
      event.stopImmediatePropagation()
    },
    true,
  )
}
