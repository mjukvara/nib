/**
 * What every group of browser checks starts from: a dev server of its own on a
 * copy of `test/vault`, a page open on it, and the waits the checks use.
 *
 * Importing this starts all of it, so each group runs in a process of its
 * own, as `test/browser.ts` starts them: no group sees another's notes, tabs
 * or storage, and each can be run alone.
 */
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { chromium, errors, type Locator, type Page, type Request } from "playwright"
import { createServer } from "vite"
import { vault } from "../../server/vault.ts"

/**
 * The port of this group's dev server. The runner gives each group one of its
 * own, with the one after it free for a group that starts a second server.
 */
export const PORT = Number(process.env.NIB_CHECK_PORT ?? 5175)
/**
 * Where Vite keeps the dependencies it has bundled: a directory for each
 * group, since servers starting at the same moment would write over each
 * other's.
 */
export const VITE_CACHE = `node_modules/.vite/check-${PORT}`
export const APP_URL = `http://127.0.0.1:${PORT}/`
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
export const scratch = mkdtempSync(`${tmpdir()}/nib-browser-`)
export const VAULT = `${scratch}/notes`
cpSync(`${process.cwd()}/test/vault`, VAULT, { recursive: true })
/**
 * Chromium's own `TMPDIR`. It puts a socket there, whose whole path may be no
 * longer than 107 characters, and aborts as it starts when it is. A `TMPDIR`
 * some directories deep is too long for that, so this one is always in `/tmp`.
 */
const chromeTmp = mkdtempSync("/tmp/nib-chromium-")
process.on("exit", () => {
  for (const dir of [scratch, chromeTmp]) rmSync(dir, { recursive: true, force: true })
})
// A signal ends the process without "exit", so a Ctrl-C would leave the copy
// behind. Exit through it instead.
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const)
  process.on(signal, () => process.exit(code))

