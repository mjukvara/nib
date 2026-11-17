/**
 * Phone checks that run both in the browser suite, at a phone's size with
 * touch, and in the Android check, against the app in Waydroid. They only
 * drive the page, so they leave out what the dev server alone has, such as
 * `window.__view`, and the caller puts the notes they need in its vault.
 */
import type { Locator, Page } from "playwright"

export type Check = (ok: boolean, label: string, detail?: string) => void

/**
 * Touches the middle of `target` and lifts again, as `Locator.tap` does.
 * Playwright refuses `tap` on an Android WebView's page, whose context it
 * does not mark as having touch, so this sends the same events over CDP.
 */
export const tap = async (page: Page, target: Locator) => {
  // `boundingBox` waits 30s for an element that is not there.
  const box = (await target.count()) ? await target.boundingBox() : null
  if (!box) throw new Error(`nothing to tap: ${target}`)
  const point = { x: box.x + box.width / 2, y: box.y + box.height / 2 }
  const cdp = await page.context().newCDPSession(page)
  try {
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] })
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  } finally {
    await cdp.detach()
  }
}

/**
 * Makes `page` report a touch screen, `(pointer: coarse)` included, as a
 * Playwright context with `hasTouch` does. Waydroid's input is a mouse, so the
 * app there would otherwise take the desktop's path wherever it asks.
 */
export const touchScreen = async (page: Page) => {
  // Not detached: the emulation lasts only as long as the session that set it.
  const cdp = await page.context().newCDPSession(page)
  await cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 })
}

/**
 * On a phone a tag is tapped, and the list it opens is there to be tapped
 * too, so the keyboard stays down. `page` shows a note that holds a tag, and
 * `tagged` is the only note with that tag.
 */
export const tappedTagLists = async (page: Page, check: Check, tagged: string, where: string) => {
  const tag = page.locator(".cm-md-tag").first()
  await tag.waitFor({ timeout: 10_000 }).catch(() => {})
  // No wait for the tags to be read: a tap meanwhile waits for them.
  await tap(page, tag).catch(() => {})
  await page
    .waitForFunction((n) => document.querySelector(".nib-switcher-item")?.textContent === n, tagged, { timeout: 10_000 })
    .catch(() => {})
  const items = await page.locator(".nib-switcher-item").allTextContents()
  const focused = await page.evaluate(() =>
    document.activeElement?.closest(".cm-editor")
      ? "the note"
      : document.activeElement === document.body
        ? ""
        : (document.activeElement?.className ?? ""),
  )
  check(
    JSON.stringify(items) === JSON.stringify([tagged]) && focused === "",
    `${where}, a tapped tag lists its notes without raising the keyboard`,
    `${JSON.stringify(items)}, focused: ${focused}`,
  )
}
