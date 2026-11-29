/**
 * A middle press beside or below the note scrolls it, as Firefox does.
 *
 * In the text a middle click pastes, so autoscroll starts only on the bare
 * page around the column, which is what Firefox does with both turned on.
 * A marker is left where the button went down, and the further the pointer
 * goes above or below it, the faster the note scrolls that way. Moving
 * while the button is held and letting go ends it on the release; letting go
 * where it was pressed leaves it running until the next press, of any
 * button, or Escape. That press does nothing else: it only ends the scroll.
 *
 * `src/middle.ts` already claims a middle press outside the text and refuses
 * its paste, so the engine's own autoscroll, where there is one, never starts.
 */

import { menuIsOpen } from "./menu"
import { refuseThisPaste } from "./middle"

const MIDDLE = 1

/** How far the pointer may go from the marker before the note moves. */
const STILL = 12

/** Pixels a second, for each pixel past `STILL`. */
const SPEED = 10

let ending: (() => void) | null = null

function swallow(event: Event) {
  event.preventDefault()
  event.stopImmediatePropagation()
}

export function autoscrollFromMargins(page: HTMLElement) {
  window.addEventListener("mousedown", (event) => {
    if (event.button !== MIDDLE || ending) return
    const target = event.target
    const bare = target === page || target === document.body || target === document.documentElement
    if (!bare || menuIsOpen()) return
    const scroller = document.scrollingElement
    if (!scroller || scroller.scrollHeight <= scroller.clientHeight) return
    start(event, scroller)
  })
}

function start(press: MouseEvent, scroller: Element) {
  const originY = press.clientY
  let pointerY = originY
  let moved = false

  const marker = document.createElement("div")
  marker.className = "nib-autoscroll"
  marker.style.left = `${press.clientX}px`
  marker.style.top = `${originY}px`
  document.body.append(marker)
  document.body.classList.add("nib-autoscrolling")

  // From the first frame's own time: `performance.now()` here can be later
  // than it, which would move the note back a little on that frame.
  let last: number | null = null
  // The position is kept here, since `scrollTop` reads back whole pixels:
  // adding a fraction to it each frame would lose the fraction every time.
  let pos = scroller.scrollTop
  let frame = requestAnimationFrame(function step(now) {
    const off = pointerY - originY
    const past = Math.max(0, Math.abs(off) - STILL)
    if (past > 0 && last !== null) {
      // A wheel turn or the end of the note moved it from where it was put.
      if (Math.abs(scroller.scrollTop - pos) >= 1) pos = scroller.scrollTop
      pos += Math.sign(off) * past * SPEED * ((now - last) / 1000)
      pos = Math.max(0, Math.min(pos, scroller.scrollHeight - scroller.clientHeight))
      scroller.scrollTop = pos
    }
    last = now
    frame = requestAnimationFrame(step)
  })

  const move = (event: MouseEvent) => {
    pointerY = event.clientY
    if (Math.abs(pointerY - originY) > STILL) moved = true
    const off = pointerY - originY
    marker.dataset.direction = off < -STILL ? "up" : off > STILL ? "down" : ""
  }

  // The press that ends it is claimed whole, so it neither places the caret
  // nor opens a link, nor pastes.
  const endingPress = (event: MouseEvent) => {
    swallow(event)
    if (event.button === MIDDLE) refuseThisPaste()
    end()
    swallowUntilReleased()
  }
  const releaseOwn = (event: MouseEvent) => {
    if (event.button === MIDDLE && moved) end()
  }
  const key = (event: KeyboardEvent) => {
    if (event.key !== "Escape") return
    swallow(event)
    end()
  }

  const end = () => {
    cancelAnimationFrame(frame)
    marker.remove()
    document.body.classList.remove("nib-autoscrolling")
    window.removeEventListener("mousemove", move, true)
    window.removeEventListener("mousedown", endingPress, true)
    window.removeEventListener("mouseup", releaseOwn, true)
    window.removeEventListener("keydown", key, true)
    window.removeEventListener("blur", end)
    ending = null
  }
  ending = end

  window.addEventListener("mousemove", move, true)
  // From the next press on; this one is still on its way down.
  setTimeout(() => {
    if (ending === end) window.addEventListener("mousedown", endingPress, true)
  })
  window.addEventListener("mouseup", releaseOwn, true)
  window.addEventListener("keydown", key, true)
  window.addEventListener("blur", end)
}

const AFTER_PRESS = ["mouseup", "click", "auxclick", "contextmenu"]

/** The release and click of the press that ended a scroll come after it; take those too. */
function swallowUntilReleased() {
  const stop = () => {
    window.removeEventListener("mouseup", released, true)
    window.removeEventListener("blur", stop)
    for (const type of AFTER_PRESS) window.removeEventListener(type, swallow, true)
  }
  // The click comes in the same task as the release, after it. Before the
  // swallowing listener, which would stop this one too.
  const released = () => setTimeout(stop)
  window.addEventListener("mouseup", released, true)
  // A release that never comes, such as one over another window.
  window.addEventListener("blur", stop)
  for (const type of AFTER_PRESS) window.addEventListener(type, swallow, true)
}
