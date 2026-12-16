/**
 * The README's screenshots, taken from the demo vault beside this file.
 *
 * Serves `docs/vault` on a dev server of its own, so neither `notes/` nor a
 * dev server already running is touched, and drives it with the browser
 * checks' Playwright. The clock and the notes' times are fixed, so a rerun
 * on an unchanged editor draws the same pictures.
 *
 * `typing.gif` is the editor being typed in, taken from a copy of the vault
 * so the typing leaves no trace here, and put together by `ffmpeg`.
 *
 *   bun run screenshots              # CHROME_PATH overrides the binary
 */
import { execFileSync } from "node:child_process"
import { cpSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { chromium, type Locator, type Page } from "playwright"
import { createServer } from "vite"
import { vault } from "../server/vault.ts"

const DOCS = `${process.cwd()}/docs`
const VAULT = `${DOCS}/vault`
const PORT = 5174
const CHROME = process.env.CHROME_PATH ?? chromium.executablePath()
/** Where the typing is done: a copy, thrown away afterwards. */
const SCRATCH = mkdtempSync(`${tmpdir()}/nib-screenshots-`)
cpSync(VAULT, `${SCRATCH}/vault`, { recursive: true })

/** The moment the pictures are taken, and the notes were last saved before it. */
const NOW = new Date("2026-10-10T10:00:00")
const SAVED = new Date("2026-10-10T09:12:00")
for (const entry of readdirSync(VAULT, { recursive: true, withFileTypes: true }))
  if (entry.isFile()) utimesSync(`${entry.parentPath}/${entry.name}`, SAVED, SAVED)
// The typing is done on the real clock, since a completion refuses Enter
// until a moment has passed by Date.now(), which a fixed clock never lets
// pass; so the copy's notes were saved a moment ago rather than at SAVED.
for (const entry of readdirSync(`${SCRATCH}/vault`, { recursive: true, withFileTypes: true }))
  if (entry.isFile()) utimesSync(`${entry.parentPath}/${entry.name}`, new Date(), new Date())

async function serve(dir: string, port: number) {
  const server = await createServer({
    configFile: false,
    root: process.cwd(),
    logLevel: "silent",
    plugins: [vault(dir)],
    server: { host: "127.0.0.1", port, strictPort: true },
  })
  await server.listen()
  return server
}
const server = await serve(VAULT, PORT)
const scratch = await serve(`${SCRATCH}/vault`, PORT + 1)
const browser = await chromium.launch({ executablePath: CHROME })

/**
 * Fail rather than take a picture of something that is not there. The one
 * in sight, since a note in another tab has an editor of its own, hidden.
 */
async function expectVisible(page: Page, selector: string, timeout = 5000) {
  await page.locator(`${selector} >> visible=true`).first().waitFor({ state: "visible", timeout })
}

/** Open a note by its URL, and let the editor settle. */
async function open(page: Page, note: string, port = PORT, fixed = true) {
  if (fixed) await page.clock.setFixedTime(NOW)
  await page.goto(`http://127.0.0.1:${port}/#${encodeURIComponent(note)}`, { waitUntil: "networkidle" })
  // A while, for the dev server's first load of the front end on a busy machine.
  await expectVisible(page, ".cm-content", 30000)
  await page.waitForTimeout(500)
}

/** About how long the cursor is shown, and then hidden, as it blinks, in seconds. */
const BLINK = 0.5
/** The least a frame is held: the length of the steps in a movement. */
const STEP = 0.08
/** Set on the page's root while the cursor is in the dark half of a blink. */
const CURSOR_HIDDEN = "film-cursor-hidden"
const POINTER = "film-pointer"
const PRESSED = "is-pressed"

/**
 * The frames of `typing.gif`: a picture after every few keys, held for as
 * long as `hold` says, and `ffmpeg` joins them. One palette for every frame
 * keeps the picture typed in its colours, and a fine ordered dither keeps
 * its gradient smooth without speckling the text.
 *
 * The cursor is the browser's own, kept from blinking by itself, since the
 * frames would catch it on or off at random: it is steady while keys are
 * typed, and blinks in a frame held for longer. No screenshot shows the
 * system's mouse pointer, so one is drawn over the page.
 */
class Film {
  private frames: { file: string; hold: number }[] = []
  private constructor(private page: Page) {}
  static async start(page: Page) {
    await page.addStyleTag({
      content: `
        * { caret-animation: manual; }
        .${CURSOR_HIDDEN} * { caret-color: transparent !important; }
        #${POINTER} { position: fixed; left: 0; top: 0; z-index: 9999; pointer-events: none; }
        #${POINTER} circle { display: none; }
        #${POINTER}.${PRESSED} circle { display: inline; }
      `,
    })
    return new Film(page)
  }
  /** Takes a picture, or one for each half of a blink when held that long. */
  async frame(hold = STEP) {
    const halves = Math.max(1, Math.round(hold / BLINK))
    for (let i = 0; i < halves; i++) {
      await this.page.evaluate(
        ([name, hidden]) => document.documentElement.classList.toggle(name, hidden),
        [CURSOR_HIDDEN, i % 2 === 1] as const,
      )
      await this.shoot(hold / halves)
    }
    await this.page.evaluate(name => document.documentElement.classList.remove(name), CURSOR_HIDDEN)
  }
  private async shoot(hold: number) {
    const file = `${SCRATCH}/frame-${String(this.frames.length).padStart(3, "0")}.png`
    // Playwright hides the cursor unless told to leave it.
    await this.page.screenshot({ path: file, caret: "initial" })
    this.frames.push({ file, hold })
  }
  /** Brings the mouse pointer in from below the page, and clicks with it. */
  async click(target: Locator) {
    const box = await target.boundingBox()
    const size = this.page.viewportSize()
    if (!box || !size) throw new Error("nothing to click")
    // Low in its right half, so the arrow leaves most of it to be seen.
    const to = { x: box.x + box.width * 0.7, y: box.y + box.height * 0.7 }
    const from = { x: size.width * 0.6, y: size.height }
    // An arrow whose tip is at the middle of the picture, as is the ring
    // that shows a press.
    await this.page.evaluate(id => {
      document.body.insertAdjacentHTML(
        "beforeend",
        `<svg id="${id}" width="60" height="60" viewBox="-30 -30 60 60">
          <circle r="16" fill="var(--accent)" fill-opacity="0.25" stroke="var(--accent)" stroke-width="2"/>
          <path d="M0 0V21L5 16.5L8.5 24.5L12 23L8.5 15.2H15Z" fill="#111" stroke="#fff" stroke-width="1.5" stroke-linejoin="round"/>
        </svg>`,
      )
    }, POINTER)
    const moves = 14
    for (let i = 0; i <= moves; i++) {
      // Slow at both ends, as a hand moves it.
      const t = (1 - Math.cos((Math.PI * i) / moves)) / 2
      const at = { x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t }
      await this.page.mouse.move(at.x, at.y)
      await this.page.evaluate(
        ([id, x, y]) => {
          document.getElementById(id)!.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%)`
        },
        [POINTER, at.x, at.y] as const,
      )
      await this.shoot(STEP)
    }
    await this.shoot(0.4)
    // The ring comes before the press itself, which already ticks a box.
    await this.ring(true)
    await this.shoot(0.25)
    await this.page.mouse.down()
    await this.page.mouse.up()
    await this.ring(false)
  }
  private async ring(shown: boolean) {
    await this.page.evaluate(
      ([id, name, on]) => document.getElementById(id)!.classList.toggle(name, on),
      [POINTER, PRESSED, shown] as const,
    )
  }
  /** Types as a hand does, with a frame every other key. */
  async type(text: string, hold = STEP) {
    for (let i = 0; i < text.length; i += 2) {
      await this.page.keyboard.type(text.slice(i, i + 2))
      await this.page.waitForTimeout(40)
      await this.frame(hold)
    }
  }
  write(path: string) {
    const list = this.frames.map(f => `file '${f.file}'\nduration ${f.hold}`).join("\n")
    // The concat demuxer ignores the last duration, so the last frame is
    // listed once more.
    writeFileSync(`${SCRATCH}/frames.txt`, `${list}\nfile '${this.frames.at(-1)!.file}'\n`)
    execFileSync("ffmpeg", [
      "-y", "-loglevel", "error", "-f", "concat", "-safe", "0", "-i", `${SCRATCH}/frames.txt`,
      "-vf", "split[a][b];[a]palettegen=stats_mode=full[p];[b][p]paletteuse=dither=bayer:bayer_scale=4:diff_mode=rectangle",
      "-loop", "0", path,
    ])
  }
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
  await expectVisible(page, ".cm-line >> text=Three beds")
  await expectVisible(page, "img.cm-md-image")
  // The cursor in a word shows the markdown around it, and nothing else's.
  await page.locator(".cm-line >> text=winter").click()
  await page.waitForTimeout(300)
  await page.screenshot({ path: `${DOCS}/desktop.png` })

  // A note with code in it, in the system's light theme and then its dark.
  const themed = await desktop.newPage()
  await open(themed, "Kitchen/Sourdough.md")
  await themed.screenshot({ path: `${DOCS}/theme-light.png` })
  await themed.emulateMedia({ colorScheme: "dark" })
  await themed.waitForTimeout(300)
  await themed.screenshot({ path: `${DOCS}/theme-dark.png` })
  await themed.close()

  // A tag opens the palette on every note that has it.
  const tagged = await desktop.newPage()
  await open(tagged, "Garden/Seed list.md")
  await tagged.locator(".cm-md-tag").first().click()
  await expectVisible(tagged, ".nib-switcher-input")
  await tagged.waitForTimeout(300)
  await tagged.screenshot({ path: `${DOCS}/tags.png` })

  // Hovering a link shows the start of the note it names. On a page of its
  // own, which draws nothing but the note and the tooltip.
  const hovered = await desktop.newPage()
  await open(hovered, "Garden/Raised beds.md")
  // Moved there in steps, since the tooltip waits for a pointer that
  // arrives and rests rather than one that appears.
  // The tabs and their scroll come back from the page before, so the link
  // is brought into sight first.
  const target = hovered.locator(".cm-md-wikilink", { hasText: "Seed list" }).first()
  await target.scrollIntoViewIfNeeded()
  await hovered.waitForTimeout(200)
  const link = await target.boundingBox()
  if (!link) throw new Error("no link to hover")
  await hovered.mouse.move(700, 650)
  await hovered.mouse.move(link.x + link.width / 2, link.y + link.height / 2, { steps: 10 })
  await hovered.mouse.move(link.x + link.width / 2 + 2, link.y + link.height / 2, { steps: 2 })
  // The tooltip shows once the pointer has rested a while by the clock,
  // which is fixed, so the clock is moved on for it.
  await hovered.clock.setFixedTime(new Date(NOW.getTime() + 1000))
  await expectVisible(hovered, ".nib-link-preview")
  await hovered.waitForTimeout(300)
  await hovered.screenshot({ path: `${DOCS}/preview.png` })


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
  await expectVisible(app, "img.cm-md-image")
  await app.screenshot({ path: `${DOCS}/phone.png` })
  // Typing: the bar of buttons, which sits on top of the keyboard on the
  // phone; a browser draws no keyboard, so here it is along the bottom.
  await app.locator(".cm-line >> text=Order more").tap()
  await expectVisible(app, "#keybar")
  await app.waitForTimeout(500)
  await app.screenshot({ path: `${DOCS}/phone-keybar.png` })
  // The open notes as tiles, and the ones closed lately below them.
  for (const note of ["Kitchen/Sourdough.md", "Reading list.md", "Trip to the coast.md", "Garden/Raised beds.md"])
    await open(app, note)
  await app.locator(".nib-tab-count").tap()
  await expectVisible(app, ".nib-overview")
  await app.waitForTimeout(500)
  await app.screenshot({ path: `${DOCS}/phone-tiles.png` })

  // Typing in today's note, on the copy of the vault.
  const typing = await browser.newContext({ viewport: { width: 960, height: 860 }, locale: "en-US" })
  const take = await typing.newPage()
  await open(take, "Daily/2026-10-10.md", PORT + 1, false)
  const film = await Film.start(take)
  await take.locator(".cm-content").click()
  await take.keyboard.press("Control+End")
  await film.frame(1)
  await take.keyboard.press("Enter")
  await take.keyboard.press("Enter")
  await film.type("## Garden")
  await take.keyboard.press("Enter")
  await film.frame(0.6)
  // An image from the vault, drawn the moment the cursor leaves its line.
  await film.type("![The beds](/Garden/beds.jpg)")
  await take.keyboard.press("Enter")
  await expectVisible(take, "img.cm-md-image")
  await take.waitForTimeout(300)
  await film.frame(1.5)
  await film.type("- [ ] Net the **brassicas** against the pigeons, see [[Rai")
  await expectVisible(take, ".cm-tooltip-autocomplete")
  await take.waitForTimeout(200)
  await film.frame(1)
  await take.keyboard.press("Enter")
  await film.frame(0.5)
  await film.type("]] #ga")
  await expectVisible(take, ".cm-tooltip-autocomplete")
  await take.waitForTimeout(200)
  await film.frame(1)
  await take.keyboard.press("Enter")
  await film.frame(0.5)
  // Off the line, which then reads as a note does; the second Enter takes
  // the empty item's marker away again.
  await take.keyboard.press("Enter")
  await take.keyboard.press("Enter")
  await film.frame(1.5)
  await film.click(take.locator(".cm-line >> text=Sow the winter").locator(".cm-md-checkbox"))
  await take.waitForTimeout(200)
  await film.frame(2.5)
  film.write(`${DOCS}/typing.gif`)
} catch (error) {
  // What each page showed when it went wrong, for a look afterwards.
  let n = 0
  for (const context of browser.contexts())
    for (const page of context.pages()) {
      const file = `${tmpdir()}/nib-screenshots-failed-${n++}.png`
      await page.screenshot({ path: file }).catch(() => {})
      console.error(`failed: ${file}`)
    }
  throw error
} finally {
  await browser.close()
  await server.close()
  await scratch.close()
  rmSync(SCRATCH, { recursive: true, force: true })
}
