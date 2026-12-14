/**
 * Browser checks for the things a DOM stub cannot see.
 *
 * Widget sizing and coordinate mapping need real layout, and the bugs they
 * produce are silent: clicks land on the wrong line and nothing throws. Runs
 * against a dev server of its own, on a copy of `test/vault`, so neither
 * `notes/` nor a dev server already running is touched.
 *
 *   bun run test/browser.ts            # CHROME_PATH overrides the binary
 */
import {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { chromium, type Locator, type Page, type Request, type Route } from "playwright"
import { createServer } from "vite"
import { seed, vault } from "../server/vault.ts"
import {
  composedKeyBar,
  composedLinkLists,
  composedTagLists,
  composedTagSuggests,
  composeText,
  findInNote,
  findBelowStatusBar,
  keyBarMarksSelection,
  keyBarUndoesTyping,
  madeInPaletteIsWritten,
  movedByTouch,
  newFromTreeIsWritten,
  newInChosenFolder,
  pathBarAwayOnScroll,
  pickedInPaletteIsRead,
  panelsCloseByTouch,
  panelsCloseOnBack,
  searchHitIsRead,
  shown as shownIn,
  tapTile,
  tappedLinkIsRead,
  tappedMissingLinkIsWritten,
  tappedRowIsRead,
  tappedTagLists,
  tappedTileIsRead,
  todaysNoteIsWritten,
} from "./phone.ts"

const PORT = 5175
const APP_URL = `http://127.0.0.1:${PORT}/`
/**
 * The Chromium the locked Playwright was released with, so the checks run on
 * the same one here as in CI. `bunx playwright install chromium` fetches it.
 */
const CHROME = process.env.CHROME_PATH ?? chromium.executablePath()

/**
 * The vault the checks run against: `test/vault`, copied afresh each run.
 *
 * Its `TODO.md` is the roadmap as it was on 2026-10-10, kept here because
 * rendering every element it holds is the point of it; the roadmap has
 * since left the repository.
 * The other notes are the ones the checks below click and search for by name.
 * The copy is named `notes`, as the vault it stands in for, and goes away
 * on the way out, however that comes.
 */
const scratch = mkdtempSync(`${tmpdir()}/nib-browser-`)
const VAULT = `${scratch}/notes`
cpSync(`${process.cwd()}/test/vault`, VAULT, { recursive: true })
process.on("exit", () => rmSync(scratch, { recursive: true, force: true }))
// A signal ends the process without "exit", so a Ctrl-C would leave the copy
// behind. Exit through it instead.
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const)
  process.on(signal, () => process.exit(code))

const server = await createServer({
  configFile: false,
  root: process.cwd(),
  // Quiet, but not silent: an error in the server is the check's only clue.
  logLevel: "error",
  plugins: [vault(VAULT)],
  server: { host: "127.0.0.1", port: PORT, strictPort: true },
})
await server.listen()

/**
 * The roadmap, as it was before any of this ran.
 *
 * It is one keystroke away from being edited by a check that meant to press
 * a shortcut -- which has happened: `Mod-B` became bold, and the checks that
 * still pressed it for the file tree typed six sets of asterisks into the
 * middle of it. Compared at the end.
 */
const ROADMAP = `${VAULT}/TODO.md`
const roadmapWas = readFileSync(ROADMAP, "utf8")

/** A note this check creates. */
const PROBE = "browser-check-probe"
const probeFile = `${VAULT}/${PROBE}.md`

const failures: string[] = []
const check = (ok: boolean, label: string, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail && `  ${detail}`}`)
  if (!ok) failures.push(label)
}

const browser = await chromium.launch({ executablePath: CHROME })
const page = await browser.newPage({ viewport: { width: 900, height: 1000 } })
// Nothing off this machine is fetched: a link opened in a new tab gets an
// empty page at once. A real one there could take longer than the popup
// checks wait, and with it left open the page under test gets two frames a
// second, which halts the tree's scrolling at its edge.
await page.context().route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) =>
  route.fulfill({ contentType: "text/html", body: "" }),
)
const pageErrors: string[] = []
page.on("pageerror", (e) => pageErrors.push(String(e)))

/**
 * Mod-O, then wait until the switcher's field has the keyboard. A fixed pause
 * is not enough on a slow machine: whatever is typed before the switcher opens
 * goes into the note underneath, and autosave keeps it.
 */
const openSwitcher = async () => {
  await page.keyboard.press("Control+o")
  await page.waitForSelector(".nib-switcher-input:focus")
}

/** Wait for `file` to hold `text`, for up to `ms`; the save goes out after a debounce. */
const diskHolds = async (file: string, text: string, ms = 3000) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (existsSync(file) && readFileSync(file, "utf8") === text) return true
    await page.waitForTimeout(100)
  }
  return false
}

/**
 * The waits below, for the page `p`, which they watch from the moment this is
 * called: call it before the page loads anything. `page`'s are the ones
 * named at the top level; a page of its own, such as the phone's, gets its
 * own with `const { settled, ... } = waitsOn(other)`.
 */
const waitsOn = (p: Page) => {
  /**
   * Poll `test` until it holds, for up to `ms`, and say whether it did. A test
   * that throws, as reading a file not there yet does, has not held yet.
   */
  const poll = async (test: () => boolean | Promise<boolean>, ms: number) => {
    const end = Date.now() + ms
    for (;;) {
      if (await Promise.resolve().then(test).catch(() => false)) return true
      if (Date.now() >= end) return false
      await p.waitForTimeout(50)
    }
  }

  /**
   * Wait until `test` holds, for up to `ms`, and say whether it did: for what a
   * key, a click or the watcher's word of a note written behind the app's back
   * brings about. Says so when it gives up, so that a wait that only sets up
   * the next step and has turned into a fixed one shows. It names the lines of
   * this file it was called from, but a helper that awaited something first
   * has lost its caller, so then only the helper's own line. For a check that
   * something does not happen, wait for what does happen and then for
   * `settled()`, whose quiet moment would see a stray write or open.
   */
  const until = async (test: () => boolean | Promise<boolean>, ms = 5000) => {
    const from = (new Error().stack ?? "")
      .split("\n")
      .slice(2)
      .flatMap((frame) => frame.match(/browser\.ts:(\d+)/)?.[1] ?? [])
    const held = await poll(test, ms)
    if (!held) console.log(`until() gave up after ${ms} ms, from line ${from.join(" < ")}`)
    return held
  }

  /**
   * Calls to the vault the page has open, and when the last one started or
   * ended. The watch's event stream stays open for good, so it is left out.
   */
  let vaultCalls = 0
  let vaultCalled = 0
  const isVaultCall = (request: Request) =>
    request.url().startsWith(`${APP_URL}api/`) && !request.url().startsWith(`${APP_URL}api/watch`)
  p.on("request", (request) => {
    if (isVaultCall(request)) vaultCalls++, (vaultCalled = Date.now())
  })
  for (const ended of ["requestfinished", "requestfailed"] as const)
    p.on(ended, (request) => {
      if (isVaultCall(request)) vaultCalls--, (vaultCalled = Date.now())
    })

  /**
   * Wait until what the page set off has landed: what was typed is written,
   * and no call to the vault, such as a move and the reading of the tree after
   * it, has been under way for a moment. The status line says "unsaved" from
   * the first keystroke until the write after the debounce is done. Gives up
   * after `ms`, so the check after it is the one that fails, and says so, so
   * that a wait that has turned into a fixed one shows. Not for a read a check
   * holds on purpose, which keeps a call open.
   */
  const settled = async (ms = 5000) => {
    const end = Date.now() + ms
    await p
      .waitForFunction(() => document.querySelector("#status")?.getAttribute("data-state") !== "pending", null, {
        timeout: ms,
      })
      .catch(() => {})
    // Counted from now as well: what was just pressed may not have called yet.
    const from = Date.now()
    const quiet = await poll(
      () => vaultCalls === 0 && Date.now() - Math.max(vaultCalled, from) >= 150,
      Math.max(end - Date.now(), 0),
    )
    if (!quiet) console.log(`settled() gave up after ${ms} ms with ${vaultCalls} vault calls under way`)
  }

  /**
   * The notes and folders of the last index the page read of the vault, which
   * it reads again when the watch tells it that something other than a note's
   * text changed.
   */
  let lastIndex: { notes: string[]; folders: string[] } = { notes: [], folders: [] }
  p.on("response", async (response) => {
    if (new URL(response.url()).pathname !== "/api/index" || !response.ok()) return
    lastIndex = await response.json().catch(() => lastIndex)
  })

  /**
   * Wait until the page has read an index of the vault that lists `path`, a
   * note or a folder, or with `gone`, one that does not, and then until what it
   * set off has landed: for a note or folder made or removed outside the app,
   * which the page hears of from the watch. Gives up after `ms` and says so.
   */
  const indexed = async (path: string, gone = false, ms = 5000) => {
    const end = Date.now() + ms
    const listed = () => lastIndex.notes.includes(path) || lastIndex.folders.includes(path)
    if (!(await poll(() => listed() !== gone, ms)))
      console.log(`indexed() gave up after ${ms} ms waiting for ${path} to be ${gone ? "gone" : "listed"}`)
    await settled(Math.max(end - Date.now(), 1000))
  }

  /**
   * Wait until what a check tests holds, after a click or a key that opens or
   * moves a note, and then until what that set off has landed, as for
   * `settled()`. Gives up on the test after `ms`, so the check is what fails,
   * and says so.
   */
  const arrived = async (test: () => boolean | Promise<boolean>, ms = 5000) => {
    if (!(await poll(test, ms))) console.log(`arrived() gave up after ${ms} ms`)
    await settled()
  }

  /**
   * Wait until `sample` gives the same answer, not empty, three times running,
   * over two of `poll`'s rounds, so that one late frame under load does not
   * pass for a stop. Says so when it gives up after `ms`.
   */
  const still = async (name: string, sample: () => Promise<string>, ms = 5000) => {
    const seen: string[] = []
    const held = await poll(async () => {
      seen.push(await sample())
      const last = seen.slice(-3)
      return last.length === 3 && last[0] !== "" && last.every((s) => s === last[0])
    }, ms)
    if (!held) console.log(`${name}() gave up after ${ms} ms`)
  }

  /**
   * Wait until the cursor is on screen and stays in the same place: CodeMirror
   * scrolls to it in its next measure, not at once.
   */
  const caretStill = () =>
    still("caretStill", () =>
      p.evaluate(() => {
        const view = (window as any).__view
        const box = view.coordsAtPos(view.state.selection.main.head)
        return box && box.bottom > 0 && box.top < innerHeight
          ? `${Math.round(box.top)},${scrollY},${view.scrollDOM.scrollTop}`
          : ""
      }),
    )

  /** Wait until the list of completions `listBox` finds is up and stays in the same place. */
  const listStill = (listBox: () => Promise<{ top: number; bottom: number } | null>) =>
    still("listStill", async () => {
      const box = await listBox()
      return box ? JSON.stringify(box) : ""
    })

  return { until, settled, indexed, arrived, caretStill, listStill }
}
const { until, settled, indexed, arrived, caretStill } = waitsOn(page)

/** The text of the note in the editor. */
const docNow = (): Promise<string> => page.evaluate(() => (window as any).__view.state.doc.toString())
/**
 * Check that the note's text comes to be `want`, after a key or a paste the
 * editor turns into a change.
 */
const checkDoc = async (want: string, label: string) => {
  await until(async () => (await docNow()) === want)
  const doc = await docNow()
  check(doc === want, label, JSON.stringify(doc))
}

/** The note the address of `p` names. */
const hashOf = (p: Page) => decodeURIComponent(p.url().split("#")[1] ?? "")
/** The note the address names. */
const hashNow = () => hashOf(page)
/** Where the bar on the keyboard ends, in `p`. */
const barBottom = (p: Page) =>
  p.locator("#keybar").evaluate((el) => Math.round(el.getBoundingClientRect().bottom))
/** The path of the note in the tab showing, when there are tabs. */
const activeTitle = () =>
  page.evaluate(() => document.querySelector(".nib-tab.is-active .nib-tab-label")?.getAttribute("title"))
/** The text of the first element `selector` finds, without waiting for one. */
const textOf = (selector: string) => page.evaluate((s) => document.querySelector(s)?.textContent, selector)
/** The notes the sidebar shows, those linking to the open one included. */
const treeFiles = () => page.locator(".nib-tree-file").allTextContents()

/**
 * Wait until the note at `path` is the one in the editor, with the cursor in
 * it, and what opening it set off has landed: what is typed next goes into it.
 * The address is not enough, since it changes before the note is read.
 */
const noteOpen = (path: string) =>
  arrived(
    async () =>
      hashNow() === path &&
      (await page.evaluate(
        (title) =>
          document.querySelector<HTMLInputElement>("#note-title")?.value === title &&
          (window as any).__view.hasFocus,
        path.split("/").pop()!.replace(/\.md$/, ""),
      )),
  )
/** Wait until `name` is what Enter would pick in the palette. */
const offered = (name: string) => until(async () => (await textOf(".nib-switcher-item.is-active")) === name)
/** What the menu at the pointer offers, once it is up. */
const menuItems = async () => {
  await until(async () => (await page.locator(".nib-menu-item").count()) > 0)
  return page.locator(".nib-menu-item").allTextContents()
}
/** Close tabs until the strip goes, which it does with one note left. */
const closeTabs = async () => {
  for (let open; (open = await page.locator(".nib-tab").count()) > 0; ) {
    await page.locator(".nib-tab.is-active .nib-tab-close").click()
    await arrived(async () => (await page.locator(".nib-tab").count()) < open)
  }
}

/**
 * Pastes that reached the note since the page loaded. A headless browser has
 * no primary selection to paste, so a middle click that pastes changes no
 * text here; the paste event it sends the editor is what shows it happened.
 * Counted from the first ask after each load.
 */
const pastes = (): Promise<number> =>
  page.evaluate(() => {
    const w = window as any
    if (w.__pastes === undefined) {
      w.__pastes = 0
      w.__view.contentDOM.addEventListener("paste", () => w.__pastes++)
    }
    return w.__pastes
  })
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

// A plain click follows a wiki link.
const link = page.locator(".cm-md-wikilink").first()
await link.scrollIntoViewIfNeeded()
const label = await link.textContent()
await link.click()
await arrived(() => hashNow() === `${label}.md`)
const hash = hashNow()
check(hash.length > 0, "click follows a wiki link", `${label} -> ${hash || "(nothing)"}`)

// Links look followable.
check(
  (await link.evaluate((el) => getComputedStyle(el).cursor)) === "pointer",
  "links show a pointer cursor",
)

// Ctrl-click on an inline link opens it in a new tab.
const external = page.locator(".cm-md-link").first()
await external.scrollIntoViewIfNeeded()
const [popup] = await Promise.all([
  page.waitForEvent("popup", { timeout: 3000 }).catch(() => null),
  external.click({ modifiers: ["Control"] }),
])
check(popup !== null, "ctrl-click opens a link in a new tab", popup ? popup.url() : "(no window opened)")
await popup?.close()

// Middle click opens in a new tab and must not paste into the note. The
// note's text would not show it here, with no primary selection to paste.
const middleTarget = page.locator(".cm-md-link").first()
await middleTarget.scrollIntoViewIfNeeded()
const pastesBeforeMiddle = await pastes()
const box = (await middleTarget.boundingBox())!
const [middlePopup] = await Promise.all([
  page.waitForEvent("popup", { timeout: 3000 }).catch(() => null),
  page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "middle" }),
])
await page.waitForTimeout(300)
check(middlePopup !== null, "middle click opens a link in a new tab", middlePopup ? middlePopup.url() : "(none)")
await middlePopup?.close()
// Close any tab the two checks above missed, so it can't slow what follows.
for (const other of page.context().pages()) if (other !== page) await other.close()
check(
  (await pastes()) === pastesBeforeMiddle,
  "middle click does not paste into the note",
  `${(await pastes()) - pastesBeforeMiddle} pastes`,
)

// A click inside a link the cursor is already in edits rather than follows.
await page.evaluate(() => {
  const view = (window as any).__view
  const i = view.state.doc.toString().indexOf("[[TODO]]")
  view.dispatch({ selection: { anchor: i + 3 }, scrollIntoView: true })
})
await caretStill()
const before = page.url()
await page.locator(".cm-md-wikilink").first().click()
await page.waitForTimeout(300)
check(page.url() === before, "click inside the current link does not follow")

// A click that moves the note under the pointer still lands where it was
// pressed. Entering the fenced block brings back its fence line, which pushes
// the block down a row, and the slight move of a hand during the click used to
// select up to the line that had moved under the pointer instead. Past a few
// pixels it is a drag, which still selects from where it was pressed.
const pressInFence = async (move: number) => {
  const target = await page.evaluate(() => {
    const view = (window as any).__view
    const doc = view.state.doc
    const fence = doc.lineAt(doc.toString().indexOf("```ts"))
    // The cursor on the blank line before the paragraph above the block, so
    // the fences are hidden when the press comes.
    const before = doc.line(fence.number - 3)
    view.dispatch({ selection: { anchor: before.from }, scrollIntoView: true })
    return doc.line(fence.number + 1).number
  })
  await caretStill()
  const at = await page.evaluate((n) => {
    const view = (window as any).__view
    const box = view.coordsAtPos(view.state.doc.line(n).from + 4)
    return { x: box.left, y: (box.top + box.bottom) / 2 }
  }, target)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.waitForTimeout(100)
  await page.mouse.move(at.x, at.y + move)
  await page.mouse.up()
  // The fence line comes back in CodeMirror's next measure.
  await caretStill()
  return page.evaluate((n) => {
    const view = (window as any).__view
    const { anchor, head } = view.state.selection.main
    const line = (pos: number) => view.state.doc.lineAt(pos).number - n
    return { anchor: line(anchor), head: line(head), empty: anchor === head }
  }, target)
}
const headBeforeFence = await page.evaluate(() => (window as any).__view.state.selection.main.head)
const steady = await pressInFence(2)
check(
  steady.empty && steady.head === 0,
  "a click that reveals a fence lands on the line pressed",
  JSON.stringify(steady),
)
const dragged = await pressInFence(60)
check(
  !dragged.empty && dragged.anchor === 0,
  "a drag from a line that reveals a fence selects from where it was pressed",
  JSON.stringify(dragged),
)
// Out of the block again, so the checks below start from the note as it was.
await page.evaluate((head) => (window as any).__view.dispatch({ selection: { anchor: head } }), headBeforeFence)
await until(() => page.evaluate(() => document.querySelector(".cm-md-codeblock[data-lang]") !== null))

// Table cells render their inline markup, and a click in one lands on the
// character under the pointer.
const cellMarkup = await page.evaluate(() => {
  const table = document.querySelector("table.cm-md-table")
  return {
    strong: !!table?.querySelector("strong"),
    code: !!table?.querySelector("code"),
    del: !!table?.querySelector("del"),
    link: !!table?.querySelector(".cm-md-cell-link"),
    raw: (table?.textContent ?? "").includes("**"),
  }
})
check(
  cellMarkup.strong && cellMarkup.code && cellMarkup.del && cellMarkup.link && !cellMarkup.raw,
  "table cells render inline markup",
  JSON.stringify(cellMarkup),
)

// A rule is three characters drawn the width of the line, so a click maps
// to where it would land in plain text: the end, unless it is right at the
// start of the line.
const rule = page.locator("hr.cm-md-hr").first()
await rule.scrollIntoViewIfNeeded()
const clickRule = async (fraction: number) => {
  // The cursor on the line below first, or a click that does nothing would
  // pass for one that lands where the click before it did.
  await page.evaluate(() => {
    const view = (window as any).__view
    const { doc, selection } = view.state
    const at = doc.lineAt(selection.main.head)
    const line = at.text === "---" ? at : doc.lineAt(view.posAtDOM(document.querySelector("hr.cm-md-hr")))
    view.dispatch({ selection: { anchor: line.to + 1 }, scrollIntoView: true })
  })
  await caretStill()
  const ruleBox = (await rule.boundingBox())!
  await page.mouse.click(ruleBox.x + ruleBox.width * fraction, ruleBox.y + ruleBox.height / 2)
  await until(() =>
    page.evaluate(() => {
      const view = (window as any).__view
      return view.state.doc.lineAt(view.state.selection.main.head).text === "---"
    }),
  )
  return page.evaluate(() => {
    const view = (window as any).__view
    const head = view.state.selection.main.head
    const line = view.state.doc.lineAt(head)
    return { offset: head - line.from, len: line.length, text: line.text }
  })
}
for (const fraction of [0.25, 0.5, 0.9]) {
  const at = await clickRule(fraction)
  check(
    at.text === "---" && at.offset === at.len,
    `click at ${fraction * 100}% of a rule lands at its end`,
    `offset ${at.offset} of ${at.len} in ${JSON.stringify(at.text)}`,
  )
}
const atStart = await clickRule(0)
check(
  atStart.text === "---" && atStart.offset === 0,
  "click at the very start of a rule lands at its start",
  `offset ${atStart.offset}`,
)

// A fenced block labels its language once the fence is hidden.
const langLabel = await page.evaluate(() => {
  const line = document.querySelector(".cm-md-codeblock[data-lang]")
  if (!line) return null
  return {
    lang: line.getAttribute("data-lang"),
    shown: getComputedStyle(line, "::after").content,
  }
})
check(
  langLabel?.lang === "ts" && (langLabel?.shown ?? "").includes("ts"),
  "a fenced block shows its language",
  JSON.stringify(langLabel),
)

// Tables, rules and fences are rebuilt only where a change can have reached
// them, so after every change they must still be what building the whole
// note again makes. First a few changes that reach beyond themselves, then
// runs of random ones over a note full of such blocks, which is how the ways
// it can go wrong were found. The states are made here and never shown, so
// no note is touched.
const blockDrift = await page.evaluate(async () => {
  // Through a variable, so that `tsc` leaves alone a path only the dev
  // server can resolve.
  const blocksModule = "/src/blocks.ts"
  const { blockField, buildBlocks } = await import(blocksModule)
  const view = (window as any).__view
  const shape = (set: any) => {
    const out: string[] = []
    set.between(0, 1e9, (from: number, to: number, deco: any) => {
      out.push(`${from}-${to} ${deco.spec.widget?.constructor.name ?? "hidden"}`)
    })
    return out.join(", ")
  }
  const bad: string[] = []
  const compare = (state: any, label: string) => {
    const kept = shape(state.field(blockField))
    const built = shape(buildBlocks(state))
    if (kept !== built) bad.push(`${label}: ${kept} vs ${built}`)
  }

  const blocks = [
    "| a | b |\n|---|---|\n| 1 | 2 |\n| 3 | 4 |\n",
    "> | q | r |\n> |---|---|\n> | 5 | 6 |\n",
    "```js\nlet a = 1\n```\n",
    "---\n",
    "- item\n\n  ```\n  code\n  ```\n",
    "| x | y |\n|---|---|\n| 7 | 8 |\n",
  ].join("\n")
  // `‸` marks the cursor. At the end of the note it is away from every block,
  // so they are all rendered; inside one, that one shows as source.
  const note = (text: string) => {
    const doc = text.replace("‸", "")
    return view.state.update({
      changes: { from: 0, to: view.state.doc.length, insert: doc },
      selection: { anchor: text.indexOf("‸") },
    }).state
  }
  const cases: [string, string, string, string][] = [
    // [what, the note with the cursor, text to put a line in front of, the line]
    ["a fence opened above the rest", `${blocks}‸`, "---\n", "```"],
    ["dashes under a table", `${blocks}‸`, "\n> | q", "---"],
    // The half above the cursor is rendered again, touching neither the
    // change nor the cursor.
    ["a table split", blocks.replace("| 3 |", "| ‸3 |"), "| 3 | 4 |", ""],
    // The fence after it now closes, and the table after that is a table.
    ["a fence closed", `\`\`\`\nopen\n\n${blocks}‸`, "\n| a |", "```"],
    // The new fence closes on the next one's opening line, so that one's
    // closing line opens a fence over the tables after it: past the change
    // and past every block it was in, before and after.
    ["a fence opened above a closed one", `x\n\n\`\`\`\ncode\n\`\`\`\n\n${blocks}‸`, "x\n", "```"],
  ]
  for (const [label, text, before, line] of cases) {
    const state = note(text)
    const at = state.doc.toString().indexOf(before)
    compare(state, `${label}, before`)
    compare(state.update({ changes: { from: at, insert: `${line}\n` } }).state, label)
  }

  // Seeded, so a failure comes back the same. The high bits: the low ones of
  // this generator repeat every few calls.
  let seed = 1
  const random = (n: number) => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return Math.floor((seed / 2147483648) * n)
  }
  const pieces = ["```", "\n```\n", "|", "| x | y |\n|---|---|\n", "---", "\n", "x", "- ", "> ", "\n\n", "~~~"]
  const roadmap = view.state.doc.toString().slice(0, 4000)
  for (let round = 0; round < 10; round++) {
    let state = note(`${blocks}${roadmap}‸${blocks}`)
    for (let step = 0; step < 150; step++) {
      const pos = random(state.doc.length + 1)
      let spec: any
      switch (random(5)) {
        case 0:
          spec = { changes: { from: pos, insert: pieces[random(pieces.length)] } }
          break
        case 4: {
          // Two changes at once, as a paste or a command can make.
          const other = random(state.doc.length + 1)
          const [first, second] = pos < other ? [pos, other] : [other, pos]
          spec = {
            changes: [
              { from: first, insert: pieces[random(pieces.length)] },
              { from: second, to: Math.min(state.doc.length, second + random(30)) },
            ],
          }
          break
        }
        case 1:
          spec = { changes: { from: pos, to: Math.min(state.doc.length, pos + random(30)) } }
          break
        case 2:
          spec = { selection: { anchor: pos } }
          break
        default:
          spec = { selection: { anchor: pos, head: Math.min(state.doc.length, pos + random(200)) } }
      }
      state = state.update(spec).state
      compare(state, `random change ${round}.${step}`)
    }
  }
  return bad
})
check(
  blockDrift.length === 0,
  "tables, rules and fences rebuilt in part match a whole build",
  blockDrift.slice(0, 2).join(" | "),
)
// Only rendered lines exist in the DOM, so scroll to a list before looking
// for one.
await page.evaluate(() => {
  const view = (window as any).__view
  const at = view.state.doc.toString().indexOf("- [x] Hide code fences")
  view.dispatch({ selection: { anchor: at }, scrollIntoView: true })
})
await caretStill()
const bullets = await page.evaluate(() =>
  [...document.querySelectorAll(".cm-md-listmark")].map((el) => el.textContent),
)
check(
  bullets.length > 0 && bullets.every((b) => b === "-"),
  "list bullets keep their character and take a class",
  `${bullets.length} found`,
)

// The caret and the selection have to be visible, and visible over an
// inline background. CodeMirror's drawn ones are black whatever the theme
// and sit behind the content, so this is worth pinning.
const codeSpan = page.locator(".cm-md-code").first()
await codeSpan.scrollIntoViewIfNeeded()
const codeBox = (await codeSpan.boundingBox())!
await page.mouse.move(codeBox.x - 30, codeBox.y + codeBox.height / 2)
await page.mouse.down()
await page.mouse.move(codeBox.x + codeBox.width + 30, codeBox.y + codeBox.height / 2, { steps: 8 })
await page.mouse.up()
await until(() => page.evaluate(() => (window.getSelection()?.toString() ?? "").length > 0))
const painting = await page.evaluate(() => {
  const content = document.querySelector(".cm-content")!
  const accent = getComputedStyle(document.documentElement).getPropertyValue("--accent").trim()
  const selection = getComputedStyle(document.documentElement).getPropertyValue("--selection").trim()
  const hex = (rgb: string) => {
    const [r, g, b] = rgb.match(/\d+/g)!.map(Number)
    return `#${[r, g, b].map((n) => n.toString(16).padStart(2, "0")).join("")}`
  }
  return {
    caret: hex(getComputedStyle(content).caretColor),
    accent,
    selectionPaint: hex(getComputedStyle(content, "::selection").backgroundColor),
    selection,
    selectedText: (window.getSelection()?.toString() ?? "").length,
    drawn: document.querySelectorAll(".cm-cursor, .cm-selectionBackground").length,
  }
})
check(painting.caret === painting.accent, "the caret takes the accent colour", `${painting.caret} vs ${painting.accent}`)
check(painting.selectionPaint === painting.selection, "the selection is painted", `${painting.selectionPaint} vs ${painting.selection}`)
// Visible against the page, and still readable through. Selections that
// only just differ from the background are the usual failure here.
const legible = await page.evaluate(() => {
  const luminance = (rgb: string) => {
    const [r, g, b] = rgb.match(/\d+/g)!.slice(0, 3).map((n) => {
      const c = Number(n) / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const ratio = (a: string, b: string) => {
    const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
    return (x! + 0.05) / (y! + 0.05)
  }
  const content = document.querySelector(".cm-content")!
  const styles = getComputedStyle(content)
  const selection = getComputedStyle(content, "::selection").backgroundColor
  return {
    vsPage: ratio(selection, getComputedStyle(document.body).backgroundColor),
    textOnIt: ratio(selection, styles.color),
  }
})
check(
  legible.vsPage >= 1.8,
  "the selection stands out from the page",
  `contrast ${legible.vsPage.toFixed(2)}`,
)
check(
  legible.textOnIt >= 4.5,
  "text stays readable through the selection",
  `contrast ${legible.textOnIt.toFixed(2)}`,
)
check(painting.selectedText > 0, "dragging across inline code selects it", `${painting.selectedText} chars`)
check(painting.drawn === 0, "no drawn cursor or selection layer is in use")
check(
  (await page.locator(".cm-activeLine").count()) === 0,
  "the line the cursor is on is not painted",
)

// The switcher opens, filters and navigates.
await page.locator(".cm-content").click()
await page.keyboard.press("Control+o")
await until(() => page.locator(".nib-switcher").isVisible())
check(await page.locator(".nib-switcher").isVisible(), "mod-o opens the switcher")

await page.keyboard.type("tod")
await until(async () => (await page.locator(".nib-switcher-item").first().textContent())?.startsWith("TODO") === true)
const items = await page.locator(".nib-switcher-item").allTextContents()
check(items[0]?.startsWith("TODO"), "the switcher filters and ranks", JSON.stringify(items))

// Hovering a row highlights it, and takes the highlight from the keyboard.
const rows = page.locator(".nib-switcher-item")
if ((await rows.count()) > 1) {
  await rows.nth(1).hover()
  await until(
    async () =>
      (await page.locator(".nib-switcher-item.is-active").textContent()) === (await rows.nth(1).textContent()),
  )
  const highlighted = await page.locator(".nib-switcher-item.is-active").allTextContents()
  check(
    highlighted.length === 1 && highlighted[0] === (await rows.nth(1).textContent()),
    "hovering a palette row highlights it, and only it",
    JSON.stringify(highlighted),
  )
}

// A pointer resting on a row leaves the highlight to the keyboard, though
// every arrow rebuilds the rows under it; moving it takes the highlight back.
// The wait is long because the engine sends its events to the rebuilt rows
// some frames later, and on a cold server the check could read too soon.
if ((await rows.count()) > 2) {
  await page.keyboard.press("ArrowDown")
  await page.waitForTimeout(400)
  check(
    (await page.locator(".nib-switcher-item.is-active").textContent()) === (await rows.nth(2).textContent()),
    "a resting pointer leaves the palette's highlight to the keyboard",
    JSON.stringify(await page.locator(".nib-switcher-item.is-active").allTextContents()),
  )
  const box = (await rows.nth(0).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 2 })
  await until(
    async () =>
      (await page.locator(".nib-switcher-item.is-active").textContent()) === (await rows.nth(0).textContent()),
  )
  check(
    (await page.locator(".nib-switcher-item.is-active").textContent()) === (await rows.nth(0).textContent()),
    "moving the pointer onto a palette row highlights it",
    JSON.stringify(await page.locator(".nib-switcher-item.is-active").allTextContents()),
  )
}

await page.keyboard.press("Escape")
await until(async () => (await page.locator(".nib-switcher").count()) === 0)
check((await page.locator(".nib-switcher").count()) === 0, "escape closes the switcher")

// A folder is offered once something is typed, and picking it opens the
// tree at it while the palette stays, still holding what was typed.
await openSwitcher()
check(
  !(await page.locator(".nib-switcher-item").allTextContents()).some((row) => row.endsWith("/")),
  "an empty palette lists no folders",
  JSON.stringify(await page.locator(".nib-switcher-item").allTextContents()),
)
await page.keyboard.press("Escape")
await until(async () => (await page.locator(".nib-switcher").count()) === 0)
// Put back afterwards, so the checks below find the tree as they left it.
const testDir = page.locator(".nib-tree-dir", { hasText: "test" }).first()
const treeWasShown = await page.locator("#sidebar").isVisible()
// Read while shown: a hidden tree keeps its folders' state all the same.
if (!treeWasShown) {
  await page.keyboard.press("Control+Shift+b")
  await until(() => page.locator("#sidebar").isVisible())
}
const testWasOpen = (await testDir.getAttribute("aria-expanded")) === "true"
await page.keyboard.press("Control+Shift+b")
await until(async () => !(await page.locator("#sidebar").isVisible()))
await openSwitcher()
await page.keyboard.type("test")
await until(async () => (await page.locator(".nib-switcher-item").allTextContents()).includes("test/"))
const paletteRows = await page.locator(".nib-switcher-item").allTextContents()
const folderAt = paletteRows.indexOf("test/")
check(folderAt >= 0, "a typed query offers the folders it matches", JSON.stringify(paletteRows))
for (let i = 0; i < folderAt; i++) await page.keyboard.press("ArrowDown")
await page.keyboard.press("Enter")
// The mark lasts 1.4 s, so a fixed wait under load could read it gone.
await until(
  async () =>
    (await page.locator("#sidebar").isVisible()) &&
    (await page.locator(".nib-tree-dir.is-revealed").allTextContents()).some((row) => row.includes("test")),
)
check(await page.locator("#sidebar").isVisible(), "picking a folder in the palette shows the tree")
check(
  (await page.locator(".nib-tree-dir.is-revealed").allTextContents()).some((row) => row.includes("test")),
  "opened and marked at that folder",
  JSON.stringify(await page.locator(".nib-tree-dir.is-revealed").allTextContents()),
)
check(
  (await page.locator(".nib-switcher-input:focus").count()) === 1 &&
    (await page.locator(".nib-switcher-input").inputValue()) === "test",
  "and the palette stays open, with the query and the cursor in it",
)
check(!(await page.locator(".nib-switcher-close").isVisible()), "with a mouse, the palette shows no ✕")
await page.keyboard.press("Escape")
await until(async () => (await page.locator(".nib-switcher").count()) === 0)
check((await page.locator(".nib-switcher").count()) === 0, "escape still closes it after a folder")
if (!testWasOpen) await testDir.click()
if (!treeWasShown) await page.keyboard.press("Control+Shift+b")
await until(
  async () =>
    ((await testDir.getAttribute("aria-expanded")) === "true") === testWasOpen &&
    (await page.locator("#sidebar").isVisible()) === treeWasShown,
)

// A name that matches nothing offers to create it, and opening it does not
// write a file until the note is edited.
await openSwitcher()
await page.keyboard.type(PROBE)
await until(async () => (await page.locator(".nib-switcher-item").last().textContent())?.includes("new") === true)
const last = await page.locator(".nib-switcher-item").last().textContent()
check(last?.includes("new") === true, "an unmatched name offers to create it", JSON.stringify(last))
await page.keyboard.press("Enter")
await until(
  async () =>
    decodeURIComponent(page.url().split("#")[1] ?? "") === `${PROBE}.md` &&
    (await page.locator(".nib-tree-file").allTextContents()).includes(PROBE),
)
const opened = decodeURIComponent(page.url().split("#")[1] ?? "")
check(opened === `${PROBE}.md`, "creating opens the new note", opened)
check(
  (await page.locator(".nib-tree-file").allTextContents()).includes(PROBE),
  "and shows in the tree before anything is typed into it",
  JSON.stringify(await page.locator(".nib-tree-file").allTextContents()),
)
// Asking for a note creates it; arriving at one that is not there does
// not. This named a probe that had been renamed away, so it was passing
// on a note nothing could have created.
const UNWRITTEN = "browser-check-never-written"
await page.evaluate((name) => {
  location.hash = encodeURIComponent(`${name}.md`)
}, UNWRITTEN)
// Then long enough for a write, had arriving made one, to have gone out.
await until(async () => (await page.textContent("#status"))?.includes(`${UNWRITTEN}.md (new)`) === true)
await settled()
const listed = (await (await page.request.get(`${APP_URL}api/index`)).json()).notes
check(
  !listed.includes(`${UNWRITTEN}.md`),
  "arriving at a note that is not there leaves no file behind",
  JSON.stringify(listed.filter((n: string) => n.startsWith("browser-check"))),
)
check(
  (await page.textContent("#status"))?.includes("(new)") === true,
  "and says so",
  (await page.textContent("#status")) ?? "",
)
// Back to the probe: that detour made this the most recently opened note,
// which the recency checks further down are about to ask about.
await page.evaluate((name) => {
  location.hash = encodeURIComponent(`${name}.md`)
}, PROBE)
await until(async () => (await page.textContent("#status"))?.includes(`${PROBE}.md`) === true)
await settled()
if (existsSync(`${VAULT}/${UNWRITTEN}.md`)) unlinkSync(`${VAULT}/${UNWRITTEN}.md`)

// A note created since the palette last opened has to show up in it, and a
// note opened a moment ago has to rank above one that was not.
// The note the palette created above is still open, and still unwritten.
try {
  await page.keyboard.type("written by the browser check")
  await settled()
  check(existsSync(probeFile), "the note is on disk")

  // Behaviour that comes from lang-markdown rather than from this code, so
  // worth pinning: it would go unnoticed if a config change dropped it.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "- first item" },
      selection: { anchor: 12 },
    })
  })
  await page.keyboard.press("Enter")
  await page.keyboard.type("second")
  await checkDoc("- first item\n- second", "Enter continues a list")

  // Tab nests a list item under the one above it; Shift-Tab puts it back.
  await page.keyboard.press("Tab")
  await checkDoc("- first item\n    - second", "Tab nests a list item")

  await page.keyboard.press("Enter")
  await page.keyboard.type("third")
  await checkDoc("- first item\n    - second\n    - third", "Enter keeps the indentation of the line above")

  // Ordered lists have to be numbered again when an item changes level.
  await page.evaluate(() => {
    const view = (window as any).__view
    const text = "1. one\n2. two\n3. three\n4. four"
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: text.indexOf("3. three") + 8 },
    })
  })
  await page.keyboard.press("Tab")
  await checkDoc(
    "1. one\n2. two\n    1. three\n3. four",
    "indenting an ordered item restarts it and renumbers the rest",
  )

  // Enter on an empty nested item steps out a level rather than staying.
  await page.keyboard.press("End")
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await until(async () => (await docNow()).endsWith("    1. three\n3. \n4. four"))
  const steppedOut = await page.evaluate(() => {
    const view = (window as any).__view
    return {
      doc: view.state.doc.toString(),
      line: view.state.doc.lineAt(view.state.selection.main.head).text,
    }
  })
  check(
    // The new item is 3, so "four" becomes 4.
    steppedOut.line === "3. " && steppedOut.doc.endsWith("    1. three\n3. \n4. four"),
    "Enter on an empty nested item returns to the level above",
    JSON.stringify(steppedOut),
  )

  // lang-markdown's Enter on an empty second item moves it down a line
  // instead of ending the list, and from then on puts a blank line before
  // every item it adds. A checklist is where that was met.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "- [ ] milk" },
      selection: { anchor: 10 },
    })
  })
  await page.keyboard.press("Enter")
  await page.keyboard.press("Enter")
  await page.keyboard.type("after")
  await checkDoc("- [ ] milk\nafter", "Enter on an empty second checklist item ends the list")

  await page.evaluate(() => {
    const view = (window as any).__view
    const text = "- [ ] milk\n\n- [ ] eggs\n- [ ] bread"
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: text.length },
    })
  })
  await page.keyboard.press("Enter")
  await page.keyboard.type("butter")
  await checkDoc(
    "- [ ] milk\n\n- [ ] eggs\n- [ ] bread\n- [ ] butter",
    "Enter adds the next item on the next line when the first two items have a blank line between them",
  )

  // In an ordered list the blank line comes out of the same change that
  // renumbers the items below.
  await page.evaluate(() => {
    const view = (window as any).__view
    const text = "1. one\n\n2. two\n3. three"
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: text.indexOf("\n3.") },
    })
  })
  await page.keyboard.press("Enter")
  await page.keyboard.type("new")
  await checkDoc(
    "1. one\n\n2. two\n3. new\n4. three",
    "Enter in a loose ordered list adds the next item on the next line and renumbers the rest",
  )

  await page.evaluate(() => {
    const view = (window as any).__view
    const text = "- first item\n    - second\n    - third"
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: text.length },
    })
  })
  await page.keyboard.press("Shift+Tab")
  await checkDoc("- first item\n    - second\n- third", "Shift-Tab outdents to the level above")

  // Tab on ordinary text types an indent at the cursor, rather than shifting
  // the line or leaving the note for whatever is focusable next.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "a paragraph" },
      selection: { anchor: 3 },
    })
    view.focus()
  })
  await page.keyboard.press("Tab")
  await until(async () => (await docNow()) !== "a paragraph")
  const typed = await page.evaluate(() => {
    const view = (window as any).__view
    return {
      doc: view.state.doc.toString(),
      head: view.state.selection.main.head,
      focused: view.hasFocus,
    }
  })
  check(typed.doc === "a p    aragraph", "Tab types an indent at the cursor", JSON.stringify(typed.doc))
  check(typed.focused, "and the note keeps focus")
  check(typed.head === 7, "and the cursor is left after it", `${typed.head}`)

  // A selection is the other reading: there the whole block shifts.
  await page.evaluate(() => {
    const view = (window as any).__view
    const text = "first\nsecond"
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: text },
      selection: { anchor: 0, head: text.length },
    })
    view.focus()
  })
  await page.keyboard.press("Tab")
  await checkDoc("    first\n    second", "Tab shifts every line of a selection")

  // Backwards there is nothing at the cursor to take away, so Shift-Tab is
  // the line's own indent going.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "    indented" },
      selection: { anchor: 12 },
    })
    view.focus()
  })
  await page.keyboard.press("Shift+Tab")
  await checkDoc("indented", "Shift-Tab outdents a plain line")

  // Against the left margin there is nothing to do, and the keypress still
  // has to be swallowed or focus leaves on the one that does nothing.
  await page.keyboard.press("Shift+Tab")
  await page.waitForTimeout(150)
  check(
    await page.evaluate(() => (window as any).__view.hasFocus),
    "Shift-Tab against the margin stays in the note",
  )

  // A blank line is where the caret has to be placed by hand: mapping a
  // position at an insertion leaves it in front of what was inserted.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "" },
      selection: { anchor: 0 },
    })
    view.focus()
  })
  await page.keyboard.press("Tab")
  await page.keyboard.type("written")
  await checkDoc("    written", "Tab on a blank line types after the indent")

  // Bold and italic are the window's keys, which it hears after the editor.
  // A key the editor binds as well moves the selection before the mark goes on.
  for (const [key, marker, name] of [["b", "**", "bold"], ["i", "*", "italic"]]) {
    const pressed = async (text: string, anchor: number, head: number) => {
      await page.evaluate(
        ({ text, anchor, head }) => {
          const view = (window as any).__view
          view.dispatch({
            changes: { from: 0, to: view.state.doc.length, insert: text },
            selection: { anchor, head },
          })
          view.focus()
        },
        { text, anchor, head },
      )
      await page.keyboard.press(`Control+${key}`)
      await until(async () => (await docNow()) !== text)
      return page.evaluate(() => {
        const { doc, selection } = (window as any).__view.state
        const { from, to } = selection.main
        return { doc: doc.toString(), selected: doc.sliceString(from, to), from }
      })
    }
    const word = await pressed("one two three", 4, 7)
    check(
      word.doc === `one ${marker}two${marker} three` && word.selected === "two",
      `Ctrl-${key.toUpperCase()} on a selected word makes that word alone ${name}`,
      JSON.stringify(word),
    )
    const at = 4 + marker.length
    const plain = await pressed(word.doc, at, at + 3)
    check(
      plain.doc === "one two three" && plain.selected === "two",
      "and on it again takes the mark off",
      JSON.stringify(plain),
    )
    const empty = await pressed("one  three", 4, 4)
    check(
      empty.doc === `one ${marker}${marker} three` && empty.selected === "" && empty.from === at,
      "and with nothing selected puts the cursor between an empty pair",
      JSON.stringify(empty),
    )
  }

  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "the docs" },
      selection: { anchor: 0, head: 8 },
    })
    const data = new DataTransfer()
    data.setData("text/plain", "https://codemirror.net")
    view.contentDOM.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    )
  })
  await checkDoc("[the docs](https://codemirror.net)", "pasting a URL over a selection makes a link")
  // A URL pasted with nothing selected is inserted bare, and GFM autolinks
  // it, so it has to look and behave like a link too.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: "see " },
      selection: { anchor: 4 },
    })
    const data = new DataTransfer()
    data.setData("text/plain", "https://codemirror.net/docs")
    view.contentDOM.dispatchEvent(
      new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }),
    )
  })
  await until(() => page.evaluate(() => document.querySelector(".cm-md-link") !== null))
  const bare = await page.evaluate(() => {
    const el = document.querySelector(".cm-md-link")
    return {
      doc: (window as any).__view.state.doc.toString(),
      linked: el?.textContent ?? null,
      cursor: el ? getComputedStyle(el).cursor : null,
    }
  })
  check(
    bare.linked === "https://codemirror.net/docs" && bare.cursor === "pointer",
    "a pasted bare URL is drawn as a link",
    JSON.stringify(bare),
  )

  // WebKitGTK 2.54 fires `cut` twice for one Ctrl-X, and with nothing
  // selected each one cuts a whole line. A second `cut` with no key press
  // since is that, so it cuts nothing; a second press cuts again. On the
  // phone, Cut from the selection handles sends no press, so a `cut` well
  // after the last one still cuts.
  const cutTwice = async (presses: number, wait = 0) => {
    await page.evaluate(() => {
      const view = (window as any).__view
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: "one\n\ntwo\nthree\nfour" },
        selection: { anchor: 4 },
      })
      view.focus()
    })
    for (let i = 0; i < presses; i++) await page.keyboard.press("Control+x")
    if (wait) await page.waitForTimeout(wait)
    await page.evaluate(() => {
      const view = (window as any).__view
      view.contentDOM.dispatchEvent(
        new ClipboardEvent("cut", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }),
      )
    })
    // Both cuts are handled before the key press, or `dispatchEvent`, returns.
    return page.evaluate(() => (window as any).__view.state.doc.toString())
  }
  const once = await cutTwice(1)
  check(once === "one\ntwo\nthree\nfour", "one Ctrl-X fired as two cuts cuts one line", JSON.stringify(once))
  const twice = await cutTwice(2)
  check(twice === "one\nthree\nfour", "two Ctrl-X presses cut two lines", JSON.stringify(twice))
  const later = await cutTwice(1, 600)
  check(later === "one\nthree\nfour", "a cut half a second after the last one still cuts", JSON.stringify(later))

  await settled() // before cleanup

  await openSwitcher()
  await page.keyboard.type("TODO")
  await page.keyboard.press("Enter")
  await arrived(() => hashNow() === "TODO.md")

  await openSwitcher()
  await until(async () => (await page.locator(".nib-switcher-item").allTextContents())[0]?.startsWith(PROBE) === true)
  const listed = await page.locator(".nib-switcher-item").allTextContents()
  check(
    listed.some((item) => item.startsWith(PROBE)),
    "a note created since the last open appears in the palette",
    JSON.stringify(listed),
  )
  check(
    listed[0]?.startsWith(PROBE) === true,
    "the recently opened note outranks the one already on screen",
    JSON.stringify(listed),
  )
  await page.keyboard.press("Escape")
  await until(async () => (await page.locator(".nib-switcher").count()) === 0)
} finally {
  if (existsSync(probeFile)) unlinkSync(probeFile)
}

// The sidebar lists the vault, marks the open note, opens one on click, and
// grows a directory when a note is written into one.
const FOLDER = "browser-check-folder"
const folderDir = `${VAULT}/${FOLDER}`
try {
  check(await page.locator("#sidebar").isVisible(), "the sidebar is shown by default")
  const files = await page.locator(".nib-tree-file").allTextContents()
  check(files.includes("TODO"), "the sidebar lists the vault", JSON.stringify(files))
  // The invariant is that the tree marks whatever is open, not that any
  // particular note is. Naming one made this fail whenever an earlier check
  // left something else showing.
  const openNow = decodeURIComponent(page.url().split("#")[1] ?? "").replace(/\.md$/, "")
  const markedNow = await page.locator(".nib-tree-file.is-current").allTextContents()
  check(
    markedNow.length === 1 && markedNow[0] === openNow.split("/").pop(),
    "the tree marks the note that is open",
    `marked ${JSON.stringify(markedNow)}, open ${JSON.stringify(openNow)}`,
  )

  // The shortcut has to work with the focus anywhere, not only in the text:
  // clicking the tree and pressing it gave the browser's bookmark bar.
  await page.locator(".nib-backlinks .nib-tree-heading").click()
  check(
    await until(() => page.evaluate(() => !document.querySelector(".cm-content")?.contains(document.activeElement))),
    "clicking the tree takes focus out of the editor",
  )
  const sidebarShown = () => page.locator("#sidebar").isVisible()
  const sidebarHidden = async () => !(await sidebarShown())
  await page.keyboard.press("Control+Shift+b")
  check(await until(sidebarHidden), "mod-shift-b works with the focus outside the editor")
  await page.keyboard.press("Control+Shift+b")
  check(await until(sidebarShown), "and toggles back")

  // Same for the palette, which would otherwise be the browser's file dialog.
  await page.locator(".nib-backlinks .nib-tree-heading").click()
  await page.keyboard.press("Control+o")
  check(
    await until(() => page.locator(".nib-switcher").isVisible()),
    "mod-o works with the focus outside the editor",
  )
  await page.keyboard.press("Escape")
  await until(async () => (await page.locator(".nib-switcher").count()) === 0)

  await page.keyboard.press("Control+Shift+b")
  check(await until(sidebarHidden), "mod-shift-b hides the sidebar")
  await page.keyboard.press("Control+Shift+b")
  check(await until(sidebarShown), "mod-shift-b shows it again")

  // The button does the same thing, and stays reachable once it has hidden
  // the thing it lives in.
  const toggle = page.locator("#sidebar-toggle")
  check(await toggle.isVisible(), "the toggle button is shown")
  check(
    (await toggle.getAttribute("aria-expanded")) === "true",
    "the button reports the sidebar as open",
  )
  await toggle.click()
  check(await until(sidebarHidden), "the button hides the sidebar")
  check(await toggle.isVisible(), "the button is still reachable while hidden")
  check(
    (await toggle.getAttribute("aria-expanded")) === "false",
    "the button reports the sidebar as closed",
  )
  await toggle.click()
  check(await until(sidebarShown), "the button shows it again")

  // Hiding it must survive a reload, or the button is a one-way trip.
  await toggle.click()
  await until(sidebarHidden)
  await page.reload({ waitUntil: "networkidle" })
  await page.waitForSelector(".cm-content")
  await settled()
  check(
    !(await page.locator("#sidebar").isVisible()) && (await page.locator("#sidebar-toggle").isVisible()),
    "the sidebar stays hidden across a reload",
  )
  await page.locator("#sidebar-toggle").click()
  await until(sidebarShown)

  // Its edge drags it wider and narrower, and the note, the tabs and the
  // path along the top move with it.
  const sidebarWidth = async () => Math.round((await page.locator("#sidebar").boundingBox())?.width ?? 0)
  const dragEdge = async (by: number) => {
    const edge = (await page.locator("#sidebar-resize").boundingBox())!
    const x = edge.x + edge.width / 2
    const y = edge.y + edge.height / 2
    await page.mouse.move(x, y)
    await page.mouse.down()
    await page.mouse.move(x + by / 2, y)
    await page.mouse.move(x + by, y)
    await page.mouse.up()
    await until(() => page.evaluate(() => !document.body.classList.contains("nib-resizing-sidebar")))
  }
  const startWidth = await sidebarWidth()
  const handleBox = await page.locator("#sidebar-resize").boundingBox()
  check(
    !!handleBox && Math.abs(handleBox.x + handleBox.width / 2 - startWidth) <= 1,
    "the sidebar's edge has a handle on it",
    `handle at ${handleBox?.x}, sidebar ${startWidth}px`,
  )
  // A second note in a tab of its own, so the strip is there to follow.
  await page.locator(".nib-tree-file").filter({ hasText: /^test2$/ }).first().click({ button: "middle" })
  await arrived(async () => (await page.locator(".nib-tab-label").allTextContents()).includes("test2"))
  await dragEdge(100)
  const widened = await sidebarWidth()
  // A bar that is hidden has no position to check.
  const besideIt = await page.evaluate(() => {
    const left = (id: string) => {
      const bar = document.querySelector<HTMLElement>(id)
      return bar && !bar.hidden ? bar.getBoundingClientRect().left : null
    }
    return {
      note: parseFloat(getComputedStyle(document.body).paddingLeft),
      path: left("#note-path"),
      tabs: left("#tabs"),
      toggle: document.querySelector("#sidebar-toggle")!.getBoundingClientRect().right,
    }
  })
  check(Math.abs(widened - startWidth - 100) <= 1, "dragging its edge widens the sidebar", `${startWidth}px -> ${widened}px`)
  check(
    Math.round(besideIt.note) === widened &&
      besideIt.tabs !== null &&
      [besideIt.path, besideIt.tabs].every((left) => left === null || Math.round(left) === widened) &&
      besideIt.toggle <= widened,
    "the note, the tabs and the path move over with it",
    JSON.stringify({ widened, ...besideIt }),
  )
  check(
    !(await page.evaluate(() => document.body.classList.contains("nib-resizing-sidebar"))),
    "and letting go ends the drag",
  )
  const tabsBeforeClose = await page.locator(".nib-tab").count()
  await page.locator(".nib-tab.is-active .nib-tab-close").click()
  await arrived(async () => (await page.locator(".nib-tab").count()) < tabsBeforeClose)
  await page.reload({ waitUntil: "networkidle" })
  await page.waitForSelector(".cm-content")
  await settled()
  // Against a width that moved, or the default would pass for one kept.
  check(
    widened !== startWidth && (await sidebarWidth()) === widened,
    "the width survives a reload",
    `${await sidebarWidth()}px`,
  )
  // Both drags stay inside the window, so they test the limits and not
  // what a browser does with a pointer that has left it.
  await dragEdge(20 - widened)
  check((await sidebarWidth()) === 160, "it goes no narrower than 160px", `${await sidebarWidth()}px`)
  const windowWidth = await page.evaluate(() => window.innerWidth)
  await dragEdge(windowWidth - 20 - 160)
  check(
    (await sidebarWidth()) === Math.round(windowWidth / 2),
    "and no wider than half the window",
    `${await sidebarWidth()}px of ${windowWidth}`,
  )
  const beforeReset = await sidebarWidth()
  await page.locator("#sidebar-resize").dblclick()
  await until(
    async () =>
      (await sidebarWidth()) === startWidth &&
      (await page.evaluate(() => localStorage.getItem("md:sidebar:width"))) === "null",
  )
  check(
    beforeReset !== startWidth &&
      (await sidebarWidth()) === startWidth &&
      (await page.evaluate(() => localStorage.getItem("md:sidebar:width"))) === "null",
    "a double click on the edge puts the width back",
    `${await sidebarWidth()}px, was ${beforeReset}px`,
  )
  await page.locator("#sidebar-toggle").click()
  await until(async () => !(await page.locator("#sidebar-resize").isVisible()))
  check(!(await page.locator("#sidebar-resize").isVisible()), "the handle goes with the sidebar")
  await page.locator("#sidebar-toggle").click()
  await until(sidebarShown)

  // A note written into a folder that does not exist yet creates the folder.
  await openSwitcher()
  await page.keyboard.type(`${FOLDER}/nested note`)
  await page.keyboard.press("Enter")
  await noteOpen(`${FOLDER}/nested note.md`)
  await page.keyboard.type("in a folder")
  await settled()
  check(existsSync(`${folderDir}/nested note.md`), "a note can be written into a new folder")

  // The vault is gitignored, and the dev server's search once honoured that,
  // which left every subdirectory unsearchable.
  const inFolder = await (await page.request.get(`${APP_URL}api/search?q=${encodeURIComponent("in a folder")}`)).json()
  check(
    inFolder.some((hit: { path: string }) => hit.path.startsWith(`${FOLDER}/`)),
    "search reaches into subdirectories",
    JSON.stringify(inFolder),
  )

  const dirs = await page.locator(".nib-tree-dir").allTextContents()
  check(
    dirs.some((d) => d.includes(FOLDER)),
    "the folder appears in the sidebar",
    JSON.stringify(dirs),
  )

  // The note was just opened, so its folder is already open around it.
  check(
    (await page.locator(".nib-tree-file").allTextContents()).includes("nested note"),
    "the folder is open around the note that was just created",
  )

  await page.locator(".nib-tree-dir", { hasText: FOLDER }).click()
  await until(async () => !(await treeFiles()).includes("nested note"))
  check(
    !(await page.locator(".nib-tree-file").allTextContents()).includes("nested note"),
    "clicking the folder collapses it",
  )
  await page.locator(".nib-tree-dir", { hasText: FOLDER }).click()
  await until(async () => (await treeFiles()).includes("nested note"))
  const expandedFiles = await page.locator(".nib-tree-file").allTextContents()
  check(expandedFiles.includes("nested note"), "and clicking again expands it", JSON.stringify(expandedFiles))

  // Opening a note rebuilds the tree, which must not throw away how far it
  // was scrolled.
  // A rule rather than an inline style: the pane is replaced on re-render,
  // and an inline style would go with it.
  await page.addStyleTag({ content: ".nib-tree-pane { max-height: 80px !important }" })
  const target = page.locator(".nib-tree-file", { hasText: "TODO" }).first()
  // Clicking scrolls the target into view first, so settle that before
  // reading the position the click has to preserve.
  await target.scrollIntoViewIfNeeded()
  await until(() => page.evaluate(() => document.querySelector(".nib-tree-pane")!.scrollTop > 0))
  const scrolledTree = await page.evaluate(() => document.querySelector(".nib-tree-pane")!.scrollTop)
  await target.click()
  await noteOpen("TODO.md")
  const afterClick = await page.evaluate(() => document.querySelector(".nib-tree-pane")!.scrollTop)
  check(
    scrolledTree > 0 && afterClick === scrolledTree,
    "the tree keeps its scroll position when a note is opened",
    `${afterClick} vs ${scrolledTree}`,
  )
  await page.addStyleTag({ content: ".nib-tree-pane { max-height: none !important }" })

  // Opening a note has to bring it into view: expand the folders it is in,
  // and scroll the tree to it.
  await page.locator(".nib-tree-dir", { hasText: FOLDER }).click() // collapse it
  await until(async () => !(await treeFiles()).includes("nested note"))
  check(
    !(await page.locator(".nib-tree-file").allTextContents()).includes("nested note"),
    "the folder is collapsed again",
  )

  await openSwitcher()
  await page.keyboard.type("nested note")
  await page.keyboard.press("Enter")
  await arrived(async () => (await textOf(".nib-tree-file.is-current")) === "nested note")
  check(
    (await page.locator(".nib-tree-file.is-current").textContent()) === "nested note",
    "opening a note expands the folders it is in",
    (await page.locator(".nib-tree-file").allTextContents()).join(", "),
  )

  // And it has to be on screen, not merely present.
  await page.addStyleTag({ content: ".nib-tree-pane { max-height: 60px !important }" })
  await page.evaluate(() => {
    ;(document.querySelector(".nib-tree-pane") as HTMLElement).scrollTop = 0
  })
  await openSwitcher()
  await page.keyboard.type("TODO")
  await page.keyboard.press("Enter")
  const inView = () =>
    page.evaluate(() => {
      const pane = document.querySelector(".nib-tree-pane")!.getBoundingClientRect()
      const row = document.querySelector(".nib-tree-file.is-current")?.getBoundingClientRect()
      return row ? row.top >= pane.top - 1 && row.bottom <= pane.bottom + 1 : false
    })
  await arrived(async () => hashNow() === "TODO.md" && (await inView()))
  check(await inView(), "the open note is scrolled into view")
  await page.addStyleTag({ content: ".nib-tree-pane { max-height: none !important }" })
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === "TODO.md",
    "clicking a note in the sidebar opens it",
  )
} finally {
  if (existsSync(folderDir)) rmSync(folderDir, { recursive: true })
}

// Filtering the tree. The same fuzzy match the palette uses, but the answer
// is a tree rather than a list: what a match is shown inside still counts.
{
  if (await page.locator("#sidebar").isHidden()) {
    await page.keyboard.press("Control+Shift+B")
    await until(() => page.locator("#sidebar").isVisible())
  }
  // Inside the pane: the backlinks under the tree are drawn as the same
  // kind of row, and they are not what is being filtered.
  const rows = () => page.locator(".nib-tree-pane .nib-tree-file").allTextContents()
  const folders = () => page.locator(".nib-tree-dir").allTextContents()
  const everything = await rows()
  check((await page.locator(".nib-tree-filter").count()) === 0, "the filter is put away until asked for")
  await page.locator(".nib-tree-tool[aria-pressed]").click()
  await until(() => page.evaluate(() => !!document.activeElement?.className.includes("nib-tree-filter")))
  const field = page.locator(".nib-tree-filter")
  check(
    await page.evaluate(() => document.activeElement?.className.includes("nib-tree-filter")),
    "the toolbar's button brings it out, ready to type into",
  )
  check(
    (await page.locator(".nib-tree-pane .nib-tree-filter").count()) === 0,
    "outside the part that scrolls, so it stays in sight",
  )
  // One character at a time: every keystroke rebuilds the tree, and the
  // field is inside the part being rebuilt.
  await page.keyboard.type("testy", { delay: 40 })
  await until(async () => {
    const names = await rows()
    return names.length > 0 && names.every((name) => name.includes("testy"))
  })
  check(
    (await field.inputValue()) === "testy",
    "typing into it keeps every letter",
    await field.inputValue(),
  )
  check(
    await page.evaluate(() => document.activeElement?.className.includes("nib-tree-filter")),
    "and the field keeps the focus through the rebuilds",
  )

  const left = await rows()
  check(
    left.length > 0 && left.length < everything.length && left.every((name) => name.includes("testy")),
    "the tree is filtered to what matches",
    JSON.stringify(left),
  )
  check(
    (await folders()).some((name) => name.includes("test")),
    "with the folder the match is in still around it",
    JSON.stringify(await folders()),
  )
  check(
    (await page.locator(".nib-tree-dir").evaluateAll((rows) =>
      rows.every((row) => row.getAttribute("aria-expanded") === "true"),
    )),
    "and opened, since a match in a shut folder is one nobody sees",
  )

  await field.fill("zzzqqq")
  await until(async () => (await rows()).length === 0)
  check((await rows()).length === 0, "a query that matches nothing empties the tree")
  check(
    (await page.locator(".nib-tree-empty").textContent()) === "nothing matches",
    "and says so rather than looking like an empty vault",
  )

  await page.locator(".nib-tree-filter-clear").click()
  await until(async () => (await rows()).includes("TODO"))
  check((await field.inputValue()) === "", "the clear button empties the field")
  // Not the list it was, which the vault is free to change underneath --
  // notes the checks above made are still being cleaned up. What matters is
  // that the notes the filter was hiding are back.
  const cleared = await rows()
  check(
    cleared.length > left.length && cleared.includes("TODO"),
    "and the notes it was hiding come back",
    JSON.stringify(cleared),
  )

  // Escape is the other way out, for a keyboard that has one.
  await field.click()
  await page.keyboard.type("testy")
  await until(async () => !(await rows()).includes("TODO"))
  await page.keyboard.press("Escape")
  await until(async () => (await rows()).includes("TODO"))
  check((await field.inputValue()) === "", "escape clears the filter")
  check((await rows()).includes("TODO"), "and the tree is whole again")
  await page.keyboard.press("Escape")
  await until(async () => (await page.locator(".nib-tree-filter").count()) === 0)
  check((await page.locator(".nib-tree-filter").count()) === 0, "and a second one puts the field away")
}

// The title is the file name, and editing it renames the file.
check(
  (await page.inputValue("#note-title")) === "TODO",
  "the title shows the note's name",
  await page.inputValue("#note-title"),
)

const RENAMED = "browser-check-renamed"
const renamedFile = `${VAULT}/${RENAMED}.md`
const sourceFile = `${VAULT}/browser-check-title.md`
try {
  await openSwitcher()
  await page.keyboard.type("browser-check-title")
  await page.keyboard.press("Enter")
  await noteOpen("browser-check-title.md")
  await page.keyboard.type("body")
  check(await diskHolds(sourceFile, "body"), "the note to rename was written")

  // Waited for rather than given a fixed time: the tree is read again only
  // once the file has moved and the links pointing at it have been rewritten.
  await page.fill("#note-title", RENAMED)
  await page.keyboard.press("Enter")
  await page
    .waitForFunction(
      (name) =>
        [...document.querySelectorAll(".nib-tree-file")].some((row) => row.textContent === name),
      RENAMED,
      { timeout: 5000 },
    )
    .catch(() => {})
  check(existsSync(renamedFile) && !existsSync(sourceFile), "editing the title renames the file")
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `${RENAMED}.md`,
    "the address follows the rename",
  )
  check(
    (await page.locator(".nib-tree-file").allTextContents()).includes(RENAMED),
    "the tree follows the rename",
  )
  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())) === "body",
    "the note keeps its contents",
  )

  // A name already taken is refused, and the field goes back.
  await page.fill("#note-title", "TODO")
  await page.keyboard.press("Enter")
  await arrived(async () => (await page.inputValue("#note-title")) === RENAMED)
  check(existsSync(renamedFile), "a clashing rename leaves the note alone")
  check(
    (await page.inputValue("#note-title")) === RENAMED,
    "a refused rename puts the title back",
    await page.inputValue("#note-title"),
  )

  // Escape abandons an edit.
  await page.fill("#note-title", "not this")
  await page.keyboard.press("Escape")
  await arrived(async () => (await page.inputValue("#note-title")) === RENAMED)
  check(
    (await page.inputValue("#note-title")) === RENAMED && existsSync(renamedFile),
    "escape abandons a title edit",
  )

  // Links pointing at the note follow it.
  const REFERRER = "browser-check-referrer"
  const referrerFile = `${VAULT}/${REFERRER}.md`
  if (existsSync(referrerFile)) unlinkSync(referrerFile)
  try {
    await openSwitcher()
    await page.keyboard.type(REFERRER)
    await page.keyboard.press("Enter")
    await noteOpen(`${REFERRER}.md`)
    // Lower case and an alias: neither survives a plain text replacement.
    const referring = `see [[${RENAMED.toLowerCase()}]] and [[${RENAMED}|a label]]`
    await page.keyboard.type(referring)
    check(await diskHolds(referrerFile, referring), "the note with the links was written")

    await openSwitcher()
    await page.keyboard.type(RENAMED)
    await page.keyboard.press("Enter")
    // The title is what gets renamed, so it has to be this note's.
    await page
      .waitForFunction(
        (name) => (document.querySelector("#note-title") as HTMLInputElement | null)?.value === name,
        RENAMED,
        { timeout: 5000 },
      )
      .catch(() => {})

    // The vault's own report of the rename can read the notes again while
    // the links are being found, and then the old name is no longer among
    // them. Held until that read is back, the links are found after it.
    // The route stays until the held read is through: removed with a read
    // held, Playwright lets that read through itself, and the handler's own
    // `continue` then throws. A later read that meets the removal goes
    // through either way, so its error is dropped. The wait for the index
    // starts with the rename, as the read may come back before the links
    // are asked for.
    const FINAL = "browser-check-final"
    let indexReread = false
    let reread: Promise<void> = Promise.resolve()
    let linksHeld = false
    let linksReleased: Promise<void> = Promise.resolve()
    const holdLinks = async (route: Route) => {
      if (linksHeld) return route.continue().catch(() => {})
      linksHeld = true
      let release = () => {}
      linksReleased = new Promise<void>((resolve) => (release = resolve))
      try {
        await reread
        await page.waitForTimeout(100)
        await route.continue()
      } finally {
        release()
      }
    }
    // A link the note has to itself follows it too.
    await page.locator(".cm-content").click()
    await page.keyboard.press("Control+End")
    await page.keyboard.type(` [[${RENAMED}]]`)
    check(await diskHolds(renamedFile, `body [[${RENAMED}]]`), "the note linking to itself was written")

    await page.fill("#note-title", FINAL)
    reread = page
      .waitForResponse((r) => r.url().includes("/api/index"), { timeout: 5000 })
      .then(() => {
        indexReread = true
      })
      .catch(() => {})
    await page.route("**/api/links", holdLinks)
    await page.keyboard.press("Enter")
    const expected = `see [[${FINAL}]] and [[${FINAL}|a label]]`
    await diskHolds(referrerFile, expected, 5000)
    await linksReleased
    await page.unroute("**/api/links", holdLinks)
    check(indexReread, "the notes are read again while a rename looks for links")

    const referrer = readFileSync(referrerFile, "utf8")
    check(
      referrer === expected,
      "links pointing at a renamed note are repointed",
      JSON.stringify(referrer),
    )
    const finalFile = `${VAULT}/${FINAL}.md`
    check(
      await diskHolds(finalFile, `body [[${FINAL}]]`),
      "and so is its link to itself",
      JSON.stringify(existsSync(finalFile) && readFileSync(finalFile, "utf8")),
    )
    if (existsSync(`${VAULT}/${FINAL}.md`)) {
      unlinkSync(`${VAULT}/${FINAL}.md`)
    }
  } finally {
    if (existsSync(referrerFile)) unlinkSync(referrerFile)
  }

} finally {
  for (const f of [renamedFile, sourceFile]) if (existsSync(f)) unlinkSync(f)
}

// The palette opens on the press, so the paste after the release would land
// in the note it has just opened. The tabs below start afresh, so the tab
// this opens does not get in their way.
await openSwitcher()
await page.keyboard.type("todo2")
await offered("todo2")
const pastesBeforePalette = await pastes()
await page.locator(".nib-switcher-item").first().click({ button: "middle" })
await arrived(() => hashNow() === "todo2.md")
check(
  (await page.locator(".nib-switcher").count()) === 0 &&
    decodeURIComponent(page.url().split("#")[1] ?? "") === "todo2.md",
  "middle-clicking the palette opens the note",
  decodeURIComponent(page.url().split("#")[1] ?? ""),
)
check(
  (await pastes()) === pastesBeforePalette,
  "and does not paste into it",
  `${(await pastes()) - pastesBeforePalette} pastes`,
)

// A middle press whose release never comes, such as one let go over another
// window, must not refuse every paste after it. Losing the focus or the next
// press ends it.
for (const [end, name] of [
  ["blur", "losing the focus"],
  ["press", "the next press"],
] as const) {
  const pastesBeforeStray = await pastes()
  const stray = await page.evaluate((end) => {
    const row = document.querySelector(".nib-tree-file")
    if (!row) return false
    row.dispatchEvent(new MouseEvent("mousedown", { button: 1, bubbles: true, cancelable: true }))
    if (end === "blur") window.dispatchEvent(new FocusEvent("blur"))
    else row.dispatchEvent(new MouseEvent("mousedown", { button: 0, bubbles: true, cancelable: true }))
    const content = (window as any).__view.contentDOM
    content.dispatchEvent(new ClipboardEvent("paste", { bubbles: true, cancelable: true }))
    return true
  }, end)
  check(
    stray && (await pastes()) === pastesBeforeStray + 1,
    `a middle press without a release stops refusing pastes on ${name}`,
    `${(await pastes()) - pastesBeforeStray} pastes`,
  )
}

// In the note itself a middle click is a paste, as anywhere else on Linux.
// Away from links, which open on a middle click instead.
const plainLine = await page.evaluate(() => {
  const line = [...document.querySelectorAll<HTMLElement>(".cm-line")].find(
    (el) => el.textContent?.trim() && !el.querySelector(".cm-md-link, .cm-md-wikilink"),
  )
  const box = line?.getBoundingClientRect()
  return box ? { x: box.left + 4, y: box.top + box.height / 2 } : null
})
const pastesBeforeNote = await pastes()
if (plainLine) await page.mouse.click(plainLine.x, plainLine.y, { button: "middle" })
// Then settled, so that a second paste would still be counted.
await arrived(async () => (await pastes()) > pastesBeforeNote)
check(
  plainLine !== null && (await pastes()) === pastesBeforeNote + 1,
  "a middle click in the note still pastes there",
  `${(await pastes()) - pastesBeforeNote} pastes`,
)

// Tabs. Every note these checks type into is one they created: typing into
// a note that was already there would overwrite it, autosave being autosave.
const TAB_A = "browser-check-tab-a"
const tabFileA = `${VAULT}/${TAB_A}.md`

await page.evaluate(() => localStorage.removeItem("md:notes:tabs"))
await page.goto(APP_URL, { waitUntil: "networkidle" })
await page.waitForSelector(".cm-content")
await settled()
check((await page.locator(".nib-tab").count()) === 0, "one note open shows no tab strip")

await openSwitcher()
await page.keyboard.type(TAB_A)
await page.keyboard.press("Enter")
await arrived(() => hashNow() === `${TAB_A}.md`)
check(
  (await page.locator(".nib-tab").count()) === 0,
  "opening a note replaces the one showing",
  `${await page.locator(".nib-tab").count()} tabs`,
)

// Hovering a wiki link shows the start of the note it names, without
// opening it; a link to no note shows nothing, and typing puts it away.
{
  const MISSING_PREVIEW = "browser-check-no-such-note"
  const EMPTY_PREVIEW = "browser-check-empty-note"
  writeFileSync(`${VAULT}/${EMPTY_PREVIEW}.md`, "  \n")
  await page.evaluate(
    ([missing, empty]) => {
      const view = (window as any).__view
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: `see [[TODO]] and [[${missing}]] here\n\nand [[${empty}]]` },
      })
    },
    [MISSING_PREVIEW, EMPTY_PREVIEW],
  )
  await page.locator(".cm-md-wikilink").first().waitFor()
  const hashBefore = page.url()
  const hover = async (index: number) => {
    const box = (await page.locator(".cm-md-wikilink").nth(index).boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2)
  }
  const preview = page.locator(".nib-link-preview")
  await hover(0)
  const shown = await preview.waitFor({ timeout: 3000 }).then(() => true, () => false)
  check(shown, "hovering a wiki link shows a preview of the note")
  const todoStart = readFileSync(`${VAULT}/TODO.md`, "utf8").slice(0, 60).trim()
  if (shown) {
    check(
      (await preview.locator(".nib-link-preview-title").textContent()) === "TODO",
      "the preview is headed with the note's name",
      (await preview.locator(".nib-link-preview-title").textContent()) ?? "",
    )
    const text = (await preview.locator(".nib-link-preview-text").textContent()) ?? ""
    check(text.startsWith(todoStart), "and shows the start of its text", JSON.stringify(text.slice(0, 60)))
    check(text.endsWith("…") && text.length <= 602, "cut short, with an ellipsis", `${text.length} chars`)
    const boxes = await page.evaluate(() => {
      const tip = document.querySelector(".nib-link-preview")!.getBoundingClientRect()
      const link = document.querySelector(".cm-md-wikilink")!.getBoundingClientRect()
      return { tipTop: tip.top, linkBottom: link.bottom, tipRight: tip.right, width: innerWidth }
    })
    check(
      boxes.tipTop >= boxes.linkBottom - 1 && boxes.tipRight <= boxes.width,
      "below the link and inside the window",
      JSON.stringify(boxes),
    )
  }
  check(page.url() === hashBefore, "hovering does not open the note")

  await page.mouse.move(5, 5)
  await preview.waitFor({ state: "detached", timeout: 3000 }).catch(() => {})
  check((await preview.count()) === 0, "moving away puts the preview away")

  await hover(1)
  await page.waitForTimeout(900)
  check((await preview.count()) === 0, "a link to a note that does not exist shows no preview")

  // A note that is there but holds nothing says so, rather than showing a
  // blank box. Hovered until the vault's watch has brought the note in.
  let emptyText: string | null = null
  for (let tries = 0; tries < 10 && emptyText === null; tries++) {
    await page.mouse.move(5, 5)
    await hover(2)
    emptyText = await preview
      .waitFor({ timeout: 1000 })
      .then(() => preview.locator(".nib-link-preview-text").textContent(), () => null)
  }
  check(
    emptyText === "Empty note" && (await preview.locator(".nib-link-preview-text.is-empty").count()) === 1,
    "a link to an empty note says it is empty",
    JSON.stringify(emptyText),
  )
  await page.mouse.move(5, 5)
  await preview.waitFor({ state: "detached", timeout: 3000 }).catch(() => {})

  await hover(0)
  await preview.waitFor({ timeout: 3000 }).catch(() => {})
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: view.state.doc.length, insert: "!" }, userEvent: "input.type" })
  })
  await preview.waitFor({ state: "detached", timeout: 3000 }).catch(() => {})
  check((await preview.count()) === 0, "typing puts the preview away")
  await page.mouse.move(5, 5)
}

// Ctrl-click an internal link instead. Set programmatically: typing `[[`
// opens the completion popup, which then eats the keystrokes after it.
await page.evaluate(() => {
  const view = (window as any).__view
  view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "see [[TODO]]" } })
})
await settled()
await page.locator(".cm-md-wikilink").first().click({ modifiers: ["Control"] })
await arrived(async () => (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === "TODO")
const labels = await page.locator(".nib-tab-label").allTextContents()
check(labels.length === 2 && labels[1] === "TODO", "ctrl-click opens a link in a new tab", JSON.stringify(labels))
check(
  (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === "TODO",
  "the new tab is the one showing",
)

await page.locator(".nib-tab-label", { hasText: TAB_A }).click()
await arrived(() => decodeURIComponent(page.url().split("#")[1] ?? "") === `${TAB_A}.md`)
check(
  decodeURIComponent(page.url().split("#")[1] ?? "") === `${TAB_A}.md`,
  "clicking a tab switches to it",
)

// A middle click on a link starts in the editor, where a middle click is
// otherwise a paste, and Chromium pastes after the release, into the note
// the link has just opened. TODO stays open in a tab from the Ctrl-click
// above: only a note that shows at once is in the editor when Chromium
// pastes, so with TODO closed this passes on the old code too.
const pastesBeforeLink = await pastes()
await page.locator(".cm-md-wikilink").first().click({ button: "middle" })
await arrived(async () => (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === "TODO")
check(
  (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === "TODO",
  "middle-clicking a link in the note opens it in a tab",
  JSON.stringify(await page.locator(".nib-tab-label").allTextContents()),
)
check(
  (await pastes()) === pastesBeforeLink,
  "and does not paste into the note it opens",
  `${(await pastes()) - pastesBeforeLink} pastes`,
)
await page.locator(".nib-tab-label", { hasText: TAB_A }).click()
await arrived(() => decodeURIComponent(page.url().split("#")[1] ?? "") === `${TAB_A}.md`)

// Ctrl-click in the tree opens a new tab, as it does on a link, since a
// touchpad hardly has a middle click. Ctrl-Alt-click counts as Ctrl-click, so
// the one combination does not mean two things. Each tab is closed again, so
// the tabs after it are as they were.
for (const [keys, label] of [
  [["Control"], "ctrl-clicking"],
  [["Control", "Alt"], "ctrl-alt-clicking"],
] as const) {
  const tabsBeforeTreeTab = await page.locator(".nib-tab-label").allTextContents()
  await page.locator(".nib-tree-file").filter({ hasText: /^Abc$/ }).first().click({ modifiers: [...keys] })
  await arrived(async () => (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === "Abc")
  check(
    (await page.locator(".nib-tab-label").allTextContents()).length === tabsBeforeTreeTab.length + 1 &&
      (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === "Abc",
    `${label} the tree opens the note in a new tab, showing`,
    JSON.stringify(await page.locator(".nib-tab-label").allTextContents()),
  )
  check(
    (await page.locator(".nib-tree-file.is-selected").count()) === 0,
    "and selects nothing",
    JSON.stringify(await page.locator(".nib-tree-file.is-selected").allTextContents()),
  )
  await page.locator(".nib-tab.is-active .nib-tab-close").click()
  await arrived(async () => (await page.locator(".nib-tab-label").count()) === tabsBeforeTreeTab.length)
  await page.locator(".nib-tab-label", { hasText: TAB_A }).click()
  await arrived(() => decodeURIComponent(page.url().split("#")[1] ?? "") === `${TAB_A}.md`)
}

// Alt-click in the tree selects, as in Obsidian, rather than opening.
const tabsBeforePick = await page.locator(".nib-tab-label").allTextContents()
await page.locator(".nib-tree-file").filter({ hasText: /^Abc$/ }).first().click({ modifiers: ["Alt"] })
await arrived(async () => (await page.locator(".nib-tree-file.is-selected").count()) === 2)
check(
  JSON.stringify(await page.locator(".nib-tab-label").allTextContents()) === JSON.stringify(tabsBeforePick) &&
    decodeURIComponent(page.url().split("#")[1] ?? "") === `${TAB_A}.md`,
  "alt-clicking the tree opens nothing",
  `${JSON.stringify(await page.locator(".nib-tab-label").allTextContents())} ${page.url()}`,
)
check(
  JSON.stringify((await page.locator(".nib-tree-file.is-selected").allTextContents()).sort()) ===
    JSON.stringify(["Abc", TAB_A].sort()),
  "and selects the note with the one open",
  JSON.stringify(await page.locator(".nib-tree-file.is-selected").allTextContents()),
)

await page.locator(".nib-tree-file", { hasText: "todo2" }).first().click()
await arrived(async () => (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === "todo2")
check(
  (await page.locator(".nib-tab-label").allTextContents()).includes("todo2") &&
    !(await page.locator(".nib-tab-label").allTextContents()).includes(TAB_A),
  "a plain click in the tree replaces the tab showing",
  JSON.stringify(await page.locator(".nib-tab-label").allTextContents()),
)
check(
  (await page.locator(".nib-tree-file.is-selected").count()) === 0,
  "and drops the selection",
  JSON.stringify(await page.locator(".nib-tree-file.is-selected").allTextContents()),
)

const beforeMiddle = (await page.locator(".nib-tab-label").allTextContents()).length
const beforeMiddleHash = decodeURIComponent(page.url().split("#")[1] ?? "")
const pastesBeforeTree = await pastes()
await page.locator(".nib-tree-file", { hasText: "test2" }).first().click({ button: "middle" })
await arrived(async () => (await page.locator(".nib-tab-label").count()) === beforeMiddle + 1)
check(
  (await page.locator(".nib-tab-label").allTextContents()).length === beforeMiddle + 1,
  "middle-clicking the tree opens a new tab",
  JSON.stringify(await page.locator(".nib-tab-label").allTextContents()),
)
// Chromium pastes after the release, into the note the click has just
// opened, however the row claimed the press.
check(
  (await pastes()) === pastesBeforeTree,
  "and does not paste into the note it opens",
  `${(await pastes()) - pastesBeforeTree} pastes`,
)

// Alt-Left and Alt-Right walk the notes that have been opened, one step at
// a time.
const beforeAlt = hashNow()
await page.locator(".cm-content").click()
await page.keyboard.press("Alt+ArrowLeft")
await arrived(() => hashNow() !== beforeAlt)
const wentBack = hashNow()
check(wentBack === beforeMiddleHash, "alt-left goes back one note", `${beforeAlt} -> ${wentBack}, expected ${beforeMiddleHash}`)

await page.keyboard.press("Alt+ArrowRight")
await arrived(() => hashNow() === beforeAlt)
check(hashNow() === beforeAlt, "alt-right comes forward again", `${hashNow()} vs ${beforeAlt}`)

// The side buttons, pressed for real: Playwright's mouse has no such
// buttons, but the protocol under it does, and with them the browser's own
// going back, which is what claiming the release keeps from adding a step.
const cdp = await page.context().newCDPSession(page)
const sideBox = (await page.locator(".cm-content").boundingBox())!
const sidePress = async (button: "back" | "forward") => {
  const from = hashNow()
  const at = { x: sideBox.x + 40, y: sideBox.y + 40, button, clickCount: 1 }
  await cdp.send("Input.dispatchMouseEvent", { type: "mousePressed", ...at })
  await cdp.send("Input.dispatchMouseEvent", { type: "mouseReleased", ...at })
  await arrived(() => hashNow() !== from)
}
/** A history key, and the note it moves to. */
const historyKey = async (key: string) => {
  const from = hashNow()
  await page.keyboard.press(key)
  await arrived(() => hashNow() !== from)
}
// Forward first, from two notes back, so that a second step would have
// somewhere to go. Each press starts from where the keys put it.
for (const _ of [1, 2]) await historyKey("Alt+ArrowLeft")
await sidePress("forward")
check(hashNow() === beforeMiddleHash, "the forward button comes forward one note", `${hashNow()} vs ${beforeMiddleHash}`)
await historyKey("Alt+ArrowRight")
await sidePress("back")
check(hashNow() === beforeMiddleHash, "the back button goes back one note", `${beforeAlt} -> ${hashNow()}, expected ${beforeMiddleHash}`)
await historyKey("Alt+ArrowRight")
await cdp.detach()

// Going back reuses the tab showing, or the one already holding the note.
const beforeBack = await page.locator(".nib-tab-label").allTextContents()
const beforeBackHash = hashNow()
await page.goBack()
await arrived(() => hashNow() !== beforeBackHash)
check(
  (await page.locator(".nib-tab-label").allTextContents()).length === beforeBack.length,
  "going back does not open another tab",
  `${JSON.stringify(beforeBack)} -> ${JSON.stringify(await page.locator(".nib-tab-label").allTextContents())}`,
)
await page.goForward()
await arrived(() => hashNow() === beforeBackHash)

// Ctrl-Tab walks the strip.
const strip = await page.locator(".nib-tab-label").allTextContents()
const activeLabel = () => page.locator(".nib-tab.is-active .nib-tab-label").textContent()
const startedAt = strip.indexOf((await activeLabel()) ?? "")

await page.keyboard.press("Control+Tab")
await arrived(async () => (await activeLabel()) === strip[(startedAt + 1) % strip.length])
check(
  (await activeLabel()) === strip[(startedAt + 1) % strip.length],
  "ctrl-tab moves to the next tab",
  `${JSON.stringify(strip)} from ${strip[startedAt]} -> ${await activeLabel()}`,
)

await page.keyboard.press("Control+Shift+Tab")
await arrived(async () => (await activeLabel()) === strip[startedAt])
check(
  (await activeLabel()) === strip[startedAt],
  "ctrl-shift-tab moves back",
  `${await activeLabel()} vs ${strip[startedAt]}`,
)

// The same, for anywhere Ctrl-Shift-Tab is taken before the page sees it.
// Note these arrive through CDP, so they say the wiring is right, not that
// the keystroke survives the browser or the webview.
await page.keyboard.press("Control+PageDown")
await arrived(async () => (await activeLabel()) === strip[(startedAt + 1) % strip.length])
check(
  (await activeLabel()) === strip[(startedAt + 1) % strip.length],
  "ctrl-pagedown moves to the next tab",
  `${await activeLabel()}`,
)
await page.keyboard.press("Control+PageUp")
await arrived(async () => (await activeLabel()) === strip[startedAt])
check(
  (await activeLabel()) === strip[startedAt],
  "ctrl-pageup moves back",
  `${await activeLabel()}`,
)

// The palette opens in a new tab on ctrl-enter, and replaces on enter.
const tabsNow = await page.locator(".nib-tab-label").allTextContents()
await openSwitcher()
await page.keyboard.type("Other ideas")
await page.keyboard.press("Control+Enter")
await arrived(async () => (await page.locator(".nib-tab-label").count()) === tabsNow.length + 1)
check(
  (await page.locator(".nib-tab-label").allTextContents()).length === tabsNow.length + 1,
  "ctrl-enter in the palette opens a new tab",
  JSON.stringify(await page.locator(".nib-tab-label").allTextContents()),
)

const beforePlain = (await page.locator(".nib-tab-label").allTextContents()).length
await openSwitcher()
await page.keyboard.type("todo2")
await page.keyboard.press("Enter")
await arrived(async () => (await activeLabel()) === "todo2")
check(
  (await page.locator(".nib-tab-label").allTextContents()).length === beforePlain,
  "enter in the palette replaces the tab showing",
  JSON.stringify(await page.locator(".nib-tab-label").allTextContents()),
)

// Tabs are rearranged by dragging one along the strip, and by the history
// keys with shift held. Both are the same move underneath.
{
  const names = () => page.locator(".nib-tab-label").allTextContents()
  const order = await names()
  check(order.length >= 3, "there are tabs to rearrange", JSON.stringify(order))

  const showing = await page.locator(".nib-tab.is-active .nib-tab-label").textContent()
  const tabs = page.locator(".nib-tab")
  const first = (await tabs.nth(0).boundingBox())!
  const second = (await tabs.nth(1).boundingBox())!
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
  await page.mouse.down()
  // Past the middle of the next tab, which is what asks for the swap.
  await page.mouse.move(second.x + second.width * 0.75, second.y + second.height / 2, {
    steps: 12,
  })
  const marked = await page.locator(".nib-tab-drop").count()
  const lifted = await page.locator(".nib-tab.is-dragging").count()
  await page.mouse.up()
  // Then settled, so that a note the drop opened by mistake would show.
  await arrived(async () => (await names())[0] === order[1])

  check(marked === 1 && lifted === 1, "a held tab is lifted and shows where it would land")
  const dragged = await names()
  check(
    dragged[0] === order[1] && dragged[1] === order[0],
    "dropping it past the next one swaps them",
    JSON.stringify(dragged),
  )
  const stored = await page.evaluate(
    () => JSON.parse(localStorage.getItem("md:notes:tabs") ?? "[]") as string[],
  )
  const storedNames = stored.map((path) => path.split("/").pop()!.replace(/\.md$/, ""))
  check(
    JSON.stringify(storedNames) === JSON.stringify(dragged),
    "and the strip is remembered in the new order",
    JSON.stringify(storedNames),
  )

  // Dragging a tab is not opening it.
  const active = await page.locator(".nib-tab.is-active .nib-tab-label").textContent()
  check(active === showing, "dragging a tab does not open it", `${showing} -> ${active}`)

  // Middle click closes a tab, and the press under it must not paste the
  // primary selection into the note the way an unclaimed one does.
  const docBeforeClose = await page.evaluate(() =>
    (window as any).__view.state.doc.toString(),
  )
  const pastesBeforeClose = await pastes()
  const openNow = await names()
  const activeNow = await page.locator(".nib-tab.is-active .nib-tab-label").textContent()
  const spare = openNow.findIndex((name) => name !== activeNow)
  const victim = (await page.locator(".nib-tab").nth(spare).boundingBox())!
  await page.mouse.click(victim.x + victim.width / 2, victim.y + victim.height / 2, {
    button: "middle",
  })
  // Then settled: the paste would come after the release that closes the tab.
  await arrived(async () => (await names()).length < openNow.length)
  check(
    (await names()).length === openNow.length - 1,
    "middle click closes the tab under it",
    JSON.stringify(await names()),
  )
  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())) === docBeforeClose &&
      (await pastes()) === pastesBeforeClose,
    "and does not paste into the note",
    `${(await pastes()) - pastesBeforeClose} pastes`,
  )

  // On its `×` as well as on its name. A tab from the tree to close, so the
  // strip keeps the tabs the checks after this one rearrange.
  // Waits on the tab itself rather than a fixed time, which is what made the
  // rename checks flaky on CI.
  const spareTab = page.locator(".nib-tab", {
    has: page.locator(".nib-tab-label", { hasText: "test2" }),
  })
  await page.locator(".nib-tree-file", { hasText: "test2" }).first().click({ button: "middle" })
  await spareTab.waitFor({ timeout: 3000 }).catch(() => null)
  const withSpare = await names()
  const spareClose = (await spareTab.locator(".nib-tab-close").boundingBox())!
  await page.mouse.click(spareClose.x + spareClose.width / 2, spareClose.y + spareClose.height / 2, {
    button: "middle",
  })
  await spareTab.waitFor({ state: "detached", timeout: 3000 }).catch(() => null)
  check(
    withSpare.includes("test2") &&
      (await names()).length === withSpare.length - 1 &&
      !(await names()).includes("test2"),
    "middle click on a tab's close button closes it too",
    `${JSON.stringify(withSpare)} -> ${JSON.stringify(await names())}`,
  )

  // The keys: the history ones, shifted, carry the tab showing with them.
  // The editor is where these had to be taken from -- it binds `Alt-Arrow`
  // to moving by syntax node, and the shifted pair to selecting by it, so a
  // tab moved this way used to drag the selection along with it.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.focus()
    view.dispatch({ selection: { anchor: 8, head: 8 } })
  })
  const selectionWas = await page.evaluate(() => {
    const range = (window as any).__view.state.selection.main
    return `${range.anchor}:${range.head}`
  })
  const activeIndex = () =>
    page.evaluate(() =>
      [...document.querySelectorAll(".nib-tab")].findIndex((tab) =>
        tab.classList.contains("is-active"),
      ),
    )
  // Against the clamp rather than against a guess at where the tab is: a
  // tab at either end of the strip stays there, which is the point of
  // clamping, and a check that assumed otherwise would only pass in the
  // middle.
  const strip = (await names()).length
  const was = await activeIndex()
  await page.keyboard.press("Alt+Shift+ArrowRight")
  await until(async () => (await activeIndex()) === Math.min(strip - 1, was + 1))
  const right = await activeIndex()
  check(
    right === Math.min(strip - 1, was + 1),
    "alt-shift-right moves the tab showing",
    `${was} -> ${right}`,
  )

  await page.keyboard.press("Alt+Shift+ArrowLeft")
  await until(async () => (await activeIndex()) === Math.max(0, right - 1))
  const left = await activeIndex()
  check(left === Math.max(0, right - 1), "alt-shift-left moves it back", `${right} -> ${left}`)

  // The same on `Mod-Shift-PageDown` and `PageUp`, the pair macOS has for it,
  // rather than cycling to the next tab as they do unshifted.
  await page.keyboard.press("Control+Shift+PageDown")
  await until(async () => (await activeIndex()) === Math.min(strip - 1, left + 1))
  const paged = await activeIndex()
  check(
    paged === Math.min(strip - 1, left + 1),
    "ctrl-shift-pagedown moves the tab showing",
    `${left} -> ${paged}`,
  )
  // Unshifted it would show the next tab's note instead.
  check(
    (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === active,
    "with the same note in it",
  )
  await page.keyboard.press("Control+Shift+PageUp")
  await until(async () => (await activeIndex()) === Math.max(0, paged - 1))
  const pagedBack = await activeIndex()
  check(pagedBack === Math.max(0, paged - 1), "ctrl-shift-pageup moves it back", `${paged} -> ${pagedBack}`)

  // The note in front of you does not change places when its tab does.
  check(
    (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === active,
    "and the note showing is still the one showing",
  )
  const selectionNow = await page.evaluate(() => {
    const range = (window as any).__view.state.selection.main
    return `${range.anchor}:${range.head}`
  })
  check(
    selectionNow === selectionWas,
    "and the selection in it is untouched",
    `${selectionWas} -> ${selectionNow}`,
  )
}

// Ctrl-W closes the tab showing.
const beforeClose = await page.locator(".nib-tab-label").allTextContents()
const closing = await page.locator(".nib-tab.is-active .nib-tab-label").textContent()
await page.keyboard.press("Control+w")
await arrived(async () => (await page.locator(".nib-tab-label").count()) === beforeClose.length - 1)
const afterClose = await page.locator(".nib-tab-label").allTextContents()
check(
  afterClose.length === beforeClose.length - 1 && !afterClose.includes(closing ?? ""),
  "ctrl-w closes the tab showing",
  `${JSON.stringify(beforeClose)} -> ${JSON.stringify(afterClose)}`,
)

// Close down to one; the strip goes away with the choice.
await closeTabs()
check((await page.locator(".nib-tab").count()) === 0, "closing tabs ends with the strip hidden")

// Past eight tabs, opening one more closes the one looked at longest ago,
// unless it is pinned from its menu.
const CAP_DIR = `${VAULT}/browser-check-cap`
const TREES = ["Alder", "Birch", "Cedar", "Dogwood", "Elm", "Fir", "Gorse", "Hazel", "Ivy"]
try {
  mkdirSync(CAP_DIR, { recursive: true })
  for (const tree of TREES) writeFileSync(`${CAP_DIR}/${tree}.md`, `${tree} notes\n`)
  await indexed(`browser-check-cap/${TREES.at(-1)}.md`)
  const labels = () => page.locator(".nib-tab-label").allTextContents()
  const openTree = async (tree: string) => {
    await openSwitcher()
    await page.keyboard.type(`cap/${tree}`)
    await offered(`browser-check-cap/${tree}`)
    await page.keyboard.press("Control+Enter")
    await arrived(async () => (await textOf(".nib-tab.is-active .nib-tab-label")) === tree)
  }
  const tabMenu = async (name: string) => {
    await page.locator(".nib-tab", { has: page.locator(".nib-tab-label", { hasText: new RegExp(`^${name}$`) }) }).click({ button: "right" })
    return menuItems()
  }
  const pinnedNames = () =>
    page.locator(".nib-tab.is-pinned .nib-tab-label").allTextContents()

  await openTree("Alder")
  const startedWith = (await labels()).find((name) => name !== "Alder") ?? ""
  const items = await tabMenu(startedWith)
  check(items.join(",") === "Pin tab", "a tab's menu offers to pin it", JSON.stringify(items))
  await page.locator(".nib-menu-item", { hasText: "Pin tab" }).click()
  await until(async () => (await pinnedNames()).includes(startedWith))
  check(
    JSON.stringify(await pinnedNames()) === JSON.stringify([startedWith]) &&
      (await page.locator(".nib-tab.is-pinned .nib-pin").count()) === 1,
    "a pinned tab is marked as pinned",
    JSON.stringify(await pinnedNames()),
  )

  for (const tree of TREES.slice(1, 7)) await openTree(tree)
  check((await labels()).length === 8, "eight tabs stay open", JSON.stringify(await labels()))

  // Looked at again, Alder is no longer the oldest: Birch is.
  await page.locator(".nib-tab-label", { hasText: /^Alder$/ }).click()
  await arrived(async () => (await textOf(".nib-tab.is-active .nib-tab-label")) === "Alder")
  await openTree("Hazel")
  const ninth = await labels()
  check(
    ninth.length === 8 && !ninth.includes("Birch") && ninth.includes("Alder") && ninth.includes(startedWith) && ninth.includes("Hazel"),
    "a ninth closes the tab looked at longest ago, and not a pinned one",
    JSON.stringify(ninth),
  )

  check((await tabMenu(startedWith)).join(",") === "Unpin tab", "a pinned tab's menu offers to unpin it")
  await page.locator(".nib-menu-item", { hasText: "Unpin tab" }).click()
  await until(async () => !(await pinnedNames()).includes(startedWith))
  await openTree("Ivy")
  const tenth = await labels()
  check(
    tenth.length === 8 && !tenth.includes(startedWith) && tenth.includes("Ivy"),
    "once unpinned, it is the one closed",
    JSON.stringify(tenth),
  )

  await tabMenu("Cedar")
  await page.locator(".nib-menu-item", { hasText: "Pin tab" }).click()
  await until(() =>
    page.evaluate(() => (localStorage.getItem("md:notes:pinned") ?? "").includes("Cedar")),
  )
  await page.reload({ waitUntil: "networkidle" })
  await page.waitForSelector(".cm-content")
  await arrived(async () => (await pinnedNames()).includes("Cedar"))
  check(
    JSON.stringify(await pinnedNames()) === JSON.stringify(["Cedar"]),
    "a pin is kept across a restart",
    JSON.stringify(await pinnedNames()),
  )
} finally {
  await closeTabs()
  check(
    (await page.evaluate(() => localStorage.getItem("md:notes:pinned"))) === "[]",
    "closing a pinned tab unpins it",
    String(await page.evaluate(() => localStorage.getItem("md:notes:pinned"))),
  )
  rmSync(CAP_DIR, { recursive: true, force: true })
}
if (existsSync(tabFileA)) unlinkSync(tabFileA)

// Right click a folder: a note in it, a folder in it, or the lot gone.
const SHELF = "browser-check-shelf"
const shelfDir = `${VAULT}/${SHELF}`
try {
  // The empty space below the tree is the vault's root, and the only way to
  // make a folder when there is no folder to make it in.
  const pane = (await page.locator(".nib-tree-pane").boundingBox())!
  await page.mouse.click(pane.x + pane.width / 2, pane.y + pane.height - 8, { button: "right" })
  const rootMenu = await menuItems()
  check(
    rootMenu.join(",") === "New note,New folder",
    "the tree's empty space offers a new note or folder, and nothing to delete",
    JSON.stringify(rootMenu),
  )

  await page.locator(".nib-menu-item", { hasText: "New folder" }).click()
  await page.locator(".nib-ask-field").fill(SHELF)
  await page.keyboard.press("Enter")
  await arrived(() => existsSync(shelfDir))
  check(existsSync(shelfDir), "a folder is made at the vault root")
  await until(async () => (await page.locator(".nib-tree-dir").allTextContents()).some((d) => d.includes(SHELF)))
  check(
    (await page.locator(".nib-tree-dir").allTextContents()).some((d) => d.includes(SHELF)),
    "an empty folder shows in the tree",
    JSON.stringify(await page.locator(".nib-tree-dir").allTextContents()),
  )

  // A folder holds no notes, so it only appears once something is in it.
  await openSwitcher()
  await page.keyboard.type(`${SHELF}/inside`)
  await page.keyboard.press("Enter")
  await noteOpen(`${SHELF}/inside.md`)
  await page.keyboard.type("in the shelf")
  await settled()

  await page.locator(".nib-tree-dir", { hasText: SHELF }).click({ button: "right" })
  const shelfMenu = await menuItems()
  check(
    shelfMenu.join(",") === "New note,New folder,Rename folder,Delete folder",
    "a folder offers a new note, a new folder, renaming it and deleting it",
    JSON.stringify(shelfMenu),
  )
  // Shut, or it lies over the rows dragged below whenever the vault is too
  // small to push them out from under it.
  await page.keyboard.press("Escape")
  await until(async () => (await page.locator(".nib-menu").count()) === 0)

  // Dragging a note onto a folder moves it, and the links naming it follow.
  const DRAGGED = "browser-check-dragged"
  const POINTER = "browser-check-pointer"
  await openSwitcher()
  await page.keyboard.type(DRAGGED)
  await page.keyboard.press("Enter")
  await noteOpen(`${DRAGGED}.md`)
  await page.keyboard.type("moved about")
  await settled()

  await openSwitcher()
  await page.keyboard.type(POINTER)
  await page.keyboard.press("Enter")
  await noteOpen(`${POINTER}.md`)
  await page.keyboard.type(`points at [[${DRAGGED}]]`)
  await settled()

  const noteCursor = await page
    .locator(`.nib-tree-file:text-is("${DRAGGED}")`)
    .evaluate((el) => getComputedStyle(el).cursor)
  check(noteCursor === "default", "a note row that can be dragged has the regular cursor", noteCursor)

  await page.dragAndDrop(
    `.nib-tree-file:text-is("${DRAGGED}")`,
    `.nib-tree-dir:has-text("${SHELF}")`,
  )
  await settled()
  check(
    existsSync(`${shelfDir}/${DRAGGED}.md`) && !existsSync(`${VAULT}/${DRAGGED}.md`),
    "dragging a note onto a folder moves it",
  )
  // Back out first, so the next check starts from the root.
  await page.dragAndDrop(`.nib-tree-file:text-is("${DRAGGED}")`, ".nib-tree-pane", {
    targetPosition: { x: 60, y: 300 },
  })
  await settled()
  check(
    readFileSync(`${VAULT}/${POINTER}.md`, "utf8") === `points at [[${DRAGGED}]]`,
    "a link naming it still names it",
    readFileSync(`${VAULT}/${POINTER}.md`, "utf8"),
  )

  // Dropping over an open folder's contents is dropping into that folder,
  // not past it onto the vault's root behind.
  const inFolder = page.locator(`.nib-tree-file:text-is("inside")`)
  await inFolder.scrollIntoViewIfNeeded()
  await page.dragAndDrop(`.nib-tree-file:text-is("${DRAGGED}")`, `.nib-tree-file:text-is("inside")`)
  await settled()
  check(
    existsSync(`${shelfDir}/${DRAGGED}.md`),
    "dropping over an open folder's contents lands in that folder",
    existsSync(`${VAULT}/${DRAGGED}.md`) ? "went to the root instead" : "not where expected",
  )

  // And back out, onto the space below the tree, which is the vault's root.
  await page.dragAndDrop(`.nib-tree-file:text-is("${DRAGGED}")`, ".nib-tree-pane", {
    targetPosition: { x: 60, y: 300 },
  })
  await settled()
  check(
    existsSync(`${VAULT}/${DRAGGED}.md`) && !existsSync(`${shelfDir}/${DRAGGED}.md`),
    "and dropping below the tree moves it back to the root",
  )
  for (const f of [`${VAULT}/${DRAGGED}.md`, `${VAULT}/${POINTER}.md`]) {
    if (existsSync(f)) unlinkSync(f)
  }
  await indexed(`${DRAGGED}.md`, true)
  await indexed(`${POINTER}.md`, true)

  // The question names the folder a new one goes in, and clicking it picks
  // another in the palette; what was typed before is still there after.
  const NESTED = "browser-check-nested"
  const below = (await page.locator(".nib-tree-pane").boundingBox())!
  await page.mouse.click(below.x + below.width / 2, below.y + below.height - 8, { button: "right" })
  await page.locator(".nib-menu-item", { hasText: "New folder" }).click()
  const atRoot = await page.locator(".nib-ask .nib-confirm-text").textContent()
  check(atRoot === "New folder in /", "a new folder from the tree's empty space goes in the root", String(atRoot))
  await page.keyboard.type(NESTED)
  await page.locator(".nib-ask-where").click()
  await page.locator(".nib-switcher-item", { hasText: SHELF }).click()
  const atShelf = await page.locator(".nib-ask .nib-confirm-text").textContent()
  const keptName = await page.locator(".nib-ask-field").inputValue()
  check(
    atShelf === `New folder in ${SHELF}` && keptName === NESTED,
    "picking another folder asks again there, with the name typed kept",
    `${atShelf}: ${keptName}`,
  )
  await page.keyboard.press("Enter")
  await arrived(() => existsSync(`${shelfDir}/${NESTED}`))
  check(
    existsSync(`${shelfDir}/${NESTED}`) && !existsSync(`${VAULT}/${NESTED}`),
    "and makes the folder in the one picked",
  )

  await page.locator(".nib-tree-dir", { hasText: SHELF }).first().click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Delete folder" }).click()
  const asked = (await page.locator(".nib-confirm-text").textContent()) ?? ""
  check(asked.includes("1 note"), "deleting says how much goes with it", asked)
  await page.locator(".nib-confirm-go").click()
  await settled()
  check(!existsSync(shelfDir), "confirming removes the folder and its notes")
  check(
    !(await page.locator(".nib-tree-dir").allTextContents()).some((d) => d.includes(SHELF)),
    "and takes it out of the tree",
  )
} finally {
  if (existsSync(shelfDir)) rmSync(shelfDir, { recursive: true })
}

// Renaming a folder from its menu takes its notes along, and what knew
// them by their paths follows.
const RACK = "browser-check-rack"
const SHELVED = "browser-check-shelved"
const TAKEN = "browser-check-taken"
const SHELVED_CASE = "browser-check-Shelved"
const RACK_POINTER = `${VAULT}/browser-check-rack-pointer.md`
try {
  mkdirSync(`${VAULT}/${RACK}/deeper`, { recursive: true })
  mkdirSync(`${VAULT}/${TAKEN}`, { recursive: true })
  writeFileSync(`${VAULT}/${RACK}/rack-one.md`, `next to [[${RACK}/rack-two]]`)
  writeFileSync(`${VAULT}/${RACK}/rack-two.md`, "two")
  writeFileSync(`${VAULT}/${RACK}/deeper/rack-three.md`, "three")
  writeFileSync(
    RACK_POINTER,
    `[[${RACK}/rack-one|the first]], [[${RACK.toUpperCase()}/deeper/rack-three.md]] and [[rack-two]]`,
  )
  await indexed("browser-check-rack-pointer.md")

  // Two of its notes open in tabs, and one of them part way through a save.
  for (const note of [`${RACK}/deeper/rack-three`, `${RACK}/rack-one`]) {
    await openSwitcher()
    await page.keyboard.type(note)
    await offered(note)
    await page.keyboard.press("Control+Enter")
    await arrived(async () => (await activeTitle()) === `${note}.md`)
  }
  // Opened, so its folders in the tree are open too.
  const deeperRow = page.locator(`.nib-tree-dir[data-path="${RACK}/deeper"]`)
  if ((await deeperRow.getAttribute("aria-expanded")) !== "true") await deeperRow.click()
  await page.locator(`.nib-tree-dir[data-path="${RACK}"]`).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
  check(
    (await page.locator(".nib-ask-field").inputValue()) === RACK,
    "renaming a folder starts from its name",
    await page.locator(".nib-ask-field").inputValue(),
  )
  await page.locator(".nib-ask-field").fill(TAKEN)
  await page.keyboard.press("Enter")
  await arrived(async () => ((await page.textContent("#status")) ?? "").includes("already a folder"))
  check(
    existsSync(`${VAULT}/${RACK}/rack-one.md`) && readdirSync(`${VAULT}/${TAKEN}`).length === 0,
    "a name another folder has is refused",
  )
  check(
    ((await page.textContent("#status")) ?? "").includes("already a folder"),
    "and the status line says why",
    (await page.textContent("#status")) ?? "",
  )

  await page.locator(`.nib-tree-dir[data-path="${RACK}"]`).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
  await page.locator(".nib-ask-field").fill(SHELVED)
  // Typed into the note showing and renamed at once, so its save is still
  // waiting to go out when the folder moves.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: view.state.doc.length, insert: " typed" } })
    document.querySelector<HTMLButtonElement>(".nib-ask .nib-choice-button")!.click()
  })
  await settled()

  check(
    !existsSync(`${VAULT}/${RACK}`) &&
      existsSync(`${VAULT}/${SHELVED}/rack-two.md`) &&
      existsSync(`${VAULT}/${SHELVED}/deeper/rack-three.md`),
    "renaming a folder moves everything in it",
    JSON.stringify(readdirSync(VAULT).filter((name) => name.startsWith("browser-check-"))),
  )
  check(
    await diskHolds(`${VAULT}/${SHELVED}/rack-one.md`, `next to [[${SHELVED}/rack-two]] typed`),
    "what was being typed is saved under the new path, with its link to a note beside it, and not to the old one",
    existsSync(`${VAULT}/${SHELVED}/rack-one.md`) ? readFileSync(`${VAULT}/${SHELVED}/rack-one.md`, "utf8") : "missing",
  )
  check(
    readFileSync(RACK_POINTER, "utf8") ===
      `[[${SHELVED}/rack-one|the first]], [[${SHELVED}/deeper/rack-three.md]] and [[rack-two]]`,
    "links that name its notes by path follow, keeping their labels; a link by title is left alone",
    readFileSync(RACK_POINTER, "utf8"),
  )
  check(
    decodeURIComponent(new URL(page.url()).hash.slice(1)) === `${SHELVED}/rack-one.md`,
    "the note showing is shown under its new path",
    page.url(),
  )
  const rackTabs = await page.locator(".nib-tab-label").evaluateAll((els) => els.map((el) => (el as HTMLElement).title))
  check(
    rackTabs.includes(`${SHELVED}/deeper/rack-three.md`) &&
      rackTabs.includes(`${SHELVED}/rack-one.md`) &&
      !rackTabs.some((title) => title.startsWith(`${RACK}/`)),
    "its open tabs follow it",
    JSON.stringify(rackTabs),
  )
  check(
    (await page.locator(`.nib-tree-dir[data-path="${SHELVED}/deeper"]`).getAttribute("aria-expanded")) === "true",
    "a folder open inside it stays open",
    String(await page.locator(`.nib-tree-dir[data-path="${SHELVED}/deeper"]`).getAttribute("aria-expanded")),
  )
  await page.waitForTimeout(1500)
  check(!existsSync(`${VAULT}/${RACK}`), "and nothing brings the old folder back")

  // A change of case alone is a rename too, as it is for a note.
  await page.locator(`.nib-tree-dir[data-path="${SHELVED}"]`).click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
  await page.waitForTimeout(300)
  await page.locator(".nib-ask-field").fill(SHELVED_CASE)
  await page.keyboard.press("Enter")
  await settled()
  check(
    readdirSync(VAULT).includes(SHELVED_CASE) && !readdirSync(VAULT).includes(SHELVED),
    "a folder can be renamed to change only its case",
    `${(await page.textContent("#status")) ?? ""} ${JSON.stringify(readdirSync(VAULT).filter((name) => name.toLowerCase().startsWith("browser-check-")))}`,
  )

  // Dragging a folder onto another moves it there, with what knows its
  // notes by path, and below the tree back to the root. Into itself or a
  // folder inside it shows no target and moves nothing.
  const caseRow = `.nib-tree-dir[data-path="${SHELVED_CASE}"]`
  const innerRow = page.locator(`.nib-tree-dir[data-path="${SHELVED_CASE}/deeper"]`)
  if ((await innerRow.count()) === 0) await page.locator(caseRow).click()
  const lit = async (over: Locator) => {
    const from = (await page.locator(caseRow).boundingBox())!
    await page.mouse.move(from.x + 20, from.y + from.height / 2)
    await page.mouse.down()
    const to = (await over.boundingBox())!
    await page.mouse.move(to.x + 30, to.y + to.height / 2, { steps: 4 })
    await page.mouse.move(to.x + 31, to.y + to.height / 2)
    await page.waitForTimeout(100)
    const marked = await page.locator(".is-drop-target").count()
    await page.mouse.up()
    await settled()
    return marked
  }
  const ontoItself = await lit(page.locator(caseRow))
  check(
    ontoItself === 0 && existsSync(`${VAULT}/${SHELVED_CASE}/rack-two.md`),
    "a folder dragged over its own row shows nowhere to drop, and stays where it is",
    `${ontoItself} lit; ${JSON.stringify(readdirSync(VAULT).filter((name) => name.startsWith("browser-check-")))}`,
  )
  const intoInner = await lit(innerRow)
  check(
    intoInner === 0 && existsSync(`${VAULT}/${SHELVED_CASE}/deeper/rack-three.md`),
    "a folder dragged over a folder inside it shows nowhere to drop, and stays where it is",
    `${intoInner} lit; ${JSON.stringify(readdirSync(VAULT).filter((name) => name.startsWith("browser-check-")))}`,
  )
  const intoTaken = await lit(page.locator(`.nib-tree-dir[data-path="${TAKEN}"]`))
  await settled()
  check(
    intoTaken === 1 &&
      !existsSync(`${VAULT}/${SHELVED_CASE}`) &&
      existsSync(`${VAULT}/${TAKEN}/${SHELVED_CASE}/rack-two.md`) &&
      existsSync(`${VAULT}/${TAKEN}/${SHELVED_CASE}/deeper/rack-three.md`),
    "dragging a folder onto another moves it and everything in it there",
    `${intoTaken} lit; ${JSON.stringify(readdirSync(`${VAULT}/${TAKEN}`))}`,
  )
  check(
    readFileSync(RACK_POINTER, "utf8") ===
      `[[${TAKEN}/${SHELVED_CASE}/rack-one|the first]], [[${TAKEN}/${SHELVED_CASE}/deeper/rack-three.md]] and [[rack-two]]`,
    "and the links naming its notes by path follow it",
    readFileSync(RACK_POINTER, "utf8"),
  )
  const movedTabs = await page.locator(".nib-tab-label").evaluateAll((els) => els.map((el) => (el as HTMLElement).title))
  check(
    movedTabs.includes(`${TAKEN}/${SHELVED_CASE}/deeper/rack-three.md`) &&
      movedTabs.includes(`${TAKEN}/${SHELVED_CASE}/rack-one.md`),
    "and so do its open tabs",
    JSON.stringify(movedTabs),
  )
  const takenRow = page.locator(`.nib-tree-dir[data-path="${TAKEN}"]`)
  if ((await takenRow.getAttribute("aria-expanded")) !== "true") await takenRow.click()
  const pane = (await page.locator(".nib-tree-pane").boundingBox())!
  await page.dragAndDrop(`.nib-tree-dir[data-path="${TAKEN}/${SHELVED_CASE}"]`, ".nib-tree-pane", {
    targetPosition: { x: 60, y: pane.height - 8 },
  })
  await settled()
  check(
    existsSync(`${VAULT}/${SHELVED_CASE}/rack-one.md`) && readdirSync(`${VAULT}/${TAKEN}`).length === 0,
    "and dropping a folder below the tree moves it to the root",
    JSON.stringify(readdirSync(`${VAULT}/${TAKEN}`)),
  )
} finally {
  await closeTabs()
  for (const dir of [RACK, SHELVED, SHELVED_CASE, TAKEN]) rmSync(`${VAULT}/${dir}`, { recursive: true, force: true })
  rmSync(RACK_POINTER, { force: true })
}

// The vault can be read again at any point of a move: between the move on
// disk and the tabs following it, when the index no longer has a tab's old
// path, or from before the move until after it, when it does not have the
// new one yet. Neither is a note that is gone, so the tab stays.
const CARRIED = "browser-check-carried"
const CARRIER = "browser-check-carrier"
const CARRIER_RENAMED = "browser-check-carrier-renamed"
const CARRIED_ASIDE = "browser-check-carried-aside"
const tabTitles = () =>
  page.locator(".nib-tab-label").evaluateAll((els) => els.map((el) => (el as HTMLElement).title))
const tabNamed = (path: string) =>
  page.waitForFunction(
    (wanted) => [...document.querySelectorAll<HTMLElement>(".nib-tab-label")].some((el) => el.title === wanted),
    path,
    { timeout: 5000 },
  ).then(() => true, () => false)
/** Open `notes` in tabs of their own; the last one shows. */
const openInTabs = async (notes: string[]) => {
  for (const note of notes) {
    await openSwitcher()
    await page.keyboard.type(note)
    await page.waitForTimeout(300)
    await page.keyboard.press("Control+Enter")
    await arrived(async () => (await activeTitle()) === `${note}.md`)
  }
}
/** Do `move` with its look for links held until the vault was read again. */
const movedDuringReread = async (move: () => Promise<void>) => {
  const reread = page
    .waitForResponse((r) => r.url().includes("/api/index"), { timeout: 5000 })
    .then(() => true, () => false)
  const holdLinks = async (route: Route) => {
    await reread
    await page.waitForTimeout(100)
    await route.continue()
  }
  await page.route("**/api/links", holdLinks)
  await move()
  const read = await reread
  await page.waitForTimeout(1200)
  await page.unroute("**/api/links", holdLinks)
  return read
}
try {
  mkdirSync(`${VAULT}/${CARRIER}`)
  writeFileSync(`${VAULT}/${CARRIED}.md`, "carried")
  writeFileSync(`${VAULT}/${CARRIED_ASIDE}.md`, "showing")
  await indexed(`${CARRIED_ASIDE}.md`)
  // The second one shows, so the first is in a tab behind it.
  await openInTabs([CARRIED, CARRIED_ASIDE])

  const noteRead = await movedDuringReread(() =>
    page.dragAndDrop(
      `.nib-tree-file:text-is("${CARRIED}")`,
      `.nib-tree-dir[data-path="${CARRIER}"]`,
    ),
  )
  check(
    noteRead && (await tabNamed(`${CARRIER}/${CARRIED}.md`)),
    "a note in a tab behind keeps it when the vault is read again while the note moves",
    `read again: ${noteRead}; ${JSON.stringify(await tabTitles())}`,
  )

  // Opened again if the check above lost it, so that each stands alone.
  if (!(await tabTitles()).includes(`${CARRIER}/${CARRIED}.md`))
    await openInTabs([`${CARRIER}/${CARRIED}`, CARRIED_ASIDE])
  const folderRead = await movedDuringReread(async () => {
    await page.locator(`.nib-tree-dir[data-path="${CARRIER}"]`).click({ button: "right" })
    await page.waitForTimeout(250)
    await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
    await page.waitForTimeout(300)
    await page.locator(".nib-ask-field").fill(CARRIER_RENAMED)
    await page.keyboard.press("Enter")
  })
  check(
    folderRead && (await tabNamed(`${CARRIER_RENAMED}/${CARRIED}.md`)),
    "and when it is read again while the note's folder is renamed",
    `read again: ${folderRead}; ${JSON.stringify(await tabTitles())}`,
  )

  if (!(await tabTitles()).includes(`${CARRIER_RENAMED}/${CARRIED}.md`))
    await openInTabs([`${CARRIER_RENAMED}/${CARRIED}`, CARRIED_ASIDE])
  // Nothing is held for the tab after a reload, as after a restart.
  await page.reload()
  await page.waitForSelector(".cm-content")
  await settled()
  let fetched = () => {}
  const wasFetched = new Promise<boolean>((resolve) => (fetched = () => resolve(true)))
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  let answered = () => {}
  const wasAnswered = new Promise<void>((resolve) => (answered = resolve))
  let holding = true
  const holdIndex = async (route: Route) => {
    if (!holding) return route.continue()
    holding = false
    const response = await route.fetch()
    fetched()
    await released
    await route.fulfill({ response })
    answered()
  }
  await page.route("**/api/index", holdIndex)
  mkdirSync(`${VAULT}/${CARRIED_ASIDE}`)
  const held = await Promise.race([wasFetched, page.waitForTimeout(5000).then(() => false)])
  await page.locator(`.nib-tree-dir[data-path="${CARRIER_RENAMED}"]`).click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
  await page.waitForTimeout(300)
  await page.locator(".nib-ask-field").fill(CARRIER)
  await page.keyboard.press("Enter")
  const followed = await tabNamed(`${CARRIER}/${CARRIED}.md`)
  release()
  if (held) await wasAnswered
  await settled()
  await page.unroute("**/api/index", holdIndex)
  check(
    held && followed && (await tabTitles()).includes(`${CARRIER}/${CARRIED}.md`),
    "and when a read from before the move is answered after it",
    `held: ${held}; followed: ${followed}; ${JSON.stringify(await tabTitles())}`,
  )

  // A note that is gone still loses its tab.
  rmSync(`${VAULT}/${CARRIER}/${CARRIED}.md`)
  check(
    await until(async () => !(await tabTitles()).some((title) => title.endsWith(`/${CARRIED}.md`))),
    "a note deleted somewhere else loses its tab",
    JSON.stringify(await tabTitles()),
  )
} finally {
  await closeTabs()
  for (const dir of [CARRIER, CARRIER_RENAMED, CARRIED_ASIDE])
    rmSync(`${VAULT}/${dir}`, { recursive: true, force: true })
  for (const note of [CARRIED, CARRIED_ASIDE]) rmSync(`${VAULT}/${note}.md`, { force: true })
}

// A note edited here and on disk at once has to ask, not overwrite.
const CLASH = "browser-check-clash"
const clashFile = `${VAULT}/${CLASH}.md`
try {
  await openSwitcher()
  await page.keyboard.type(CLASH)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(400)
  await page.keyboard.type("typed here")
  await settled()

  // Something else writes to it while there is text here that has not been
  // saved yet. Unsaved text is what makes this a clash rather than a reload:
  // a note nobody is part way through typing into is picked up from disk by
  // the watcher instead, which the checks further down cover.
  await page.keyboard.type(" and more")
  writeFileSync(clashFile, "written on disk, at a different length")

  check(await until(() => page.locator(".nib-choice").isVisible()), "a clash asks rather than overwriting")
  check(
    (await page.locator(".nib-choice-button").allTextContents()).join(",") ===
      "Load theirs,Keep mine",
    "both answers are offered as buttons",
  )
  check(
    readFileSync(clashFile, "utf8") === "written on disk, at a different length",
    "and has not written over the other change while asking",
  )

  await page.locator(".nib-choice-button", { hasText: "Load theirs" }).click()
  await arrived(() => page.evaluate(() => (window as any).__view.state.doc.toString() === "written on disk, at a different length"))
  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())) ===
      "written on disk, at a different length",
    "loading theirs replaces what was typed",
    await page.evaluate(() => (window as any).__view.state.doc.toString()),
  )

  // The other way: keep what was typed.
  await page.locator(".cm-content").click()
  await page.keyboard.press("End")
  await page.keyboard.type("!")
  await settled()
  await page.keyboard.type("?")
  writeFileSync(clashFile, "clobbered again, longer this time")
  check(await until(() => page.locator(".nib-choice").isVisible()), "asks again on the next clash")
  await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
  await settled()
  check(
    readFileSync(clashFile, "utf8").endsWith("!?"),
    "keeping yours writes over the other change",
    JSON.stringify(readFileSync(clashFile, "utf8")),
  )
} finally {
  if (existsSync(clashFile)) unlinkSync(clashFile)
}

// A time that moves with the text untouched is not a clash. A phone's FUSE
// `/sdcard` can settle a note's time after the save that set it, and the
// next save then asked about a change nobody made.
const SETTLED = "browser-check-settled"
const settledFile = `${VAULT}/${SETTLED}.md`
try {
  await openSwitcher()
  await page.keyboard.type(SETTLED)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(400)
  await page.keyboard.type("saved once")
  check(await diskHolds(settledFile, "saved once"), "a note saves before its time moves")

  // Typing first, so the watcher's reread leaves the note alone and the next
  // save carries the stamp from before the time moved, as on the phone.
  await page.keyboard.type(", then again")
  const settled = new Date(2024, 2, 7, 9, 30)
  utimesSync(settledFile, settled, settled)
  const saved = await diskHolds(settledFile, "saved once, then again")
  check(
    !(await page.locator(".nib-choice").isVisible()),
    "a note whose time moved on its own saves without asking about a clash",
  )
  check(
    saved,
    "and the typing after it is written",
    JSON.stringify(readFileSync(settledFile, "utf8")),
  )
} finally {
  if (await page.locator(".nib-choice").isVisible()) {
    await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
  }
  if (existsSync(settledFile)) unlinkSync(settledFile)
}

// A reload drops nothing typed within the save debounce. By the keys, the
// write comes first: it is held here, so a reload that did not wait for it
// arrives to a file without the last word.
const RELOADED = "browser-check-reloaded"
const reloadedFile = `${VAULT}/${RELOADED}.md`
const slowWrite = async (route: Route) => {
  if (route.request().method() === "PUT") await new Promise((done) => setTimeout(done, 700))
  await route.continue()
}
try {
  await openSwitcher()
  await page.keyboard.type(RELOADED)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(400)
  await page.keyboard.type("typed")
  await diskHolds(reloadedFile, "typed")
  const noteNow = () => page.evaluate(() => (window as any).__view.state.doc.toString())

  for (const key of ["Control+r", "F5"]) {
    const word = key === "F5" ? " again" : " then"
    const before = await noteNow()
    await page.route("**/api/file?*", slowWrite)
    try {
      await page.keyboard.type(word)
      const loaded = page.waitForEvent("load", { timeout: 5000 }).then(
        () => true,
        () => false,
      )
      await page.keyboard.press(key)
      const reloaded = await loaded
      const onDisk = existsSync(reloadedFile) ? readFileSync(reloadedFile, "utf8") : ""
      check(
        reloaded && onDisk === before + word,
        `${key} reloads only once the last typing is written`,
        JSON.stringify({ reloaded, onDisk }),
      )
    } finally {
      await page.unroute("**/api/file?*", slowWrite)
    }
    await page.waitForSelector(".cm-content")
    await page
      .waitForFunction((text) => (window as any).__view?.state.doc.toString() === text, before + word, {
        timeout: 5000,
      })
      .catch(() => {})
  }

  // The browser's own reload button gives no chance to wait, and the write
  // is handed over as the page goes.
  await page.locator(".cm-content").click()
  await page.keyboard.press("Control+End")
  await page.keyboard.type(" kept")
  await page.reload({ waitUntil: "networkidle" })
  check(
    await diskHolds(reloadedFile, "typed then again kept"),
    "a reload from the browser's button still writes the last typing",
    JSON.stringify(existsSync(reloadedFile) ? readFileSync(reloadedFile, "utf8") : ""),
  )
  await page.waitForSelector(".cm-content")
} finally {
  if (existsSync(reloadedFile)) unlinkSync(reloadedFile)
}

// Right click in the tree: duplicate, rename, delete.
const MENU = "browser-check-menu"
const menuFile = `${VAULT}/${MENU}.md`
const copyFile = `${VAULT}/${MENU} 2.md`
try {
  await openSwitcher()
  await page.keyboard.type(MENU)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(400)
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "original" } })
  })
  await settled()

  await page.locator(".nib-tree-file", { hasText: MENU }).first().click({ button: "right" })
  await page.waitForTimeout(250)
  check(
    (await page.locator(".nib-menu-item").allTextContents()).join(",") === "Duplicate,Rename,Move to…,Delete",
    "right click offers duplicate, rename, move and delete",
    JSON.stringify(await page.locator(".nib-menu-item").allTextContents()),
  )
  // Showing a note in a file manager is a desktop thing; a browser has none
  // and no business knowing where the vault is.
  check(
    (await page.locator(".nib-menu-item", { hasText: "file manager" }).count()) === 0,
    "no file manager entry in a browser",
  )

  await page.locator(".nib-menu-item", { hasText: "Duplicate" }).click()
  await settled()
  check(
    existsSync(copyFile) && readFileSync(copyFile, "utf8") === "original",
    "duplicate copies the note beside it",
  )
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `${MENU} 2.md`,
    "and opens the copy",
    decodeURIComponent(page.url().split("#")[1] ?? ""),
  )

  // Rename puts the cursor in the title, which is where a name is edited.
  await page.locator(".nib-tree-file", { hasText: MENU }).first().click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Rename" }).click()
  await page.waitForTimeout(500)
  check(
    await page.evaluate(() => document.activeElement?.id === "note-title"),
    "rename puts the cursor in the title",
  )
  await page.keyboard.press("Escape")

  // Delete asks first, and cancelling means cancelled.
  await page.locator(".nib-tree-file", { hasText: `${MENU} 2` }).first().click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
  await page.waitForTimeout(300)
  check(await page.locator(".nib-confirm").isVisible(), "delete asks before deleting")
  await page.locator(".nib-confirm-cancel").click()
  await page.waitForTimeout(500)
  check(existsSync(copyFile), "cancelling leaves the note alone")

  await page.locator(".nib-tree-file", { hasText: `${MENU} 2` }).first().click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
  await page.waitForTimeout(300)
  await page.locator(".nib-confirm-go").click()
  await settled()
  check(!existsSync(copyFile), "confirming deletes the note")
  check(
    !(await page.locator(".nib-tree-file").allTextContents()).includes(`${MENU} 2`),
    "and takes it out of the tree",
  )
} finally {
  for (const f of [menuFile, copyFile]) if (existsSync(f)) unlinkSync(f)
}

// Several notes selected in the tree, and deleted together from the menu.
const PICK = ["browser-check-pick 1", "browser-check-pick 2", "browser-check-pick 3"]
const pickFiles = PICK.map((name) => `${VAULT}/${name}.md`)
for (const f of pickFiles) writeFileSync(f, "picked\n")
const PICK_DIR = "browser-check-pick dir"
const pickDir = `${VAULT}/${PICK_DIR}`
mkdirSync(pickDir, { recursive: true })
writeFileSync(`${pickDir}/inside.md`, "picked\n")
try {
  await page.goto(`${APP_URL}#${encodeURIComponent(`${PICK[0]}.md`)}`, { waitUntil: "networkidle" })
  await page.waitForSelector(".cm-content")
  await settled()
  const pickRow = (i: number) => page.locator(`.nib-tree-pane .nib-tree-file:text-is("${PICK[i]}")`)
  const picked = async () => (await page.locator(".nib-tree-pane .nib-tree-file.is-selected").allTextContents()).sort()

  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  check(
    JSON.stringify(await picked()) === JSON.stringify([PICK[0], PICK[2]]),
    "alt-click selects a second note along with the one open",
    JSON.stringify(await picked()),
  )
  await pickRow(1).click({ modifiers: ["Shift"] })
  await page.waitForTimeout(300)
  check(
    JSON.stringify(await picked()) === JSON.stringify([PICK[1], PICK[2]]),
    "shift-click selects from the last note alt-clicked to this one",
    JSON.stringify(await picked()),
  )
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  check(
    JSON.stringify(await picked()) === JSON.stringify([PICK[1]]),
    "alt-click on a selected note takes it out",
    JSON.stringify(await picked()),
  )
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)

  await pickRow(1).click({ button: "right" })
  await page.waitForTimeout(250)
  check(
    (await page.locator(".nib-menu-item").allTextContents()).join(",") === "Move 2 notes to…,Delete 2 notes",
    "right click on a selected note offers to move or delete them all",
    JSON.stringify(await page.locator(".nib-menu-item").allTextContents()),
  )
  await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
  await page.waitForTimeout(300)
  check(
    ((await page.locator(".nib-confirm-text").textContent()) ?? "").startsWith("Delete 2 notes?"),
    "and asks once for all of them",
    JSON.stringify(await page.locator(".nib-confirm-text").textContent()),
  )
  await page.locator(".nib-confirm-cancel").click()
  await page.waitForTimeout(500)
  check(pickFiles.every((f) => existsSync(f)), "cancelling leaves them all alone")

  // A menu on a note outside the selection is about that note alone.
  await pickRow(0).click({ button: "right" })
  await page.waitForTimeout(250)
  check(
    (await page.locator(".nib-menu-item").allTextContents()).join(",") === "Duplicate,Rename,Move to…,Delete" &&
      (await picked()).length === 0,
    "right click outside the selection is about that note, and drops the selection",
    `${JSON.stringify(await page.locator(".nib-menu-item").allTextContents())} ${JSON.stringify(await picked())}`,
  )
  await page.keyboard.press("Escape")
  await page.waitForTimeout(250)

  // Typing in the filter drops it too: a note it hides would go unseen.
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  await page.locator(".nib-tree-tool[aria-pressed]").click()
  await page.locator(".nib-tree-filter").fill("pick")
  await page.waitForTimeout(300)
  check((await picked()).length === 0, "typing in the filter drops the selection", JSON.stringify(await picked()))
  await page.locator(".nib-tree-filter").press("Escape")
  await page.locator(".nib-tree-filter").press("Escape")
  await page.waitForTimeout(300)

  // A folder shut over a selected note hides it, and the menu leaves it be.
  const pickDirRow = page.locator(".nib-tree-pane .nib-tree-dir", { hasText: PICK_DIR })
  await pickDirRow.click()
  await page.waitForTimeout(300)
  await page.locator(`.nib-tree-pane .nib-tree-file:text-is("inside")`).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  await pickDirRow.click()
  await page.waitForTimeout(300)
  await pickRow(2).click({ button: "right" })
  await page.waitForTimeout(250)
  check(
    (await page.locator(".nib-menu-item").allTextContents()).join(",") === "Move 2 notes to…,Delete 2 notes",
    "a selected note in a folder shut since is left out of the menu",
    JSON.stringify(await page.locator(".nib-menu-item").allTextContents()),
  )
  await page.keyboard.press("Escape")
  await page.waitForTimeout(250)
  await pickRow(0).click()
  await page.waitForTimeout(300)

  // Dragging a selected note onto a folder moves every selected note there,
  // the open one among them.
  // A note at the root, which is not a folder of its own: what it is dropped
  // on is the pane behind it, which is the vault's root.
  const root = `.nib-tree-pane > .nib-tree > li > .nib-tree-file:text-is("TODO")`
  const inPickDir = PICK.map((name) => `${pickDir}/${name}.md`)
  const where = () =>
    PICK.map((name, i) => (existsSync(inPickDir[i]) ? `${PICK_DIR}/${name}` : existsSync(pickFiles[i]) ? name : "?"))
  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  // By hand rather than with `dragAndDrop`, to look at what follows the
  // pointer on the way: the desktop app on Linux draws nothing there itself.
  // It names how many notes go, the open one among them, and is never in the
  // way of the folder below.
  const label = page.locator(".nib-drag-label")
  const labelSeen = async () => {
    const box = (await label.count()) ? await label.boundingBox() : null
    return box && { text: await label.textContent(), x: Math.round(box.x), y: Math.round(box.y) }
  }
  const dragByHand = async (from: Locator, to: Locator) => {
    await to.scrollIntoViewIfNeeded()
    await from.scrollIntoViewIfNeeded()
    const a = (await from.boundingBox())!
    const b = (await to.boundingBox())!
    await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
    await page.mouse.down()
    await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 4 })
    const pointer = { x: Math.round(b.x + 30), y: Math.round(b.y + b.height / 2) }
    await page.mouse.move(pointer.x, pointer.y, { steps: 8 })
    // Chromium sends one `dragover` at a time and keeps the latest back until
    // the pointer moves again, as a real one goes on doing; so rest it there.
    for (let i = 0; i < 3; i++) {
      await page.waitForTimeout(100)
      await page.mouse.move(pointer.x, pointer.y)
    }
    await page.waitForTimeout(200)
    const seen = { pointer, label: await labelSeen(), lit: await to.evaluate((row) => !!row.closest(".is-drop-target")) }
    await page.mouse.up()
    await page.waitForTimeout(300)
    return { ...seen, after: await label.count() }
  }
  const handDrag = await dragByHand(pickRow(1), pickDirRow)
  check(
    handDrag.label?.text === "3 notes",
    "dragging the selection shows how many notes go",
    JSON.stringify(handDrag.label),
  )
  check(
    !!handDrag.label &&
      handDrag.label.x - handDrag.pointer.x >= 0 && handDrag.label.x - handDrag.pointer.x <= 20 &&
      handDrag.label.y - handDrag.pointer.y >= 0 && handDrag.label.y - handDrag.pointer.y <= 20,
    "beside the pointer",
    `${JSON.stringify(handDrag.label)} pointer ${JSON.stringify(handDrag.pointer)}`,
  )
  check(handDrag.lit, "and the folder under it is still lit as the drop")
  check(!!handDrag.label && handDrag.after === 0, "and it is gone once the notes are dropped", `${handDrag.after} left`)
  await settled()
  check(
    inPickDir.every((f) => existsSync(f)) && pickFiles.every((f) => !existsSync(f)),
    "dragging a selected note onto a folder moves every selected note",
    JSON.stringify(where()),
  )
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `${PICK_DIR}/${PICK[0]}.md`,
    "and the open note follows",
    page.url(),
  )

  // A note outside the selection is dragged alone. The folder may already
  // be open, to show the note open in it.
  if ((await pickDirRow.getAttribute("aria-expanded")) !== "true") {
    await pickDirRow.click()
    await page.waitForTimeout(300)
  }
  await pickRow(1).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  const aloneDrag = await dragByHand(pickRow(2), page.locator(root))
  check(
    aloneDrag.label?.text === PICK[2],
    "a note dragged alone shows its name",
    JSON.stringify(aloneDrag.label),
  )
  await settled()
  check(
    existsSync(pickFiles[2]) && existsSync(inPickDir[0]) && existsSync(inPickDir[1]),
    "dragging a note outside the selection moves that note alone",
    JSON.stringify(where()),
  )
  await page.dragAndDrop(`.nib-tree-pane .nib-tree-file:text-is("${PICK[1]}")`, root)
  await settled()
  check(
    pickFiles.every((f) => existsSync(f)),
    "and dropping the selection on the vault's root moves it back",
    JSON.stringify(where()),
  )

  // A selected note in a folder shut since stays where it is.
  await page.locator(`.nib-tree-pane .nib-tree-file:text-is("inside")`).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  await pickDirRow.click()
  await page.waitForTimeout(300)
  await page.dragAndDrop(`.nib-tree-pane .nib-tree-file:text-is("${PICK[2]}")`, root)
  await settled()
  check(
    existsSync(`${pickDir}/inside.md`) && !existsSync(`${VAULT}/inside.md`),
    "a selected note in a folder shut since is left out of a drag",
    existsSync(`${VAULT}/inside.md`) ? "moved to the root" : "",
  )

  // Another page may set nib's type to anything: such a drop moves nothing
  // and throws nothing.
  const errorsBefore = pageErrors.length
  await page.evaluate((selector) => {
    const data = new DataTransfer()
    data.setData("application/x-nib-notes", "not json")
    document.querySelector(selector)!.dispatchEvent(
      new DragEvent("drop", { dataTransfer: data, bubbles: true, cancelable: true }),
    )
  }, ".nib-tree-pane")
  await page.waitForTimeout(300)
  check(
    pageErrors.length === errorsBefore,
    "a drop carrying something other than paths is ignored",
    pageErrors.slice(errorsBefore).join("; "),
  )
  // Holding a drag near the tree's edge scrolls it, with the pointer at rest,
  // so a folder off screen can be reached. In a window too short for the tree,
  // with the note lifted at the tree's end and its folder up off screen.
  await pickRow(0).click()
  await page.waitForTimeout(300)
  if ((await pickDirRow.getAttribute("aria-expanded")) !== "true") {
    await pickDirRow.click()
    await page.waitForTimeout(300)
  }
  const viewportWas = page.viewportSize()!
  await page.setViewportSize({ width: viewportWas.width, height: 320 })
  await page.waitForTimeout(300)
  const pane = page.locator(".nib-tree-pane")
  const paneScroll = () => pane.evaluate((el) => el.scrollTop)
  const paneBox = (await pane.boundingBox())!
  const paneX = Math.round(paneBox.x + paneBox.width / 2)
  const nearTop = Math.round(paneBox.y + 26)
  const nearBottom = Math.round(paneBox.y + paneBox.height - 26)
  const middle = Math.round(paneBox.y + paneBox.height / 2)
  // One more move at the place, for the `dragover` Chromium keeps back.
  const restAt = async (y: number) => {
    await page.mouse.move(paneX, y, { steps: 4 })
    await page.waitForTimeout(60)
    await page.mouse.move(paneX, y)
    await page.waitForTimeout(60)
  }
  await pickRow(2).scrollIntoViewIfNeeded()
  const liftBox = (await pickRow(2).boundingBox())!
  await page.mouse.move(liftBox.x + 30, liftBox.y + liftBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(liftBox.x + 40, liftBox.y + liftBox.height / 2 + 4, { steps: 4 })
  await restAt(middle)
  await pane.evaluate((el) => { el.scrollTop = 0 })
  await page.waitForTimeout(400)
  check((await paneScroll()) === 0, "a drag in the middle of the tree does not scroll it", `${await paneScroll()}`)

  await restAt(nearBottom)
  const downFrom = await paneScroll()
  await page.waitForTimeout(300)
  const downTo = await paneScroll()
  check(downTo > downFrom, "a drag held near the bottom of the tree scrolls it", `${downFrom} to ${downTo}`)
  const reachedEnd = await page
    .waitForFunction(() => {
      const el = document.querySelector(".nib-tree-pane")!
      return el.scrollTop + el.clientHeight >= el.scrollHeight - 1
    }, undefined, { timeout: 5000 })
    .then(() => true, () => false)
  check(reachedEnd, "and it goes on to the end of the tree")

  await restAt(middle)
  const leftAt = await paneScroll()
  await page.waitForTimeout(300)
  check((await paneScroll()) === leftAt, "moving away from the edge stops it", `${leftAt} to ${await paneScroll()}`)
  const dirOffScreen = await pickDirRow.evaluate((row) => {
    const box = row.getBoundingClientRect()
    return box.bottom <= row.closest(".nib-tree-pane")!.getBoundingClientRect().top
  })
  check(dirOffScreen, "the folder is off screen above")

  await restAt(nearTop)
  const reachedTop = await page
    .waitForFunction(() => document.querySelector(".nib-tree-pane")!.scrollTop === 0, undefined, { timeout: 5000 })
    .then(() => true, () => false)
  const dirInView = await pickDirRow.evaluate((row) => {
    return row.getBoundingClientRect().top >= row.closest(".nib-tree-pane")!.getBoundingClientRect().top
  })
  check(reachedTop && dirInView, "a drag held near the top brings the folder into reach", `${await paneScroll()}`)
  // The rows went by under a pointer at rest, with no `dragover` since the
  // pane was lit: a drop now goes to the folder there, so that is what is lit.
  const litFolder = await page.evaluate(([x, y]) => {
    const lit = document.querySelector(".is-drop-target")
    return !!lit && lit.tagName === "LI" && lit.contains(document.elementFromPoint(x, y))
  }, [paneX, nearTop])
  check(litFolder, "and the folder that comes under the pointer is lit as the drop")
  const dirBox = (await pickDirRow.boundingBox())!
  const dirY = Math.round(dirBox.y + dirBox.height / 2)
  await restAt(dirY)
  await page.mouse.up()
  await settled()
  check(
    existsSync(inPickDir[2]) && !existsSync(pickFiles[2]),
    "and a drop there moves the note into it",
    JSON.stringify(where()),
  )
  await page.setViewportSize(viewportWas)
  await page.waitForTimeout(300)
  await page.dragAndDrop(`.nib-tree-pane .nib-tree-file:text-is("${PICK[2]}")`, root)
  await settled()
  check(existsSync(pickFiles[2]), "and it can be dragged back", JSON.stringify(where()))

  // With room to scroll for a while: how fast it goes, and what stops it.
  await page.setViewportSize({ width: viewportWas.width, height: 320 })
  await page.waitForTimeout(300)
  await pane.evaluate((el) => {
    const room = document.createElement("div")
    room.className = "browser-check-room"
    room.style.height = "4000px"
    el.append(room)
    el.scrollTop = 0
  })
  await pickRow(0).scrollIntoViewIfNeeded()
  const holdBox = (await pickRow(0).boundingBox())!
  await page.mouse.move(holdBox.x + 30, holdBox.y + holdBox.height / 2)
  await page.mouse.down()
  await page.mouse.move(holdBox.x + 40, holdBox.y + holdBox.height / 2 + 4, { steps: 4 })
  // Pixels a second, held this far inside the bottom edge. Not closer than 21:
  // Chromium's own autoscroll starts 20 from the edge and would hide the speed.
  const speedAt = async (y: number) => {
    await restAt(middle)
    await restAt(y)
    const from = await paneScroll()
    const since = Date.now()
    await page.waitForTimeout(500)
    return ((await paneScroll()) - from) * 1000 / (Date.now() - since)
  }
  const fromBottom = (inside: number) => Math.round(paneBox.y + paneBox.height - inside)
  const slowly = await speedAt(fromBottom(30))
  const quickly = await speedAt(fromBottom(21))
  check(slowly > 0 && quickly > slowly * 2, "it scrolls faster nearer the edge", `${slowly} then ${quickly}`)
  // About 19 a second, not one pixel a frame.
  const slowest = await speedAt(fromBottom(31))
  check(slowest > 0 && slowest < 40, "and slowly enough to stop on a row at the far side", `${slowest}`)
  const pastTop = Math.round(paneBox.y - 10)
  const upward = pastTop >= 0 ? await speedAt(pastTop) : -1
  check(upward < 0, "and on past the edge, up here", `${upward} from y ${pastTop}`)

  // WebKit sends this between rows, and then nothing while the pointer rests.
  await restAt(middle)
  await restAt(nearBottom)
  await page.evaluate(() => document.dispatchEvent(new DragEvent("dragleave", { bubbles: true })))
  await page.waitForTimeout(100)
  const afterLeave = await paneScroll()
  await page.waitForTimeout(300)
  check((await paneScroll()) > afterLeave, "a dragleave between rows does not stop it", `${afterLeave} to ${await paneScroll()}`)

  await page.mouse.up()
  await page.waitForTimeout(100)
  const droppedAt = await paneScroll()
  await page.waitForTimeout(300)
  check((await paneScroll()) === droppedAt, "a drop stops it", `${droppedAt} to ${await paneScroll()}`)
  await pane.evaluate((el) => {
    el.querySelector(".browser-check-room")?.remove()
    el.scrollTop = 0
  })
  await page.setViewportSize(viewportWas)
  await page.waitForTimeout(300)

  await pickRow(0).click()
  await page.waitForTimeout(300)

  // The menu moves the selection too, to a folder picked in the palette.
  const choices = () => page.locator(".nib-switcher-item").allTextContents()
  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  await pickRow(2).click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Move 3 notes to" }).click()
  await page.waitForTimeout(500)
  check(
    (await page.locator(".nib-switcher-input").getAttribute("placeholder")) === "Move 3 notes to…" &&
      (await choices()).includes(PICK_DIR) &&
      !(await choices()).includes("/"),
    "moving from the menu offers the folders, but not the one the notes are in",
    JSON.stringify(await choices()),
  )
  await page.keyboard.type("zzzq")
  await page.waitForTimeout(200)
  check((await choices()).length === 0, "and offers no new folder for a name nothing matches", JSON.stringify(await choices()))
  await page.keyboard.press("Escape")
  await page.waitForTimeout(300)
  check(pickFiles.every((f) => existsSync(f)), "escape in the palette moves nothing")

  await pickRow(2).click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Move 3 notes to" }).click()
  await page.waitForTimeout(500)
  await page.keyboard.type(PICK_DIR)
  await page.waitForTimeout(200)
  await page.keyboard.press("Enter")
  await settled()
  check(
    inPickDir.every((f) => existsSync(f)) && pickFiles.every((f) => !existsSync(f)),
    "picking a folder moves every selected note there",
    JSON.stringify(where()),
  )
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `${PICK_DIR}/${PICK[0]}.md`,
    "and the open note follows",
    page.url(),
  )

  // One note alone, back to the root, which comes first.
  if ((await pickDirRow.getAttribute("aria-expanded")) !== "true") {
    await pickDirRow.click()
    await page.waitForTimeout(300)
  }
  await pickRow(1).click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Move to…" }).click()
  await page.waitForTimeout(500)
  check(
    (await page.locator(".nib-switcher-input").getAttribute("placeholder")) === `Move "${PICK[1]}" to…` &&
      (await choices())[0] === "/" &&
      !(await choices()).includes(PICK_DIR),
    "moving one note offers the vault's root first",
    JSON.stringify(await choices()),
  )
  await page.keyboard.press("Enter")
  await settled()
  check(
    existsSync(pickFiles[1]) && existsSync(inPickDir[0]) && existsSync(inPickDir[2]),
    "and picking it moves that note alone",
    JSON.stringify(where()),
  )

  // A selection spread over two folders is offered both, and moving it into
  // one of them moves only the notes that are elsewhere.
  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  await pickRow(2).click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Move 3 notes to" }).click()
  await page.waitForTimeout(500)
  check(
    (await choices()).includes("/") && (await choices()).includes(PICK_DIR),
    "a selection spread over two folders is offered both",
    JSON.stringify(await choices()),
  )
  await page.keyboard.type(PICK_DIR)
  await page.waitForTimeout(200)
  await page.keyboard.press("Enter")
  await settled()
  check(
    inPickDir.every((f) => existsSync(f)) && pickFiles.every((f) => !existsSync(f)),
    "and picking one moves the notes from the other into it",
    JSON.stringify(where()),
  )
  await pickRow(0).click()
  await page.waitForTimeout(300)

  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  await pickRow(2).click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Move 3 notes to" }).click()
  await page.waitForTimeout(500)
  await page.keyboard.press("Enter")
  await settled()
  check(pickFiles.every((f) => existsSync(f)), "and they all move back to the root", JSON.stringify(where()))
  await pickRow(0).click()
  await page.waitForTimeout(300)

  // Alt-click on the open note, with nothing else selected, selects it.
  await pickRow(0).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  check(
    JSON.stringify(await picked()) === JSON.stringify([PICK[0]]),
    "alt-click on the open note selects it",
    JSON.stringify(await picked()),
  )
  await pickRow(0).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)

  // All three, the open one among them.
  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await page.waitForTimeout(300)
  await pickRow(2).click({ button: "right" })
  await page.waitForTimeout(250)
  await page.locator(".nib-menu-item", { hasText: "Delete 3 notes" }).click()
  await page.waitForTimeout(300)
  await page.locator(".nib-confirm-go").click()
  await settled()
  check(pickFiles.every((f) => !existsSync(f)), "confirming deletes every selected note")
  const treeNow = await page.locator(".nib-tree-pane .nib-tree-file").allTextContents()
  check(
    PICK.every((name) => !treeNow.includes(name)),
    "and takes them out of the tree",
    JSON.stringify(treeNow),
  )
  check(
    !PICK.some((name) => decodeURIComponent(page.url().split("#")[1] ?? "") === `${name}.md`),
    "and moves off the note that was open",
    page.url(),
  )
  check(existsSync(`${pickDir}/inside.md`), "and leaves the one out of sight")
} finally {
  for (const f of [...pickFiles, `${VAULT}/inside.md`]) if (existsSync(f)) unlinkSync(f)
  rmSync(pickDir, { recursive: true, force: true })
}

// The backlinks section is there even with nothing in it, or nobody finds it.
check(
  (await page.locator(".nib-backlinks").isVisible()) &&
    ((await page.locator(".nib-backlinks .nib-tree-heading").textContent()) ?? "").startsWith("Linked from"),
  "the backlinks section is always present",
  (await page.locator(".nib-backlinks .nib-tree-heading").textContent()) ?? "",
)

// Search across the vault, and a hit that opens the note at its line.
await page.locator(".cm-content").click()
await page.keyboard.press("Control+Shift+f")
await page.waitForTimeout(300)
check(await page.locator(".nib-search").isVisible(), "mod-shift-f opens search")
await page.keyboard.type("ripgrep")
// Results come after a debounce, so a pause while typing can show a part of the word first.
await arrived(async () => (await textOf(".nib-search-line mark"))?.toLowerCase() === "ripgrep")
const hits = await page.locator(".nib-search-hit").count()
check(hits > 0, "search finds matches", `${hits} hits`)
check(
  (await page.locator(".nib-search-line mark").first().textContent())?.toLowerCase() === "ripgrep",
  "the match is highlighted in the line",
)
// The same for search: a pointer resting on a hit leaves the keyboard alone,
// and moving it onto a hit takes the highlight back.
const searchHits = page.locator(".nib-search-hit")
if (hits > 1) {
  await searchHits.nth(0).hover()
  await page.waitForTimeout(150)
  await page.keyboard.press("ArrowDown")
  await page.waitForTimeout(400)
  check(
    (await page.locator(".nib-search-hit.is-active").textContent()) === (await searchHits.nth(1).textContent()),
    "a resting pointer leaves the search highlight to the keyboard",
  )
  const box = (await searchHits.nth(0).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 2, { steps: 2 })
  await page.waitForTimeout(150)
  check(
    (await page.locator(".nib-search-hit.is-active").textContent()) === (await searchHits.nth(0).textContent()),
    "moving the pointer onto a search hit highlights it",
  )
}
const where = await page.locator(".nib-search-hit.is-active .nib-search-where").textContent()
const caretLine = () =>
  page.evaluate(() => {
    const view = (window as any).__view
    const line = view.state.doc.lineAt(view.state.selection.main.head)
    return { number: line.number, text: line.text as string }
  })
await page.keyboard.press("Enter")
await arrived(async () => {
  const line = await caretLine()
  return !!where?.endsWith(`:${line.number}`) && line.text.toLowerCase().includes("ripgrep")
})
const landed = await caretLine()
check(
  where?.endsWith(`:${landed.number}`) && landed.text.toLowerCase().includes("ripgrep"),
  "opening a hit lands on its line",
  `${where} -> line ${landed.number} ${JSON.stringify(landed.text)}`,
)

// Backlinks: a note that links here is listed under the tree.
const LINKER = "browser-check-linker"
const linkerFile = `${VAULT}/${LINKER}.md`
try {
  await openSwitcher()
  await page.keyboard.type(LINKER)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(400)
  await page.keyboard.type("points at [[TODO]] from here")
  await settled()
  check(existsSync(linkerFile), "the linking note was written")

  await openSwitcher()
  await page.keyboard.type("TODO")
  await page.keyboard.press("Enter")
  await settled()

  // Its links are read once the watcher reports the save, which can come
  // after the page has gone quiet.
  const backlinked = await until(async () =>
    (await page.locator(".nib-backlinks .nib-tree-file").allTextContents()).includes(LINKER),
  )
  const heading = await page.locator(".nib-backlinks .nib-tree-heading").textContent()
  const listed = await page.locator(".nib-backlinks .nib-tree-file").allTextContents()
  check(backlinked, "a note linking here is listed as a backlink", `${heading}: ${JSON.stringify(listed)}`)

  const backlinkCursor = await page
    .locator(".nib-backlinks .nib-tree-file", { hasText: LINKER })
    .evaluate((el) => getComputedStyle(el).cursor)
  check(backlinkCursor === "pointer", "a backlink keeps the pointing hand", backlinkCursor)

  await page.locator(".nib-backlinks .nib-tree-file", { hasText: LINKER }).click()
  await arrived(() => hashNow() === `${LINKER}.md`)
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `${LINKER}.md`,
    "clicking a backlink opens it",
  )

  // A backlink is a place to go: Ctrl-click opens a tab, as on a link, and
  // keeps the one it was clicked from.
  await openSwitcher()
  await page.keyboard.type("TODO")
  await page.keyboard.press("Enter")
  await settled()
  await page.locator(".nib-backlinks .nib-tree-file", { hasText: LINKER }).click({ modifiers: ["Control"] })
  await arrived(async () => (await activeTitle()) === `${LINKER}.md` && hashNow() === `${LINKER}.md`)
  check(
    JSON.stringify(await page.locator(".nib-tab-label").allTextContents()) === JSON.stringify(["TODO", LINKER]) &&
      decodeURIComponent(page.url().split("#")[1] ?? "") === `${LINKER}.md`,
    "ctrl-clicking a backlink opens it in a new tab",
    JSON.stringify(await page.locator(".nib-tab-label").allTextContents()),
  )
} finally {
  if (existsSync(linkerFile)) unlinkSync(linkerFile)
}

// Started without a note named, the app opens the one last worked in rather
// than a fixed name -- a vault is not obliged to hold a note called TODO.
const LAST = "browser-check-last"
const lastFile = `${VAULT}/${LAST}.md`
writeFileSync(lastFile, "# last\n\nopened, and then deleted under the app\n")
try {
  await page.goto(`${APP_URL}#${encodeURIComponent("Other ideas.md")}`, { waitUntil: "networkidle" })
  await page.waitForSelector(".cm-content")
  await arrived(async () => (await page.locator("#note-title").inputValue()) === "Other ideas")
  await page.goto(`${APP_URL}#${LAST}.md`, { waitUntil: "networkidle" })
  await page.waitForSelector(".cm-content")
  await arrived(async () => (await page.locator("#note-title").inputValue()) === LAST)

  await page.goto(APP_URL, { waitUntil: "networkidle" })
  await page.waitForSelector(".cm-content")
  await arrived(() => hashNow() === `${LAST}.md`)
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `${LAST}.md`,
    "starting with no note named opens the last one worked in",
    page.url(),
  )

  // The history is not pruned when a note goes, so the note it names may be
  // one the vault no longer has -- which must be stepped over rather than
  // opened as a new note under a name nothing there answers to.
  unlinkSync(lastFile)
  await page.goto(APP_URL, { waitUntil: "networkidle" })
  await page.waitForSelector(".cm-content")
  await arrived(() => hashNow() === "Other ideas.md")
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === "Other ideas.md",
    "and steps over one the vault no longer has",
    page.url(),
  )
} finally {
  if (existsSync(lastFile)) unlinkSync(lastFile)
}

// Position survives a reload, which is what coming back from a followed
// link actually is. Named, because which note opens on its own now depends
// on what was opened before it.
await page.goto(`${APP_URL}#TODO.md`, { waitUntil: "networkidle" })
await page.waitForSelector(".cm-content")
await settled()
const marker = await page.evaluate(() => {
  const view = (window as any).__view
  const pos = view.state.doc.toString().indexOf("## Rendering check")
  view.dispatch({ selection: { anchor: pos }, scrollIntoView: true })
  return pos
})
// The scroll is applied in the editor's next measure, and the caret may still
// move while the editor measures what it scrolled past, so wait until it is on
// screen in the same place twice running.
let caretSeen = -1
const scrolled = await until(async () => {
  const top = await page.evaluate(() => {
    const view = (window as any).__view
    const top = view.coordsAtPos(view.state.selection.main.head)?.top
    const on = (window.scrollY || view.scrollDOM.scrollTop) > 0 && top != null && top >= 0 && top < innerHeight
    return on ? top : -1
  })
  const still = top >= 0 && Math.abs(top - caretSeen) < 1
  caretSeen = top
  return still
})
if (!scrolled) console.log("the wait for the scroll before the reload gave up after 5000 ms")
// What has to survive is where the caret sits on screen. Total document
// height is not stable across a reload -- the editor measures lazily, so
// regions it has not visited are estimated -- which makes a raw scroll
// offset the wrong thing to compare.
const caretBefore = await page.evaluate(
  () => (window as any).__view.coordsAtPos((window as any).__view.state.selection.main.head)?.top ?? -1,
)
const scrolledTo = await page.evaluate(() => window.scrollY || (window as any).__view.scrollDOM.scrollTop)

await page.reload({ waitUntil: "networkidle" })
await page.waitForSelector(".cm-content")
await page.waitForTimeout(900)
const after = await page.evaluate(() => {
  const view = (window as any).__view
  return {
    head: view.state.selection.main.head,
    top: window.scrollY || view.scrollDOM.scrollTop,
    caretTop: view.coordsAtPos(view.state.selection.main.head)?.top ?? -1,
  }
})
check(after.head === marker, "cursor position survives a reload", `${after.head} vs ${marker}`)
check(
  Math.abs(after.caretTop - caretBefore) <= 30,
  "the caret comes back to the same place on screen",
  `${Math.round(after.caretTop)} vs ${Math.round(caretBefore)}`,
)
check(after.top > 0, "the note reopens scrolled, not at the top", `${Math.round(after.top)}`)
check(scrolledTo > 0, "the probe actually scrolled", `top ${Math.round(scrolledTo)}`)

// The window is named after the note showing, which is how a taskbar or a
// row of browser tabs tells one note from another.
const shownNote = await page.locator("#note-title").inputValue()
check(
  (await page.title()) === `nib - ${shownNote}`,
  "the window is named after the note",
  await page.title(),
)

// A middle press in the margin scrolls the note, as Firefox does; in the
// text a middle click still pastes. On a note of its own, long enough to
// scroll.
const SCROLLED = "browser-check-autoscroll"
const scrolledFile = `${VAULT}/${SCROLLED}.md`
writeFileSync(scrolledFile, Array.from({ length: 300 }, (_, i) => `line ${i + 1} of a long note\n`).join(""))
await indexed(`${SCROLLED}.md`)
try {
  await openSwitcher()
  await page.keyboard.type(SCROLLED)
  await page.keyboard.press("Enter")
  await arrived(async () => (await page.title()) === `nib - ${SCROLLED}`)
  check((await page.title()) === `nib - ${SCROLLED}`, "a long note opens to autoscroll in", await page.title())

  const scrollY = () => page.evaluate(() => document.scrollingElement!.scrollTop)
  const marked = () => page.locator(".nib-autoscroll").count()
  const top = async () => {
    await page.evaluate(() => (document.scrollingElement!.scrollTop = 0))
    await page.waitForTimeout(100)
  }
  // Somewhere on the bare page beside the column, halfway down the window.
  const margin = await page.evaluate(() => {
    const y = Math.round(window.innerHeight / 2)
    for (let x = 4; x < window.innerWidth; x += 4) {
      const hit = document.elementFromPoint(x, y)
      if (hit && (hit.id === "app" || hit === document.body || hit === document.documentElement)) return { x, y }
    }
    return null
  })
  check(margin !== null, "the page has a margin beside the note to press in")
  const pastesBeforeScroll = await pastes()

  if (margin) {
    // Held and dragged: it scrolls while held, and the release ends it.
    await top()
    await page.mouse.move(margin.x, margin.y)
    await page.mouse.down({ button: "middle" })
    check((await marked()) === 1, "a middle press in the margin leaves a marker")
    await page.mouse.move(margin.x, margin.y + 150, { steps: 5 })
    await page.waitForTimeout(400)
    const dragged = await scrollY()
    check(dragged > 100, "and moving below it scrolls the note down", `${dragged}px`)
    await page.mouse.up({ button: "middle" })
    await page.waitForTimeout(100)
    const released = await scrollY()
    await page.waitForTimeout(300)
    check((await marked()) === 0, "letting go after moving ends it")
    check((await scrollY()) === released, "and the note stops", `${released} then ${await scrollY()}`)

    // Clicked in place: it stays on until Escape.
    await top()
    await page.mouse.move(margin.x, margin.y)
    await page.mouse.click(margin.x, margin.y, { button: "middle" })
    await page.waitForTimeout(100)
    check((await marked()) === 1, "a middle click in the margin keeps it on")
    await page.mouse.move(margin.x, margin.y + 150, { steps: 5 })
    await page.waitForTimeout(400)
    const down = await scrollY()
    check(down > 100, "and scrolls with the pointer below the marker", `${down}px`)
    await page.mouse.move(margin.x, margin.y - 150, { steps: 5 })
    await page.waitForTimeout(300)
    check((await scrollY()) < down, "and back up with it above", `${down} then ${await scrollY()}`)
    await page.keyboard.press("Escape")
    await page.waitForTimeout(100)
    const escaped = await scrollY()
    await page.waitForTimeout(300)
    check((await marked()) === 0, "Escape ends it")
    check((await scrollY()) === escaped, "and the note stops", `${escaped} then ${await scrollY()}`)

    // Just past the still zone it still moves, slowly: a fraction of a
    // pixel a frame has to add up rather than be lost.
    await top()
    await page.mouse.move(margin.x, margin.y)
    await page.mouse.click(margin.x, margin.y, { button: "middle" })
    await page.mouse.move(margin.x, margin.y + 14, { steps: 2 })
    await page.waitForTimeout(1000)
    const slow = await scrollY()
    await page.keyboard.press("Escape")
    await page.waitForTimeout(100)
    check(slow >= 8 && slow < 50, "a pointer just past the still zone scrolls slowly", `${slow}px in a second`)

    // The press that ends it does nothing else: the caret stays put.
    await top()
    const caret = await page.evaluate(() => (window as any).__view.state.selection.main.head)
    await page.mouse.click(margin.x, margin.y, { button: "middle" })
    await page.waitForTimeout(100)
    const line = await page.evaluate(() => {
      const box = document.querySelectorAll<HTMLElement>(".cm-line")[3]?.getBoundingClientRect()
      return box ? { x: box.left + 30, y: box.top + box.height / 2 } : null
    })
    if (line) await page.mouse.click(line.x, line.y)
    await page.waitForTimeout(200)
    check((await marked()) === 0, "a click ends it")
    const caretAfter = await page.evaluate(() => (window as any).__view.state.selection.main.head)
    check(line !== null && caretAfter === caret, "and does not move the caret", `${caret} then ${caretAfter}`)
  }

  check(
    (await pastes()) === pastesBeforeScroll,
    "autoscrolling pastes nothing",
    `${(await pastes()) - pastesBeforeScroll} pastes`,
  )

  // In the text a middle press pastes rather than scrolling.
  await top()
  const inText = await page.evaluate(() => {
    const box = document.querySelectorAll<HTMLElement>(".cm-line")[3]?.getBoundingClientRect()
    return box ? { x: box.left + 30, y: box.top + box.height / 2 } : null
  })
  const pastesBeforeText = await pastes()
  if (inText) await page.mouse.click(inText.x, inText.y, { button: "middle" })
  await page.waitForTimeout(200)
  check(inText !== null && (await marked()) === 0, "a middle click in the text starts no autoscroll")
  check((await pastes()) === pastesBeforeText + 1, "and pastes", `${(await pastes()) - pastesBeforeText} pastes`)
} finally {
  // Away from it first: a note deleted while it shows stays in the editor,
  // and a save of it then asks about the clash.
  await openSwitcher()
  await page.keyboard.type("TODO")
  await page.keyboard.press("Enter")
  await arrived(() => hashNow() === "TODO.md")
  if (existsSync(scrolledFile)) unlinkSync(scrolledFile)
  await indexed(`${SCROLLED}.md`, true)
}

// Clicking where there is no editor to hit. The column is narrower than the
// window, so most of what looks like the note is padding around it.
const MARGIN = "browser-check-margin"
const marginFile = `${VAULT}/${MARGIN}.md`
try {
  await openSwitcher()
  await page.keyboard.type(MARGIN)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(500)
  await page.keyboard.type("first line\nsecond line\nthird line")
  await settled()

  check((await page.title()) === `nib - ${MARGIN}`, "and follows the note that opens", await page.title())

  const box = await page.evaluate(() => {
    const r = (window as any).__view.contentDOM.getBoundingClientRect()
    return { left: r.left, bottom: r.bottom }
  })

  // At the top and unfocused first, so landing at the end cannot be where
  // the caret already was.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: 0 } })
    view.contentDOM.blur()
  })
  await page.mouse.click(box.left + 60, box.bottom + 120)
  await page.waitForTimeout(200)
  const below = await page.evaluate(() => {
    const view = (window as any).__view
    return {
      head: view.state.selection.main.head,
      end: view.state.doc.length,
      focused: view.hasFocus,
    }
  })
  check(below.head === below.end, "clicking below the note goes to its end", `${below.head} of ${below.end}`)
  check(below.focused, "and leaves the editor focused")

  // Beside a line: the padding either side of the column is still that line.
  const secondLineY = await page.evaluate(
    () => (window as any).__view.coordsAtPos((window as any).__view.state.doc.line(2).from).top + 6,
  )
  await page.mouse.click(box.left - 12, secondLineY)
  await page.waitForTimeout(200)
  const beside = await page.evaluate(() => {
    const view = (window as any).__view
    return { head: view.state.selection.main.head, want: view.state.doc.line(2).from }
  })
  check(beside.head === beside.want, "clicking beside a line goes to that line", `${beside.head} vs ${beside.want}`)

  // The title is not margin: it has its own idea of what a click means.
  await page.locator("#note-title").click()
  await page.waitForTimeout(200)
  check(
    await page.evaluate(() => document.activeElement?.id === "note-title"),
    "clicking the title still puts the cursor there",
  )
} finally {
  if (existsSync(marginFile)) unlinkSync(marginFile)
}

// Mod-N asks for a name and writes the note, in the folder the note showing
// is in.
const MADE = "browser-check-made"
const madeFile = `${VAULT}/${MADE}.md`
try {
  await page.keyboard.press("Control+n")
  await page.waitForTimeout(300)
  check(await page.locator(".nib-ask-field").isVisible(), "Mod-N asks for a name")

  await page.keyboard.type(MADE)
  await page.keyboard.press("Enter")
  await settled()
  check(existsSync(madeFile), "and writes the note")
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `${MADE}.md`,
    "and opens it",
    page.url().split("#")[1] ?? "",
  )
  check((await page.title()) === `nib - ${MADE}`, "under its own name", await page.title())

  // Dismissing leaves nothing behind.
  await page.keyboard.press("Control+n")
  await page.waitForTimeout(300)
  await page.keyboard.press("Escape")
  await page.waitForTimeout(300)
  check(
    !(await page.locator(".nib-ask-field").isVisible()),
    "Escape drops the question without writing anything",
  )
} finally {
  if (existsSync(madeFile)) unlinkSync(madeFile)
}

// And from inside a folder it offers that folder, not the root.
const MADE_DIR = "browser-check-made-dir"
const madeDir = `${VAULT}/${MADE_DIR}`
const MADE_ROOT = "browser-check-made-root"
const madeRoot = `${VAULT}/${MADE_ROOT}.md`
try {
  await openSwitcher()
  await page.keyboard.type(`${MADE_DIR}/first`)
  await page.keyboard.press("Enter")
  await settled()

  await page.keyboard.press("Control+n")
  await page.waitForTimeout(300)
  const asked = await page.locator(".nib-confirm-text").textContent()
  check(asked === `New note in ${MADE_DIR}`, "Mod-N offers the folder being worked in", String(asked))

  await page.keyboard.type("second")
  await page.keyboard.press("Enter")
  await settled()
  check(existsSync(`${madeDir}/second.md`), "and writes the note beside the first")

  // Holding the modifier over the answer keeps the note it was asked from.
  // A single note shows no strip at all, so the check is what the strip says
  // rather than how much longer it got.
  await page.keyboard.press("Control+n")
  await page.waitForTimeout(300)
  await page.keyboard.type("third")
  await page.keyboard.press("Control+Enter")
  await settled()
  const afterNew = await page.locator(".nib-tab-label").allTextContents()
  check(
    existsSync(`${madeDir}/third.md`) &&
      afterNew.includes("second") &&
      (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === "third",
    "Mod-Enter writes the new note into a tab of its own, beside the one it was asked from",
    JSON.stringify(afterNew),
  )

  // The folder is a button: from the keyboard, Shift-Tab and Enter open the
  // palette, and Escape there asks again in the same folder, the name kept.
  await page.keyboard.press("Control+n")
  await page.waitForTimeout(300)
  await page.keyboard.type(MADE_ROOT)
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Enter")
  await page.waitForTimeout(300)
  const offered = await page.locator(".nib-switcher-item").allTextContents()
  check(
    offered[0] === MADE_DIR && offered.includes("/") && !(await page.locator(".nib-ask").count()),
    "Shift-Tab and Enter on the folder open the folders, the current one first",
    JSON.stringify(offered.slice(0, 3)),
  )
  await page.keyboard.press("Escape")
  await page.waitForTimeout(300)
  check(
    (await page.locator(".nib-ask .nib-confirm-text").textContent()) === `New note in ${MADE_DIR}` &&
      (await page.locator(".nib-ask-field").inputValue()) === MADE_ROOT &&
      (await page.evaluate(() => document.activeElement?.className)) === "nib-ask-field",
    "Escape in the folders asks again where it was, with the name kept",
  )

  // Picking the root puts the note there, not beside the one showing.
  await page.locator(".nib-ask-where").click()
  await page.waitForTimeout(300)
  await page.locator(".nib-switcher-item", { hasText: /^\/$/ }).click()
  await page.waitForTimeout(300)
  await page.keyboard.type("!")
  check(
    (await page.locator(".nib-ask-field").inputValue()) === `${MADE_ROOT}!`,
    "and the cursor is back at the end of the name",
    await page.locator(".nib-ask-field").inputValue(),
  )
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Enter")
  await settled()
  check(
    existsSync(madeRoot) && !existsSync(`${madeDir}/${MADE_ROOT}.md`),
    "a new note goes in the folder picked for it",
  )
} finally {
  if (existsSync(madeDir)) rmSync(madeDir, { recursive: true })
  if (existsSync(madeRoot)) unlinkSync(madeRoot)
}

// Mod-D writes today's note and opens it: `Daily/YYYY-MM-DD.md`, named off
// the local clock rather than off UTC, which names the wrong day either side
// of midnight.
const pad = (part: number) => String(part).padStart(2, "0")
const now = new Date()
const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
const dailyDir = `${VAULT}/Daily`
const dailyFile = `${dailyDir}/${TODAY}.md`
// The checks below write today's note more than once. The vault has no
// `Daily` folder, so take away the one each makes, and the next starts
// without it.
const clearDaily = () => rmSync(dailyDir, { recursive: true, force: true })
try {
  await page.keyboard.press("Control+d")
  await settled()
  check(existsSync(dailyFile), `Mod-D writes Daily/${TODAY}.md`)
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `Daily/${TODAY}.md`,
    "and opens it",
    page.url().split("#")[1] ?? "",
  )
  check(
    (await page.locator("#note-title").inputValue()) === TODAY,
    "under the day as its name",
    await page.locator("#note-title").inputValue(),
  )
  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())) === "",
    "starting empty: a template would be a setting, and the vault holds none",
  )
  check(
    (await page.locator(".nib-crumb").allTextContents()).join("/") === `notes/Daily/${TODAY}`,
    "in a folder of its own",
    (await page.locator(".nib-crumb").allTextContents()).join("/"),
  )

  // The second press of the day is a way back to the note, not a way to
  // empty it.
  await page.keyboard.type("what happened today")
  await settled()
  await openSwitcher()
  await page.keyboard.type("TODO")
  await page.keyboard.press("Enter")
  await settled()
  await page.keyboard.press("Control+d")
  await settled()
  check(
    readFileSync(dailyFile, "utf8") === "what happened today" &&
      (await page.evaluate(() => (window as any).__view.state.doc.toString())) ===
        "what happened today",
    "pressing it again opens the same note rather than writing over it",
    JSON.stringify(readFileSync(dailyFile, "utf8")),
  )

  // The desktop has the one button on the path bar for it, and none of the
  // phone's others, which are keys here.
  const pathButtons = () =>
    page.locator("#note-path .nib-path-button").evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")))
  check(
    JSON.stringify(await pathButtons()) === JSON.stringify(["Today's note"]),
    "on a desktop the path bar has a button for today's note, and only that",
    JSON.stringify(await pathButtons()),
  )
  await openSwitcher()
  await page.keyboard.type("TODO")
  await page.keyboard.press("Enter")
  await settled()
  const tabsBefore = await page.locator(".nib-tab").count()
  await page.locator(`#note-path .nib-path-button[aria-label="Today's note"]`).click()
  await settled()
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `Daily/${TODAY}.md` &&
      (await page.evaluate(() => (window as any).__view.state.doc.toString())) === "what happened today",
    "clicking it opens today's note as it was",
    page.url().split("#")[1] ?? "",
  )
  check(
    (await page.locator(".nib-tab").count()) === tabsBefore,
    "in the tab that was showing, as Mod-D does",
    `${tabsBefore} -> ${await page.locator(".nib-tab").count()}`,
  )
  check(
    await page.evaluate(() => document.activeElement?.closest(".cm-editor") !== null),
    "with the cursor in the note, ready to type",
    await page.evaluate(() => document.activeElement?.className ?? ""),
  )

  // Shifted, it goes in a new tab and the note that was showing keeps its
  // own. A strip of one tab is not drawn, so count what it holds as one.
  await openSwitcher()
  await page.keyboard.type("TODO")
  await page.keyboard.press("Enter")
  await settled()
  const tabLabels = () => page.locator(".nib-tab-label").allTextContents()
  const heldBefore = Math.max((await tabLabels()).length, 1)
  await page.keyboard.press("Control+Shift+D")
  await settled()
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === `Daily/${TODAY}.md` &&
      (await page.evaluate(() => (window as any).__view.state.doc.toString())) === "what happened today",
    "Mod-Shift-D opens today's note as it was",
    page.url().split("#")[1] ?? "",
  )
  check(
    (await tabLabels()).length === heldBefore + 1 &&
      (await tabLabels()).includes("TODO") &&
      (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === TODAY,
    "in a new tab, with the note that was showing still in its own",
    JSON.stringify(await tabLabels()),
  )
  check(
    await page.evaluate(() => document.activeElement?.closest(".cm-editor") !== null),
    "and the cursor in it",
    await page.evaluate(() => document.activeElement?.className ?? ""),
  )
  // Already open, it is shown where it is rather than opened twice.
  // Counted first: a click on a tab that is not there waits half a minute
  // and takes the rest of the suite with it.
  const todoTab = page.locator(".nib-tab-label", { hasText: "TODO" })
  if ((await todoTab.count()) > 0) await todoTab.click()
  else {
    await openSwitcher()
    await page.keyboard.type("TODO")
    await page.keyboard.press("Enter")
  }
  await settled()
  await page.keyboard.press("Control+Shift+D")
  await settled()
  check(
    (await tabLabels()).length === heldBefore + 1 &&
      (await page.locator(".nib-tab.is-active .nib-tab-label").textContent()) === TODAY,
    "pressed again, it goes back to that tab rather than opening another",
    JSON.stringify(await tabLabels()),
  )
  // Only the tab it opened is closed, so a failure here stays one failure.
  if ((await tabLabels()).length === heldBefore + 1) {
    await page.locator(".nib-tab.is-active .nib-tab-close").click()
    await settled()
  }
} finally {
  clearDaily()
}

// The vault changing underneath the app: another program's save, a file
// dropped in, a folder made outside. All of it arrives through the watcher,
// so nothing below reloads the page or touches the app to provoke it.
const WATCHED = "browser-check-watched"
const watchedFile = `${VAULT}/${WATCHED}.md`
const watchedDir = `${VAULT}/${WATCHED}-dir`
try {
  await openSwitcher()
  await page.keyboard.type(WATCHED)
  await page.keyboard.press("Enter")
  await settled()
  await page.keyboard.type("first line\nsecond line")
  await settled()

  // Edited somewhere else while this note is showing and saved.
  writeFileSync(watchedFile, "changed by something else\nand a second line\n")
  await until(async () =>
    (await page.evaluate(() => (window as any).__view.state.doc.toString())).startsWith("changed by"),
  )
  await settled()
  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())) ===
      "changed by something else\nand a second line\n",
    "an outside edit lands in the note showing",
    await page.evaluate(() => (window as any).__view.state.doc.toString()),
  )
  check(
    readFileSync(watchedFile, "utf8") === "changed by something else\nand a second line\n",
    "and is not written back over",
    JSON.stringify(readFileSync(watchedFile, "utf8")),
  )
  check(
    !(await page.evaluate(() => (window as any).__view.state.doc.toString())).includes("first line"),
    "with nothing of the old text left behind",
  )

  // Undo must not put back text no file has: the save after it would write
  // that over the change that just arrived.
  await page.locator(".cm-content").click()
  await page.keyboard.press("Control+z")
  await page.waitForTimeout(400)
  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())) ===
      "changed by something else\nand a second line\n",
    "and undo does not reach back past it",
    await page.evaluate(() => (window as any).__view.state.doc.toString()),
  )

  // A note's text changing is answered by reading that note again, not the
  // vault: nib's own saves come back through the watcher like any other
  // change, and on a phone a walk of the vault is seconds.
  const sweeps: { walks: string[]; links: string[][] } = { walks: [], links: [] }
  const countSweeps = (request: Request) => {
    const path = new URL(request.url()).pathname
    if (["/api/index", "/api/notes", "/api/folders"].includes(path)) sweeps.walks.push(path)
    if (path === "/api/links") sweeps.links.push(request.postDataJSON()?.notes ?? [])
  }
  const onlyThisNote = () =>
    sweeps.links.length > 0 && sweeps.links.every((notes) => notes.length === 1 && notes[0] === `${WATCHED}.md`)
  // A sweep ends by asking for links, so waiting for that request rather
  // than a fixed time keeps a slow runner from failing the checks.
  const linksAsked = () =>
    page
      .waitForResponse((response) => new URL(response.url()).pathname === "/api/links", { timeout: 10000 })
      .catch(() => null)
  page.on("request", countSweeps)
  let swept = linksAsked()
  await page.keyboard.press("Control+End")
  await page.keyboard.type("and [[TODO]]")
  await swept
  page.off("request", countSweeps)
  check(readFileSync(watchedFile, "utf8").endsWith("and [[TODO]]"), "a save of nib's own is written")
  check(sweeps.walks.length === 0, "and does not have the vault read again", JSON.stringify(sweeps.walks))
  check(onlyThisNote(), "only the saved note's links are", JSON.stringify(sweeps.links))

  // Another program's save of a note the index already has is the same.
  sweeps.walks = []
  sweeps.links = []
  page.on("request", countSweeps)
  swept = linksAsked()
  writeFileSync(watchedFile, "changed by something else\nonce more\n")
  await swept
  page.off("request", countSweeps)
  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())) === "changed by something else\nonce more\n",
    "an outside edit of a note already listed lands in it",
    await page.evaluate(() => (window as any).__view.state.doc.toString()),
  )
  check(sweeps.walks.length === 0, "without the vault being read again", JSON.stringify(sweeps.walks))
  check(onlyThisNote(), "only that note's links", JSON.stringify(sweeps.links))

  // And its links count at once, in the note it now links to, which is
  // the one showing.
  await openSwitcher()
  await page.keyboard.type("TODO")
  await page.keyboard.press("Enter")
  await settled()
  writeFileSync(watchedFile, "changed by something else\nnow pointing at [[TODO]]\n")
  check(
    await until(async () => (await page.locator(".nib-backlinks .nib-tree-file").allTextContents()).includes(WATCHED)),
    "and the note it starts linking to lists it as a backlink",
    JSON.stringify(await page.locator(".nib-backlinks .nib-tree-file").allTextContents()),
  )

  // Opening a note or the palette reads neither the vault nor every note's
  // links: on a phone's storage each is seconds, and the watcher keeps both
  // current anyway.
  const opens: { walks: string[]; links: string[][] } = { walks: [], links: [] }
  const countOpens = (request: Request) => {
    const path = new URL(request.url()).pathname
    if (["/api/index", "/api/notes", "/api/folders"].includes(path)) opens.walks.push(path)
    if (path === "/api/links") opens.links.push(request.postDataJSON()?.notes ?? [])
  }
  page.on("request", countOpens)
  for (const note of [WATCHED, "TODO"]) {
    await openSwitcher()
    await page.keyboard.type(note)
    await page.keyboard.press("Enter")
    await page.waitForFunction((hash) => location.hash === hash, `#${encodeURIComponent(`${note}.md`)}`)
  }
  await page.waitForTimeout(1500)
  page.off("request", countOpens)
  check(opens.walks.length === 0, "opening a note or the palette does not read the vault", JSON.stringify(opens.walks))
  check(
    opens.links.every((notes) => notes.length <= 1),
    "nor every note's links",
    JSON.stringify(opens.links.map((notes) => notes.length)),
  )

  // A read of every note's links that began before that note's own read
  // brings back its old links, and must not put them back over the new ones.
  // On a phone that read takes seconds, so a save often lands inside it.
  let fullFetched = () => {}
  let releaseFull = () => {}
  const fullCame = new Promise<void>((resolve) => (fullFetched = resolve))
  const fullReleased = new Promise<void>((resolve) => (releaseFull = resolve))
  let fullAnswered = () => {}
  const fullDone = new Promise<void>((resolve) => (fullAnswered = resolve))
  let holdingFull = true
  const holdFullRead = async (route: Route) => {
    if (!holdingFull || (route.request().postDataJSON()?.notes ?? []).length < 2) return route.continue()
    holdingFull = false
    try {
      const response = await route.fetch()
      fullFetched()
      await fullReleased
      await route.fulfill({ response })
    } finally {
      fullAnswered()
    }
  }
  await page.route("**/api/links", holdFullRead)
  // A folder made outside has the vault read again, every note's links too.
  const heldDir = `${VAULT}/${WATCHED}-held`
  mkdirSync(heldDir)
  const fullHeld = await Promise.race([fullCame.then(() => true), page.waitForTimeout(5000).then(() => false)])
  swept = linksAsked()
  writeFileSync(watchedFile, "changed by something else\nno longer pointing anywhere\n")
  await swept
  releaseFull()
  holdingFull = false
  if (fullHeld) await fullDone
  await page.unroute("**/api/links", holdFullRead)
  rmSync(heldDir, { recursive: true })
  await indexed(`${WATCHED}-held`, true)
  check(fullHeld, "a folder made outside has every note's links read")
  check(
    !(await page.locator(".nib-backlinks .nib-tree-file").allTextContents()).includes(WATCHED),
    "and a read of them begun before a note's edit does not bring back the link it dropped",
    JSON.stringify(await page.locator(".nib-backlinks .nib-tree-file").allTextContents()),
  )
  await openSwitcher()
  await page.keyboard.type(WATCHED)
  await page.keyboard.press("Enter")
  await settled()

  // A folder made outside, with a note in it.
  const walks: string[] = []
  const linksAskedFor: string[][] = []
  const countWalks = (request: Request) => {
    const path = new URL(request.url()).pathname
    if (["/api/index", "/api/notes", "/api/folders"].includes(path)) walks.push(path)
    if (path === "/api/links") linksAskedFor.push(request.postDataJSON()?.notes ?? [])
  }
  page.on("request", countWalks)
  mkdirSync(`${watchedDir}/inner`, { recursive: true })
  writeFileSync(`${watchedDir}/inner/dropped.md`, "# dropped in\n")
  await indexed(`${WATCHED}-dir/inner/dropped.md`)
  page.off("request", countWalks)
  const dirRow = page.locator(".nib-tree-dir", { hasText: `${WATCHED}-dir` }).first()
  check(await dirRow.isVisible(), "a folder made outside appears in the tree")
  // The notes and the folders come from one walk of the vault, not one each.
  check(
    walks.length > 0 && walks.every((path) => path === "/api/index"),
    "and the tree reads the vault once for its notes and folders",
    JSON.stringify(walks),
  )
  // The links are read from the notes that walk found, without one of their own.
  check(
    linksAskedFor.length > 0 && linksAskedFor.every((notes) => notes.includes(`${WATCHED}-dir/inner/dropped.md`)),
    "and the links are read from the notes it found",
    JSON.stringify(linksAskedFor.map((notes) => notes.length)),
  )

  // Its notes are in the index too, which is what the tree draws from.
  await dirRow.click()
  await page.waitForTimeout(300)
  await page.locator(".nib-tree-dir", { hasText: "inner" }).first().click()
  await page.waitForTimeout(300)
  check(
    await page.locator(".nib-tree-file", { hasText: "dropped" }).first().isVisible(),
    "and a note dropped into it is listed under it",
  )

  // Deleted outside: the text on screen is the only copy left, so it stays,
  // and typing writes it back rather than asking about a clash.
  unlinkSync(watchedFile)
  await indexed(`${WATCHED}.md`, true)
  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())).startsWith("changed by"),
    "a note deleted outside keeps what is on screen",
    await page.evaluate(() => (window as any).__view.state.doc.toString()),
  )
  await page.locator(".cm-content").click()
  await page.keyboard.press("Control+End")
  await page.keyboard.type("\nand typed again")
  await settled()
  check(existsSync(watchedFile), "and typing writes it back")
  check(
    !(await page.locator(".nib-choice").isVisible()),
    "without asking, since there is nothing on disk to clash with",
  )
} finally {
  if (existsSync(watchedFile)) unlinkSync(watchedFile)
  if (existsSync(watchedDir)) rmSync(watchedDir, { recursive: true })
  rmSync(`${VAULT}/${WATCHED}-held`, { recursive: true, force: true })
}

// A folder the walk cannot read holds nothing, as on the desktop. When the
// dev server's walk threw instead, the window waited on it for good and took
// no notice of the vault again. A folder deleted while the walk is in it is
// the same case, and the one CI met, but it cannot be timed from here.
const LOCKED = `${VAULT}/browser-check-locked`
const afterLocked = ["browser-check-beside-locked", "browser-check-after-locked"]
const treeHasSoon = async (name: string) => {
  for (let tries = 0; tries < 25; tries++) {
    if ((await page.locator(".nib-tree-file").allTextContents()).includes(name)) return true
    await page.waitForTimeout(200)
  }
  return false
}
try {
  mkdirSync(LOCKED)
  writeFileSync(`${LOCKED}/inside.md`, "# inside\n")
  chmodSync(LOCKED, 0)
  let locked = false
  try {
    readdirSync(LOCKED)
  } catch {
    locked = true
  }
  writeFileSync(`${VAULT}/${afterLocked[0]}.md`, "# beside\n")
  check(
    await treeHasSoon(afterLocked[0]),
    "a note made outside appears beside a folder that cannot be read",
    locked ? "unreadable" : "readable here, so not tested",
  )
  writeFileSync(`${VAULT}/${afterLocked[1]}.md`, "# after\n")
  check(await treeHasSoon(afterLocked[1]), "and the vault is still watched after it")
} finally {
  if (existsSync(LOCKED)) {
    chmodSync(LOCKED, 0o755)
    rmSync(LOCKED, { recursive: true })
  }
  for (const name of afterLocked) {
    if (existsSync(`${VAULT}/${name}.md`)) unlinkSync(`${VAULT}/${name}.md`)
  }
}

// Reading a note again takes time, and the window moves on meanwhile. Each
// check below holds one read's answer while something happens here, then
// lets it through: the answer carries what was on disk when it was read.
let held: { note: string; started: () => void; released: Promise<void> } | null = null
const holdRead = async (route: Route) => {
  const url = new URL(route.request().url())
  const hold = held
  if (!hold || route.request().method() !== "GET" || url.searchParams.get("path") !== `${hold.note}.md`)
    return route.continue()
  held = null
  const response = await route.fetch()
  hold.started()
  await hold.released
  await route.fulfill({ response })
}
/** Hold the next read of `note`; `start` resolves false if none comes. */
const holdNextRead = (note: string) => {
  let started = () => {}
  let release = () => {}
  const startedP = new Promise<void>((resolve) => (started = resolve))
  const hold = { note, started, released: new Promise<void>((resolve) => (release = resolve)) }
  held = hold
  // Unclaimed, the hold would catch a read some later check makes of `note`.
  const start = Promise.race([
    startedP.then(() => true),
    page.waitForTimeout(5000).then(() => false),
  ]).then((came) => {
    if (!came && held === hold) held = null
    return came
  })
  return { start, release }
}
await page.route("**/api/file?*", holdRead)

// A save that lands during the read is this window's own change, not an
// outside one. Held until after the save, and more typing, the read brings
// back the text from before both: taken as an outside edit, it would be put
// over the typing, and the next save would ask about a clash with nobody.
const RACE = "browser-check-race"
const raceFile = `${VAULT}/${RACE}.md`
const raceNudge = `${VAULT}/browser-check-race-nudge.md`
let raceRead = { start: Promise.resolve(false), release: () => {} }
try {
  await openSwitcher()
  await page.keyboard.type(RACE)
  await page.keyboard.press("Enter")
  await settled()
  await page.keyboard.type("one")
  await page.waitForTimeout(1300)

  // Any change in the vault makes the app read its open notes again.
  raceRead = holdNextRead(RACE)
  writeFileSync(raceNudge, "nudge\n")
  check(await raceRead.start, "a change in the vault reads the open note again")
  await page.keyboard.type(" two")
  check(await diskHolds(raceFile, "one two"), "a save lands while the note is read again")
  await page.keyboard.type(" three")
  raceRead.release()
  const typingSaved = await diskHolds(raceFile, "one two three")

  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())) === "one two three",
    "and the read does not put the older text over the typing",
    await page.evaluate(() => (window as any).__view.state.doc.toString()),
  )
  check(
    !(await page.locator(".nib-choice").isVisible()),
    "nor does the next save ask about a change made somewhere else",
  )
  check(
    typingSaved,
    "and the typing reaches the disk",
    JSON.stringify(readFileSync(raceFile, "utf8")),
  )
} finally {
  raceRead.release()
  if (await page.locator(".nib-choice").isVisible())
    await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
  if (existsSync(raceFile)) unlinkSync(raceFile)
  if (existsSync(raceNudge)) unlinkSync(raceNudge)
}

// Rename from the menu, on a note that is slow to arrive: the cursor goes to
// its title once it is shown, however long that takes, and the editor
// showing it does not take the cursor back. Held well past the 150ms the
// menu used to wait for.
const SLOW = "browser-check-slow-rename"
const slowFile = `${VAULT}/${SLOW}.md`
writeFileSync(slowFile, "slow to arrive\n")
let slowRead = { start: Promise.resolve(false), release: () => {} }
try {
  await page.locator(".nib-tree-file", { hasText: SLOW }).first().waitFor({ timeout: 10000 })
  slowRead = holdNextRead(SLOW)
  await page.locator(".nib-tree-file", { hasText: SLOW }).first().click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Rename" }).click()
  check(await slowRead.start, "rename from the menu reads the note it names")
  await page.waitForTimeout(600)
  slowRead.release()
  const arrived = await page
    .waitForFunction(
      () =>
        (window as any).__view.state.doc.toString() === "slow to arrive\n" &&
        document.activeElement?.id === "note-title",
      undefined,
      { timeout: 5000 },
    )
    .then(() => true, () => false)
  // A moment more for anything that would still take the cursor.
  await page.waitForTimeout(300)
  const title = await page.evaluate(() => {
    const field = document.getElementById("note-title") as HTMLInputElement | null
    return { focused: document.activeElement === field, value: field?.value ?? "" }
  })
  check(
    arrived && title.focused && title.value === SLOW,
    "rename from the menu puts the cursor in the title of a note slow to arrive",
    JSON.stringify(title),
  )
  await page.keyboard.press("Escape")
} finally {
  slowRead.release()
  if (existsSync(slowFile)) unlinkSync(slowFile)
}

// An outside edit read while switching notes belongs to the note it was read
// for, not to whichever note is showing when the answer arrives.
const LEFT = "browser-check-left"
const ARRIVED = "browser-check-arrived"
const leftFile = `${VAULT}/${LEFT}.md`
const arrivedFile = `${VAULT}/${ARRIVED}.md`
writeFileSync(leftFile, "left behind\n")
writeFileSync(arrivedFile, "arrived at\n")
let leftRead = { start: Promise.resolve(false), release: () => {} }
try {
  await indexed(`${ARRIVED}.md`)
  await openSwitcher()
  await page.keyboard.type(LEFT)
  await page.keyboard.press("Enter")
  await settled()

  leftRead = holdNextRead(LEFT)
  writeFileSync(leftFile, "left behind, edited somewhere else\n")
  check(await leftRead.start, "an outside edit reads the note showing again")
  await openSwitcher()
  await page.keyboard.type(ARRIVED)
  await page.keyboard.press("Enter")
  await page.waitForTimeout(900)
  leftRead.release()
  await page.waitForTimeout(1500)

  check(
    (await page.evaluate(() => (window as any).__view.state.doc.toString())) === "arrived at\n",
    "a read answered after switching notes leaves the new note alone",
    JSON.stringify(await page.evaluate(() => (window as any).__view.state.doc.toString())),
  )
  check(readFileSync(arrivedFile, "utf8") === "arrived at\n", "and does not write it over")
} finally {
  leftRead.release()
  await page.unroute("**/api/file?*", holdRead)
  if (existsSync(leftFile)) unlinkSync(leftFile)
  if (existsSync(arrivedFile)) unlinkSync(arrivedFile)
}

// The path along the top: where the note sits, and a way into the tree.
const CRUMB_DIR = "browser-check-crumbs"
const crumbDir = `${VAULT}/${CRUMB_DIR}`
try {
  mkdirSync(`${crumbDir}/deeper`, { recursive: true })
  writeFileSync(`${crumbDir}/deeper/nested.md`, "# nested\n\ntwo folders down\n")
  // Last touched long enough ago that the date has to carry its year.
  const longAgo = new Date(2024, 2, 7, 9, 30)
  utimesSync(`${crumbDir}/deeper/nested.md`, longAgo, longAgo)
  await page.goto(`${APP_URL}#${encodeURIComponent(`${CRUMB_DIR}/deeper/nested.md`)}`)
  await page.waitForSelector(".cm-content")
  await settled()

  check(
    (await page.locator("#note-path .nib-crumb").allTextContents()).join("/") ===
      `notes/${CRUMB_DIR}/deeper/nested`,
    "the path names the vault, the folders and the note",
    (await page.locator("#note-path .nib-crumb").allTextContents()).join("/"),
  )
  check(
    (await page.locator("#note-path .nib-crumb.is-current").textContent()) === "nested",
    "with the note itself as the last of them, and not a button",
    String(await page.locator("#note-path .nib-crumb.is-current").evaluate((el) => el.tagName)),
  )

  // When the note last changed: a date with its year for one this old, and
  // the time alone once it has changed today.
  const edited = () => page.locator("#note-path .nib-modified").textContent()
  const editedLongAgo = (await edited()) ?? ""
  check(
    (await page.locator("#note-path .nib-modified").isVisible()) &&
      editedLongAgo.startsWith("edited ") &&
      editedLongAgo.includes("2024") &&
      !editedLongAgo.includes(":"),
    "the path says when the note was last changed, with the year for an old one",
    editedLongAgo,
  )
  check(
    ((await page.locator("#note-path .nib-modified").getAttribute("title")) ?? "").includes("2024"),
    "and the full date and time under the pointer",
    String(await page.locator("#note-path .nib-modified").getAttribute("title")),
  )
  // Earlier this year: the day, without the year or the time. On the 1st of
  // January there is no earlier day this year, so the 2nd stands in.
  const now = new Date()
  const newYearsDay = now.getMonth() === 0 && now.getDate() === 1
  const thisYear = new Date(now.getFullYear(), 0, newYearsDay ? 2 : 1, 9, 30)
  utimesSync(`${crumbDir}/deeper/nested.md`, thisYear, thisYear)
  await page
    .waitForFunction(
      () => !document.querySelector("#note-path .nib-modified")?.textContent?.includes("2024"),
      undefined,
      { timeout: 5000 },
    )
    .catch(() => {})
  const editedThisYear = (await edited()) ?? ""
  check(
    editedThisYear.startsWith("edited ") &&
      !editedThisYear.includes(String(thisYear.getFullYear())) &&
      !editedThisYear.includes(":") &&
      /\d/.test(editedThisYear),
    "and the day alone for one changed earlier this year",
    editedThisYear,
  )
  writeFileSync(`${crumbDir}/deeper/nested.md`, "# nested\n\ntwo folders down\n\nchanged elsewhere\n")
  // Waited for rather than given a fixed time: the watcher's delay varies.
  await page
    .waitForFunction(
      () => document.querySelector("#note-path .nib-modified")?.textContent?.includes(":"),
      undefined,
      { timeout: 5000 },
    )
    .catch(() => {})
  const editedNow = (await edited()) ?? ""
  check(
    editedNow.startsWith("edited ") && editedNow.includes(":") && !editedNow.includes("2024"),
    "a change made somewhere else moves it to the time today",
    editedNow,
  )

  // Hidden tree, so that clicking a folder has to bring it back as well.
  if (await page.locator("#sidebar").isVisible()) {
    await page.keyboard.press("Control+Shift+b")
    await page.waitForTimeout(300)
  }
  await page.locator("#note-path .nib-crumb", { hasText: CRUMB_DIR }).first().click()
  await page.waitForTimeout(400)

  check(await page.locator("#sidebar").isVisible(), "clicking a folder shows the tree")
  check(
    (await page.locator('.nib-tree-dir[aria-expanded="true"]').allTextContents()).some((row) =>
      row.includes(CRUMB_DIR),
    ),
    "opened at that folder",
    (await page.locator('.nib-tree-dir[aria-expanded="true"]').allTextContents()).join(", "),
  )
  check(
    (await page.locator(".nib-tree-dir.is-revealed").count()) === 1,
    "with the folder marked, so it can be found on a long tree",
  )
  check(
    await page.evaluate(() => (window as any).__view.hasFocus),
    "and the note still has the cursor: the tree was pointed at, not moved into",
  )

  // A note at the root has the vault to point at and nothing between.
  await page.goto(`${APP_URL}#TODO.md`)
  await page.waitForSelector(".cm-content")
  await settled()
  check(
    (await page.locator("#note-path .nib-crumb").allTextContents()).join("/") === "notes/TODO",
    "a note at the root is the vault and its own name",
    (await page.locator("#note-path .nib-crumb").allTextContents()).join("/"),
  )
} finally {
  if (existsSync(crumbDir)) rmSync(crumbDir, { recursive: true })
}

// `node_modules` is not part of the vault, at the top or deeper down: a vault
// opened on a project directory would otherwise list every package's README,
// and search and link through them. The desktop's vault leaves it out too.
{
  const modules = [`${VAULT}/node_modules/pkg`, `${VAULT}/test/node_modules/pkg`]
  const tagged = `${VAULT}/browser-check-modules-tagged.md`
  try {
    writeFileSync(tagged, "#modules-tag outside node_modules\n")
    for (const dir of modules) {
      mkdirSync(dir, { recursive: true })
      writeFileSync(`${dir}/README.md`, "browser-check-modules-word, see [[Abc]] #modules-tag\n")
    }
    const get = async (path: string) => (await page.request.get(`${APP_URL}${path}`)).json()
    const mentions = (value: unknown) => JSON.stringify(value).includes("node_modules")
    const { notes, folders } = await get("api/index")
    const hits = await get(`api/search?q=${encodeURIComponent("browser-check-modules-word")}`)
    const { links, tags } = await (await page.request.post(`${APP_URL}api/links`, { data: { notes } })).json()
    check(!mentions(notes) && notes.length > 0, "notes in node_modules are not listed", JSON.stringify(notes))
    check(!mentions(folders) && folders.includes("test"), "nor is node_modules a folder", JSON.stringify(folders))
    check(Array.isArray(hits) && hits.length === 0, "nor searched", JSON.stringify(hits))
    check(!mentions(links) && Object.keys(links).length > 0, "nor read for links", JSON.stringify(Object.keys(links)))
    check(
      !mentions(tags) && JSON.stringify(tags["browser-check-modules-tagged.md"]) === '["modules-tag"]',
      "nor for tags",
      JSON.stringify(Object.keys(tags)),
    )
  } finally {
    rmSync(tagged, { force: true })
    rmSync(`${VAULT}/node_modules`, { recursive: true, force: true })
    rmSync(`${VAULT}/test/node_modules`, { recursive: true, force: true })
  }
}

// Search lists its hits in the same order every time, by path, as the
// desktop's vault does: `order-x-c.md` before `order-x/b.md`, which a walk
// that sorts each folder as it goes puts the other way round. The dev
// server's search once reported files as its threads finished, so the order
// changed from one search to the next. `order-z.md`, last by path, takes the
// hits past the limit of 200, which must cut the sorted hits.
{
  const dir = `${VAULT}/order-x`
  const notes = ["order-x-c.md", "order-x/b.md", ...Array.from({ length: 16 }, (_, i) => `order-x/n${i}.md`), "order-z.md"]
  const lines = (note: string) => (note === "order-z.md" ? 200 : 2)
  try {
    mkdirSync(dir, { recursive: true })
    for (const note of notes) writeFileSync(`${VAULT}/${note}`, "browser-check-order-word\n".repeat(lines(note)))
    const expected = [...notes]
      .sort()
      .flatMap((path) => Array.from({ length: lines(path) }, (_, i) => `${path}:${i + 1}`))
      .slice(0, 200)
    const orders = new Set<string>()
    for (let i = 0; i < 8; i++) {
      const hits = await (await page.request.get(`${APP_URL}api/search?q=browser-check-order-word`)).json()
      orders.add(hits.map((hit: { path: string; line: number }) => `${hit.path}:${hit.line}`).join(" "))
    }
    check(orders.size === 1, "search lists its hits in the same order every time", [...orders].join("\n"))
    check([...orders][0] === expected.join(" "), "by path, as the desktop does", [...orders][0])
  } finally {
    for (const note of notes) rmSync(`${VAULT}/${note}`, { force: true })
    rmSync(dir, { recursive: true, force: true })
  }
}

// The freeze watchdog. A stall leaves nothing behind of its own, so what is
// checked is that a main thread taken away for a second is noticed, named,
// and kept -- with a call in flight, which is the case worth telling apart.
{
  await page.evaluate(() => localStorage.removeItem(`md:notes:stalls`))
  const before = await page.evaluate(() => (window as any).__stalls().length)
  await page.evaluate(async () => {
    // A save is outstanding while the window goes away, so the record has
    // something to name. `write_note` is the call it goes out as.
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, insert: "x" } })
    await new Promise((r) => setTimeout(r, 520))
    const until = Date.now() + 1000
    while (Date.now() < until) {
      // Deliberately blocking: this is the thing being detected.
    }
  })
  // Then for the save to land, so that a second record would show too.
  await until(async () => (await page.evaluate(() => (window as any).__stalls().length)) > before)
  await settled()
  const stalls = await page.evaluate(() => (window as any).__stalls())
  check(stalls.length === before + 1, "a blocked main thread is recorded once", `${stalls.length}`)
  const last = stalls.at(-1)
  check(
    last && last.ms >= 700 && last.ms <= 2000,
    "with roughly how long it was blocked for",
    `${last?.ms}ms`,
  )
  check(
    typeof last?.doing === "string" && last.doing.includes("chars"),
    "and what the app was doing",
    String(last?.doing),
  )
  check(
    (await page.locator("#status").textContent())?.startsWith("froze "),
    "and the status line says so",
    String(await page.locator("#status").textContent()),
  )
  // Undo the character typed to give the save something to do.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, to: 1 } })
  })
  await settled()
}

// Find within the note, on the key every editor uses for it. The editor
// renders the viewport and nothing else, so the browser's own find is no
// substitute and this is what there is.
{
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: 0 }, scrollIntoView: true })
    view.focus()
  })
  await page.keyboard.press("Control+f")
  await page.waitForTimeout(200)
  check((await page.locator(".nib-find").count()) === 1, "ctrl-f opens the find panel")
  check(
    await page.evaluate(() => document.activeElement?.className.includes("nib-find-field")),
    "with the field ready to type into",
  )

  await page.keyboard.type("vault")
  await page.waitForTimeout(250)
  const hits = await page.locator(".cm-searchMatch").count()
  check(hits > 0, "typing highlights the matches in view", `${hits} drawn`)
  check(
    (await page.locator(".cm-searchMatch-selected").count()) === 1,
    "and lands on one of them",
  )
  const first = (await page.locator(".nib-find-count").textContent()) ?? ""
  check(/^1 of \d+/.test(first), "the count says which match this is", first)

  const selectedAt = () =>
    page.evaluate(() => (window as any).__view.state.selection.main.from as number)
  const wasAt = await selectedAt()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(200)
  const second = (await page.locator(".nib-find-count").textContent()) ?? ""
  check(/^2 of \d+/.test(second) && (await selectedAt()) > wasAt, "enter goes to the next", second)

  await page.keyboard.press("Shift+Enter")
  await page.waitForTimeout(200)
  check(
    (await page.locator(".nib-find-count").textContent()) === first &&
      (await selectedAt()) === wasAt,
    "shift-enter comes back",
  )

  // A word already picked out is what was meant to be searched for, so
  // opening the panel starts from it rather than asking for it again.
  await page.keyboard.press("Escape")
  await page.waitForTimeout(150)
  await page.evaluate(() => {
    const view = (window as any).__view
    const at = view.state.doc.toString().indexOf("roadmap")
    view.dispatch({ selection: { anchor: at, head: at + "roadmap".length } })
    view.focus()
  })
  await page.keyboard.press("Control+f")
  await page.waitForTimeout(200)
  check(
    (await page.locator(".nib-find-field").inputValue()) === "roadmap",
    "a selection starts the search",
  )

  await page.keyboard.press("Escape")
  await page.waitForTimeout(200)
  check((await page.locator(".nib-find").count()) === 0, "escape closes the panel")
  check(
    await page.evaluate(() => (window as any).__view.hasFocus),
    "and gives the note back its focus",
  )
  check(
    (await page.locator(".cm-searchMatch").count()) === 0,
    "with the highlights gone",
  )
}

// Replace, in the same panel: Mod-H shows its row, Enter replaces the match
// the cursor is on and moves on, Mod-Enter replaces them all, and each is
// one undo.
{
  const docText = () => page.evaluate(() => (window as any).__view.state.doc.toString() as string)
  const countText = async () => (await page.locator(".nib-find-count").textContent()) ?? ""
  const focused = () => page.evaluate(() => document.activeElement?.className ?? "")
  const original = await docText()
  const vaults = (original.match(/vault/gi) ?? []).length
  check(vaults >= 2, "the note has matches to replace", `${vaults}`)

  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: 0 }, scrollIntoView: true })
    view.focus()
  })
  await page.keyboard.press("Control+f")
  await page.waitForTimeout(200)
  check(
    (await page.locator(".nib-replace-row").isHidden()) === true,
    "mod-f leaves the replace row out",
  )
  await page.keyboard.press("Escape")
  await page.waitForTimeout(150)

  await page.keyboard.press("Control+h")
  await page.waitForTimeout(200)
  check(
    (await page.locator(".nib-replace-row").isVisible()) === true,
    "mod-h opens find with the replace row",
  )
  check(
    (await focused()).includes("nib-find-field"),
    "with nothing to find yet, the find field has the cursor",
  )
  const [findBox, replaceBox] = await Promise.all([
    page.locator(".nib-find-field").boundingBox(),
    page.locator(".nib-replace-field").boundingBox(),
  ])
  check(
    findBox !== null &&
      replaceBox !== null &&
      findBox.x === replaceBox.x &&
      findBox.width === replaceBox.width &&
      replaceBox.y > findBox.y,
    "the replace field lines up under the find field",
    JSON.stringify([findBox, replaceBox]),
  )

  await page.keyboard.type("vault")
  await page.waitForTimeout(250)
  check((await countText()).startsWith("1 of "), "typing finds as before", await countText())
  await page.keyboard.press("Control+h")
  await page.waitForTimeout(200)
  check(
    (await focused()).includes("nib-replace-field"),
    "mod-h again, with something found, goes to the replacement",
  )

  await page.keyboard.type("tresor")
  const selection = () =>
    page.evaluate(() => {
      const { from, to } = (window as any).__view.state.selection.main
      return { from, to }
    })
  const on = await selection()
  await page.keyboard.press("Enter")
  await page.waitForTimeout(200)
  const once = await docText()
  check(
    once.slice(on.from, on.from + "tresor".length) === "tresor" &&
      (once.match(/vault/gi) ?? []).length === vaults - 1,
    "enter replaces the match the cursor is on",
  )
  const next = await selection()
  check(
    next.from > on.from && /^vault$/i.test(once.slice(next.from, next.to)),
    "and moves to the next one",
    JSON.stringify(next),
  )
  check(
    (await countText()).endsWith(`of ${vaults - 1}`),
    "the count follows",
    await countText(),
  )

  // Shift-Enter goes back, as in the find field, and replaces nothing.
  await page.keyboard.press("Shift+Enter")
  await page.waitForTimeout(200)
  const back = await selection()
  check(
    (await docText()) === once &&
      back.from !== next.from &&
      /^vault$/i.test(once.slice(back.from, back.to)),
    "shift-enter in the replacement goes back without replacing",
    JSON.stringify(back),
  )

  // Off a match, Replace only goes to the next: nothing is replaced
  // that has not been seen first.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: 0 } })
  })
  await page.locator(".nib-find-button", { hasText: /^Replace$/ }).click()
  await page.waitForTimeout(200)
  check((await docText()) === once, "replace off a match only moves to one")

  await page.locator(".nib-replace-field").focus()
  await page.keyboard.press("Control+Enter")
  await page.waitForTimeout(200)
  const all = await docText()
  check(
    (all.match(/vault/gi) ?? []).length === 0 &&
      (all.match(/tresor/g) ?? []).length - (original.match(/tresor/g) ?? []).length === vaults,
    "mod-enter replaces every match",
  )
  check((await countText()) === "no matches", "and the count says so", await countText())

  await page.locator(".nib-find-toggle").click()
  await page.waitForTimeout(150)
  check(
    (await page.locator(".nib-replace-row").isHidden()) === true &&
      (await focused()).includes("nib-find-field"),
    "the arrow puts the replace row away",
  )

  await page.keyboard.press("Escape")
  await page.waitForTimeout(150)
  await page.keyboard.press("Control+z")
  await page.waitForTimeout(150)
  check((await docText()) === once, "one undo takes back replacing them all")
  await page.keyboard.press("Control+z")
  await page.waitForTimeout(150)
  check((await docText()) === original, "and one more the first replacement")
  check(await diskHolds(ROADMAP, original, 5000), "and the note is saved as it was")

  // A selection seeds the search. A panel just opened has no replacement
  // left from before; one already open keeps what was typed in it.
  const selectVault = (nth: number) =>
    page.evaluate((nth) => {
      const view = (window as any).__view
      const text = view.state.doc.toString() as string
      let at = -1
      for (let i = 0; i <= nth; i++) at = text.toLowerCase().indexOf("vault", at + 1)
      view.dispatch({ selection: { anchor: at, head: at + 5 } })
      view.focus()
    }, nth)
  const replacement = () =>
    page.evaluate(() => {
      return (document.querySelector(".nib-replace-field") as HTMLInputElement).value
    })
  await selectVault(0)
  await page.keyboard.press("Control+h")
  await page.waitForTimeout(200)
  check((await replacement()) === "", "a new panel starts with no replacement", await replacement())
  await page.keyboard.type("tresor")
  await selectVault(1)
  await page.keyboard.press("Control+h")
  await page.waitForTimeout(200)
  check(
    (await replacement()) === "tresor" && (await focused()).includes("nib-replace-field"),
    "an open panel keeps its replacement for the next selection",
    await replacement(),
  )
  await page.keyboard.press("Enter")
  await page.waitForTimeout(200)
  const reseeded = await docText()
  check(
    (reseeded.match(/vault/gi) ?? []).length === vaults - 1 &&
      reseeded.includes("tresor"),
    "and replaces with it",
  )
  await page.keyboard.press("Escape")
  await page.waitForTimeout(150)
  await page.keyboard.press("Control+z")
  await page.waitForTimeout(150)
  check((await docText()) === original, "one undo puts that back")
  check(await diskHolds(ROADMAP, original, 5000), "and the note is saved as it was again")

  // The editor still holds that search and replacement after the panel
  // closed; a panel opened again shows neither, so it uses neither.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: 0 } })
    view.focus()
  })
  await page.keyboard.press("Control+h")
  await page.waitForTimeout(200)
  await page.locator(".nib-replace-field").focus()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Control+Enter")
  await page.waitForTimeout(200)
  check(
    (await docText()) === original,
    "a panel opened again replaces nothing it does not show",
  )
  await page.keyboard.press("Escape")
  await page.waitForTimeout(150)
}

// A phone-shaped window. The tree cannot take a third of the screen there,
// so it stops pushing the note aside and slides over it instead.
{
  await page.setViewportSize({ width: 390, height: 844 })
  // The default only applies where nothing has been stored, and the checks
  // above have been opening and closing it. Reloaded rather than navigated
  // to: the page is already at this note, so a `goto` would change the hash
  // and never re-read what was just cleared.
  await page.evaluate(() => localStorage.removeItem("md:sidebar:visible"))
  await page.reload()
  await page.waitForSelector(".cm-content")
  await page.waitForTimeout(900)

  check(!(await page.locator("#sidebar").isVisible()), "the tree starts closed on a narrow screen")
  // Known but not shown: the note is on disk, so only the narrow screen
  // keeps it out of the row.
  check(
    (await page.locator("#note-path .nib-modified").evaluate(
      (el) => !(el as HTMLElement).hidden && getComputedStyle(el).display === "none",
    )) === true,
    "the path leaves out when the note changed, to keep the row for the path",
  )
  check(
    (await page.evaluate(() => getComputedStyle(document.body).paddingLeft)) === "0px",
    "and the note has the whole width",
    await page.evaluate(() => getComputedStyle(document.body).paddingLeft),
  )

  await page.locator("#sidebar-toggle").click()
  await page.waitForTimeout(400)
  const drawer = await page.locator("#sidebar").boundingBox()
  check(await page.locator("#sidebar").isVisible(), "the button still opens it")
  check(
    !!drawer && drawer.width <= 390 * 0.8 + 1,
    "as a drawer no wider than the screen it is over",
    `${Math.round(drawer?.width ?? 0)}px of 390`,
  )
  check(
    (await page.evaluate(() => getComputedStyle(document.body).paddingLeft)) === "0px",
    "which is over the note rather than beside it",
    await page.evaluate(() => getComputedStyle(document.body).paddingLeft),
  )
  check(!(await page.locator("#sidebar-resize").isVisible()), "and a drawer has no edge to drag")
  // A narrow window is not a finger: with a mouse the buttons stay small.
  const pointerToggle = await page.locator("#sidebar-toggle").boundingBox()
  check(
    !!pointerToggle && Math.round(pointerToggle.width) === 30,
    "and with a pointer its button keeps its size",
    `${pointerToggle?.width}`,
  )

  // Opening the tree over the note is a reason to put the keyboard away,
  // and to stop showing a selection in something you are looking away from.
  check(
    !(await page.evaluate(() => document.activeElement?.className.includes("cm-content"))),
    "opening it takes the focus off the note, which closes the keyboard",
  )
  check(
    (await page.evaluate(() => window.getSelection()?.rangeCount ?? -1)) === 0,
    "and drops the selection, so no handles are left behind it",
    String(await page.evaluate(() => window.getSelection()?.rangeCount ?? -1)),
  )

  // A long press is the second button a phone does not have. Dispatched
  // rather than performed: what is being checked is the rule, not the
  // browser's own idea of what a held finger means.
  const row = page.locator(".nib-tree-file", { hasText: "Other ideas" }).first()
  const rowBox = await row.boundingBox()
  const at = { pointerType: "touch", clientX: Math.round((rowBox?.x ?? 0) + 20), clientY: Math.round((rowBox?.y ?? 0) + 10), isPrimary: true }
  await row.dispatchEvent("pointerdown", at)
  await page.waitForTimeout(620)
  await row.dispatchEvent("pointerup", at)
  check(await page.locator(".nib-menu").isVisible(), "a long press on a note opens its menu")
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === "TODO.md",
    "without opening the note under it",
    page.url().split("#")[1] ?? "",
  )

  // The tap the finger ends on lands where the menu now is. `detail: 1` is
  // what makes it that tap rather than a keyboard's activation, which has no
  // press of its own and is allowed through.
  await page.locator(".nib-menu-item").first().dispatchEvent("click", { detail: 1 })
  await page.waitForTimeout(150)
  check(
    await page.locator(".nib-menu").isVisible(),
    "and the tap that opened it does not choose from it",
  )
  await page.keyboard.press("Escape")
  await page.waitForTimeout(200)

  // A finger that moves is scrolling the tree.
  await row.dispatchEvent("pointerdown", at)
  await page.waitForTimeout(200)
  await row.dispatchEvent("pointermove", { ...at, clientY: at.clientY + 40 })
  await page.waitForTimeout(500)
  check(!(await page.locator(".nib-menu").isVisible()), "a finger that moves is a scroll, not a menu")
  await row.dispatchEvent("pointerup", { ...at, clientY: at.clientY + 40 })

  await page.locator(".nib-tree-file", { hasText: "Abc" }).first().click()
  await page.waitForTimeout(700)
  check(
    !(await page.locator("#sidebar").isVisible()),
    "and picking a note closes it, since it was covering the note",
  )
  check(
    decodeURIComponent(page.url().split("#")[1] ?? "") === "Abc.md",
    "having opened it",
    page.url().split("#")[1] ?? "",
  )

  // Touching the note is the end of whatever the tree was opened for.
  await page.locator("#sidebar-toggle").click()
  await page.waitForTimeout(400)
  const opened = await page.locator("#sidebar").isVisible()
  // A click rather than a tap: the suite's browser has no touch, and what
  // is being checked is the rule -- the note taking focus -- not the finger.
  await page.mouse.click(360, 500)
  await page.waitForTimeout(600)
  check(
    opened && !(await page.locator("#sidebar").isVisible()),
    "touching the note closes the drawer over it",
  )

  // A phone drawn edge to edge has a status bar over the top of the page,
  // and the bars start below it. Headless Chromium has no inset to report,
  // so one is given by hand, as the variable everything else reads it from.
  await page.goto(`${APP_URL}#TODO.md`)
  await page.waitForSelector(".cm-content")
  await page.waitForTimeout(700)
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--inset-top", "24px")
    window.scrollTo(0, 600)
  })
  await page.waitForTimeout(300)
  const behindStatus = await page.evaluate(() => ({
    scrolled: window.scrollY,
    note: !!document.elementFromPoint(200, 12)?.closest("#app"),
    tabs: !!document.elementFromPoint(200, 30)?.closest("#tabs"),
  }))
  check(behindStatus.scrolled > 100, "a scrolled note to look at the status bar over", String(behindStatus.scrolled))
  check(!behindStatus.note, "the note scrolled up does not show behind the status bar")
  check(behindStatus.tabs, "and the tabs still show just below it")
  await page.evaluate(() => {
    document.documentElement.style.removeProperty("--inset-top")
    window.scrollTo(0, 0)
  })
  await page.waitForTimeout(200)
  check(
    !!(await page.evaluate(() => document.elementFromPoint(200, 2)?.closest("#tabs"))),
    "with no inset, the tabs are at the very top",
  )
}

// The keys for typing on a phone's keyboard are not on a desktop's screen.
check((await page.locator("#keybar").count()) === 0, "a desktop has no bar on the keyboard")
// Nor a count of its tabs: it has the strip, which the checks above use.
check((await page.locator(".nib-tab-count").count()) === 0, "a desktop counts no tabs in the path bar")

/** A phone's screen, touch and browser, as the phone checks' contexts have them. */
const PHONE_DEVICE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
}

/**
 * Words composed by an input method next to what the editor draws in place
 * of markdown -- a checkbox, an image, a table -- reach the note once and
 * whole, the cursor after them and the line on the screen what the note
 * holds, and the drawing is there once the cursor leaves. A widget that comes
 * or goes beside a word being composed is what usually breaks composition,
 * and in some cases here it comes while the word is composing: the image's
 * syntax is hidden as soon as the cursor is past it. A desktop's Chromium
 * composes into the editable DOM as WebKitGTK does, and a phone's into
 * CodeMirror's EditContext. In a context of its own, on a note of its own.
 */
const composedAroundWidgets = async (device: Parameters<typeof browser.newContext>[0], where: string) => {
  const NAME = "browser-check-composing"
  const file = `${VAULT}/${NAME}.md`
  writeFileSync(file, "\n")
  const context = await browser.newContext(device)
  try {
    const p = await context.newPage()
    const { settled } = waitsOn(p)
    p.on("pageerror", (e) => pageErrors.push(`${where}: ${e}`))
    await p.goto(`${APP_URL}#${encodeURIComponent(`${NAME}.md`)}`)
    await p.waitForSelector(".cm-content")
    await settled()
    const TABLE = "| a | b |\n| - | - |\n| 1 | 2 |\n"
    const cases = [
      { label: "the words of a task item composed from an empty line", doc: "\n", at: 0, text: "- [ ] buy milk ", shown: "-  buy milk ", drawn: ".cm-md-checkbox" },
      { label: "words composed after a checkbox", doc: "- [ ] \n", at: 6, text: "call mum ", shown: "-  call mum ", drawn: ".cm-md-checkbox" },
      { label: "words composed right after an image's syntax, which it hides", doc: "\n", at: 0, text: "![dot](x.png)right after ", shown: "right after ", drawn: ".cm-md-image" },
      { label: "words composed on the line under an image", doc: "![dot](x.png)\n\n", at: 14, text: "a caption ", shown: "a caption ", drawn: ".cm-md-image" },
      { label: "words composed into a table's cell", doc: `${TABLE}\n`, at: TABLE.indexOf("1") + 1, text: " one two", shown: "| 1 one two | 2 |", drawn: ".cm-md-table" },
      { label: "words composed under a table", doc: `${TABLE}\n\n`, at: TABLE.length + 1, text: "below it ", shown: "below it ", drawn: ".cm-md-table" },
    ]
    for (const { label, doc, at, text, shown, drawn } of cases) {
      await p.evaluate(
        ([doc, at]) => {
          const view = (window as any).__view
          view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc }, selection: { anchor: at } })
          view.focus()
        },
        [doc, at] as const,
      )
      await p.waitForTimeout(150)
      // A word left composing, as " two" leaves "two", is committed as
      // leaving the note does.
      await composeText(p, text)
      await p.waitForTimeout(200)
      await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      await p.waitForTimeout(200)
      const typed = await p.evaluate(() => {
        const view = (window as any).__view
        const head = view.state.selection.main.head as number
        const { node } = view.domAtPos(head)
        const element = node instanceof Element ? node : node.parentElement
        return {
          doc: view.state.doc.toString() as string,
          head,
          shown: ((element?.closest(".cm-line") as HTMLElement | null)?.textContent ?? "") as string,
        }
      })
      const want = doc.slice(0, at) + text + doc.slice(at)
      check(
        typed.doc === want && typed.head === at + text.length && typed.shown === shown,
        `${where}, ${label} reach the note once and whole`,
        JSON.stringify(typed),
      )
      // The cursor goes to the last line, which touches no widget.
      await p.evaluate(() => {
        const view = (window as any).__view
        view.dispatch({ selection: { anchor: view.state.doc.length } })
      })
      await p.waitForTimeout(200)
      const count = await p.locator(`.cm-content ${drawn}`).count()
      check(count === 1, `${where}, and what the editor draws there is drawn once the cursor leaves`, `${label}: ${count}`)
    }
    check(await diskHolds(file, (await p.evaluate(() => (window as any).__view.state.doc.toString())) as string), `${where}, and the composed note is saved`)
  } finally {
    await context.close()
    rmSync(file, { force: true })
  }
}
await composedAroundWidgets({ viewport: { width: 900, height: 1000 } }, "on a desktop")
await composedAroundWidgets(PHONE_DEVICE, "on a phone")

// Android, where there is no modifier to hold and no key to press: opening
// a note keeps the one before it, and what was a shortcut is a button.
const FORMAT = "browser-check-format"
const formatFile = `${VAULT}/${FORMAT}.md`
writeFileSync(formatFile, "plain words here\n")
// A tag in another note, for the list a typed `#` opens.
const PHONE_TAG = "suggested-on-phone"
const phoneTagFile = `${VAULT}/browser-check-phone-suggest.md`
writeFileSync(phoneTagFile, `#${PHONE_TAG}\n`)
try {
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  })
  const app = await phone.newPage()
  const { until, settled, arrived, caretStill, listStill } = waitsOn(app)
  app.on("pageerror", (e) => pageErrors.push(`android: ${e}`))
  await app.goto(`${APP_URL}#${encodeURIComponent(`${FORMAT}.md`)}`)
  await app.waitForSelector(".cm-content")
  await settled()

  const labels = (selector: string) =>
    app.locator(selector).evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")).join(", "))
  check(
    (await labels("#note-path .nib-path-button")) === "Today's note, Open a note, Search the vault, Find in the note, 1 open note",
    "the path carries the ways to another note a phone has no key for, and the count of open notes",
    await labels("#note-path .nib-path-button"),
  )
  check(
    (await labels("#keybar .nib-path-button")) ===
      "Bold, Italic, Strikethrough, Code, Link to a note, Outdent, Indent, Heading, List, Checkbox, Link to an address, Date and time, Undo, Redo",
    "and the bar for the keyboard the keys for typing",
    await labels("#keybar .nib-path-button"),
  )
  check(await app.locator("#keybar").isHidden(), "which is put away while the note does not have the cursor")

  const undoButton = app.locator('#keybar .nib-path-button[aria-label="Undo"]')
  const redoButton = app.locator('#keybar .nib-path-button[aria-label="Redo"]')
  check(
    (await undoButton.isDisabled()) && (await redoButton.isDisabled()),
    "and its undo and redo are greyed out with nothing to undo",
  )

  // A phone has no hover, so a link shows no preview there, whatever mouse
  // events a tap may bring along. In a context of its own, so the phone
  // checks' notes and history are left as they were.
  {
    const LINKING = "browser-check-phone-preview"
    writeFileSync(`${VAULT}/${LINKING}.md`, "see [[TODO]] here\n")
    const own = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      isMobile: true,
    })
    const linking = await own.newPage()
    linking.on("pageerror", (e) => pageErrors.push(`android preview: ${e}`))
    await linking.goto(`${APP_URL}#${encodeURIComponent(`${LINKING}.md`)}`)
    await linking.waitForSelector(".cm-content")
    check(await linking.evaluate(() => matchMedia("(hover: none)").matches), "a phone reports no hover")
    const phoneLink = linking.locator(".cm-md-wikilink").first()
    await phoneLink.waitFor({ timeout: 5000 })
    const phoneBox = (await phoneLink.boundingBox())!
    await linking.mouse.move(phoneBox.x + phoneBox.width / 2, phoneBox.y + phoneBox.height / 2)
    await linking.mouse.move(phoneBox.x + phoneBox.width / 2 + 1, phoneBox.y + phoneBox.height / 2)
    await linking.waitForTimeout(900)
    check((await linking.locator(".nib-link-preview").count()) === 0, "and shows no preview of a linked note")
    await own.close()
  }

  // Wide enough for the tree beside the note (Waydroid's 960 pixels, a
  // tablet, a phone held sideways), the bar starts at the tree's edge, so
  // its first keys are not under the tree. In a context of its own, as above.
  {
    const own = await browser.newContext({
      viewport: { width: 960, height: 600 },
      hasTouch: true,
      isMobile: true,
      userAgent:
        "Mozilla/5.0 (Linux; Android 15; Pixel Tablet) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36",
    })
    const wide = await own.newPage()
    const wideWaits = waitsOn(wide)
    wide.on("pageerror", (e) => pageErrors.push(`android wide: ${e}`))
    await wide.goto(`${APP_URL}#${encodeURIComponent(`${FORMAT}.md`)}`)
    await wide.waitForSelector(".cm-content")
    await wideWaits.settled()
    await wide.evaluate(() => (window as any).__view.focus())
    await wide.locator("#keybar").waitFor({ timeout: 5000 }).catch(() => {})
    const layout = await wide.evaluate(() => {
      const tree = document.querySelector("#sidebar")!.getBoundingClientRect()
      const bar = document.querySelector("#keybar")!.getBoundingClientRect()
      const bold = document.querySelector('#keybar [aria-label="Bold"]')!.getBoundingClientRect()
      const hit = document.elementFromPoint(bold.left + bold.width / 2, bold.top + bold.height / 2)
      return {
        beside: document.body.classList.contains("nib-with-sidebar") && tree.width > 0,
        tree: Math.round(tree.right),
        bar: Math.round(bar.left),
        barRight: Math.round(bar.right),
        bold: hit?.closest("#keybar [aria-label]")?.getAttribute("aria-label") ?? hit?.id ?? hit?.className ?? null,
      }
    })
    check(
      layout.beside && layout.bar === layout.tree && layout.barRight === 960 && layout.bold === "Bold",
      "on a wide screen with the tree beside the note, the bar starts at the tree's edge and its Bold is what a tap there reaches",
      JSON.stringify(layout),
    )
    await own.close()
  }

  const firstLine = () => app.evaluate(() => (window as any).__view.state.doc.line(1).text)
  const editorFocused = () => app.evaluate(() => (window as any).__view.hasFocus)
  const keyBarBox = () =>
    app.locator("#keybar").evaluate((el) => {
      const box = el.getBoundingClientRect()
      return { top: Math.round(box.top), bottom: Math.round(box.bottom) }
    })
  await app.evaluate(() => (window as any).__view.focus())
  await until(() => app.locator("#keybar").isVisible())
  check(await app.locator("#keybar").isVisible(), "the bar comes out when the note takes the cursor")
  check((await keyBarBox()).bottom === 844, "at the bottom of the screen with no keyboard up", JSON.stringify(await keyBarBox()))

  // The app tells the page how much the keyboard covers; the bar sits on it.
  await app.evaluate(() => dispatchEvent(new CustomEvent("nib-keyboard", { detail: 300 })))
  await until(async () => (await keyBarBox()).bottom === 844 - 300)
  check(
    (await keyBarBox()).bottom === 844 - 300,
    "and on top of the keyboard when the app says one is up",
    JSON.stringify(await keyBarBox()),
  )

  // A line scrolled into view lands above the keyboard and the bar, not
  // behind them: the page is drawn under the keyboard, not shrunk by it.
  await app.evaluate(() => {
    const view = (window as any).__view
    const end = view.state.doc.length
    view.dispatch({
      changes: { from: end, insert: "\n" + Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n") },
      selection: { anchor: end + 1 + Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n").length },
      scrollIntoView: true,
      userEvent: "input.type",
    })
  })
  await caretStill()
  const caretBottom = await app.evaluate(() => {
    const view = (window as any).__view
    return Math.round(view.coordsAtPos(view.state.selection.main.head)?.bottom ?? -1)
  })
  const barTop = (await keyBarBox()).top
  check(
    caretBottom > 0 && caretBottom <= barTop,
    "and typing at the end of a long note keeps the cursor above the bar",
    `cursor ends at ${caretBottom}, bar starts at ${barTop}`,
  )
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: view.state.doc.line(1).to, to: view.state.doc.length }, selection: { anchor: 0 } })
    // The page stays where the long note had it, and the next note opened
    // here has no place of its own to go to.
    window.scrollTo(0, 0)
  })
  await caretStill()
  // Back puts the keyboard away and leaves the cursor in the note; the bar
  // goes with the keyboard, and comes back with it. Waydroid's app still
  // reports a sliver of keyboard once it has gone.
  await app.evaluate(() => dispatchEvent(new CustomEvent("nib-keyboard", { detail: 25 })))
  await until(async () => (await app.locator("#keybar").isHidden()) && (await editorFocused()))
  check(
    (await app.locator("#keybar").isHidden()) && (await editorFocused()),
    "and goes with the keyboard when it goes, though the note keeps the cursor",
  )
  // Switching to another app and back takes the focus from the window and
  // gives it back, which CodeMirror reports as the note losing the cursor
  // and taking it again, with no keyboard.
  await app.evaluate(() => {
    document.hasFocus = () => false
    ;(window as any).__view.contentDOM.dispatchEvent(new FocusEvent("blur"))
  })
  await app.waitForTimeout(200)
  await app.evaluate(() => {
    delete (document as any).hasFocus
    ;(window as any).__view.contentDOM.dispatchEvent(new FocusEvent("focus"))
  })
  await app.waitForTimeout(200)
  check(
    (await app.locator("#keybar").isHidden()) && (await editorFocused()),
    "and stays away when nib is left and come back to",
  )
  await app.evaluate(() => dispatchEvent(new CustomEvent("nib-keyboard", { detail: 300 })))
  await until(async () => (await app.locator("#keybar").isVisible()) && (await keyBarBox()).bottom === 844 - 300)
  check(
    (await app.locator("#keybar").isVisible()) && (await keyBarBox()).bottom === 844 - 300,
    "and comes back on it when it comes back",
    JSON.stringify(await keyBarBox()),
  )
  await app.evaluate(() => dispatchEvent(new CustomEvent("nib-keyboard", { detail: 0 })))
  await app.evaluate(() => (window as any).__view.contentDOM.blur())
  // Until CodeMirror has seen the blur: the bar went with the keyboard
  // already, and a focus before then would never reach it.
  await until(() => app.evaluate(() => !document.querySelector(".cm-editor")!.classList.contains("cm-focused")))
  await app.evaluate(() => (window as any).__view.focus())
  await until(async () => (await app.locator("#keybar").isVisible()) && (await keyBarBox()).bottom === 844)
  check(
    (await app.locator("#keybar").isVisible()) && (await keyBarBox()).bottom === 844,
    "and the note taking the cursor again brings it out at the bottom, with no keyboard heard of",
    JSON.stringify(await keyBarBox()),
  )

  // As `check:android` taps them in the app too.
  await keyBarUndoesTyping(app, check, "on a phone")
  await keyBarMarksSelection(app, check, "on a phone")

  // As `check:android` finds in the note in the app too.
  await findInNote(app, check, "e", "on a phone")
  // In a note long enough to scroll, under a status bar given by hand, as
  // headless Chromium has none.
  await app.evaluate(() => {
    const view = (window as any).__view
    const end = view.state.doc.length
    view.dispatch({ changes: { from: end, insert: "\n" + Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n") } })
    document.documentElement.style.setProperty("--inset-top", "24px")
  })
  await findBelowStatusBar(app, check, "on a phone")
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: view.state.doc.line(1).to, to: view.state.doc.length } })
    document.documentElement.style.removeProperty("--inset-top")
  })
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: 0 } })
    view.focus()
  })
  await until(editorFocused)

  // As `check:android` types a link in the app too.
  await composedLinkLists(app, check, "TODO", "on a phone")
  await composedTagLists(app, check, "phonecomposed", FORMAT, "on a phone")
  await composedTagSuggests(app, check, PHONE_TAG, "on a phone")
  await composedKeyBar(app, check, "TODO", "on a phone")

  // A link to another note, which is two brackets to type and then a name
  // to pick from the list.
  const cursorAt = () => app.evaluate(() => (window as any).__view.state.selection.main.head)
  const completing = () => app.locator(".cm-tooltip-autocomplete").count()
  await app.evaluate(() => (window as any).__view.dispatch({ selection: { anchor: 6 } }))
  await until(async () => (await cursorAt()) === 6)
  await app.locator("#keybar .is-link").tap()
  await until(async () => (await firstLine()) === "plain [[]]words here" && (await completing()) === 1)
  check(
    (await firstLine()) === "plain [[]]words here" && (await cursorAt()) === 8 && (await editorFocused()),
    "the link button puts down brackets with the cursor inside, still in the note",
    `${await firstLine()}, cursor at ${await cursorAt()}, focused: ${await editorFocused()}`,
  )
  check((await completing()) === 1, "and offers the notes to link to", `${await completing()} lists`)
  await app.keyboard.press("Escape")
  await until(async () => (await completing()) === 0)
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, to: view.state.doc.line(1).to, insert: "see browser-check here" }, selection: { anchor: 4, head: 17 } })
  })
  await until(async () => (await firstLine()) === "see browser-check here")
  await app.locator("#keybar .is-link").tap()
  await until(
    async () =>
      (await firstLine()) === "see [[browser-check]] here" &&
      (await app.locator(".cm-tooltip-autocomplete li").count()) > 0,
  )
  check(
    (await firstLine()) === "see [[browser-check]] here" && (await cursorAt()) === 19,
    "with a selection, the selection is the start of the name, the cursor at its end",
    `${await firstLine()}, cursor at ${await cursorAt()}`,
  )
  const offered = await app.locator(".cm-tooltip-autocomplete li").allTextContents()
  check(
    offered.length > 0 && offered.every((label) => label.toLowerCase().includes("browser")),
    "and the list is narrowed to the notes it names",
    offered.slice(0, 5).join(", "),
  )
  await app.keyboard.press("Escape")
  await until(async () => (await completing()) === 0)

  // Typing keeps the cursor just above the keyboard, which the page is
  // drawn under, so the list cannot go below the line as it does on a
  // desktop: there it would be behind the keyboard, there but unseen.
  const listBox = () =>
    app.evaluate(() => {
      const list = document.querySelector(".cm-tooltip-autocomplete")
      const box = list?.getBoundingClientRect()
      return box ? { top: Math.round(box.top), bottom: Math.round(box.bottom) } : null
    })
  await app.evaluate(() => dispatchEvent(new CustomEvent("nib-keyboard", { detail: 300 })))
  await app.evaluate(() => {
    const view = (window as any).__view
    const lines = Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n")
    view.dispatch({
      changes: { from: 0, to: view.state.doc.length, insert: `plain words here\n${lines}\n` },
      selection: { anchor: `plain words here\n${lines}\n`.length },
      scrollIntoView: true,
    })
  })
  await caretStill()
  for (const [how, start] of [
    ["typing two brackets", () => app.keyboard.type("[[")],
    ["the link button", () => app.locator("#keybar .is-link").tap()],
  ] as const) {
    await start()
    await listStill(listBox)
    const list = await listBox()
    const top = (await keyBarBox()).top
    check(
      list !== null && list.top >= 0 && list.bottom <= top,
      `at the end of a long note with the keyboard up, ${how} shows the list above the bar, not behind the keyboard`,
      `list ${JSON.stringify(list)}, bar starts at ${top}`,
    )
    await app.keyboard.press("Escape")
    await app.evaluate(() => {
      const view = (window as any).__view
      const at = view.state.doc.toString().lastIndexOf("[[")
      view.dispatch({ changes: { from: at, to: view.state.doc.length }, selection: { anchor: at } })
    })
    await until(async () => (await completing()) === 0)
  }
  // In the middle of the note the line is in sight anyway, so this is about
  // the room tooltips get: with the whole window, the list would go below
  // the line, behind the keyboard.
  await app.evaluate(() => {
    const view = (window as any).__view
    window.scrollTo(0, 0)
    view.scrollDOM.scrollTop = 0
    view.dispatch({ selection: { anchor: view.state.doc.line(42).to }, scrollIntoView: true })
  })
  await caretStill()
  await app.keyboard.type("[[")
  await listStill(listBox)
  {
    const list = await listBox()
    const top = (await keyBarBox()).top
    check(
      list !== null && list.top >= 0 && list.bottom <= top,
      "in the middle of a long note with the keyboard up, typing two brackets shows the list above the bar",
      `list ${JSON.stringify(list)}, bar starts at ${top}`,
    )
  }
  await app.keyboard.press("Escape")
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: view.state.doc.line(1).to, to: view.state.doc.length }, selection: { anchor: 0 } })
    window.scrollTo(0, 0)
    dispatchEvent(new CustomEvent("nib-keyboard", { detail: 0 }))
    // The bar went with the keyboard; the note taking the cursor again brings it back.
    view.contentDOM.blur()
  })
  await until(() => app.evaluate(() => !document.querySelector(".cm-editor")!.classList.contains("cm-focused")))
  await app.evaluate(() => (window as any).__view.focus())
  await until(() => app.locator("#keybar").isVisible())

  // Indent and outdent do what Tab and Shift-Tab do, so a list item nests.
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, to: view.state.doc.line(1).to, insert: "- one\n- two" }, selection: { anchor: 9 } })
  })
  await until(async () => (await cursorAt()) === 9)
  const secondLine = () => app.evaluate(() => (window as any).__view.state.doc.line(2).text)
  await app.locator('#keybar .nib-path-button[aria-label="Indent"]').tap()
  await until(async () => (await secondLine()) === "    - two")
  check(
    (await secondLine()) === "    - two" && (await editorFocused()),
    "the indent button nests the list item under the one above, the cursor still in the note",
    `${JSON.stringify(await secondLine())}, focused: ${await editorFocused()}`,
  )
  await app.locator('#keybar .nib-path-button[aria-label="Outdent"]').tap()
  await until(async () => (await secondLine()) === "- two")
  check((await secondLine()) === "- two", "and the outdent button takes it back out", JSON.stringify(await secondLine()))

  // Heading, list and checkbox each toggle what a line starts with, over
  // every line the selection touches, and the cursor stays with the text.
  // A tap scrolls the row to a button that is out of sight first.
  const press = (label: string) => app.locator(`#keybar [aria-label="${label}"]`).tap()
  const noteText = () => app.evaluate(() => (window as any).__view.state.doc.toString())
  /** Wait until the note holds `text`, as a button tapped should have left it. */
  const noteIs = (text: string) => until(async () => (await noteText()) === text)
  const setNote = (text: string, anchor: number, head = anchor) =>
    app.evaluate(
      ({ text, anchor, head }) => {
        const view = (window as any).__view
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor, head } })
      },
      { text, anchor, head },
    )
  await setNote("Groceries\nbuy milk", 3)
  const levels = ["# Groceries", "## Groceries", "### Groceries", "Groceries"]
  const headings: string[] = []
  for (const level of levels) {
    await press("Heading")
    await until(async () => (await noteText()).split("\n")[0] === level)
    headings.push((await noteText()).split("\n")[0])
  }
  check(
    headings.join(" | ") === levels.join(" | ") && (await editorFocused()),
    "the heading button steps the line through three levels and back to plain, the cursor still in the note",
    `${headings.join(" | ")}, focused: ${await editorFocused()}`,
  )
  await setNote("## Groceries\nbuy milk\n# Errands", 0, 31)
  await press("Heading")
  await noteIs("### Groceries\n### buy milk\n### Errands")
  check(
    (await noteText()) === "### Groceries\n### buy milk\n### Errands",
    "over lines of mixed levels, every line takes the level after the first line's",
    JSON.stringify(await noteText()),
  )
  await setNote("- [ ] buy milk", 8)
  await press("Heading")
  await noteIs("# buy milk")
  check((await noteText()) === "# buy milk", "and a task or list item becomes a heading in place of its marker", JSON.stringify(await noteText()))
  await setNote("eggs\n\nflour\n", 0, 11)
  await press("List")
  await noteIs("- eggs\n\n- flour\n")
  check((await noteText()) === "- eggs\n\n- flour\n", "the list button makes every selected line an item, leaving the blank one", JSON.stringify(await noteText()))
  await press("Checkbox")
  await noteIs("- [ ] eggs\n\n- [ ] flour\n")
  check(
    (await noteText()) === "- [ ] eggs\n\n- [ ] flour\n",
    "the checkbox button gives each item a box, keeping its marker",
    JSON.stringify(await noteText()),
  )
  await press("Checkbox")
  await noteIs("eggs\n\nflour\n")
  check((await noteText()) === "eggs\n\nflour\n", "and pressed again takes the lines back to plain text", JSON.stringify(await noteText()))
  await setNote("- [x] eggs\nflour", 0, 16)
  await press("Checkbox")
  await noteIs("- [x] eggs\n- [ ] flour")
  check((await noteText()) === "- [x] eggs\n- [ ] flour", "a ticked box stays ticked while the rest gain one", JSON.stringify(await noteText()))
  await setNote("    1. one\n", 11)
  await press("Checkbox")
  await noteIs("    1. one\n- [ ] ")
  check(
    (await noteText()) === "    1. one\n- [ ] " && (await cursorAt()) === 17,
    "on an empty line a box is put down with the cursor after it, and the line above is left as it was",
    `${JSON.stringify(await noteText())}, cursor at ${await cursorAt()}`,
  )
  await setNote("    1. one", 9)
  await press("Checkbox")
  await noteIs("    1. [ ] one")
  check(
    (await noteText()) === "    1. [ ] one" && (await cursorAt()) === 13,
    "an indented numbered item keeps its indent and number under the box, the cursor with its text",
    `${JSON.stringify(await noteText())}, cursor at ${await cursorAt()}`,
  )
  await press("List")
  await noteIs("    1. one")
  check((await noteText()) === "    1. one", "and the list button turns the task back into an item", JSON.stringify(await noteText()))

  // A link to an address: whatever is selected goes where it belongs, and
  // the cursor waits where the rest is to be typed.
  await setNote("read this", 5)
  await press("Link to an address")
  await noteIs("read []()this")
  check(
    (await noteText()) === "read []()this" && (await cursorAt()) === 6 && (await editorFocused()),
    "the address link button puts down an empty link with the cursor in its text, still in the note",
    `${JSON.stringify(await noteText())}, cursor at ${await cursorAt()}, focused: ${await editorFocused()}`,
  )
  await setNote("read this", 5, 9)
  await press("Link to an address")
  await noteIs("read [this]()")
  check(
    (await noteText()) === "read [this]()" && (await cursorAt()) === 12,
    "selected words become its text, with the cursor where the address goes",
    `${JSON.stringify(await noteText())}, cursor at ${await cursorAt()}`,
  )
  await setNote("see https://example.org/a?b=1 now", 4, 29)
  await press("Link to an address")
  await noteIs("see [](https://example.org/a?b=1) now")
  check(
    (await noteText()) === "see [](https://example.org/a?b=1) now" && (await cursorAt()) === 5,
    "and a selected address becomes its address, with the cursor where the text goes",
    `${JSON.stringify(await noteText())}, cursor at ${await cursorAt()}`,
  )
  await setNote("see https://x.org now", 3, 18)
  await press("Link to an address")
  await noteIs("see [](https://x.org) now")
  check(
    (await noteText()) === "see [](https://x.org) now" && (await cursorAt()) === 5,
    "spaces selected around an address stay outside the link",
    `${JSON.stringify(await noteText())}, cursor at ${await cursorAt()}`,
  )
  await setNote("do TODO:fix", 3, 11)
  await press("Link to an address")
  await noteIs("do [TODO:fix]()")
  check(
    (await noteText()) === "do [TODO:fix]()",
    "a word with a colon and no // is text, not an address",
    JSON.stringify(await noteText()),
  )
  await setNote("one\ntwo", 1, 6)
  await press("Link to an address")
  await noteIs("one\ntw[]()o")
  check(
    (await noteText()) === "one\ntw[]()o" && (await cursorAt()) === 7,
    "a selection across lines, which no link can span, is left alone and an empty link put at the cursor",
    `${JSON.stringify(await noteText())}, cursor at ${await cursorAt()}`,
  )

  // The date and time, on the local clock, in place of the selection.
  await setNote("met at noon", 7, 11)
  const before = await app.evaluate(() => Date.now())
  await press("Date and time")
  await until(async () => (await noteText()) !== "met at noon")
  const after = await app.evaluate(() => Date.now())
  const stamps = await app.evaluate(
    ({ before, after }) =>
      [before, after].map((at) => {
        const when = new Date(at)
        const pad = (n: number) => String(n).padStart(2, "0")
        return `${when.getFullYear()}-${pad(when.getMonth() + 1)}-${pad(when.getDate())} ${pad(when.getHours())}:${pad(when.getMinutes())}`
      }),
    { before, after },
  )
  const dated = await noteText()
  check(
    stamps.some((stamp) => dated === `met at ${stamp}`) && (await cursorAt()) === dated.length && (await editorFocused()),
    "the date button writes the date and time in place of the selection, the cursor after it",
    `${JSON.stringify(dated)}, expected ${stamps.join(" or ")}, cursor at ${await cursorAt()}`,
  )
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "plain words here\n" }, selection: { anchor: 0 } })
  })
  await noteIs("plain words here\n")

  // On a screen too narrow for every button, the typing keys scroll
  // sideways, and undo and redo stay where they are.
  await app.setViewportSize({ width: 340, height: 844 })
  await until(() => app.evaluate(() => innerWidth === 340))
  const narrow = await app.evaluate(() => {
    const row = document.querySelector<HTMLElement>(".nib-keybar-marks")!
    const box = (label: string) => document.querySelector(`#keybar [aria-label="${label}"]`)!.getBoundingClientRect()
    return {
      scroll: row.scrollWidth,
      client: row.clientWidth,
      undo: Math.round(box("Undo").left),
      redo: Math.round(box("Redo").right),
      row: Math.round(row.getBoundingClientRect().right),
    }
  })
  check(
    narrow.scroll > narrow.client && narrow.redo <= 340 && narrow.undo >= narrow.row,
    "on a narrow screen the typing keys scroll, with undo and redo kept on the screen beside them",
    JSON.stringify(narrow),
  )
  check(
    await app.evaluate(() => getComputedStyle(document.querySelector(".nib-keybar-marks")!).overflowX === "auto"),
    "and the row of keys is what scrolls",
  )
  await app.setViewportSize({ width: 390, height: 844 })
  await until(() => app.evaluate(() => innerWidth === 390))

  await app.evaluate(() => (window as any).__view.contentDOM.blur())
  await until(() => app.locator("#keybar").isHidden())
  check(await app.locator("#keybar").isHidden(), "the bar goes again when the note lets the cursor go")

  await app.locator('.nib-path-button[aria-label="Open a note"]').click()
  await until(() => app.locator(".nib-switcher").isVisible())
  check(await app.locator(".nib-switcher").isVisible(), "the palette has a button")
  await app.keyboard.press("Escape")
  await until(() => app.locator(".nib-switcher").isHidden())
  await app.locator('.nib-path-button[aria-label="Search the vault"]').click()
  await until(() => app.locator(".nib-search").isVisible())
  check(await app.locator(".nib-search").isVisible(), "and so does search")
  await app.keyboard.press("Escape")
  await until(() => app.locator(".nib-search").isHidden())

  // Opening a note keeps the one before it, since nothing here can ask for
  // a new tab and a phone would otherwise never have two.
  await app.locator("#sidebar-toggle").click()
  await until(() => app.locator(".nib-tree-file", { hasText: "TODO" }).first().isVisible())
  await app.locator(".nib-tree-file", { hasText: "TODO" }).first().click()
  await arrived(() => hashOf(app) === "TODO.md")
  // The tabs themselves are counted, not drawn: a strip on this width
  // holds three names, and the rest are behind a scroll.
  const counter = app.locator("#note-path .nib-tab-count")
  check(
    (await counter.textContent()) === "2" && (await counter.getAttribute("aria-label")) === "2 open notes",
    "opening a note keeps the one it was opened from, and the count says so",
    `${await counter.textContent()}, ${await counter.getAttribute("aria-label")}`,
  )
  check(
    (await app.locator("#tabs").isHidden()) && !(await app.evaluate(() => document.body.classList.contains("nib-with-tabs"))),
    "with no strip of tabs along the top on a phone",
  )
  await counter.tap()
  await app.locator(".nib-overview-tabs .nib-overview-text").last().filter({ hasText: /\S/ }).waitFor({ timeout: 5000 })
  const tiles = () =>
    app.locator(".nib-overview-tabs .nib-overview-tile").evaluateAll((els) =>
      els.map((el) => ({
        title: el.querySelector(".nib-overview-title")?.textContent ?? "",
        text: el.querySelector(".nib-overview-text")?.textContent ?? "",
        active: el.classList.contains("is-active"),
      })),
    )
  const overview = await tiles()
  check(
    overview.map((tile) => tile.title).join(", ") === `${FORMAT}, TODO` &&
      overview[1]?.active === true &&
      overview[0]?.active === false,
    "tapping the count shows every open note, in their order, the one showing marked",
    JSON.stringify(overview.map(({ title, active }) => ({ title, active }))),
  )
  check(
    overview[0]?.text.startsWith("plain words here") === true && (overview[1]?.text.length ?? 0) > 20,
    "each with the start of its text",
    JSON.stringify(overview.map((tile) => tile.text.slice(0, 30))),
  )
  check(
    !(await app.evaluate(() => (window as any).__view.hasFocus)),
    "and nothing in the note to type into behind it",
  )
  const tileBoxes = await app.locator(".nib-overview-tabs .nib-overview-tile").evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect()
      return { left: Math.round(box.left), top: Math.round(box.top), right: Math.round(box.right) }
    }),
  )
  check(
    tileBoxes.length === 2 && tileBoxes[0]!.top === tileBoxes[1]!.top && tileBoxes[1]!.left > tileBoxes[0]!.right &&
      tileBoxes[1]!.right <= 390,
    "two to a row on a phone's width",
    JSON.stringify(tileBoxes),
  )
  const tileClose = await app.locator(".nib-overview-close").evaluateAll((els) =>
    els.map((el) => {
      const box = el.getBoundingClientRect()
      return { w: box.width, h: box.height }
    }),
  )
  check(
    tileClose.length === 2 && tileClose.every((box) => box.w >= 41 && box.h >= 43),
    "and a close button on each big enough for a thumb",
    JSON.stringify(tileClose),
  )
  await app.locator(".nib-overview-done").tap()
  await app.waitForTimeout(200)
  check((await app.locator(".nib-overview").count()) === 0, "Done puts it away")
  check(
    decodeURIComponent(app.url().split("#")[1] ?? "") === "TODO.md",
    "on the note it was opened over",
    app.url().split("#")[1] ?? "",
  )
  await counter.tap()
  await app.locator(".nib-overview").waitFor()
  await app.locator(".nib-overview-tabs .nib-overview-tile", { hasText: FORMAT }).locator(".nib-overview-open").tap()
  await arrived(async () => hashOf(app) === `${FORMAT}.md` && (await app.locator(".nib-overview").count()) === 0)
  check(
    decodeURIComponent(app.url().split("#")[1] ?? "") === `${FORMAT}.md` &&
      (await app.locator(".nib-overview").count()) === 0,
    "tapping a tile opens that note and puts the overview away",
    app.url().split("#")[1] ?? "",
  )
  await counter.tap()
  await app.locator(".nib-overview").waitFor()
  await app.keyboard.press("Escape")
  await app.waitForTimeout(200)
  check((await app.locator(".nib-overview").count()) === 0, "and Escape puts it away too")

  // Closing from the overview keeps it up, for the next one to close, as a
  // phone browser's does; closing the note showing included.
  await app.locator("#sidebar-toggle").click()
  await app.waitForTimeout(400)
  await app.locator(".nib-tree-file", { hasText: "Abc" }).first().click()
  await arrived(() => hashOf(app) === "Abc.md")
  await counter.tap()
  await app.locator(".nib-overview").waitFor()
  await app.locator(".nib-overview-tabs .nib-overview-tile", { hasText: "TODO" }).locator(".nib-overview-close").tap()
  await arrived(async () => (await tiles()).length === 2)
  const afterOther = await tiles()
  check(
    (await app.locator(".nib-overview").count()) === 1 &&
      afterOther.map((tile) => tile.title).join(", ") === `${FORMAT}, Abc` &&
      (await counter.textContent()) === "2",
    "closing another note's tile takes its tile away and leaves the overview up",
    `${JSON.stringify(afterOther.map((tile) => tile.title))}, count ${await counter.textContent()}`,
  )
  await app.locator(".nib-overview-tabs .nib-overview-tile", { hasText: "Abc" }).locator(".nib-overview-close").tap()
  await arrived(async () => (await tiles()).length === 1 && hashOf(app) === `${FORMAT}.md`)
  const afterShowing = await tiles()
  check(
    (await app.locator(".nib-overview").count()) === 1 &&
      afterShowing.length === 1 &&
      afterShowing[0]?.title === FORMAT &&
      afterShowing[0]?.active === true &&
      decodeURIComponent(app.url().split("#")[1] ?? "") === `${FORMAT}.md` &&
      (await counter.textContent()) === "1",
    "and so does closing the one showing, which moves to its neighbour",
    `${await app.locator(".nib-overview").count()} overview, ${JSON.stringify(afterShowing)}, ${app.url().split("#")[1]}`,
  )

  // What was closed is still a tap away, below the open notes, the one
  // looked at last first; and the note open is not among them.
  const recentTiles = () =>
    app.locator(".nib-overview-recent .nib-overview-tile").evaluateAll((els) =>
      els.map((el) => ({
        title: el.querySelector(".nib-overview-title")?.textContent ?? "",
        text: el.querySelector(".nib-overview-text")?.textContent ?? "",
        close: el.querySelector(".nib-overview-close") !== null,
      })),
    )
  await app.locator(".nib-overview-recent .nib-overview-text").first().filter({ hasText: /\S/ }).waitFor({ timeout: 5000 })
  const recent = await recentTiles()
  check(
    (await app.locator(".nib-overview-recent-head").isVisible()) &&
      recent.slice(0, 2).map((tile) => tile.title).join(", ") === "Abc, TODO" &&
      !recent.some((tile) => tile.title === FORMAT),
    "the closed notes are under Recently closed, the one looked at last first, the open one not among them",
    JSON.stringify(recent.map((tile) => tile.title)),
  )
  check(
    recent.length <= 12 && (recent[1]?.text.length ?? 0) > 20 && !recent.some((tile) => tile.close),
    "each with the start of its text and nothing to close",
    JSON.stringify(recent.map((tile) => ({ title: tile.title, text: tile.text.slice(0, 20), close: tile.close }))),
  )
  const recentBoxes = await app.locator(".nib-overview-recent .nib-overview-tile").evaluateAll((els) =>
    els.slice(0, 2).map((el) => {
      const box = el.getBoundingClientRect()
      return { left: Math.round(box.left), top: Math.round(box.top), right: Math.round(box.right) }
    }),
  )
  check(
    recentBoxes.length === 2 && recentBoxes[0]!.top === recentBoxes[1]!.top && recentBoxes[1]!.right <= 390,
    "two to a row, as the open ones",
    JSON.stringify(recentBoxes),
  )
  // Not to be taken for open notes: a rule across the screen and a heading
  // that says what they are, then tiles shorter than the open ones, not
  // filled as they are, and outlined in dashes.
  const apart = await app.evaluate(() => {
    const head = document.querySelector<HTMLElement>(".nib-overview-recent-head")!
    const style = getComputedStyle(head)
    const tile = (grid: string) => {
      const el = document.querySelector<HTMLElement>(`${grid} .nib-overview-tile`)!
      const style = getComputedStyle(el)
      return {
        height: el.getBoundingClientRect().height,
        fill: style.backgroundColor,
        outline: style.borderTopStyle,
      }
    }
    return {
      text: head.textContent,
      rule: parseFloat(style.borderTopWidth) >= 1 && style.borderTopStyle !== "none",
      width: Math.round(head.getBoundingClientRect().width),
      open: tile(".nib-overview-tabs"),
      recent: tile(".nib-overview-recent"),
    }
  })
  check(
    apart.text === "Recently closed" && apart.rule && apart.width >= 380,
    "the recent notes start at a rule across the screen, under Recently closed",
    JSON.stringify(apart),
  )
  check(
    apart.recent.height <= apart.open.height * 0.7 &&
      apart.recent.fill !== apart.open.fill &&
      apart.recent.outline === "dashed",
    "and their tiles are shorter than the open ones, not filled as they are, and outlined in dashes",
    JSON.stringify(apart),
  )
  await app
    .locator(".nib-overview-recent .nib-overview-tile")
    .filter({ has: app.locator(".nib-overview-title", { hasText: /^TODO$/ }) }).locator(".nib-overview-open").tap()
  await arrived(async () => hashOf(app) === "TODO.md" && (await app.locator(".nib-overview").count()) === 0)
  check(
    decodeURIComponent(app.url().split("#")[1] ?? "") === "TODO.md" &&
      (await app.locator(".nib-overview").count()) === 0 &&
      (await counter.textContent()) === "2",
    "tapping a recent note opens it in a tab of its own and puts the overview away",
    `${app.url().split("#")[1]}, count ${await counter.textContent()}`,
  )
  await counter.tap()
  await app.locator(".nib-overview").waitFor()
  await app.waitForTimeout(200)
  const reopened = (await tiles()).map((tile) => tile.title)
  const recentNow = (await recentTiles()).map((tile) => tile.title)
  check(
    reopened.join(", ") === `${FORMAT}, TODO` && recentNow[0] === "Abc" && !recentNow.includes("TODO"),
    "and then it is among the open notes, not the recent ones",
    `${JSON.stringify(reopened)}, ${JSON.stringify(recentNow)}`,
  )
  await app.locator(".nib-overview-tabs .nib-overview-tile", { hasText: "TODO" }).locator(".nib-overview-close").tap()
  await arrived(async () => (await counter.textContent()) === "1" && hashOf(app) === `${FORMAT}.md`)
  check(
    (await counter.textContent()) === "1" && decodeURIComponent(app.url().split("#")[1] ?? "") === `${FORMAT}.md`,
    "closing it again goes back to the formatting note",
    `${app.url().split("#")[1]}, count ${await counter.textContent()}`,
  )

  // A long press on an open note's tile is its menu, which pins it.
  const tile = app.locator(".nib-overview-tabs .nib-overview-tile").first()
  const longPress = async () => {
    const box = (await tile.boundingBox())!
    const at = { pointerType: "touch", clientX: Math.round(box.x + 30), clientY: Math.round(box.y + 30), isPrimary: true }
    await tile.dispatchEvent("pointerdown", at)
    await app.waitForTimeout(620)
    await tile.dispatchEvent("pointerup", at)
    // The tap the finger ends on, which is not a pick.
    await tile.locator(".nib-overview-open").dispatchEvent("click", { detail: 1 })
    await app.waitForTimeout(200)
  }
  await longPress()
  check(
    (await app.locator(".nib-menu-item").allTextContents()).join(",") === "Pin tab" &&
      (await app.locator(".nib-overview").count()) === 1,
    "a long press on an open note's tile offers to pin it, and leaves the overview up",
    JSON.stringify(await app.locator(".nib-menu-item").allTextContents()),
  )
  await app.locator(".nib-menu-item", { hasText: "Pin tab" }).tap()
  await app.waitForTimeout(300)
  check(
    (await app.locator(".nib-overview-tabs .nib-overview-tile.is-pinned .nib-pin").count()) === 1 &&
      (await app.locator(".nib-overview").count()) === 1,
    "and the tile is marked as pinned",
  )
  await longPress()
  check((await app.locator(".nib-menu-item").allTextContents()).join(",") === "Unpin tab", "a pinned tile offers to unpin it")
  await app.locator(".nib-menu-item", { hasText: "Unpin tab" }).tap()
  await app.waitForTimeout(300)
  check((await app.locator(".nib-overview-tile.is-pinned").count()) === 0, "and unpinning takes the mark away")
  await app.locator(".nib-overview-done").tap()
  await app.waitForTimeout(200)

  // A finger, not a pointer: every button along the top, on the keyboard
  // and in the tree is big enough to hit, and its icon big enough to see,
  // with all of them out at once still on the screen and the note starting
  // below them.
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: 0, head: 4 } })
    view.focus()
  })
  await app.waitForTimeout(300)
  const sizes = (selector: string) =>
    app.locator(selector).evaluateAll((els) =>
      els
        .filter((el) => (el as HTMLElement).offsetParent || el.id === "sidebar-toggle")
        .map((el) => {
          const box = el.getBoundingClientRect()
          return { w: box.width, h: box.height, right: box.right, label: el.getAttribute("aria-label") }
        }),
    )
  const thumbSized = (boxes: { w: number; h: number }[]) =>
    boxes.length > 0 && boxes.every((box) => box.w >= 41 && box.h >= 43)
  const show = (boxes: { w: number; h: number; label: string | null }[]) =>
    boxes.map((box) => `${box.label} ${Math.round(box.w)}x${Math.round(box.h)}`).join(", ")
  const pathButtons = await sizes("#note-path .nib-path-button")
  check(
    pathButtons.length === 5 && thumbSized(pathButtons) && pathButtons.every((box) => box.right <= 390),
    "the path's five buttons are each big enough for a thumb, and on the screen",
    show(pathButtons),
  )
  // More than fit across, so the typing keys scroll and only undo and redo
  // are sure to be on the screen.
  const keyButtons = await sizes("#keybar .nib-path-button")
  check(
    keyButtons.length === 14 &&
      thumbSized(keyButtons) &&
      keyButtons.filter((box) => box.label === "Undo" || box.label === "Redo").every((box) => box.right <= 390),
    "and so are the keyboard bar's fourteen, with undo and redo on the screen",
    show(keyButtons),
  )
  for (const bar of ["#note-path", "#keybar"]) {
    const box = await app.locator(bar).evaluate((el) => ({ client: el.clientHeight, scroll: el.scrollHeight }))
    check(box.scroll <= box.client, `and they fit inside ${bar}, so it does not scroll up and down`, `${box.scroll} in ${box.client}`)
  }
  const toggle = await sizes("#sidebar-toggle")
  check(thumbSized(toggle), "and the button for the tree", show(toggle))
  const icons = await app.locator(".nib-path-button svg:visible, #sidebar-toggle svg").evaluateAll((els) =>
    els.map((el) => el.getBoundingClientRect().width),
  )
  check(
    icons.length === 13 && icons.every((w) => w >= 20),
    "with icons drawn larger than for a pointer",
    icons.join(", "),
  )
  const below = await app.evaluate(() => ({
    path: document.querySelector("#note-path")!.getBoundingClientRect().bottom,
    title: document.querySelector("#note-title")!.getBoundingClientRect().top,
  }))
  check(below.title >= below.path, "and the note starts below the taller bars", JSON.stringify(below))
  await app.evaluate(() => (window as any).__view.contentDOM.blur())
  await app.locator("#sidebar-toggle").click()
  await app.waitForTimeout(400)
  const tools = await sizes(".nib-tree-tool")
  check(tools.length === 3 && thumbSized(tools), "the tree's own buttons are too", show(tools))
  await app.locator("#sidebar-toggle").click()
  await app.waitForTimeout(400)
  await app.evaluate(() => (window as any).__view.dispatch({ selection: { anchor: 0 } }))
  await app.waitForTimeout(300)
  // Today's note is the third thing here that is a key everywhere else.
  // The note is the one showing already, since the overview's checks.
  check(
    decodeURIComponent(app.url().split("#")[1] ?? "") === `${FORMAT}.md`,
    "today's note's check starts from the formatting note",
    app.url().split("#")[1] ?? "",
  )
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, insert: "x" }, userEvent: "input.type" })
    view.contentDOM.blur()
  })
  await app.waitForTimeout(300)
  const undoBefore = !(await undoButton.isDisabled())
  await app.locator(`.nib-path-button[aria-label="Today's note"]`).click()
  await arrived(() => hashOf(app) === `Daily/${TODAY}.md`)
  check(
    decodeURIComponent(app.url().split("#")[1] ?? "") === `Daily/${TODAY}.md`,
    "and today's note has a button beside the palette's",
    app.url().split("#")[1] ?? "",
  )
  // Each note has a history of its own, and the buttons follow it.
  check(
    undoBefore && (await undoButton.isDisabled()) && (await redoButton.isDisabled()),
    "and in another note, undo and redo are greyed out again",
    `before: ${undoBefore}`,
  )

  // The app sends only a change of the keyboard's height, so a page loaded
  // afresh with the keyboard up asks the app instead.
  const reloaded = await phone.newPage()
  const reloadedWaits = waitsOn(reloaded)
  reloaded.on("pageerror", (e) => pageErrors.push(`android, reloaded: ${e}`))
  await reloaded.addInitScript(() => {
    ;(window as any).nibAndroid = { takeShortcut: () => null, keyboard: () => 300 }
  })
  await reloaded.goto(`${APP_URL}#${encodeURIComponent(`${FORMAT}.md`)}`)
  await reloaded.waitForSelector(".cm-content")
  await reloadedWaits.settled()
  await reloaded.evaluate(() => (window as any).__view.focus())
  await reloadedWaits.until(() => reloaded.locator("#keybar").isVisible())
  const reloadedBox = await reloaded.locator("#keybar").evaluate((el) => Math.round(el.getBoundingClientRect().bottom))
  check(reloadedBox === 844 - 300, "a page loaded with the keyboard up puts the bar on it", `bottom ${reloadedBox}`)
  await reloaded.close()

  // A phone's browser says nothing of the keyboard, but shrinks the visual
  // viewport for it.
  const browserTab = await phone.newPage()
  const tabWaits = waitsOn(browserTab)
  browserTab.on("pageerror", (e) => pageErrors.push(`android, browser: ${e}`))
  await browserTab.addInitScript(() => {
    const viewport = Object.assign(new EventTarget(), { height: window.innerHeight, offsetTop: 0, scale: 1 })
    Object.defineProperty(window, "visualViewport", { value: viewport, configurable: true })
    ;(window as any).__keyboard = (height: number) => {
      viewport.height = window.innerHeight - height
      viewport.dispatchEvent(new Event("resize"))
    }
    // Scrolling slides a shrunken visual viewport down the page before it
    // scrolls the page itself.
    ;(window as any).__pan = (offset: number) => {
      viewport.offsetTop = offset
      viewport.dispatchEvent(new Event("scroll"))
    }
  })
  await browserTab.goto(`${APP_URL}#${encodeURIComponent(`${FORMAT}.md`)}`)
  await browserTab.waitForSelector(".cm-content")
  await tabWaits.settled()
  await browserTab.evaluate(() => (window as any).__view.focus())
  await browserTab.evaluate(() => (window as any).__keyboard(250))
  await tabWaits.until(async () => (await barBottom(browserTab)) === 844 - 250)
  const browserBox = await browserTab.locator("#keybar").evaluate((el) => Math.round(el.getBoundingClientRect().bottom))
  check(browserBox === 844 - 250, "in a phone's browser the bar sits on the keyboard too", `bottom ${browserBox}`)

  // Typing there keeps the line just above the bar. CodeMirror scrolls to
  // the visual viewport's bottom, which the keyboard has already been taken
  // off; counting it again pushed the line a keyboard's height further up,
  // under the tabs. A webview that shrinks the visual viewport and is told
  // by the app as well is the same case, so the app says so too here.
  await browserTab.evaluate(() => dispatchEvent(new CustomEvent("nib-keyboard", { detail: 250 })))
  await browserTab.evaluate(() => {
    const view = (window as any).__view
    // The cursor in the middle, with lines below it: at the very end the
    // page cannot scroll far enough for the difference to show.
    const above = Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n")
    const below = Array.from({ length: 80 }, (_, i) => `more ${i}`).join("\n")
    const end = view.state.doc.length
    view.dispatch({
      changes: { from: end, insert: "\n" + above + "\n" + below },
      selection: { anchor: end + 1 + above.length },
      scrollIntoView: true,
      userEvent: "input.type",
    })
  })
  await tabWaits.caretStill()
  const typed = await browserTab.evaluate(() => {
    const view = (window as any).__view
    const caret = view.coordsAtPos(view.state.selection.main.head)
    return {
      caret: Math.round(caret?.bottom ?? -1),
      bar: Math.round(document.getElementById("keybar")!.getBoundingClientRect().top),
      line: Math.round(view.defaultLineHeight),
    }
  })
  check(
    typed.caret > 0 && typed.caret <= typed.bar && typed.caret > typed.bar - 2 * typed.line,
    "and typing in a long note keeps the line right above the bar, not a keyboard higher",
    JSON.stringify(typed),
  )

  // The bar stays at the bottom of what is seen while the visual viewport
  // moves, whoever says the keyboard is up, and the note keeps its length,
  // which takes a note longer than the window to see.
  // `app` is the height the app reports, `shrunk` what the webview takes off
  // the visual viewport. One that has not shrunk has nowhere to move to.
  for (const { app, shrunk, label } of [
    { app: 0, shrunk: 250, label: "with only the visual viewport shrunk" },
    { app: 250, shrunk: 250, label: "with the app reporting the keyboard too" },
    { app: 250, shrunk: 0, label: "with only the app reporting it" },
  ]) {
    const steps = []
    for (const offset of shrunk ? [0, 60, 125, 250, 125, 0] : [0])
      steps.push(
        await browserTab.evaluate(
          async ({ app, shrunk, offset }) => {
            dispatchEvent(new CustomEvent("nib-keyboard", { detail: app }))
            ;(window as any).__keyboard(shrunk)
            ;(window as any).__pan(offset)
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)))
            return {
              offset,
              bar: Math.round(document.getElementById("keybar")!.getBoundingClientRect().bottom),
              seen: innerHeight - Math.max(app, shrunk) + offset,
              note: document.documentElement.scrollHeight,
            }
          },
          { app, shrunk, offset },
        ),
      )
    check(
      steps.every((at) => at.bar === at.seen && at.note === steps[0].note),
      `scrolling keeps the bar on the keyboard, ${label}`,
      JSON.stringify(steps),
    )
  }

  await browserTab.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: view.state.doc.line(1).to, to: view.state.doc.length }, selection: { anchor: 0 } })
    window.scrollTo(0, 0)
    dispatchEvent(new CustomEvent("nib-keyboard", { detail: 0 }))
  })
  await browserTab.evaluate(() => (window as any).__keyboard(0))
  await tabWaits.until(() => browserTab.locator("#keybar").isHidden())
  check(
    (await browserTab.locator("#keybar").isHidden()) &&
      (await browserTab.evaluate(() => (window as any).__view.hasFocus)),
    "and goes with the keyboard, though the note keeps the cursor",
  )
  await browserTab.evaluate(() => (window as any).__keyboard(250))
  await tabWaits.until(async () => (await barBottom(browserTab)) === 844 - 250)
  const browserBack = await browserTab.locator("#keybar").evaluate((el) => Math.round(el.getBoundingClientRect().bottom))
  check(browserBack === 844 - 250, "and comes back on it when it comes back", `bottom ${browserBack}`)
  await browserTab.close()

  // As `check:android` scrolls a long note in the app too. A page of its
  // own, last, so nothing after it starts scrolled.
  const scrolling = await phone.newPage()
  const scrollingWaits = waitsOn(scrolling)
  scrolling.on("pageerror", (e) => pageErrors.push(`android scrolling: ${e}`))
  await scrolling.goto(`${APP_URL}#TODO.md`)
  await scrolling.waitForSelector(".cm-content")
  await scrollingWaits.settled()
  await pathBarAwayOnScroll(scrolling, check, FORMAT, "on a phone")
  await scrolling.close()
  await phone.close()
} finally {
  if (existsSync(formatFile)) unlinkSync(formatFile)
  if (existsSync(phoneTagFile)) unlinkSync(phoneTagFile)
  clearDaily()
}

// The keyboard on a phone comes up wherever the cursor goes, over half the
// note. A note opened to be read leaves the cursor out of it, every way in;
// one opened to be written in -- just made, not there yet, or today's --
// takes it.
const READ_A = "browser-check-keyboard-a"
const READ_B = "browser-check-keyboard-b"
const NEW_ONE = "browser-check-keyboard-new"
const NEW_TWO = "browser-check-keyboard-picked"
const NEW_THREE = "browser-check-keyboard-placed"
const MISSING = "browser-check-keyboard-missing"
const readFiles = [READ_A, READ_B, NEW_ONE, NEW_TWO, MISSING].map((name) => `${VAULT}/${name}.md`)
writeFileSync(readFiles[0], `# A\n\nsee [[${READ_B}]] for more\n\nand [[${MISSING}]] to come\n`)
writeFileSync(readFiles[1], "# B\n\nkeyboard needle here\n")
// Today's note is there already, so its button opens it rather than makes it.
mkdirSync(dailyDir, { recursive: true })
writeFileSync(dailyFile, "written earlier today\n")
try {
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  })
  const app = await phone.newPage()
  app.on("pageerror", (e) => pageErrors.push(`keyboard: ${e}`))
  const typing = () => app.evaluate(() => (window as any).__view.hasFocus as boolean)
  const shown = (path: string) => shownIn(app, path)

  await app.goto(`${APP_URL}#${encodeURIComponent(`${READ_A}.md`)}`)
  await app.waitForSelector(".cm-content")
  await shown(`${READ_A}.md`)
  check(!(await typing()), "on a phone, the note opened at the start is not typed into")

  // As `check:android` picks one in the app too.
  await pickedInPaletteIsRead(app, check, READ_B, "on a phone")

  // As `check:android` taps one in the app too.
  await tappedTileIsRead(app, check, READ_A, "on a phone")

  // As `check:android` taps one in the app too.
  await tappedLinkIsRead(app, check, READ_B, "on a phone")

  // As `check:android` taps one in the app too.
  await tappedRowIsRead(app, check, READ_A, "on a phone")

  // As `check:android` taps one in the app too.
  await searchHitIsRead(app, check, "keyboard needle", READ_B, "on a phone")
  await panelsCloseByTouch(app, check, "keyboard needle", "on a phone")
  // As `check:android` presses Android's back in the app too; here the
  // page's half of it, which the app asks first.
  const pageBack = () => app.evaluate(() => (window as any).nibBack?.() as boolean | undefined)
  await panelsCloseOnBack(app, check, "keyboard needle", "on a phone", pageBack, true)
  await app.locator(".cm-content").evaluate((note: HTMLElement) => note.blur())
  const untaken = await pageBack()
  check(untaken === false, "and with nothing open, the page leaves back to the app", String(untaken))

  await tapTile(app, READ_A)
  await shown(`${READ_A}.md`)
  // As `check:android` taps one in the app too.
  await tappedMissingLinkIsWritten(app, check, MISSING, "on a phone")

  // As `check:android` makes one in the app too.
  await newFromTreeIsWritten(app, check, NEW_ONE, "on a phone")

  await tapTile(app, READ_A)
  await shown(`${READ_A}.md`)
  // As `check:android` makes one in the app too.
  await madeInPaletteIsWritten(app, check, NEW_TWO, "on a phone")
  check(existsSync(readFiles[3]), "and the note the palette makes is on disk", readFiles[3])

  // As `check:android` makes one in the app too. The note showing is at the
  // root, so the question starts there.
  await newInChosenFolder(app, check, NEW_THREE, "Daily", "on a phone")
  check(existsSync(`${dailyDir}/${NEW_THREE}.md`), "and the note is on disk in that folder")

  // As `check:android` moves one in the app too. Not the note showing, which
  // is the one just made in Daily.
  await movedByTouch(app, check, NEW_TWO, "Daily", "on a phone")
  check(
    existsSync(`${dailyDir}/${NEW_TWO}.md`) && !existsSync(readFiles[3]),
    "and the note is on disk in that folder, and no longer at the root",
  )

  // As `check:android` opens it in the app too.
  await todaysNoteIsWritten(app, check, "on a phone")
  await phone.close()

  // With a mouse there is no keyboard to raise, however narrow the window.
  const narrowDesk = await browser.newContext({ viewport: { width: 390, height: 844 } })
  const desk = await narrowDesk.newPage()
  desk.on("pageerror", (e) => pageErrors.push(`keyboard, mouse: ${e}`))
  const deskShown = (path: string) =>
    desk
      .waitForFunction(
        (p) =>
          decodeURIComponent(location.hash.slice(1)) === p &&
          (document.querySelector("#status")?.textContent ?? "").startsWith(p),
        path,
        { timeout: 5000 },
      )
      .catch(() => {})
  await desk.goto(`${APP_URL}#${encodeURIComponent(`${READ_B}.md`)}`)
  await desk.waitForSelector(".cm-content")
  await deskShown(`${READ_B}.md`)
  await desk.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await desk.keyboard.press("Control+o")
  await desk.waitForSelector(".nib-switcher-input:focus")
  await desk.keyboard.type(READ_A)
  await desk.waitForSelector(".nib-switcher-item")
  await desk.keyboard.press("Enter")
  await deskShown(`${READ_A}.md`)
  const deskTyping = await desk.evaluate(() => (window as any).__view.hasFocus as boolean)
  check(
    decodeURIComponent(desk.url().split("#")[1] ?? "") === `${READ_A}.md` && deskTyping,
    "with a mouse, a note opened is typed into, even in a narrow window",
    `focused: ${deskTyping}`,
  )
  await narrowDesk.close()
} finally {
  for (const file of readFiles) if (existsSync(file)) unlinkSync(file)
  clearDaily()
}

// Zooming. A browser zooms on these keys itself, so the page leaves them
// alone there; the desktop app's webview does not, and there `zoomOnKeys`
// takes them. That is driven here with what it zooms swapped for a record of
// the levels asked for, in a context of its own so the stored level starts
// empty and goes away after.
{
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  const zoom = await context.newPage()
  zoom.on("pageerror", (e) => pageErrors.push(String(e)))
  await zoom.goto(`${APP_URL}#TODO.md`, { waitUntil: "networkidle" })
  await zoom.waitForSelector(".cm-content")
  await zoom.locator(".cm-content").click()

  // What became of a key once everything else on the page had it: `false`
  // if it arrived unclaimed, `true` if claimed, and nothing if it was stopped
  // before it got this far, which a claim also does.
  const press = async (keys: string) => {
    await zoom.evaluate(() => ((window as any).__unclaimed = undefined))
    await zoom.keyboard.press(keys)
  }
  const listen = () =>
    zoom.evaluate(() => {
      const w = window as any
      // The modifiers' own keydowns come first and say nothing.
      window.addEventListener("keydown", (event) => {
        if (event.key !== "Control" && event.key !== "Shift") w.__unclaimed = !event.defaultPrevented
      })
    })
  const unclaimed = () => zoom.evaluate(() => (window as any).__unclaimed === true)
  const note = () => zoom.evaluate(() => (window as any).__view.state.doc.toString())
  await listen()
  await press("Control+Equal")
  check(await unclaimed(), "in a browser, Mod-= is left to the browser's own zoom")

  // Through a variable, so that `tsc` leaves alone a path only the dev
  // server can resolve.
  const install = () =>
    zoom.evaluate(async () => {
      const zoomModule = "/src/zoom.ts"
      const { zoomOnKeys } = await import(zoomModule)
      const w = window as any
      w.__zoomed = []
      zoomOnKeys((level: number) => w.__zoomed.push(level))
    })
  const zoomed = () => zoom.evaluate(() => (window as any).__zoomed.join(" "))
  await install()
  check((await zoomed()) === "", "at full size nothing is zoomed on starting", await zoomed())

  const noteWas = await note()
  await zoom.keyboard.press("Control+Equal")
  await zoom.keyboard.press("Control+Shift+Equal")
  await zoom.keyboard.press("Control+NumpadAdd")
  check((await zoomed()) === "1.1 1.25 1.5", "Mod-=, Mod-+ and the keypad's + zoom in a step each", await zoomed())
  // Zoom's listener stops the key, so one added after it on the same target
  // is the only place left to see whether it was also kept from the webview.
  await zoom.evaluate(() =>
    window.addEventListener(
      "keydown",
      (event) => {
        if (event.key === "-") (window as any).__prevented = event.defaultPrevented
      },
      true,
    ),
  )
  await press("Control+Minus")
  check(!(await unclaimed()), "the zoom keys go no further than zoom")
  check(await zoom.evaluate(() => (window as any).__prevented === true), "and are kept from the webview's own handling")
  check((await zoomed()).endsWith(" 1.25"), "Mod-- zooms out a step", await zoomed())
  await zoom.keyboard.press("Control+0")
  check((await zoomed()).endsWith(" 1"), "Mod-0 goes back to full size", await zoomed())

  for (let i = 0; i < 20; i++) await zoom.keyboard.press("Control+Minus")
  check((await zoomed()).endsWith(" 0.67 0.5"), "zooming out stops at half size", await zoomed())
  for (let i = 0; i < 20; i++) await zoom.keyboard.press("Control+Equal")
  check((await zoomed()).endsWith(" 2.5 3"), "and zooming in at three times", await zoomed())
  await zoom.keyboard.press("Control+Minus")
  check((await note()) === noteWas, "zooming types nothing into the note")

  await zoom.reload({ waitUntil: "networkidle" })
  await install()
  check((await zoomed()) === "2.5", "the level is kept across a restart", await zoomed())
  await context.close()
}

// On macOS, Option-Arrow is moving by word, and the editor's keymap binds it
// to that there; nib leaves it alone and goes back on `Cmd-[`. Driven with
// the platform a Mac reports, which the editor reads as nib does.
{
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel" })
  })
  const mac = await context.newPage()
  const { until, settled, arrived } = waitsOn(mac)
  mac.on("pageerror", (e) => pageErrors.push(String(e)))
  await mac.goto(`${APP_URL}#todo2.md`, { waitUntil: "networkidle" })
  await mac.waitForSelector(".cm-content")
  await mac.goto(`${APP_URL}#TODO.md`, { waitUntil: "networkidle" })
  await settled()
  const macHash = () => decodeURIComponent(mac.url().split("#")[1] ?? "")
  // The start of a word with another after it, so that a move by word has
  // somewhere to stop short of the line's end.
  const word = await mac.evaluate(() => {
    const view = (window as any).__view
    const match = /\b\w{3,}(?= \w)/.exec(view.state.doc.toString())!
    view.focus()
    view.dispatch({ selection: { anchor: match.index } })
    return { from: match.index, to: match.index + match[0].length }
  })
  const head = () => mac.evaluate(() => (window as any).__view.state.selection.main.head)
  await mac.keyboard.press("Alt+ArrowRight")
  await until(async () => (await head()) === word.to)
  check((await head()) === word.to, "on macOS, option-right moves by word", `${word.from} -> ${await head()}, expected ${word.to}`)
  await mac.keyboard.press("Alt+ArrowLeft")
  await until(async () => (await head()) === word.from)
  check((await head()) === word.from, "and option-left back", `${await head()}, expected ${word.from}`)
  const selected = () => mac.evaluate(() => {
    const { from, to } = (window as any).__view.state.selection.main
    return { from, to }
  })
  await mac.keyboard.press("Alt+Shift+ArrowRight")
  await until(async () => (await selected()).to === word.to)
  const sel = await selected()
  check(sel.from === word.from && sel.to === word.to, "and option-shift-right selects the word", JSON.stringify(sel))
  await mac.keyboard.press("Alt+Shift+ArrowLeft")
  // Then a quiet moment, in which going back through the notes would read one.
  await arrived(async () => (await selected()).to === word.from)
  check((await selected()).to === word.from, "and option-shift-left takes it back", JSON.stringify(await selected()))
  check(macHash() === "TODO.md", "and none of them goes back through the notes", macHash())
  // From an indented line, where CodeMirror's default keymap dedents or
  // indents on `Mod-[` and `Mod-]`: the note has to stay as it was. After
  // going back, it is seen once the note is open again, from its kept state.
  const macDoc = () => mac.evaluate(() => (window as any).__view.state.doc.toString())
  const onIndentedLine = () =>
    mac.evaluate(() => {
      const view = (window as any).__view
      const line = /\n( +)\S/.exec(view.state.doc.toString())!
      view.focus()
      view.dispatch({ selection: { anchor: line.index + 1 + line[1].length } })
    })
  const noteWas = await macDoc()
  await onIndentedLine()
  await mac.keyboard.press("Meta+BracketRight")
  await settled()
  check(macHash() === "TODO.md", "cmd-] with nothing ahead stays", macHash())
  check((await macDoc()) === noteWas, "and does not indent the line")
  await onIndentedLine()
  const noteBack = await macDoc()
  await mac.keyboard.press("Meta+BracketLeft")
  await arrived(() => macHash() === "todo2.md")
  check(macHash() === "todo2.md", "cmd-[ goes back there", macHash())
  await mac.keyboard.press("Meta+BracketRight")
  await arrived(() => macHash() === "TODO.md")
  check(macHash() === "TODO.md", "and cmd-] forward again", macHash())
  check((await macDoc()) === noteBack, "and cmd-[ does not dedent the line it was pressed on")
  // Tooltips name the key on a Mac's keyboard, Cmd, not `Mod`.
  const hints = (on: typeof mac) =>
    on.locator("button[title*='-']").evaluateAll((els) => els.map((el) => el.getAttribute("title")).join(" | "))
  const macHints = await hints(mac)
  check(
    macHints.includes("(Cmd-D)") && macHints.includes("(Cmd-Shift-B)") && !macHints.includes("Mod-"),
    "on macOS, tooltips say Cmd for Mod",
    macHints,
  )
  const hereHints = await hints(page)
  check(hereHints.includes("(Mod-D)") && !hereHints.includes("Cmd-"), "and elsewhere still Mod", hereHints)
  // The find panel's are built only when it opens.
  await mac.evaluate(() => (window as any).__view.focus())
  await mac.keyboard.press("Meta+f")
  await mac.waitForSelector(".nib-find")
  const findHints = await mac
    .locator(".nib-find button[title]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("title")).join(" | "))
  check(
    findHints.includes("Replace (Cmd-H)") && findHints.includes("(Cmd-Enter)") && !findHints.includes("Mod-"),
    "and so do the find panel's",
    findHints,
  )
  await mac.keyboard.press("Escape")
  await context.close()
}

// A first run. An empty vault, and one not made yet, is given the desktop
// app's welcome note and opens on it; a vault with anything in it is left
// as it is. On a server of its own, so the vault above stays as it was.
{
  const WELCOME = "Welcome to nib.md"
  const demo = readFileSync(`${process.cwd()}/src-tauri/demo.md`, "utf8")
  const fresh = `${scratch}/fresh/notes`
  const freshServer = await createServer({
    configFile: false,
    root: process.cwd(),
    logLevel: "error",
    plugins: [vault(fresh)],
    server: { host: "127.0.0.1", port: PORT + 1, strictPort: true },
  })
  await freshServer.listen()
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  try {
    check(
      existsSync(fresh) &&
        readdirSync(fresh).join(", ") === WELCOME &&
        readFileSync(`${fresh}/${WELCOME}`, "utf8") === demo,
      "a vault not made yet is made, holding the welcome note",
      existsSync(fresh) ? readdirSync(fresh).join(", ") : "(no vault)",
    )
    const first = await context.newPage()
    first.on("pageerror", (e) => pageErrors.push(String(e)))
    await first.goto(`http://127.0.0.1:${PORT + 1}/`, { waitUntil: "networkidle" })
    await first.waitForSelector(".cm-content")
    check(
      decodeURIComponent(first.url().split("#")[1] ?? "") === WELCOME &&
        (await first.inputValue("#note-title")) === "Welcome to nib",
      "and a first run opens on it",
      first.url().split("#")[1] ?? "",
    )
    // Further down than the editor draws until it is scrolled to.
    await first.locator(".cm-content").click()
    await first.keyboard.press("Control+End")
    const self = first.locator(".cm-md-wikilink", { hasText: "its own text" })
    await self.waitFor({ timeout: 3000 }).catch(() => {})
    check(
      (await self.count()) === 1 &&
        !(await self.evaluate((el) => el.classList.contains("cm-md-wikilink-missing"))),
      "its link to itself is drawn resolved, under its own text",
    )

    // Seeding again finds the vault no longer empty, and keeps what is there.
    writeFileSync(`${fresh}/${WELCOME}`, "edited")
    seed(fresh)
    check(readFileSync(`${fresh}/${WELCOME}`, "utf8") === "edited", "a vault with notes in it is not seeded again")
    const other = `${scratch}/fresh/photos`
    mkdirSync(other)
    writeFileSync(`${other}/photo.jpg`, "not a note")
    seed(other)
    check(readdirSync(other).join(", ") === "photo.jpg", "nor is a directory holding something other than notes")
  } finally {
    await context.close()
    // The browser stays open, and its idle connections to this server would
    // keep the close waiting.
    freshServer.httpServer?.closeAllConnections()
    await freshServer.close()
  }
}

// An image from a file in the vault shows, found from the note's own folder
// as on the web, or from the top of the vault with a leading `/`. The dev
// server serves images from inside the vault and nothing else.
const PICTURES = "browser-check-images"
const picturesDir = `${VAULT}/${PICTURES}`
const TOP_IMAGE = `${VAULT}/browser-check-top.png`
// Two pixels wide and three high, so a loaded one is told from a broken one.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAIAAAADCAIAAAA2iEnWAAAAEUlEQVR4nGP4z8DwnwGMERQARNAF+7BYSawAAAAASUVORK5CYII=",
  "base64",
)
try {
  mkdirSync(`${picturesDir}/sub`, { recursive: true })
  writeFileSync(`${picturesDir}/dot.png`, PNG)
  writeFileSync(`${picturesDir}/my dot.png`, PNG)
  writeFileSync(TOP_IMAGE, PNG)
  writeFileSync(
    `${picturesDir}/sub/pictures.md`,
    [
      "# Pictures",
      "",
      "![up](../dot.png)",
      "",
      "![top](/browser-check-top.png)",
      "",
      "![spaced](<../my dot.png>) ![encoded](../my%20dot.png)",
      "",
      "![outside](../../../escape.png) ![missing](gone.png)",
      "",
    ].join("\n"),
  )
  await page.goto(`${APP_URL}#${encodeURIComponent(`${PICTURES}/sub/pictures.md`)}`, { waitUntil: "networkidle" })
  // Only the hash changes, so the goto is back before the note is read. Wait
  // for all six images, or the wait is over at once with none drawn yet.
  await page
    .waitForFunction(
      () => {
        const imgs = [...document.querySelectorAll<HTMLImageElement>("img.cm-md-image")]
        return imgs.length === 6 && imgs.every((img) => img.complete)
      },
      null,
      { timeout: 3000 },
    )
    .catch(() => {})
  const widths = Object.fromEntries(
    await page.locator("img.cm-md-image").evaluateAll((imgs) =>
      (imgs as HTMLImageElement[]).map((img) => [img.alt, `${img.naturalWidth}x${img.naturalHeight}`]),
    ),
  )
  const shown = (alt: string) => widths[alt] === "2x3"
  check(shown("up"), "an image beside a note's folder shows, from the note's folder", JSON.stringify(widths))
  check(shown("top"), "an image from the top of the vault shows, with a leading slash", JSON.stringify(widths))
  check(shown("spaced") && shown("encoded"), "a file with a space in its name shows, written either way", JSON.stringify(widths))
  check(widths.outside === "0x0" && widths.missing === "0x0", "one outside the vault or missing does not", JSON.stringify(widths))

  const status = async (path: string) => (await page.request.get(`${APP_URL}api/image?path=${encodeURIComponent(path)}`)).status()
  const served = await page.request.get(`${APP_URL}api/image?path=${encodeURIComponent(`${PICTURES}/dot.png`)}`)
  check(
    served.status() === 200 && served.headers()["content-type"] === "image/png",
    "the dev server serves an image with its type",
    `${served.status()} ${served.headers()["content-type"]}`,
  )
  check(
    /default-src 'none'/.test(served.headers()["content-security-policy"] ?? ""),
    "with a policy that keeps an SVG opened on its own from running scripts",
    served.headers()["content-security-policy"],
  )
  const refused = await Promise.all(["TODO.md", "../escape.png", "/etc/x.png", ""].map(status))
  check(refused.every((code) => code === 400), "but not a note, nor anything outside the vault", JSON.stringify(refused))
  check((await status(`${PICTURES}/gone.png`)) === 404, "and says when an image is not there")
} finally {
  rmSync(picturesDir, { recursive: true, force: true })
  rmSync(TOP_IMAGE, { force: true })
}

// The home-screen shortcuts. The app holds the one picked until the page
// takes it; this stands in for that, and test/android.ts for the app itself.
{
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  })
  await phone.addInitScript(() => {
    const w = window as any
    w.__shortcut = "today"
    w.nibAndroid = {
      takeShortcut() {
        const taken = w.__shortcut
        w.__shortcut = null
        return taken
      },
      canPinNotes: () => w.__canPin ?? true,
      pinNote(path: string, title: string) {
        w.__pinned = [path, title]
        return true
      },
    }
  })
  const app = await phone.newPage()
  app.on("pageerror", (e) => pageErrors.push(`shortcuts: ${e}`))
  const picked = (word: string) =>
    app.evaluate((w) => {
      ;(window as any).__shortcut = w
      window.dispatchEvent(new Event("nib-shortcut"))
    }, word)
  const today = `Daily/${TODAY}.md`

  await app.goto(APP_URL)
  await app.waitForFunction((p) => decodeURIComponent(location.hash.slice(1)) === p, today, { timeout: 10000 }).catch(() => {})
  check(
    decodeURIComponent(app.url().split("#")[1] ?? "") === today,
    "a shortcut that started the app opens today's note once the editor is there",
    app.url(),
  )
  check(
    (await app.evaluate(() => (window as any).__shortcut)) === null,
    "and is taken, so it does not happen twice",
  )

  await picked("search")
  check(
    await app.locator(".nib-search").waitFor({ timeout: 3000 }).then(() => true, () => false),
    "the search shortcut, with nib already open, opens the vault's search",
  )
  await app.keyboard.press("Escape")
  await app.locator(".nib-search").waitFor({ state: "detached", timeout: 3000 }).catch(() => {})

  await picked("new")
  check(
    await app.locator(".nib-ask").waitFor({ timeout: 3000 }).then(() => true, () => false),
    "the new-note shortcut asks for the note's name",
  )
  await app.keyboard.press("Escape")
  await app.locator(".nib-ask").waitFor({ state: "detached", timeout: 3000 }).catch(() => {})

  // Whatever is open gives way, since a shortcut is picked from outside it.
  await picked("search")
  await app.locator(".nib-search").waitFor({ timeout: 3000 }).catch(() => {})
  await picked("new")
  check(
    await app.locator(".nib-ask").waitFor({ timeout: 3000 }).then(() => true, () => false) &&
      (await app.locator(".nib-search").count()) === 0,
    "a shortcut closes the panel that was open",
  )
  await picked("new")
  await app.waitForTimeout(200)
  check((await app.locator(".nib-ask").count()) === 1, "and picking a new note twice asks once")
  await app.keyboard.press("Escape")
  await app.locator(".nib-ask").waitFor({ state: "detached", timeout: 3000 }).catch(() => {})

  // A question with no way out has a backdrop that ignores a tap beside it.
  await app.evaluate(() => {
    const question = document.createElement("div")
    question.className = "nib-switcher-backdrop"
    document.body.append(question)
  })
  await picked("search")
  await app.waitForTimeout(200)
  check((await app.locator(".nib-search").count()) === 0, "but a question that must be answered stays in front")
  await app.evaluate(() => document.querySelector(".nib-switcher-backdrop")?.remove())

  // A note pinned to the home screen: the tree's menu asks the app, and the
  // shortcut the app hands back names the note by its path.
  // On a phone the tree is drawn only while it is shown.
  const treeButton = app.locator('button[title^="Show the file tree"], button[title^="Hide the file tree"]').first()
  if (!(await app.locator(".nib-tree-pane .nib-tree-file").count())) await treeButton.click().catch(() => {})
  const menuOnNote = async (path: string) => {
    await app.evaluate((p) => {
      const row = [...document.querySelectorAll<HTMLElement>(".nib-tree-pane .nib-tree-file")].find((r) => r.dataset.path === p)
      row?.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 50, clientY: 200 }))
    }, path)
    await app.locator(".nib-menu-item").first().waitFor({ timeout: 3000 }).catch(() => {})
    return app.locator(".nib-menu-item").allTextContents()
  }
  const offeredPin = await menuOnNote("Other ideas.md")
  check(
    offeredPin.join(",") === "Duplicate,Rename,Move to…,Add to home screen,Delete",
    "a note's menu offers to add it to the home screen where the app can pin",
    JSON.stringify(offeredPin),
  )
  await app.locator(".nib-menu-item", { hasText: "Add to home screen" }).click().catch(() => {})
  check(
    JSON.stringify(await app.evaluate(() => (window as any).__pinned)) === JSON.stringify(["Other ideas.md", "Other ideas"]),
    "and asks the app to pin it by its path, under its title",
    JSON.stringify(await app.evaluate(() => (window as any).__pinned)),
  )
  await app.evaluate(() => ((window as any).__canPin = false))
  const withoutPin = await menuOnNote("Other ideas.md")
  check(!withoutPin.includes("Add to home screen"), "but not where the launcher cannot pin", JSON.stringify(withoutPin))
  await app.keyboard.press("Escape")
  await app.locator(".nib-menu-item").first().waitFor({ state: "detached", timeout: 3000 }).catch(() => {})
  if (await app.locator(".nib-tree-pane .nib-tree-file").count()) await treeButton.click().catch(() => {})

  // The vault's walk takes seconds on a phone, so a pinned note must not wait
  // for one: walks are held until the note is checked.
  let holding = true
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  await app.route("**/api/index", async (route) => {
    if (holding) await released
    await route.continue()
  })
  await picked("note:Other ideas.md")
  // The address changes before the note is read and shown, and showing it
  // ends by writing its name to the status line. Wait for that too, or it
  // can land on top of what the next shortcut says.
  const shown = await app
    .waitForFunction(
      () =>
        decodeURIComponent(location.hash.slice(1)) === "Other ideas.md" &&
        document.querySelector("#status")?.textContent === "Other ideas.md",
      null,
      { timeout: 10000 },
    )
    .then(() => true, () => false)
  check(
    shown,
    "a pinned note's shortcut opens that note, without waiting for a walk of the vault",
    `${app.url()} ${await app.locator("#status").textContent()}`,
  )
  holding = false
  release()
  const wasShowing = app.url()
  await picked("note:Gone: since pinned.md")
  await app.waitForFunction(() => document.querySelector("#status")?.textContent?.includes("not in the vault"), null, { timeout: 5000 }).catch(() => {})
  check(
    app.url() === wasShowing &&
      ((await app.locator("#status").textContent()) ?? "").includes("Gone: since pinned.md is not in the vault any more"),
    "and one whose note has gone says so, rather than open an empty note",
    `${app.url()} ${await app.locator("#status").textContent()}`,
  )

  await picked("no-such-shortcut")
  await app.evaluate(() => window.dispatchEvent(new Event("nib-shortcut")))
  await app.waitForTimeout(200)
  check(
    (await app.locator(".nib-switcher-backdrop").count()) === 0,
    "and a word it does not know, or nothing waiting, does nothing",
  )
  await phone.close()
}

// Tags. A `#tag` in a note is drawn as a link, and following it lists the
// notes that have it in the palette, where one is picked. A heading's `# `,
// code, a URL's fragment and an issue number are not tags, in the editor or
// in what the vault reads.
{
  const TAGGED_A = "browser-check-tag-a"
  const TAGGED_B = "browser-check-tag-b"
  const UNTAGGED = "browser-check-tag-none"
  const TAG = "browser-check-tag"
  const tagFiles = [TAGGED_A, TAGGED_B, UNTAGGED].map((name) => `${VAULT}/${name}.md`)
  writeFileSync(
    tagFiles[0]!,
    `# Heading\n\nfiled under #${TAG} and #Other-tag\n\nnot \`#in-code\`, https://x.org/#fragment, not#glued, issue #12, C#\n\n\`\`\`\n#fenced\n\`\`\`\n`,
  )
  writeFileSync(tagFiles[1]!, `# B\n\nalso #${TAG.toUpperCase()}\n`)
  writeFileSync(tagFiles[2]!, `# None\n\n\`#${TAG}\` in code only, and #${TAG}-not-quite\n`)
  const tagItems = () => page.locator(".nib-switcher-item").allTextContents()
  /** Follow `#tag` and wait for the palette to list `count` notes. */
  const followTag = async (count: number) => {
    const tag = page.locator(".cm-md-tag", { hasText: new RegExp(`^#${TAG}$`) }).first()
    if (!(await tag.waitFor({ timeout: 5000 }).then(() => true, () => false))) {
      const doc = await page.evaluate(() => (window as any).__view.state.doc.toString())
      const drawn = await page.locator(".cm-md-tag").allTextContents()
      return check(false, `#${TAG} is drawn to be followed`, JSON.stringify({ doc, drawn }))
    }
    await tag.click()
    await page.waitForSelector(".nib-switcher-item", { timeout: 5000 }).catch(() => {})
    await page
      .waitForFunction((n) => document.querySelectorAll(".nib-switcher-item").length === n, count, { timeout: 5000 })
      .catch(() => {})
  }
  // The next read of every note's tags is held, so a tag can be followed
  // while one is out, every time, not only on a slow machine.
  let releaseFullRead = () => {}
  const fullReadReleased = new Promise<void>((resolve) => (releaseFullRead = resolve))
  let fullReadAsked = () => {}
  const fullReadHeld = new Promise<void>((resolve) => (fullReadAsked = resolve))
  let holdingFullRead = true
  const holdFullRead = async (route: Route) => {
    if (!holdingFullRead || (route.request().postDataJSON()?.notes ?? []).length < 2) return route.continue()
    holdingFullRead = false
    const response = await route.fetch()
    fullReadAsked()
    await fullReadReleased
    await route.fulfill({ response })
  }
  /**
   * Whether a read of `note`'s links on its own, as a save brings back,
   * answers with `tag` among its tags within 10 s. A read of every note,
   * such as the one a page load starts, names it too, but says nothing about
   * the save; and a save can be read half written, without the tag yet.
   */
  const tagReadFor = (note: string, tag: string) =>
    page
      .waitForResponse(
        async (response) => {
          if (new URL(response.url()).pathname !== "/api/links") return false
          if (JSON.stringify(response.request().postDataJSON()?.notes) !== JSON.stringify([note])) return false
          const tags: string[] = (await response.json().catch(() => null))?.tags?.[note] ?? []
          return tags.some((t) => t.toLowerCase() === tag.toLowerCase())
        },
        { timeout: 10000 },
      )
      .then(
        () => true,
        () => false,
      )
  await page.route("**/api/links", holdFullRead)
  try {
    await page.goto(`${APP_URL}#${encodeURIComponent(`${TAGGED_A}.md`)}`)
    await page.waitForSelector(".cm-md-tag", { timeout: 5000 }).catch(() => {})
    const drawn = await page.locator(".cm-md-tag").allTextContents()
    check(
      JSON.stringify(drawn) === JSON.stringify([`#${TAG}`, "#Other-tag"]),
      "tags are drawn as links, and a heading, code, a URL's fragment, a # inside a word and an issue number are not tags",
      JSON.stringify(drawn),
    )
    const vaultTags = (await (await page.request.post(`${APP_URL}api/links`, { data: { notes: [`${TAGGED_A}.md`] } })).json()).tags
    check(
      JSON.stringify(vaultTags) === JSON.stringify({ [`${TAGGED_A}.md`]: [TAG, "Other-tag"] }),
      "the vault reads the same tags from the note",
      JSON.stringify(vaultTags),
    )

    // Moved off the line, so the click follows rather than edits.
    await page.evaluate(() => (window as any).__view.dispatch({ selection: { anchor: 0 } }))
    const held = await Promise.race([fullReadHeld.then(() => true), page.waitForTimeout(5000).then(() => false)])
    check(held, "a read of every note's tags is asked for", "")
    await page.locator(".cm-md-tag", { hasText: new RegExp(`^#${TAG}$`) }).first().click()
    const early = await page.locator(".nib-switcher-input").getAttribute("placeholder", { timeout: 2000 }).catch(() => null)
    check(early === null, "a tag followed while every note's tags are being read waits for them", early ?? "")
    releaseFullRead()
    await page.waitForSelector(".nib-switcher-item", { timeout: 5000 }).catch(() => {})
    await page
      .waitForFunction((n) => document.querySelectorAll(".nib-switcher-item").length === n, 2, { timeout: 5000 })
      .catch(() => {})
    check(
      JSON.stringify(await tagItems()) === JSON.stringify([TAGGED_A, TAGGED_B]),
      "following a tag lists the notes that have it, whatever its case, in the palette",
      JSON.stringify(await tagItems()),
    )
    check(
      ((await page.locator(".nib-switcher-input").getAttribute("placeholder")) ?? "") === `#${TAG}: 2 notes`,
      "and the palette names the tag",
      (await page.locator(".nib-switcher-input").getAttribute("placeholder")) ?? "",
    )
    await page.keyboard.type("tag-b")
    await page.keyboard.press("Enter")
    await page.waitForFunction((p) => decodeURIComponent(location.hash.slice(1)) === p, `${TAGGED_B}.md`, { timeout: 5000 }).catch(() => {})
    check(
      decodeURIComponent(new URL(page.url()).hash.slice(1)) === `${TAGGED_B}.md`,
      "and picking one opens it",
      page.url(),
    )

    // A tag typed into a note is among its tags once the note is saved.
    await page.goto(`${APP_URL}#${encodeURIComponent(`${UNTAGGED}.md`)}`)
    // A slow load fails this check rather than ending the suite.
    const untaggedShown = await page
      .waitForFunction(() => (window as any).__view?.state.doc.toString().startsWith("# None"), null, { timeout: 10000 })
      .then(
        () => true,
        () => false,
      )
    check(untaggedShown, "a note opened by its address shows", page.url())
    // The save comes back through the watcher, which reads the note's links
    // and tags again.
    const reread = tagReadFor(`${UNTAGGED}.md`, TAG)
    await page.evaluate((tag) => {
      const view = (window as any).__view
      view.dispatch({ changes: { from: view.state.doc.length, insert: `now #${tag}\n` }, selection: { anchor: 0 } })
    }, TAG)
    check(
      await diskHolds(tagFiles[2]!, `# None\n\n\`#${TAG}\` in code only, and #${TAG}-not-quite\nnow #${TAG}\n`),
      "the tag typed into a note is saved",
      readFileSync(tagFiles[2]!, "utf8"),
    )
    check(await reread, "the save is read back with the tag typed into it", "no read of the note alone brought the tag")
    await followTag(3)
    check(
      (await tagItems()).includes(UNTAGGED),
      "a tag typed into a note lists it once saved",
      JSON.stringify(await tagItems()),
    )
    await page.keyboard.press("Escape")
  } finally {
    releaseFullRead()
    await page.unroute("**/api/links", holdFullRead)
    for (const file of tagFiles) if (existsSync(file)) unlinkSync(file)
  }
}

// Typing a `#` and the start of a tag offers the vault's tags, most used
// first, and picking one completes it. Only where a tag would be read: not
// in a heading's `# `, in code, in a URL's fragment or inside a word. The
// open note's own tags are not offered, since a save can catch one half
// typed, and nothing is once the tag typed is one the vault has.
{
  const notes: Record<string, string> = {
    "browser-check-suggest-a": "#sgcommon #sgrare #proj/sgsub/sgnested #sgcommonly\n",
    "browser-check-suggest-b": "#sgcommon #sgmid\n",
    "browser-check-suggest-c": "#SGcommon #Sgcommon #sgmid\n",
    "browser-check-suggest-c2": "#sgcommon\n",
  }
  const EDITED = "browser-check-suggest-edit"
  const START = "# Edit\n\nhas #sgown\n"
  const files = [...Object.keys(notes), EDITED].map((name) => `${VAULT}/${name}.md`)
  for (const [name, text] of Object.entries(notes)) writeFileSync(`${VAULT}/${name}.md`, text)
  writeFileSync(`${VAULT}/${EDITED}.md`, START)
  const labels = () => page.locator(".cm-tooltip-autocomplete li .cm-completionLabel").allTextContents()
  const listed = () => page.locator(".cm-tooltip-autocomplete").count()
  const lastLine = () =>
    page.evaluate(() => {
      const doc = (window as any).__view.state.doc
      return doc.line(doc.lines).text as string
    })
  /** Put `text` on a line of its own at the end, then type `typed` after it. */
  const typeAtEnd = async (text: string, typed: string) => {
    await page.evaluate((text) => {
      const view = (window as any).__view
      const at = view.state.doc.length
      view.dispatch({ changes: { from: at, insert: `\n${text}` }, selection: { anchor: at + 1 + text.length } })
      view.focus()
    }, text)
    await page.keyboard.type(typed)
    await page.waitForTimeout(300)
  }
  const clear = async () => {
    if (await listed()) await page.keyboard.press("Escape")
    await page.evaluate((start) => {
      const view = (window as any).__view
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: start } })
    }, START)
  }
  /**
   * Whether tags typed in plain text show within the same wait that the
   * checks for no list allow, so that a list opening late under load fails
   * them rather than passing for want of time. Leaves the note cleared.
   */
  const listsInTime = async () => {
    await typeAtEnd("filed", " #sg")
    const shown = (await listed()) > 0
    await clear()
    return shown
  }
  try {
    await page.goto(`${APP_URL}#${encodeURIComponent(`${EDITED}.md`)}`)
    const editedShown = await page
      .waitForFunction(() => (window as any).__view?.state.doc.toString().startsWith("# Edit"), null, { timeout: 10000 })
      .then(
        () => true,
        () => false,
      )
    check(editedShown, "the note for tag suggestions shows", page.url())
    // The vault's tags are read after the note shows; the list waits for none.
    await page.waitForResponse((r) => new URL(r.url()).pathname === "/api/links", { timeout: 5000 }).catch(() => {})
    await page.waitForTimeout(300)

    await typeAtEnd("filed", " #sg")
    await page.locator(".cm-tooltip-autocomplete").waitFor({ timeout: 3000 }).catch(() => {})
    const offered = await labels()
    check(
      JSON.stringify(offered) === JSON.stringify(["sgcommon", "sgmid", "proj/sgsub/sgnested", "sgcommonly", "sgrare"]),
      "a typed # and the start of a tag offer the vault's tags, most used first, one for each case, the open note's left out",
      JSON.stringify(offered),
    )
    const details = await page.locator(".cm-tooltip-autocomplete li .cm-completionDetail").allTextContents()
    check(details[0] === "4 notes" && details[4] === "1 note", "each with the number of notes that use it", JSON.stringify(details))

    await page.keyboard.type("m")
    await page.waitForTimeout(300)
    check(JSON.stringify(await labels()) === JSON.stringify(["sgmid"]), "typing on narrows the list", JSON.stringify(await labels()))
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    check(
      (await lastLine()) === "filed #sgmid" && (await listed()) === 0,
      "and Enter completes the tag and closes the list",
      `${JSON.stringify(await lastLine())}, ${await listed()} lists`,
    )
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    check(
      (await lastLine()) === "",
      "and Enter after it breaks the line",
      JSON.stringify(await page.evaluate(() => (window as any).__view.state.doc.toString())),
    )
    await clear()

    await typeAtEnd("filed", " #sgcommon")
    const fullTag = (await listed()) ? JSON.stringify(await labels()) : "[]"
    await clear()
    const fullInTime = await listsInTime()
    check(
      fullTag === "[]" && fullInTime,
      "a tag typed in full offers nothing, though a longer one would match",
      `${fullTag}, plain text listed in time: ${fullInTime}`,
    )

    await typeAtEnd("filed", " #sgn")
    await page.locator(".cm-tooltip-autocomplete").waitFor({ timeout: 3000 }).catch(() => {})
    check(
      JSON.stringify(await labels()) === JSON.stringify(["proj/sgsub/sgnested"]),
      "a tag is offered by a part after a /",
      JSON.stringify(await labels()),
    )
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    check((await lastLine()) === "filed #proj/sgsub/sgnested", "and picking it writes it in full", JSON.stringify(await lastLine()))
    await clear()

    await typeAtEnd("filed", " #sgsub/sgn")
    await page.locator(".cm-tooltip-autocomplete").waitFor({ timeout: 3000 }).catch(() => {})
    check(
      JSON.stringify(await labels()) === JSON.stringify(["proj/sgsub/sgnested"]),
      "and by what follows any / in it, not only the last",
      JSON.stringify(await labels()),
    )
    await clear()

    // nib's own Enter continues a list at the highest precedence, as does
    // the list's, which comes first only because it is installed first.
    await typeAtEnd("- call", " #sgr")
    await page.locator(".cm-tooltip-autocomplete").waitFor({ timeout: 3000 }).catch(() => {})
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    check(
      (await lastLine()) === "- call #sgrare" && (await listed()) === 0,
      "in a list item, Enter picks the tag rather than starting the next item",
      JSON.stringify(await page.evaluate(() => (window as any).__view.state.doc.toString())),
    )
    await clear()

    for (const [where, before, typed] of [
      ["a heading", "", "# sg"],
      // An unclosed fence runs to the end of the note.
      ["code", "```\nx", " #sg"],
      ["a URL's fragment", "see https://x.org/", "#sg"],
      ["a word", "word", "#sg"],
      // A tag after a space parses even in an unclosed `[[`.
      ["an unclosed link", "see [[a", " #sg"],
    ] as const) {
      await typeAtEnd(before, typed)
      // An unclosed link offers notes, so the check is for tags.
      const tags = (await labels()).filter((label) => /(^|\/)sg/.test(label))
      const typedLine = await lastLine()
      await clear()
      const inTime = await listsInTime()
      check(
        tags.length === 0 && inTime,
        `no tags are offered in ${where}`,
        `${JSON.stringify(typedLine)}: ${JSON.stringify(tags)}, plain text listed in time: ${inTime}`,
      )
    }
  } finally {
    await clear().catch(() => {})
    for (const file of files) if (existsSync(file)) unlinkSync(file)
  }
}

// A tapped tag on a phone, as `check:android` taps it in the app too.
{
  const TAGGED = "browser-check-phone-tag"
  const TAG = "browser-check-phone"
  const file = `${VAULT}/${TAGGED}.md`
  writeFileSync(file, `# Phone\n\ntagged #${TAG}\n`)
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  })
  try {
    const app = await phone.newPage()
    app.on("pageerror", (e) => pageErrors.push(`phone tags: ${e}`))
    await app.goto(`${APP_URL}#${encodeURIComponent(`${TAGGED}.md`)}`)
    await tappedTagLists(app, check, TAGGED, "on a phone")
  } finally {
    await phone.close()
    if (existsSync(file)) unlinkSync(file)
  }
}

// After an update, the entries the changelog gained since the last start are
// shown once, and never again once the box says so. The first start shows
// nothing. Its own context, so its storage starts empty.
{
  const SEEN = "md:changelog:seen"
  const NEVER = "md:changelog:never"
  // Read from the file the app bundles, independently of the app's reading.
  const entries: { day: string; text: string }[] = []
  {
    let day = ""
    let open: { day: string; text: string } | null = null
    for (const line of readFileSync(new URL("../CHANGELOG.md", import.meta.url), "utf8").split("\n")) {
      if (line.startsWith("## ")) (day = line.slice(3).trim()), (open = null)
      else if (line.startsWith("- ") && day) entries.push((open = { day, text: line.slice(2).trim() }))
      else if (open && /^\s+\S/.test(line)) open.text += ` ${line.trim()}`
      else open = null
    }
  }
  const shown = (text: string) => text.replaceAll("`", "")
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  try {
    const app = await context.newPage()
    app.on("pageerror", (e) => pageErrors.push(`changelog: ${e}`))
    const seen = () => app.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? "null"), SEEN) as Promise<string[] | null>
    /**
     * Load the app with `ids` as what the last start saw, plus one id no
     * entry has, and wait until the start has written what it saw instead.
     * The dialog is drawn in the same task, so its absence then means
     * something.
     */
    const startWith = async (ids: string[] | null) => {
      await app.evaluate(
        ([key, ids]) =>
          ids === null ? localStorage.removeItem(key) : localStorage.setItem(key, JSON.stringify([...ids, "gone"])),
        [SEEN, ids] as const,
      )
      await app.reload()
      await app
        .waitForFunction((key) => {
          const ids = JSON.parse(localStorage.getItem(key) ?? "null")
          return Array.isArray(ids) && !ids.includes("gone")
        }, SEEN, { timeout: 10000 })
        .catch(() => {})
    }
    const dialog = app.locator(".nib-changelog")

    await app.goto(APP_URL)
    await app.waitForFunction((key) => localStorage.getItem(key) !== null, SEEN, { timeout: 10000 }).catch(() => {})
    const all = (await seen()) ?? []
    check(
      all.length === entries.length && entries.length > 2 && (await dialog.count()) === 0,
      "the first start shows no changelog and records every entry in it as seen",
      `${all.length} of ${entries.length} recorded, ${await dialog.count()} shown`,
    )

    // The two newest, the first with code in it, which may be one of them,
    // and the first from an older day, so the list has more than one day.
    const coded = entries.findIndex((entry) => /`[^`]+`/.test(entry.text))
    const older = entries.findIndex((entry) => entry.day !== entries[0]!.day)
    const dropped = new Set([0, 1, coded, older])
    const fresh = entries.filter((_, index) => dropped.has(index))
    await startWith(all.filter((_, index) => !dropped.has(index)))
    await dialog.waitFor({ timeout: 5000 }).catch(() => {})
    const items = await dialog.locator("li").allTextContents()
    check(
      JSON.stringify(items) === JSON.stringify(fresh.map((entry) => shown(entry.text))),
      "a start after the changelog gained entries shows those entries, and only those",
      JSON.stringify(items),
    )
    const days = await dialog.locator(".nib-changelog-day").allTextContents()
    check(
      days.length > 1 && JSON.stringify(days) === JSON.stringify([...new Set(fresh.map((entry) => entry.day))]),
      "under the day each was made",
      JSON.stringify(days),
    )
    const spans = fresh.reduce((n, entry) => n + (entry.text.match(/`[^`]+`/g)?.length ?? 0), 0)
    check(
      coded >= 0 && spans > 0 && (await dialog.locator("li code").count()) === spans,
      "with its code spans drawn as code",
      String(await dialog.locator("li code").count()),
    )
    await app.keyboard.press("Escape")
    check(
      (await dialog.count()) === 0 &&
        (await app.evaluate(() => document.activeElement?.closest(".cm-editor") !== null)),
      "Escape skips it, and the note has the keyboard again",
      String(await app.evaluate(() => document.activeElement?.className)),
    )
    check(
      JSON.stringify(await seen()) === JSON.stringify(all),
      "and every entry is seen once it was shown",
      String((await seen())?.length),
    )

    await startWith(all)
    check((await dialog.count()) === 0, "the next start shows nothing", "")

    await startWith(all.slice(1))
    await dialog.waitFor({ timeout: 5000 }).catch(() => {})
    const drawn = await dialog.count()
    // From the box, where Enter does not press Close for it.
    await dialog.getByLabel("Never show the changelog again").focus().catch(() => {})
    await app.keyboard.press("Enter")
    check(
      drawn === 1 &&
        (await dialog.count()) === 0 &&
        (await app.evaluate((key) => localStorage.getItem(key), NEVER)) === null,
      "Enter closes it too, from the box without ticking it",
      String(drawn),
    )

    await startWith(all.slice(1))
    await dialog.waitFor({ timeout: 5000 }).catch(() => {})
    const drawnAgain = await dialog.count()
    await app.mouse.click(4, 4)
    check(drawnAgain === 1 && (await dialog.count()) === 0, "and so does a click outside it", String(drawnAgain))

    await startWith(all.slice(1))
    await dialog.waitFor({ timeout: 5000 }).catch(() => {})
    await dialog.getByLabel("Never show the changelog again").check().catch(() => {})
    await dialog.getByRole("button", { name: "Close" }).click({ timeout: 2000 }).catch(() => {})
    check(
      (await dialog.count()) === 0 &&
        (await app.evaluate((key) => localStorage.getItem(key), NEVER)) === "true",
      "ticking never show it again and closing remembers the box",
      String(await app.evaluate((key) => localStorage.getItem(key), NEVER)),
    )
    await startWith(all.slice(1))
    check((await dialog.count()) === 0, "and later entries are not shown", "")
  } finally {
    await context.close()
  }

  // A phone, after an update skipped for a long time: the list is long, and
  // closing it has to stay on the screen.
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  })
  try {
    await phone.addInitScript((key) => {
      if (!sessionStorage.getItem("seeded")) localStorage.setItem(key, "[]"), sessionStorage.setItem("seeded", "1")
    }, SEEN)
    const app = await phone.newPage()
    app.on("pageerror", (e) => pageErrors.push(`phone changelog: ${e}`))
    await app.goto(APP_URL)
    const dialog = app.locator(".nib-changelog")
    await dialog.waitFor({ timeout: 10000 }).catch(() => {})
    const close = dialog.getByRole("button", { name: "Close" })
    const box = (await close.count()) ? await close.boundingBox() : null
    check(
      (await dialog.locator("li").count()) === entries.length && box !== null && box.y + box.height <= 844 && box.y >= 0,
      "on a phone, every entry since the first is listed and Close stays on the screen",
      JSON.stringify({ items: await dialog.locator("li").count(), box }),
    )
    await close.tap({ timeout: 2000 }).catch(() => {})
    check((await dialog.count()) === 0, "and a tap on it closes it", "")
  } finally {
    await phone.close()
  }
}

const roadmapIs = readFileSync(ROADMAP, "utf8")
const roadmapDrift = (() => {
  const was = roadmapWas.split("\n")
  const is = roadmapIs.split("\n")
  const at = was.findIndex((line, index) => line !== is[index])
  return at < 0 ? `${was.length} lines vs ${is.length}` : `line ${at + 1}: ${JSON.stringify(is[at])}`
})()
check(roadmapIs === roadmapWas, "the checks left the roadmap as they found it", roadmapDrift)

await browser.close()
await server.close()
console.log(failures.length ? `\n${failures.length} failing` : "\nall checks passed")
process.exit(failures.length ? 1 : 0)
