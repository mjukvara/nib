/**
 * The home-screen shortcuts on Android: a long press on nib's icon, and a
 * note pinned to the home screen.
 *
 * The app holds the one that was picked until the page takes it, so a
 * shortcut that started the app waits for the editor, and one picked while
 * nib was open arrives as an event saying to look. Elsewhere there is no
 * bridge and this does nothing.
 */
import { clearPanels } from "./menu"

declare global {
  interface Window {
    nibAndroid?: {
      /** A word, or `note:` and a pinned note's path. */
      takeShortcut(): string | null
      canPinNotes?(): boolean
      /** Whether the launcher was asked; it asks the user in turn. */
      pinNote?(path: string, title: string): boolean
      /** How much of the page the keyboard covers now, in CSS pixels. */
      keyboard?(): number
      /** What the photo of that number among the phone's media is called, if it has that size. */
      photoName?(id: number, size: number): string | null
    }
  }
}

export function followShortcuts(actions: Record<string, (argument: string) => void>) {
  const bridge = window.nibAndroid
  if (!bridge) return
  const take = () => {
    const taken = bridge.takeShortcut() ?? ""
    // Only the first colon: a note's path can hold more.
    const colon = taken.indexOf(":")
    const word = colon < 0 ? taken : taken.slice(0, colon)
    const action = Object.hasOwn(actions, word) ? actions[word] : undefined
    // It comes from outside the page, so unlike the path bar's buttons it can
    // arrive with a panel up. It gives way to a question with no way out.
    if (action && clearPanels()) action(colon < 0 ? "" : taken.slice(colon + 1))
  }
  window.addEventListener("nib-shortcut", take)
  take()
}

/** Whether a note can be put on the home screen here: Android, with a launcher that takes it. */
export function canPinNotes(): boolean {
  return window.nibAndroid?.canPinNotes?.() ?? false
}

export function pinNote(path: string, title: string): boolean {
  return window.nibAndroid?.pinNote?.(path, title) ?? false
}
