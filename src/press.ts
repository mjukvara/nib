/**
 * A menu on a right click, and on a long press where there is no second
 * button. Shared by the tree, the tabs and the phone's overview.
 */

/** How long a finger has to stay put for a press to be a menu and not a tap. */
const LONG_PRESS_MS = 500
/** How far it may drift in that time before it is a scroll instead. */
const PRESS_SLOP_PX = 10
/**
 * When a long press last opened a menu, so the tap it ends on is ignored.
 * Never, to start with: a time of 0 would swallow every tap in the page's
 * first 0.7 seconds.
 */
let pressedAt = -Infinity
export const endingALongPress = () => performance.now() - pressedAt < 700

/**
 * Open `element`'s menu on a right click, and on a long press.
 *
 * A phone has no second button. Holding still for half a second is what it
 * has instead, and it has to be told apart from the two gestures that start
 * the same way: a tap, which is over before the timer, and a scroll, which
 * moves. The tap the finger ends on is swallowed, or lifting it would open
 * the note the menu is about.
 */
export function menuOn(element: HTMLElement, open: (x: number, y: number) => void) {
  element.addEventListener("contextmenu", (event) => {
    event.preventDefault()
    // Or it reaches whatever is behind, whose menu would open second and
    // replace this one.
    event.stopPropagation()
    open(event.clientX, event.clientY)
  })

  let timer: ReturnType<typeof setTimeout> | undefined
  let from: { x: number; y: number } | null = null
  const forget = () => {
    clearTimeout(timer)
    timer = undefined
    from = null
  }

  element.addEventListener("pointerdown", (event) => {
    if (event.pointerType !== "touch") return
    // This row's press, not the pane's behind it.
    event.stopPropagation()
    const { clientX: x, clientY: y } = event
    from = { x, y }
    timer = setTimeout(() => {
      forget()
      pressedAt = performance.now()
      open(x, y)
    }, LONG_PRESS_MS)
  })
  element.addEventListener("pointermove", (event) => {
    if (!from) return
    if (Math.hypot(event.clientX - from.x, event.clientY - from.y) > PRESS_SLOP_PX) forget()
  })
  element.addEventListener("pointerup", forget)
  element.addEventListener("pointercancel", forget)
}
