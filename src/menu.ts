/**
 * A small menu at the pointer, and a confirmation for what cannot be undone.
 *
 * Its own elements rather than the webview's `confirm`: a native dialog
 * looks like the system's rather than the app's, and what a webview does
 * with one is not the same everywhere.
 */

export interface MenuItem {
  label: string
  run: () => void
  /** Drawn as a warning, and separated from the rest. */
  destructive?: boolean
}

let dismissMenu: (() => void) | null = null

/** Whether the pointer menu is showing, so that a click outside it is its dismissal. */
export function menuIsOpen(): boolean {
  return dismissMenu !== null
}

/**
 * Close the pointer menu and every panel that is open, as a tap beside them
 * would: questions are answered with no, and the palette picks nothing. Says
 * whether the way is clear, as a question with no way out ignores the tap.
 */
export function clearPanels(): boolean {
  dismissMenu?.()
  const open = () => document.querySelectorAll(".nib-switcher-backdrop")
  open().forEach((backdrop) => backdrop.dispatchEvent(new MouseEvent("mousedown")))
  return open().length === 0
}

/**
 * How long a menu ignores a press outside itself.
 *
 * A long press opens the menu under the finger, and if the menu had to be
 * moved to stay on screen, lifting that finger lands outside it -- which
 * would dismiss the menu the same gesture just opened. Nobody dismisses a
 * menu deliberately this fast.
 */
const SETTLE_MS = 150

export function openMenu(x: number, y: number, items: MenuItem[]) {
  dismissMenu?.()
  const opened = performance.now()
  const settling = () => performance.now() - opened < SETTLE_MS
  /**
   * Whether anything has been pressed inside the menu since it opened.
   *
   * This is what tells a chosen item from the tap that opened the menu: a
   * real click presses and releases on the item, while the tap ending a long
   * press came down on the row behind and only comes up here, because this
   * is what is under the finger by then. Timing cannot tell them apart --
   * a deliberate click can be quicker than a finger lifting.
   */
  let pressedInside = false

  const menu = document.createElement("div")
  menu.className = "nib-menu"
  menu.addEventListener("pointerdown", () => {
    pressedInside = true
  })
  menu.style.left = `${x}px`
  menu.style.top = `${y}px`

  for (const item of items) {
    const button = document.createElement("button")
    button.type = "button"
    button.className = `nib-menu-item${item.destructive ? " is-destructive" : ""}`
    button.textContent = item.label
    button.addEventListener("click", (event) => {
      // `detail` is 0 for a click the keyboard made, which has no press of
      // its own and is not the gesture this is guarding against.
      if (event.detail > 0 && !pressedInside) return
      close()
      item.run()
    })
    menu.appendChild(button)
  }

  function close() {
    dismissMenu = null
    menu.remove()
    document.removeEventListener("mousedown", onOutside, true)
    document.removeEventListener("keydown", onKey, true)
    window.removeEventListener("blur", close)
  }

  function onOutside(event: MouseEvent) {
    if (settling()) return
    if (!menu.contains(event.target as Node)) close()
  }
  function onKey(event: KeyboardEvent) {
    if (event.key === "Escape") {
      event.preventDefault()
      close()
    }
  }

  document.addEventListener("mousedown", onOutside, true)
  document.addEventListener("keydown", onKey, true)
  window.addEventListener("blur", close)
  document.body.appendChild(menu)

  // Keep it on screen when opened near an edge.
  const box = menu.getBoundingClientRect()
  if (box.right > window.innerWidth) menu.style.left = `${window.innerWidth - box.width - 6}px`
  if (box.bottom > window.innerHeight) menu.style.top = `${window.innerHeight - box.height - 6}px`

  dismissMenu = close
}

/**
 * Ask which of two things to do, with no way out.
 *
 * For a question that has to be answered before anything else can happen --
 * a note edited in two places cannot stay that way. Both answers are given
 * as buttons rather than one being the escape, because neither is the safe
 * default: each discards one side.
 */
export function chooseAction(
  message: string,
  first: string,
  second: string,
): Promise<"first" | "second"> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div")
    backdrop.className = "nib-switcher-backdrop"

    const panel = document.createElement("div")
    panel.className = "nib-switcher nib-confirm nib-choice"

    const text = document.createElement("p")
    text.className = "nib-confirm-text"
    text.textContent = message

    const buttons = document.createElement("div")
    buttons.className = "nib-confirm-buttons"

    const make = (label: string, answer: "first" | "second") => {
      const button = document.createElement("button")
      button.type = "button"
      // Both weighted the same. Colouring one as the dangerous choice would
      // be a lie: each discards a side, and neither is the safe one.
      button.className = "nib-choice-button"
      button.textContent = label
      button.addEventListener("click", () => {
        backdrop.remove()
        resolve(answer)
      })
      return button
    }

    buttons.append(make(second, "second"), make(first, "first"))
    panel.append(text, buttons)
    backdrop.appendChild(panel)
    document.body.appendChild(backdrop)
    panel.querySelector<HTMLButtonElement>(".nib-choice-button")?.focus()
  })
}

