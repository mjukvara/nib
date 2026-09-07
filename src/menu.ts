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

export function openMenu(x: number, y: number, items: MenuItem[]) {
  dismissMenu?.()

  const menu = document.createElement("div")
  menu.className = "nib-menu"
  menu.style.left = `${x}px`
  menu.style.top = `${y}px`

  for (const item of items) {
    const button = document.createElement("button")
    button.type = "button"
    button.className = `nib-menu-item${item.destructive ? " is-destructive" : ""}`
    button.textContent = item.label
    button.addEventListener("click", () => {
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

/** Ask before doing something that cannot be taken back. Resolves to the answer. */
export function confirmAction(message: string, confirmLabel: string): Promise<boolean> {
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
        finish(true)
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

/**
 * Ask for a line of text. Resolves to null if the question is dismissed.
 *
 * Naming a folder is the only thing that needs this, and it needs it to
 * look like the rest of the app rather than like the webview's `prompt`.
 */
export function askText(message: string, confirmLabel: string, initial = ""): Promise<string | null> {
  return new Promise((resolve) => {
    const backdrop = document.createElement("div")
    backdrop.className = "nib-switcher-backdrop"

    const panel = document.createElement("div")
    panel.className = "nib-switcher nib-confirm nib-ask"

    const text = document.createElement("p")
    text.className = "nib-confirm-text"
    text.textContent = message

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

    const finish = (answer: string | null) => {
      backdrop.remove()
      document.removeEventListener("keydown", onKey, true)
      resolve(answer)
    }
    const submit = () => {
      const value = field.value.trim()
      finish(value ? value : null)
    }
    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.preventDefault()
        finish(null)
      } else if (event.key === "Enter") {
        event.preventDefault()
        submit()
      }
    }

    cancel.addEventListener("click", () => finish(null))
    confirm.addEventListener("click", submit)
    backdrop.addEventListener("mousedown", (event) => {
      if (event.target === backdrop) finish(null)
    })
    document.addEventListener("keydown", onKey, true)

    buttons.append(cancel, confirm)
    panel.append(text, field, buttons)
    backdrop.appendChild(panel)
    document.body.appendChild(backdrop)
    field.focus()
    field.select()
  })
}
