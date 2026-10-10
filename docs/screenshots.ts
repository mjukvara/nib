/**
 * The README's screenshots, taken from the demo vault beside this file.
 *
 * Serves `docs/vault` on a dev server of its own, so neither `notes/` nor a
 * dev server already running is touched, and drives it with the browser
 * checks' Playwright. The clock and the notes' times are fixed, so a rerun
 * on an unchanged editor draws the same pictures.
 *
 *   bun run screenshots              # CHROME_PATH overrides the binary
 */
import { mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { chromium, type Page } from "playwright"
import { createServer } from "vite"
import { vault } from "../server/vault.ts"

const DOCS = `${process.cwd()}/docs`
const VAULT = `${DOCS}/vault`
const PORT = 5174
const CHROME =
  process.env.CHROME_PATH ??
  `${process.env.HOME}/.cache/ms-playwright/chromium-1208/chrome-linux64/chrome`

/** The moment the pictures are taken, and the notes were last saved before it. */
const NOW = new Date("2026-10-10T10:00:00")
const SAVED = new Date("2026-10-10T09:12:00")
for (const entry of readdirSync(VAULT, { recursive: true, withFileTypes: true }))
  if (entry.isFile()) utimesSync(`${entry.parentPath}/${entry.name}`, SAVED, SAVED)

// The dev server searches with ripgrep, whose threads report the notes in
// whatever order they finish. The desktop app's vault goes through them by
// path, and so does ripgrep here.
const rgConfig = mkdtempSync(`${tmpdir()}/nib-screenshots-`)
writeFileSync(`${rgConfig}/ripgreprc`, "--sort=path\n")
process.env.RIPGREP_CONFIG_PATH = `${rgConfig}/ripgreprc`

const server = await createServer({
  configFile: false,
  root: process.cwd(),
  logLevel: "silent",
  plugins: [vault(VAULT)],
  server: { host: "127.0.0.1", port: PORT, strictPort: true },
})
await server.listen()
const browser = await chromium.launch({ executablePath: CHROME })

/** Fail rather than take a picture of something that is not there. */
async function expectVisible(page: Page, selector: string) {
  await page.locator(selector).first().waitFor({ state: "visible", timeout: 5000 })
}

/** Open a note by its URL, and let the editor settle. */
async function open(page: Page, note: string) {
  await page.clock.setFixedTime(NOW)
  await page.goto(`http://127.0.0.1:${PORT}/#${encodeURIComponent(note)}`, { waitUntil: "networkidle" })
  await expectVisible(page, ".cm-content")
  await page.waitForTimeout(500)
}

try {
  const desktop = await browser.newContext({ viewport: { width: 1200, height: 760 }, locale: "en-US" })
  const page = await desktop.newPage()
  await open(page, "Kitchen/Sourdough.md")
  // A second tab, then the note the picture is of.
  await page.keyboard.press("Control+o")
  await expectVisible(page, ".nib-switcher-input")
  await page.keyboard.type("raised")
  await page.keyboard.press("Control+Enter")
  await expectVisible(page, ".cm-line >> text=Sow the")
  // The cursor in a word shows the markdown around it, and nothing else's.
  await page.locator(".cm-line >> text=winter").click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${DOCS}/desktop.png` })

  await page.keyboard.press("Control+o")
  await expectVisible(page, ".nib-switcher-input")
  await page.keyboard.type("kit")
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${DOCS}/palette.png` })
  await page.keyboard.press("Escape")

  await page.keyboard.press("Control+Shift+f")
  await expectVisible(page, ".nib-search .nib-switcher-input")
  await page.keyboard.type("garlic")
  await expectVisible(page, ".nib-search-line")
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${DOCS}/search.png` })

  const phone = await browser.newContext({
    // A Pixel 8's, tall enough that the note ends above the path in the corner.
    viewport: { width: 412, height: 915 },
    deviceScaleFactor: 2,
    hasTouch: true,
    isMobile: true,
    locale: "en-US",
    // What makes the front end draw the phone's buttons, as on Android.
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  })
  const app = await phone.newPage()
  await open(app, "Garden/Raised beds.md")
  await app.screenshot({ path: `${DOCS}/phone.png` })
} finally {
  await browser.close()
  await server.close()
  rmSync(rgConfig, { recursive: true })
}