/**
 * Ask before doing something that cannot be taken back. Resolves to the answer.
 *
 * Enter says yes, as the person has just asked for it. With `enterOnFocused`
 * it answers with the button that has the focus, at first "Cancel": for a
 * question that comes up by itself, which an Enter may not have been meant for.
 */
export function confirmAction(
  message: string,
  confirmLabel: string,
  { enterOnFocused = false } = {},
): Promise<boolean> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div")
    backdrop.className = "nib-switcher-backdrop"

    const panel = document.createElement("div")
    panel.className = "nib-switcher nib-confirm"

    const text = document.createElement("p")
    text.className = "nib-confirm-text"
    text.textContent = message

    const buttons = document.createElement("div")
    buttons.className = "nib-confirm-buttons"

    const cancel = document.createElement("button")
    cancel.type = "button"
    cancel.className = "nib-confirm-cancel"
    cancel.textContent = "Cancel"

    const confirm = document.createElement("button")
    confirm.type = "button"
    confirm.className = "nib-confirm-go"
    confirm.textContent = confirmLabel

    const finish = (answer: boolean) => {
      backdrop.remove()
      document.removeEventListener("keydown", onKey, true)
      resolve(answer)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault()
        finish(false)
      } else if (event.key === "Enter") {
        event.preventDefault()
        finish(!enterOnFocused || document.activeElement === confirm)
      }
    }

    cancel.addEventListener("click", () => finish(false))
    confirm.addEventListener("click", () => finish(true))
    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) finish(false)
    })
    document.addEventListener("keydown", onKey, true)

    buttons.append(cancel, confirm)
    panel.append(text, buttons)
    backdrop.appendChild(panel)
    document.body.appendChild(backdrop)
    // Cancel is focused, not the destructive one.
    cancel.focus()
  })
}

/** An answer, and whether it was given with the modifier held. */
export type Answer = {
  text: string
  /**
   * Ctrl or Cmd was down on the Enter or the click that confirmed it, which
   * means the same here as it does anywhere else: do it aside, in a new tab.
   */
  mod: boolean
  /**
   * The folder was clicked rather than the answer given: the question is
   * to be asked again somewhere else. `text` is what the field held, so
   * that it can be asked again with what was typed.
   */
  elsewhere?: boolean
}

/**
 * Ask for a line of text. Resolves to null if the question is dismissed.
 *
 * Naming a new note or folder needs this, and needs it to look like the rest
 * of the app rather than like the webview's `prompt`.
 *
 * With `where`, the message ends in that folder, drawn as a button that
 * answers with `elsewhere`: a new note goes in a folder, and the one it
 * would go in is what to click to change it. The text then keeps the cursor
 * at its end rather than selected, since it is being asked for again.
 */
export function askText(
  message: string,
  confirmLabel: string,
  initial = "",
  where?: string,
): Promise<Answer | null> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div")
    backdrop.className = "nib-switcher-backdrop"

    const panel = document.createElement("div")
    panel.className = "nib-switcher nib-confirm nib-ask"

    const text = document.createElement("p")
    text.className = "nib-confirm-text"
    text.textContent = message

    let place: HTMLButtonElement | null = null
    if (where !== undefined) {
      place = document.createElement("button")
      place.type = "button"
      place.className = "nib-ask-where"
      place.textContent = where
      place.title = "Choose another folder"
      text.append(" ", place)
    }

    const field = document.createElement("input")
    field.className = "nib-ask-field"
    field.spellcheck = false
    field.value = initial

    const buttons = document.createElement("div")
    buttons.className = "nib-confirm-buttons"

    const cancel = document.createElement("button")
    cancel.type = "button"
    cancel.className = "nib-confirm-cancel"
    cancel.textContent = "Cancel"

    const confirm = document.createElement("button")
    confirm.type = "button"
    confirm.className = "nib-choice-button"
    confirm.textContent = confirmLabel

    const finish = (answer: Answer | null) => {
      backdrop.remove()
      document.removeEventListener("keydown", onKey, true)
      resolve(answer)
    }
    const submit = (event: KeyboardEvent | MouseEvent) => {
      const value = field.value.trim()
      finish(value ? { text: value, mod: event.metaKey || event.ctrlKey } : null)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault()
        finish(null)
      } else if (event.key === "Enter" && !(place && event.target === place)) {
        // Enter on the folder, reached with Tab, is a click on it.
        event.preventDefault()
        submit(event)
      }
    }

    cancel.addEventListener("click", () => finish(null))
    confirm.addEventListener("click", submit)
    place?.addEventListener("click", () => finish({ text: field.value, mod: false, elsewhere: true }))
    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) finish(null)
    })
    document.addEventListener("keydown", onKey, true)

    buttons.append(cancel, confirm)
    panel.append(text, field, buttons)
    backdrop.appendChild(panel)
    document.body.appendChild(backdrop)
    field.focus()
    if (place) field.setSelectionRange(field.value.length, field.value.length)
    else field.select()
  })
}
