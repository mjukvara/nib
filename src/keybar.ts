import type { EditorView } from "@codemirror/view"
import { android } from "./backend"
import type { MarkName } from "./format"
import { iconButton } from "./path"

/**
 * The phone's typing keys, on top of its keyboard.
 *
 * An app cannot add keys to the keyboard itself, so this is the nearest
 * thing: a row that sits on the keyboard's top edge while the cursor is in
 * the note, where the thumbs already are, instead of up in the path bar.
 * It holds what is a key everywhere else and is only worth having while
 * typing: the inline marks, the start of a link, indent and outdent, a
 * line's heading, list item and task box, a link to an address, an image,
 * the date and time, and undo and redo. All but undo
 * and redo scroll sideways when the screen is too narrow for them, and
 * those two stay at the right end, where they always are.
 *
 * It shows while the note has the cursor, and goes with the keyboard: back
 * puts the keyboard away and leaves the cursor in the note, so a keyboard
 * that went down under the bar takes it along, and a tap into the note,
 * which brings the keyboard back, brings it back too. A keyboard nib never
 * heard of, such as one plugged in, leaves the bar out with the cursor, at
 * the bottom of the screen.
 *
 * How much of the page the keyboard covers comes from two places. The app
 * draws edge to edge, so the keyboard is laid over the webview rather than
 * shrinking it, and only Android knows its height: `MainActivity` sends it
 * as a `nib-keyboard` event. A phone's browser shrinks the visual viewport
 * instead, which is the other half. The larger of the two is used, so the
 * keyboard is not counted twice. A webview from 139 on would shrink it in
 * the app too, but `MainActivity` keeps the keyboard from it: see there.
 *
 * In a phone's browser, a visual viewport that has shrunk can also move:
 * scrolling a note down first slides it down the page, up to the
 * keyboard's height, and only then scrolls the page. The bar is fixed to
 * the page's window, not to what is seen of it, so it goes down by as much
 * to stay on the keyboard, a frame or so behind the finger. The app's
 * height knows nothing of that, so the move is taken off whichever height
 * is used. The room below the note stays the keyboard's whole height, or
 * the note would change its length while it scrolls.
 */

interface Options {
  /**
   * Before any button acts. A button changes the text under the cursor,
   * where the keyboard may still be composing a word, so this ends that
   * first and the word is kept as typed.
   */
  onPress: () => void
  /** Put a mark on the selection, or take it off again. */
  onFormat: (mark: MarkName) => void
  /** Start a `[[link]]`, which is typing two brackets where there are keys. */
  onLink: () => void
  /** Indent the line, or nest the list item, which is `Tab` where there are keys. */
  onIndent: () => void
  /** Outdent the line, or the list item, which is `Shift-Tab` where there are keys. */
  onOutdent: () => void
  /** Step the lines through `# `, `## `, `### ` and back to plain text. */
  onHeading: () => void
  /** Make the lines list items, or plain text again. */
  onList: () => void
  /** Make the lines tasks with a box to tick, or plain text again. */
  onTask: () => void
  /** Start a `[text](address)` link, which is four brackets of two kinds to type. */
  onWebLink: () => void
  /** Put in an image, picked from those on the phone. */
  onImage: () => void
  /** Write down the date and time now. */
  onDate: () => void
  /** Undo the last change, which is `Mod-Z` where there are keys. */
  onUndo: () => void
  /** Redo what was undone, which is `Mod-Shift-Z` where there are keys. */
  onRedo: () => void
}

let bar: HTMLElement | null = null
let undoButton: HTMLButtonElement | null = null
let redoButton: HTMLButtonElement | null = null
/** In CSS pixels, as the app last said. */
let fromApp = 0
let covered = 0
/** How far down the page the visual viewport has moved, in CSS pixels. */
let panned = 0
/**
 * Less of the page than this, in CSS pixels, is covered by no keyboard: a
 * phone's browser shrinks its view a little as its address bar comes and
 * goes.
 */
const KEYBOARD = 100
/** Whether the note has the cursor. */
let typing = false
/** Whether the keyboard went down while the note kept the cursor. */
let putAway = false
/** Whether the note lost the cursor only because the window lost focus. */
let windowAway = false

function textButton(name: string, label: string, title: string, run: () => void) {
  const button = document.createElement("button")
  button.type = "button"
  button.className = `nib-path-button is-${name}`
  button.textContent = label
  button.title = title
  button.setAttribute("aria-label", title)
  button.addEventListener("click", run)
  return button
}

/** What the keyboard covers of the page's bottom, and where the view of it is. */
function measure() {
  const viewport = window.visualViewport
  const fromViewport = viewport ? Math.max(0, window.innerHeight - viewport.height) : 0
  const height = Math.round(Math.max(fromApp, fromViewport))
  // Never past the page's own bottom, whatever order the two are told in.
  const down = Math.round(Math.min(height, Math.max(0, viewport?.offsetTop ?? 0)))
  const style = document.documentElement.style
  if (height !== covered) {
    const up = height >= KEYBOARD
    if (up) putAway = false
    else if (typing && covered >= KEYBOARD) putAway = true
    style.setProperty("--keyboard", `${(covered = height)}px`)
    place()
  }
  if (down !== panned) style.setProperty("--panned", `${(panned = down)}px`)
}

