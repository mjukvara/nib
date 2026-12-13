/**
 * Android's back, which the app hands the page before going back itself.
 *
 * Back on a phone is Escape on a keyboard: it closes search, the palette, a
 * menu, a question, find in the note, whatever Escape would close, and every
 * one of those already takes Escape and says so with `preventDefault`. So
 * back sends the page an Escape, and only when nothing took it does the app
 * go back in its history, which is the notes', or leave. Without this, back
 * with a panel open changed the note behind it, or closed nib.
 *
 * Then `under`, for what Escape leaves alone but back should close, such as
 * the tree's drawer over the note on a phone.
 *
 * A question with no way out takes no Escape and stays. Back then does
 * nothing at all, rather than open another note behind it.
 */
declare global {
  interface Window {
    /** Called by the app on Android's back. Whether the page took it. */
    nibBack?: () => boolean
  }
}

export function takeBack(under: () => boolean = () => false) {
  window.nibBack = () => back(under)
}

function back(under: () => boolean): boolean {
  const focused = document.activeElement
  // CodeMirror's keys, find's Escape among them, listen on the note itself.
  const target =
    focused instanceof HTMLElement && focused !== document.body
      ? focused
      : (document.querySelector<HTMLElement>(".cm-content") ?? document.body)
  const escape = new KeyboardEvent("keydown", { key: "Escape", code: "Escape", bubbles: true, cancelable: true })
  target.dispatchEvent(escape)
  if (escape.defaultPrevented || document.querySelector(".nib-switcher-backdrop")) return true
  return under()
}
