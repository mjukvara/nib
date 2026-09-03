/**
 * Browser checks for the things a DOM stub cannot see.
 *
 * Widget sizing and coordinate mapping need real layout, and the bugs they
 * produce are silent: clicks land on the wrong line and nothing throws. Run
 * against a running dev server.
 *
 *   bun run test/browser.ts            # CHROME_PATH overrides the binary
 */
import { chromium } from "playwright"

const APP_URL = process.env.MD_URL ?? "http://127.0.0.1:5173/"
const CHROME =
  process.env.CHROME_PATH ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome`

const failures: string[] = []
const check = (ok: boolean, label: string, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail && `  ${detail}`}`)
  if (!ok) failures.push(label)
}

const browser = await chromium.launch({ executablePath: CHROME })
const page = await browser.newPage({ viewport: { width: 900, height: 1000 } })
const pageErrors: string[] = []
page.on("pageerror", (e) => pageErrors.push(String(e)))
page.on("response", (r) => {
  if (r.status() >= 400) pageErrors.push(`${r.status()} ${r.url()}`)
})

await page.goto(APP_URL, { waitUntil: "networkidle" })
await page.waitForSelector(".cm-content")
await page.evaluate(() => {
  const view = (window as any).__view
  view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true })
})
await page.waitForTimeout(900)

check(pageErrors.length === 0, "no page errors", pageErrors.join("; "))

// The height map must match what is painted. Widget margins are the usual way
// this breaks, and every coordinate below the offending widget goes with it.
const heightGap = await page.evaluate(() => {
  const view = (window as any).__view
  return Math.round(view.contentDOM.getBoundingClientRect().height - view.contentHeight)
})
check(Math.abs(heightGap) <= 1, "height map matches painted height", `off by ${heightGap}px`)

// Coordinate mapping, against the browser's own hit testing.
const drift = await page.evaluate(() => {
  const view = (window as any).__view
  const bad: string[] = []
  for (const el of [...document.querySelectorAll(".cm-line")] as HTMLElement[]) {
    const box = el.getBoundingClientRect()
    if (box.height === 0 || !el.textContent?.trim()) continue
    const x = box.left + Math.min(40, box.width / 2)
    const y = box.top + box.height / 2
    const caret = (document as any).caretPositionFromPoint(x, y)
    if (!caret || !view.contentDOM.contains(caret.offsetNode)) continue
    let truth: number
    try {
      truth = view.posAtDOM(caret.offsetNode) + caret.offset
    } catch {
      continue
    }
    const got = view.posAtCoords({ x, y })
    if (got !== truth) bad.push(`${JSON.stringify(el.textContent.slice(0, 24))} ${got} vs ${truth}`)
  }
  return bad
})
check(drift.length === 0, "posAtCoords agrees with the browser", drift.slice(0, 3).join(" | "))

// Mod-click follows a wiki link.
const link = page.locator(".cm-md-wikilink").first()
await link.scrollIntoViewIfNeeded()
const label = await link.textContent()
await link.click({ modifiers: ["Control"] })
await page.waitForTimeout(400)
const hash = decodeURIComponent(new URL(page.url()).hash.slice(1))
check(hash.length > 0, "mod-click follows a wiki link", `${label} -> ${hash || "(nothing)"}`)

// Mod-click on an inline link opens it externally.
const external = page.locator(".cm-md-link").first()
await external.scrollIntoViewIfNeeded()
const [popup] = await Promise.all([
  page.waitForEvent("popup", { timeout: 3000 }).catch(() => null),
  external.click({ modifiers: ["Control"] }),
])
check(popup !== null, "mod-click opens an inline link", popup ? popup.url() : "(no window opened)")
await popup?.close()

await browser.close()
console.log(failures.length ? `\n${failures.length} failing` : "\nall checks passed")
process.exit(failures.length ? 1 : 0)