/** Out while the note has the cursor, unless the keyboard went away from under it. */
function place() {
  const out = typing && !putAway
  if (!bar || bar.hidden === !out) return
  bar.hidden = !out
  document.body.classList.toggle("nib-with-keybar", out)
}

export function mountKeyBar(options: Options) {
  if (!android) return

  bar = document.createElement("div")
  bar.id = "keybar"
  bar.hidden = true

  const marks = document.createElement("div")
  marks.className = "nib-keybar-marks"
  marks.append(
    textButton("bold", "B", "Bold", () => options.onFormat("bold")),
    textButton("italic", "I", "Italic", () => options.onFormat("italic")),
    textButton("strike", "S", "Strikethrough", () => options.onFormat("strike")),
    textButton("code", "‹›", "Code", () => options.onFormat("code")),
    textButton("link", "[[", "Link to a note", options.onLink),
    iconButton("outdent", "Outdent", options.onOutdent),
    iconButton("indent", "Indent", options.onIndent),
    textButton("heading", "H", "Heading", options.onHeading),
    iconButton("list", "List", options.onList),
    iconButton("task", "Checkbox", options.onTask),
    iconButton("weblink", "Link to an address", options.onWebLink),
    iconButton("image", "Insert image", options.onImage),
    iconButton("clock", "Date and time", options.onDate),
  )

  undoButton = iconButton("undo", "Undo", options.onUndo)
  redoButton = iconButton("redo", "Redo", options.onRedo)
  undoButton.disabled = true
  redoButton.disabled = true

  bar.append(marks, undoButton, redoButton)
  // The note keeps the cursor, and so the keyboard: a button that took the
  // focus would close the keyboard the bar sits on, and leave a mark
  // nothing to go on.
  bar.addEventListener("mousedown", (event) => event.preventDefault())
  // Captured, so it runs before the button's own handler, and only for a
  // button: a tap between them changes nothing.
  bar.addEventListener(
    "click",
    (event) => {
      if ((event.target as Element).closest("button")) options.onPress()
    },
    true,
  )
  document.body.append(bar)

  addEventListener("nib-keyboard", (event) => {
    const height = (event as CustomEvent<number>).detail
    fromApp = Number.isFinite(height) && height > 0 ? height : 0
    measure()
  })
  // The app sends only a change, so a page loaded with the keyboard
  // already up asks where it stands.
  const now = window.nibAndroid?.keyboard?.()
  if (typeof now === "number" && Number.isFinite(now) && now > 0) fromApp = now
  window.visualViewport?.addEventListener("resize", measure)
  window.visualViewport?.addEventListener("scroll", measure)
  measure()
}

/**
 * Show the bar while the note has the cursor, and only then. The note
 * taking the cursor again shows it whatever the keyboard did before, but
 * not when it only gets it back with the window: switching to another app
 * and back brings no keyboard, so a bar put away with it stays away.
 */
export function showKeyBar(focused: boolean) {
  if (focused && !windowAway) putAway = false
  windowAway = !focused && !document.hasFocus()
  typing = focused
  place()
}

/** Grey out undo and redo when there is nothing for them to do. */
export function showHistory(canUndo: boolean, canRedo: boolean) {
  if (undoButton && undoButton.disabled === canUndo) undoButton.disabled = !canUndo
  if (redoButton && redoButton.disabled === canRedo) redoButton.disabled = !canRedo
}

/**
 * Where the cursor must stay above to be seen: the top of the bar, which
 * sits on the keyboard. For CodeMirror's `coveredMargins`, which would
 * otherwise scroll a line into view behind the keyboard, since the page
 * does not know the keyboard is over it.
 *
 * A place on the screen rather than a distance from its bottom, so it
 * holds whichever bottom CodeMirror scrolls to. A webview that shrinks the
 * visual viewport for the keyboard has already taken the keyboard off
 * that bottom, and a distance would take it off again: every keystroke
 * would then scroll the line up by a second keyboard's height, under the
 * tabs. The bar is the element covering, so the margin counts for every
 * scrolling element the bar is drawn over.
 */
export function keyBarMargin(view: EditorView) {
  if (!bar || bar.hidden || !view.hasFocus) return null
  return { bottom: bar.getBoundingClientRect().top, elt: bar }
}

/**
 * Where tooltips have room, such as the list of notes to link to: the window
 * above the bar while the bar is out. For CodeMirror's `tooltipSpace`, which
 * otherwise counts the whole window, keyboard and all, and so puts the list
 * below a line the margin above keeps just over the bar: behind the keyboard,
 * or not drawn at all. With the room ending at the bar, the list goes above
 * the line instead.
 */
export function keyBarSpace(view: EditorView) {
  const win = view.dom.ownerDocument.defaultView ?? window
  const space = { top: 0, left: 0, right: win.innerWidth, bottom: win.innerHeight }
  if (bar && !bar.hidden) space.bottom = Math.min(space.bottom, bar.getBoundingClientRect().top)
  return space
}