const server = await createServer({
  configFile: false,
  root: process.cwd(),
  cacheDir: VITE_CACHE,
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
export const ROADMAP = `${VAULT}/TODO.md`
const roadmapWas = readFileSync(ROADMAP, "utf8")

/** A note this check creates. */
export const PROBE = "browser-check-probe"
export const probeFile = `${VAULT}/${PROBE}.md`

const failures: string[] = []
export const check = (ok: boolean, label: string, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail && `  ${detail}`}`)
  if (!ok) failures.push(label)
}

export const browser = await chromium.launch({
  executablePath: CHROME,
  env: { ...process.env, TMPDIR: chromeTmp },
})

/**
 * Have `p` load once more what it has not loaded in time. Now and then a page
 * does not load, in CI too, for a reason not known (2026-12-26), and the whole
 * group ended there. This says so, with the requests that had not finished,
 * which the server may have answered all the same: Chromium has been seen to
 * stand still for seconds after it did. A page that does not load the second
 * time either still fails.
 */
const loadsAgain = (p: Page) => {
  const unfinished = new Set<Request>()
  p.on("request", (request) => unfinished.add(request))
  for (const ended of ["requestfinished", "requestfailed"] as const)
    p.on(ended, (request) => unfinished.delete(request))

  const twice = async <T>(what: string, load: () => Promise<T>, before = async () => {}) => {
    try {
      return await load()
    } catch (err) {
      if (!(err instanceof errors.TimeoutError)) throw err
      const waiting = [...unfinished].map((request) => request.url()).join(", ")
      console.log(`SLOW  ${what} did not load, and is loaded again; not finished: ${waiting || "nothing"}`)
      await before()
      return load()
    }
  }
  const goto = p.goto.bind(p)
  const reload = p.reload.bind(p)
  // From an empty page, as going to the address it is at already would only
  // move within the page. The page may arrive just then after all, which
  // interrupts going there, so that is tried once more.
  const leave = async () => void (await goto("about:blank").catch(() => goto("about:blank")))
  p.goto = (url, options) => twice(url, () => goto(url, options), leave)
  p.reload = (options) => twice(p.url(), () => reload(options))
}
browser.on("context", (context) => context.on("page", loadsAgain))

export const page = await browser.newPage({ viewport: { width: 900, height: 1000 } })
// Nothing off this machine is fetched: a link opened in a new tab gets an
// empty page at once. A real one there could take longer than the popup
// checks wait, and with it left open the page under test gets two frames a
// second, which halts the tree's scrolling at its edge.
await page.context().route(/^https?:\/\/(?!127\.0\.0\.1[:/])/, (route) =>
  route.fulfill({ contentType: "text/html", body: "" }),
)
export const pageErrors: string[] = []
page.on("pageerror", (e) => pageErrors.push(String(e)))

/**
 * Mod-O, then wait until the switcher's field has the keyboard. A fixed pause
 * is not enough on a slow machine: whatever is typed before the switcher opens
 * goes into the note underneath, and autosave keeps it.
 */
export const openSwitcher = async () => {
  await page.keyboard.press("Control+o")
  await page.waitForSelector(".nib-switcher-input:focus")
}

/**
 * How long the checks wait for what a save, a move or a load brings about.
 * The vault flushes each save to the disk, which takes many seconds when other
 * programs keep the disk busy. Only a check that fails waits this long.
 */
export const LIMIT = 30_000

/** Wait for `file` to hold `text`, for up to `ms`; the save goes out after a debounce. */
export const diskHolds = async (file: string, text: string, ms = LIMIT) => {
  const until = Date.now() + ms
  while (Date.now() < until) {
    if (existsSync(file) && readFileSync(file, "utf8") === text) return true
    await page.waitForTimeout(100)
  }
  return false
}

/**
 * Note the folders the tree marks from here on, and return what reads their
 * names. The mark lasts 1.4 s, which a look from here can miss on a slow
 * machine, so the page notes each as it appears.
 */
export const watchMarks = async () => {
  await page.evaluate(() => {
    const w = window as any
    w.__markWatch?.disconnect()
    const marked = new Set<string>()
    w.__marked = marked
    w.__markWatch = new MutationObserver(() => {
      for (const row of document.querySelectorAll(".nib-tree-dir.is-revealed")) marked.add(row.textContent ?? "")
    })
    w.__markWatch.observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ["class"] })
  })
  return (): Promise<string[]> => page.evaluate(() => [...(window as any).__marked])
}

/**
 * The waits below, for the page `p`, which they watch from the moment this is
 * called: call it before the page loads anything. `page`'s are the ones
 * named at the top level; a page of its own, such as the phone's, gets its
 * own with `const { settled, ... } = waitsOn(other)`.
 */
export const waitsOn = (p: Page) => {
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
   * the checks it was called from, but a helper that awaited something first
   * has lost its caller, so then only the helper's own line. For a check that
   * something does not happen, wait for what does happen and then for
   * `settled()`, whose quiet moment would see a stray write or open.
   */
  const until = async (test: () => boolean | Promise<boolean>, ms = LIMIT) => {
    const from = (new Error().stack ?? "")
      .split("\n")
      .slice(2)
      .flatMap((frame) => frame.match(/browser\/(\w+\.ts:\d+)/)?.[1] ?? [])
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

  // The page's own count as well: on a busy machine Playwright can tell of a
  // call later than the quiet moment below lasts, and the page knows at once.
  void p.addInitScript(() => {
    const w = window as any
    const real = window.fetch
    w.__vaultCalls = 0
    window.fetch = async (...call) => {
      if (!String(call[0]).includes("/api/")) return real(...call)
      w.__vaultCalls++
      try {
        return await real(...call)
      } finally {
        w.__vaultCalls--
      }
    }
  })
  // Fails after `ms`: a page that hangs does not answer, and `evaluate` has no
  // limit of its own.
  const pageCalls = async (ms: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error("the page did not answer")), ms)
    })
    try {
      return await Promise.race([p.evaluate(() => ((window as any).__vaultCalls as number) ?? 0), late])
    } finally {
      clearTimeout(timer)
    }
  }

  /**
   * Wait until what the page set off has landed: what was typed is written,
   * and no call to the vault, such as a move and the reading of the tree after
   * it, has been under way for a moment. The status line says "unsaved" from
   * the first keystroke until the write after the debounce is done. Gives up
   * after `ms`, so the check after it is the one that fails, and says so, so
   * that a wait that has turned into a fixed one shows. Not for a read a check
   * holds on purpose, which keeps a call open.
   */
  const settled = async (ms = LIMIT) => {
    const end = Date.now() + ms
    await p
      .waitForFunction(() => document.querySelector("#status")?.getAttribute("data-state") !== "pending", null, {
        timeout: ms,
      })
      .catch(() => {})
    // Counted from now as well: what was just pressed may not have called yet.
    const from = Date.now()
    let inPage = 0
    const quiet = await poll(
      // The page is asked first, so that a call it has ended is one heard of here.
      async () => {
        inPage = await pageCalls(Math.max(end - Date.now(), 0))
        return inPage === 0 && vaultCalls === 0 && Date.now() - Math.max(vaultCalled, from) >= 150
      },
      Math.max(end - Date.now(), 0),
    )
    if (!quiet) console.log(`settled() gave up after ${ms} ms with ${Math.max(vaultCalls, inPage)} vault calls under way`)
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
  const indexed = async (path: string, gone = false, ms = LIMIT) => {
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
  const arrived = async (test: () => boolean | Promise<boolean>, ms = LIMIT) => {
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

  /**
   * Wait for `n` frames to be drawn: for a check that something does not
   * happen in the frames after an event, such as a scroll that should have
   * stopped, and for what the page does in a frame of its own.
   */
  const frames = (n = 3) =>
    p.evaluate(
      (n) =>
        new Promise<void>((done) => {
          const next = (left: number) => (left ? requestAnimationFrame(() => next(left - 1)) : done())
          next(n)
        }),
      n,
    )

  /**
   * Wait until the note at `path` is the one in the editor, with the cursor in
   * it, and what opening it set off has landed: what is typed next goes into it.
   * The address is not enough, since it changes before the note is read.
   */
  const noteOpen = (path: string) =>
    arrived(
      async () =>
        hashOf(p) === path &&
        (await p.evaluate(
          (title) =>
            document.querySelector<HTMLInputElement>("#note-title")?.value === title &&
            (window as any).__view.hasFocus,
          path.split("/").pop()!.replace(/\.md$/, ""),
        )),
    )

  return { until, settled, indexed, arrived, noteOpen, caretStill, listStill, frames }
}
export const { until, settled, indexed, arrived, noteOpen, caretStill, frames } = waitsOn(page)

/**
 * The mouse cursor `found` shows. Playwright finds an element in one step and
 * reads from it in the next, and one that was drawn again in between is no
 * longer in the page and has no style, so this looks again until it has one.
 */
export const cursorOf = async (found: Locator) => {
  let cursor = ""
  await until(async () => (cursor = await found.evaluate((el) => getComputedStyle(el).cursor)) !== "")
  return cursor
}

/** The text of the note in the editor. */
export const docNow = (): Promise<string> => page.evaluate(() => (window as any).__view.state.doc.toString())
/**
 * Check that the note's text comes to be `want`, after a key or a paste the
 * editor turns into a change.
 */
export const checkDoc = async (want: string, label: string) => {
  await until(async () => (await docNow()) === want)
  const doc = await docNow()
  check(doc === want, label, JSON.stringify(doc))
}

/** The note the address of `p` names. */
export const hashOf = (p: Page) => decodeURIComponent(p.url().split("#")[1] ?? "")
/** The note the address names. */
export const hashNow = () => hashOf(page)
/** Where the bar on the keyboard ends, in `p`. */
export const barBottom = (p: Page) =>
  p.locator("#keybar").evaluate((el) => Math.round(el.getBoundingClientRect().bottom))
/** The path of the note in the tab showing, when there are tabs. */
export const activeTitle = () =>
  page.evaluate(() => document.querySelector(".nib-tab.is-active .nib-tab-label")?.getAttribute("title"))
/** The text of the first element `selector` finds, without waiting for one. */
export const textOf = (selector: string) => page.evaluate((s) => document.querySelector(s)?.textContent, selector)
type Rgb = [number, number, number]

/**
 * The colour of the text of everything `selector` finds, and of what is
 * painted behind it, with see-through backgrounds laid over those below.
 */
export const coloursOf = (selector: string) =>
  page.evaluate((selector) => {
    const canvas = new OffscreenCanvas(1, 1).getContext("2d", { willReadFrequently: true })!
    const laid = (colours: string[]) => {
      for (const colour of ["white", ...colours]) {
        canvas.fillStyle = colour
        canvas.fillRect(0, 0, 1, 1)
      }
      return [...canvas.getImageData(0, 0, 1, 1).data].slice(0, 3) as [number, number, number]
    }
    const behind = (el: Element | null): string[] =>
      el ? [...behind(el.parentElement), getComputedStyle(el).backgroundColor] : []
    return [...document.querySelectorAll(selector)].map((el) => {
      const under = behind(el)
      return { text: laid([...under, getComputedStyle(el).color]), background: laid(under) }
    })
  }, selector)

/** The contrast of two colours as WCAG counts it, from 1 to 21. */
export const contrast = (a: Rgb, b: Rgb) => {
  const luminance = (rgb: Rgb) => {
    const [r, g, b] = rgb.map((n) => {
      const c = n / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
  }
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p)
  return Math.round(((x! + 0.05) / (y! + 0.05)) * 100) / 100
}

/** The lowest contrast of text with what is behind it. Nothing found is no contrast, not a pass. */
export const textContrast = async (selector: string) => {
  const found = await coloursOf(selector)
  return found.length ? Math.min(...found.map(({ text, background }) => contrast(text, background))) : 0
}

/** The notes the sidebar shows, those linking to the open one included. */
export const treeFiles = () => page.locator(".nib-tree-file").allTextContents()

/** Wait until `name` is what Enter would pick in the palette. */
export const offered = (name: string) => until(async () => (await textOf(".nib-switcher-item.is-active")) === name)
/** What the menu at the pointer offers, once it is up. */
export const menuItems = async () => {
  await until(async () => (await page.locator(".nib-menu-item").count()) > 0)
  return page.locator(".nib-menu-item").allTextContents()
}
/** Close tabs until the strip goes, which it does with one note left. */
export const closeTabs = async () => {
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
export const pastes = (): Promise<number> =>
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
// The editor is there before its first note is read.
await settled()

// Today's note, as the app names it: off the local clock, not off UTC.
const pad = (part: number) => String(part).padStart(2, "0")
const now = new Date()
export const TODAY = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
export const dailyDir = `${VAULT}/Daily`
export const dailyFile = `${dailyDir}/${TODAY}.md`
/**
 * The checks of today's note write it more than once. The vault has no `Daily`
 * folder, so take away the one each makes, and the next starts without it.
 */
export const clearDaily = () => rmSync(dailyDir, { recursive: true, force: true })

/**
 * What every group ends with: the roadmap is as it was, the browser and the
 * server are closed, and the process ends with whether any check failed.
 */
export const finish = async (): Promise<never> => {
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
}
