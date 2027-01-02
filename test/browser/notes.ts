/**
 * Browser checks of finding, making and keeping notes: backlinks, search, the
 * note started with, today's note, changes made outside the app, the path
 * above the note, images and tags.
 */
import {
  chmodSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs"
import type { Request, Route } from "playwright"
import {
  APP_URL,
  VAULT,
  LIMIT,
  ROADMAP,
  check,
  page,
  browser,
  pageErrors,
  waitsOn,
  openSwitcher,
  cursorOf,
  coloursOf,
  contrast,
  textContrast,
  watchMarks,
  diskHolds,
  until,
  settled,
  indexed,
  arrived,
  noteOpen,
  caretStill,
  hashNow,
  hashOf,
  docNow,
  activeTitle,
  textOf,
  pastes,
  TODAY,
  dailyFile,
  clearDaily,
  frames,
  finish,
} from "./setup.ts"
import { cursorBelowBars } from "../phone.ts"

/** What has the keyboard, by its class. */
const focusedClass = () => page.evaluate(() => document.activeElement?.className ?? "")
/** Wait until the question Mod-N asks has the keyboard. */
const askOpen = () => until(async () => (await focusedClass()) === "nib-ask-field")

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
await until(() => page.evaluate(() => !!document.activeElement?.closest(".nib-search")))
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
  await page.keyboard.press("ArrowDown")
  await until(async () => (await textOf(".nib-search-hit.is-active")) === (await searchHits.nth(1).textContent()))
  // Then a few frames, in which a pointer that took the highlight back would.
  await frames()
  check(
    (await page.locator(".nib-search-hit.is-active").textContent()) === (await searchHits.nth(1).textContent()),
    "a resting pointer leaves the search highlight to the keyboard",
  )
  const box = (await searchHits.nth(0).boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2 + 2, { steps: 2 })
  await until(async () => (await textOf(".nib-search-hit.is-active")) === (await searchHits.nth(0).textContent()))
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
  await noteOpen(`${LINKER}.md`)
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

  const backlinkCursor = await cursorOf(page.locator(".nib-backlinks .nib-tree-file", { hasText: LINKER }))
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
// The cursor put back and the note scrolled, then the scroll settled.
await until(() =>
  page.evaluate(
    (marker) => {
      const view = (window as any).__view
      return view.state.selection.main.head === marker && (window.scrollY || view.scrollDOM.scrollTop) > 0
    },
    marker,
  ),
)
await caretStill()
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
    await frames(1)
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
    await until(async () => (await scrollY()) > 100)
    const dragged = await scrollY()
    check(dragged > 100, "and moving below it scrolls the note down", `${dragged}px`)
    await page.mouse.up({ button: "middle" })
    await until(async () => (await marked()) === 0)
    const released = await scrollY()
    await frames(5)
    check((await marked()) === 0, "letting go after moving ends it")
    check((await scrollY()) === released, "and the note stops", `${released} then ${await scrollY()}`)

    // Clicked in place: it stays on until Escape.
    await top()
    await page.mouse.move(margin.x, margin.y)
    await page.mouse.click(margin.x, margin.y, { button: "middle" })
    await until(async () => (await marked()) === 1)
    check((await marked()) === 1, "a middle click in the margin keeps it on")
    await page.mouse.move(margin.x, margin.y + 150, { steps: 5 })
    await until(async () => (await scrollY()) > 100)
    const down = await scrollY()
    check(down > 100, "and scrolls with the pointer below the marker", `${down}px`)
    await page.mouse.move(margin.x, margin.y - 150, { steps: 5 })
    // It went on down until the pointer was above, so how long it takes to
    // be back past where it was read is not fixed.
    await until(async () => (await scrollY()) < down)
    check((await scrollY()) < down, "and back up with it above", `${down} then ${await scrollY()}`)
    await page.keyboard.press("Escape")
    await until(async () => (await marked()) === 0)
    const escaped = await scrollY()
    await frames(5)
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
    await until(async () => (await marked()) === 0)
    check(slow >= 8 && slow < 50, "a pointer just past the still zone scrolls slowly", `${slow}px in a second`)

    // The press that ends it does nothing else: the caret stays put.
    await top()
    const caret = await page.evaluate(() => (window as any).__view.state.selection.main.head)
    await page.mouse.click(margin.x, margin.y, { button: "middle" })
    await until(async () => (await marked()) === 1)
    // The press that ends it is listened for from a timer the starting press
    // sets, and Chromium runs input before timers: wait for one set after it.
    await page.evaluate(() => new Promise((done) => setTimeout(done)))
    const line = await page.evaluate(() => {
      const box = document.querySelectorAll<HTMLElement>(".cm-line")[3]?.getBoundingClientRect()
      return box ? { x: box.left + 30, y: box.top + box.height / 2 } : null
    })
    if (line) await page.mouse.click(line.x, line.y)
    await until(async () => (await marked()) === 0)
    await frames()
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
  await until(async () => (await pastes()) > pastesBeforeText)
  await frames()
  check(inText !== null && (await marked()) === 0, "a middle click in the text starts no autoscroll")
  check((await pastes()) === pastesBeforeText + 1, "and pastes", `${(await pastes()) - pastesBeforeText} pastes`)

  // WebKit can draw the note some rows from where it is laid out after a turn
  // of the wheel, until it is told where the page is (`src/scrollSync.ts`).
  // Chromium has no such fault, so this sees only that the page tells it, once
  // the wheel is at rest, and that it leaves the note where it was.
  await top()
  await page.evaluate(() => {
    const seen = { told: [] as number[][], scrolled: 0 }
    ;(window as any).__sync = seen
    addEventListener("scroll", () => (seen.scrolled = performance.now()))
    const scrollTo = window.scrollTo.bind(window) as (...to: unknown[]) => void
    ;(window as any).__scrollTo = window.scrollTo
    ;(window as any).scrollTo = (...to: number[]) => {
      seen.told.push([to[1], window.scrollY, Math.round(performance.now() - seen.scrolled)])
      scrollTo(...to)
    }
  })
  await page.mouse.move(450, 500)
  for (let i = 0; i < 4; i++) await page.mouse.wheel(0, 120)
  const told = () => page.evaluate(() => (window as any).__sync.told as number[][])
  await until(async () => (await told()).length > 0)
  await frames()
  const sync = await told()
  const cameToRest = await scrollY()
  check(
    sync.length === 1 && cameToRest > 0 && sync[0][0] === sync[0][1] && sync[0][0] === cameToRest && sync[0][2] >= 150,
    "a turn of the wheel ends with the engine told where the page is",
    JSON.stringify({ sync, cameToRest }),
  )
  await page.evaluate(() => void (window.scrollTo = (window as any).__scrollTo))

  await page.evaluate(() => (window as any).__view.focus())
  await cursorBelowBars(page, check, "on a desktop")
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
  await noteOpen(`${MARGIN}.md`)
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
  await until(() =>
    page.evaluate(() => {
      const view = (window as any).__view
      return view.hasFocus && view.state.selection.main.head === view.state.doc.length
    }),
  )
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
  await until(() =>
    page.evaluate(() => {
      const view = (window as any).__view
      return view.state.selection.main.head === view.state.doc.line(2).from
    }),
  )
  const beside = await page.evaluate(() => {
    const view = (window as any).__view
    return { head: view.state.selection.main.head, want: view.state.doc.line(2).from }
  })
  check(beside.head === beside.want, "clicking beside a line goes to that line", `${beside.head} vs ${beside.want}`)

  // The title is not margin: it has its own idea of what a click means.
  await page.locator("#note-title").click()
  await until(() => page.evaluate(() => document.activeElement?.id === "note-title"))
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
  await askOpen()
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
  await askOpen()
  await page.keyboard.press("Escape")
  await until(async () => !(await page.locator(".nib-ask-field").isVisible()))
  await settled()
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
/** Whether the note showing is the one called `name`. */
const titled = async (name: string) => (await page.title()) === `nib - ${name}`
try {
  await openSwitcher()
  await page.keyboard.type(`${MADE_DIR}/first`)
  await page.keyboard.press("Enter")
  // Waiting for the note itself, here and below: under load the pause between
  // writing a note and opening it can outlast what settled() waits for.
  await arrived(() => titled("first"))

  await page.keyboard.press("Control+n")
  await askOpen()
  const asked = await page.locator(".nib-confirm-text").textContent()
  check(asked === `New note in ${MADE_DIR}`, "Mod-N offers the folder being worked in", String(asked))

  await page.keyboard.type("second")
  await page.keyboard.press("Enter")
  await arrived(() => titled("second"))
  check(existsSync(`${madeDir}/second.md`), "and writes the note beside the first")

  // Holding the modifier over the answer keeps the note it was asked from.
  // A single note shows no strip at all, so the check is what the strip says
  // rather than how much longer it got.
  await page.keyboard.press("Control+n")
  await askOpen()
  await page.keyboard.type("third")
  await page.keyboard.press("Control+Enter")
  await arrived(() => titled("third"))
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
  await askOpen()
  await page.keyboard.type(MADE_ROOT)
  await page.keyboard.press("Shift+Tab")
  await page.keyboard.press("Enter")
  await until(async () => (await page.locator(".nib-switcher-item").count()) > 0)
  const offered = await page.locator(".nib-switcher-item").allTextContents()
  check(
    offered[0] === MADE_DIR && offered.includes("/") && !(await page.locator(".nib-ask").count()),
    "Shift-Tab and Enter on the folder open the folders, the current one first",
    JSON.stringify(offered.slice(0, 3)),
  )
  await page.keyboard.press("Escape")
  await askOpen()
  check(
    (await page.locator(".nib-ask .nib-confirm-text").textContent()) === `New note in ${MADE_DIR}` &&
      (await page.locator(".nib-ask-field").inputValue()) === MADE_ROOT &&
      (await page.evaluate(() => document.activeElement?.className)) === "nib-ask-field",
    "Escape in the folders asks again where it was, with the name kept",
  )

  // Picking the root puts the note there, not beside the one showing.
  await page.locator(".nib-ask-where").click()
  await page.locator(".nib-switcher-item", { hasText: /^\/$/ }).click()
  await askOpen()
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

/** Hold every read of the index from now on, until `release`. */
async function holdIndex() {
  let release = () => {}
  const released = new Promise<void>((resolve) => (release = resolve))
  const held = { reads: 0, release, stop: async () => {} }
  const hold = async (route: Route) => {
    held.reads++
    const response = await route.fetch()
    await released
    await route.fulfill({ response })
  }
  await page.route("**/api/index", hold)
  held.stop = async () => {
    release()
    await page.unroute("**/api/index", hold)
  }
  return held
}

// A new note opens once it is written, while the walk of the vault after it is
// still under way: on a busy disk, or a phone's storage, that walk takes
// seconds. Every read of the index from then on is held until the note shows.
const BEFORE_INDEX = "browser-check-before-index"
const beforeIndex = `${VAULT}/${BEFORE_INDEX}.md`
{
  let index: Awaited<ReturnType<typeof holdIndex>> | undefined
  try {
    // Held only once the palette is open, which waits for a read under way.
    await openSwitcher()
    await page.keyboard.type(BEFORE_INDEX)
    const held = (index = await holdIndex())
    await page.keyboard.press("Enter")
    const opened = await until(async () => (await titled(BEFORE_INDEX)) && held.reads > 0)
    await page.keyboard.type("written early")
    check(
      opened && existsSync(beforeIndex) && held.reads > 0,
      "a new note opens once written, before the vault has been read again",
      `opened: ${opened}; index reads held: ${held.reads}`,
    )
    held.release()
    await settled()
    check(
      readFileSync(beforeIndex, "utf8") === "written early" &&
        (await page.locator(`.nib-tree-file[data-path="${BEFORE_INDEX}.md"]`).count()) === 1,
      "and what was typed meanwhile is saved, the note in the tree once the read lands",
      JSON.stringify(existsSync(beforeIndex) ? readFileSync(beforeIndex, "utf8") : null),
    )
  } finally {
    await index?.stop()
    if (existsSync(beforeIndex)) unlinkSync(beforeIndex)
  }
}

// Asked for again before that walk is done, today's note is opened as it is,
// though the index does not have it yet.
{
  const goToRoadmap = async () => {
    await page.locator('.nib-tree-file[data-path="TODO.md"]').click()
    return until(() => titled("TODO"))
  }
  await goToRoadmap()
  await settled()
  const index = await holdIndex()
  try {
    await page.keyboard.press("Control+d")
    await until(() => titled(TODAY))
    await page.keyboard.type("the first thing")
    await until(() => existsSync(dailyFile) && readFileSync(dailyFile, "utf8") === "the first thing")
    const left = await goToRoadmap()
    await page.keyboard.press("Control+d")
    const back = await until(() => titled(TODAY))
    const shown = await docNow()
    check(
      left && back && index.reads > 0 && shown === "the first thing",
      "Mod-D again before the vault has been read opens today's note as it is",
      `left: ${left}; back: ${back}; shows ${JSON.stringify(shown)}; status: ${await textOf("#status")}`,
    )
    await page.keyboard.press("Control+End")
    await page.keyboard.type(", and more")
    index.release()
    await settled()
    check(
      readFileSync(dailyFile, "utf8") === "the first thing, and more" &&
        (await page.locator(".nib-ask").count()) === 0,
      "and it is saved without asking whose to keep",
      JSON.stringify(readFileSync(dailyFile, "utf8")),
    )
  } finally {
    await index.stop()
    clearDaily()
  }

  // On a disk where case does not count in a name, the vault refuses a note
  // that differs from another only in that. Stood in for here, as the disk
  // may well tell them apart.
  await goToRoadmap()
  await settled()
  const refuse = (route: Route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 409, body: "" }) : route.continue()
  await page.route("**/api/file?path=todo.md", refuse)
  try {
    await page.keyboard.press("Control+n")
    await askOpen()
    await page.keyboard.type("todo")
    await page.keyboard.press("Enter")
    const refused = await until(async () => (await page.locator("#status").getAttribute("data-state")) === "error")
    check(
      refused && (await titled("TODO")),
      "a new note whose name is another's but for case is refused, not opened as a second one",
      `refused: ${refused}; ${await activeTitle()}; status: ${await textOf("#status")}`,
    )
  } finally {
    await page.unroute("**/api/file?path=todo.md", refuse)
  }
}

// Mod-D writes today's note and opens it: `Daily/YYYY-MM-DD.md`, named off
// the local clock rather than off UTC, which names the wrong day either side
// of midnight.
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
  await settled()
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
  // Until the last one is shown, and what it set off has gone out.
  await noteOpen("TODO.md")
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
  await page.locator(".nib-tree-dir", { hasText: "inner" }).first().click()
  await until(() => page.locator(".nib-tree-file", { hasText: "dropped" }).first().isVisible())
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
const treeHasSoon = (name: string) =>
  until(async () => (await page.locator(".nib-tree-file").allTextContents()).includes(name))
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
  await diskHolds(raceFile, "one")
  await settled()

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

// A note another program writes to while it is on its way was shown as it had
// been read, from before the write, until something else changed it. The same
// for one that did not exist when it was read, shown empty. Written to once
// more while it is read again, it has to show that too: with both reads under
// way at once, the later one's answer was dropped.
const STALE = "browser-check-stale"
const staleFile = `${VAULT}/${STALE}.md`
const staleBeside = `${VAULT}/${STALE}-beside.md`
let staleRead = { start: Promise.resolve(false), release: () => {} }
let staleAgain = staleRead
let staleLast = staleRead
try {
  for (const [what, before] of [
    ["a note written to by another program while it is read", "as it was\n"],
    ["a note made by another program while it is opened", null],
  ] as const) {
    if (before !== null) {
      writeFileSync(staleFile, before)
      await page.locator(".nib-tree-file", { hasText: STALE }).first().waitFor({ timeout: 10000 })
    }
    staleRead = holdNextRead(STALE)
    await page.evaluate((note) => (location.hash = encodeURIComponent(note)), `${STALE}.md`)
    check(await staleRead.start, `${what} is on its way`)
    writeFileSync(staleFile, "written meanwhile\n")
    // A note new to the tree shows there only once the reports before it, the
    // write's among them, are dealt with.
    writeFileSync(staleBeside, "beside\n")
    await page.locator(".nib-tree-file", { hasText: `${STALE}-beside` }).waitFor({ timeout: 10000 })
    staleAgain = holdNextRead(STALE)
    staleRead.release()
    check(await staleAgain.start, `${what} is read again`)
    staleLast = holdNextRead(STALE)
    writeFileSync(staleFile, "written once more\n")
    // Time for a read of that to begin beside the one held, which it should not.
    await Promise.race([staleLast.start, page.waitForTimeout(1500)])
    staleAgain.release()
    check(
      await until(async () => (await docNow()) === "written meanwhile\n"),
      `${what} shows what was written`,
      JSON.stringify(await docNow()),
    )
    staleLast.release()
    check(
      await until(async () => (await docNow()) === "written once more\n"),
      `${what} shows what was written while it was read again`,
      JSON.stringify(await docNow()),
    )
    await page.evaluate(() => (location.hash = "TODO.md"))
    await until(async () => (await page.evaluate(() => location.hash)) === "#TODO.md" && (await docNow()) !== "written once more\n")
    await settled()
    for (const file of [staleFile, staleBeside]) unlinkSync(file)
    await page.locator(".nib-tree-file", { hasText: STALE }).first().waitFor({ state: "detached", timeout: 10000 })
  }
} finally {
  for (const read of [staleRead, staleAgain, staleLast]) read.release()
  for (const file of [staleFile, staleBeside]) if (existsSync(file)) unlinkSync(file)
}

// A question asked, or search opened, while a note is still on its way keeps
// the keyboard when the note arrives. The note took it, and the name being
// typed went into its text.
const LATE = "browser-check-late"
const lateText = "late to arrive\n"
let lateRead = { start: Promise.resolve(false), release: () => {} }
const editorText = () => page.evaluate(() => (window as any).__view.state.doc.toString() as string)
const editorFocused = () => page.evaluate(() => (window as any).__view.hasFocus as boolean)
for (const [what, keys, field] of [
  ["the question Mod-N asks", "Control+n", ".nib-ask-field"],
  ["search", "Control+Shift+f", ".nib-search input"],
]) {
  const name = `${LATE}-${keys === "Control+n" ? "ask" : "search"}`
  const file = `${VAULT}/${name}.md`
  writeFileSync(file, lateText)
  try {
    await page.locator(".nib-tree-file", { hasText: name }).first().waitFor({ timeout: 10000 })
    lateRead = holdNextRead(name)
    await openSwitcher()
    await page.keyboard.type(name)
    await page.keyboard.press("Enter")
    check(await lateRead.start, `a note is on its way when ${what} opens`)
    await page.keyboard.press(keys)
    await page.locator(field).waitFor({ timeout: 5000 })
    lateRead.release()
    const arrived = await until(async () => (await editorText()) === lateText)
    await frames()
    await page.keyboard.type("typed")
    check(
      arrived && (await page.locator(field).inputValue()) === "typed" && (await editorText()) === lateText,
      `${what} keeps the keyboard when the note arrives`,
      JSON.stringify([await page.locator(field).inputValue(), await editorText()]),
    )
    await page.keyboard.press("Escape")
    check(await until(editorFocused), `and dismissing ${what} gives the note the keyboard`)
  } finally {
    lateRead.release()
    if (await page.locator(field).isVisible()) await page.keyboard.press("Escape")
    await settled()
    if (existsSync(file)) unlinkSync(file)
  }
}

// The title and the tree's filter keep the keyboard too when they are gone to
// while a note is on its way, and a title being edited stays that of the note
// it was clicked for. It was taken for the new note's, which got its name.
const NAMED = "browser-check-named"
// One for each time a note is held on its way, as one open already is not read.
const NEXT = ["a", "b", "c", "d"].map((name) => `browser-check-next-${name}`)
const namedDir = `${VAULT}/${NAMED}`
const titleField = page.locator("#note-title")
const filterInput = page.locator(".nib-tree-filter")
const focusedOn = (selector: string) =>
  page.evaluate((s) => document.activeElement?.matches(s) === true, selector)
const goToNote = (path: string) =>
  page.evaluate((p) => void (location.hash = encodeURIComponent(`${p}.md`)), path)
/** The files of this section, to tell what was renamed. */
const namedFiles = () =>
  [...readdirSync(namedDir), ...readdirSync(VAULT).filter((file) => file.startsWith("browser-check-next-")).sort()]
    .map((file) => file.replace(/\.md$/, ""))
    .join()
/** What they are when only the one in the folder was renamed. */
const onlyNamed = (name: string) => [name, ...NEXT].join()
const openNamed = async (name: string) => {
  await goToNote(`${NAMED}/${name}`)
  await until(async () => (await docNow()) === "named\n" && (await titleField.inputValue()) === name)
  await settled()
}
let nextRead = { start: Promise.resolve(false), release: () => {} }
mkdirSync(namedDir)
writeFileSync(`${namedDir}/one.md`, "named\n")
for (const name of NEXT) writeFileSync(`${VAULT}/${name}.md`, "next\n")
try {
  await indexed(`${NAMED}/one.md`)
  for (const name of NEXT) await indexed(`${name}.md`)

  // Gone to while the next note is read.
  await openNamed("one")
  nextRead = holdNextRead(NEXT[0])
  await goToNote(NEXT[0])
  check(await nextRead.start, "a note is on its way when the title is clicked")
  await titleField.fill("tw")
  nextRead.release()
  await until(async () => (await docNow()) === "next\n")
  await frames()
  await page.keyboard.type("o")
  check(
    (await focusedOn("#note-title")) && (await titleField.inputValue()) === "two" && (await docNow()) === "next\n",
    "the title keeps the keyboard when the note arrives",
    JSON.stringify([await titleField.inputValue(), await docNow()]),
  )
  await page.keyboard.press("Enter")
  await until(async () => existsSync(`${namedDir}/two.md`))
  await settled()
  check(namedFiles() === onlyNamed("two"), "and renames the note it was the title of", namedFiles())
  check(
    await until(async () => (await titleField.inputValue()) === NEXT[0]),
    "and then names the note showing",
    await titleField.inputValue(),
  )

  // Entered before the next note is there.
  await openNamed("two")
  nextRead = holdNextRead(NEXT[1])
  await goToNote(NEXT[1])
  check(await nextRead.start, "a note is on its way when a title is entered")
  await titleField.fill("three")
  await page.keyboard.press("Enter")
  await until(async () => existsSync(`${namedDir}/three.md`))
  nextRead.release()
  await until(async () => (await docNow()) === "next\n" && (await titleField.inputValue()) === NEXT[1])
  await settled()
  check(
    namedFiles() === onlyNamed("three") && (await titleField.inputValue()) === NEXT[1],
    "a title entered while the next note is read renames the note it was the title of",
    namedFiles(),
  )

  // Left by going to another note, with nothing slow about it.
  await openNamed("three")
  await titleField.click()
  await goToNote(NEXT[1])
  await until(async () => (await docNow()) === "next\n" && (await editorFocused()))
  await settled()
  check(
    namedFiles() === onlyNamed("three") && (await titleField.inputValue()) === NEXT[1],
    "going to another note from a title left as it was renames nothing",
    namedFiles(),
  )
  await openNamed("three")
  await titleField.fill("four")
  await goToNote(NEXT[1])
  await until(async () => (await docNow()) === "next\n" && (await editorFocused()))
  await until(async () => existsSync(`${namedDir}/four.md`))
  await settled()
  check(
    namedFiles() === onlyNamed("four") && (await titleField.inputValue()) === NEXT[1],
    "and from an edited one renames the note it was the title of",
    namedFiles(),
  )

  // Gone back to while its note is still being renamed, with links to look
  // through: it keeps the keyboard, and goes on from the new name.
  await openNamed("four")
  let renameHeld = () => {}
  const renameGoesOn = new Promise<void>((resolve) => (renameHeld = resolve))
  const holdRename = async (route: Route) => {
    await renameGoesOn
    await route.continue()
  }
  await page.route("**/api/rename", holdRename)
  try {
    await titleField.fill("five")
    const asked = page.waitForRequest("**/api/rename", { timeout: 5000 })
    await page.keyboard.press("Enter")
    await asked
    await titleField.click()
    renameHeld()
    await until(async () => (await hashNow()) === `${NAMED}/five.md`)
    await settled()
    check(await focusedOn("#note-title"), "a title gone back to during its rename keeps the keyboard")
    await titleField.fill("six")
    await page.keyboard.press("Enter")
    await until(async () => existsSync(`${namedDir}/six.md`))
    await settled()
    check(
      namedFiles() === onlyNamed("six") && (await titleField.inputValue()) === "six",
      "and what is entered there renames the note under its new name",
      JSON.stringify([await titleField.inputValue(), namedFiles()]),
    )
  } finally {
    renameHeld()
    await page.unroute("**/api/rename", holdRename)
  }

  // Had when the next note was asked for, left, and gone back to.
  await openNamed("six")
  await titleField.click()
  nextRead = holdNextRead(NEXT[3])
  await goToNote(NEXT[3])
  check(await nextRead.start, "a note is on its way when the title is left and gone back to")
  await titleField.blur()
  await titleField.click()
  nextRead.release()
  await until(async () => (await docNow()) === "next\n")
  await frames()
  check(await focusedOn("#note-title"), "a title gone back to keeps the keyboard when the note arrives")
  await page.keyboard.press("Escape")

  // The tree's filter.
  await openNamed("six")
  nextRead = holdNextRead(NEXT[2])
  await goToNote(NEXT[2])
  check(await nextRead.start, "a note is on its way when the tree is filtered")
  await page.locator('[aria-label="Filter the tree"]').click()
  await filterInput.waitFor({ timeout: 5000 })
  await page.keyboard.type("ne")
  nextRead.release()
  await until(async () => (await docNow()) === "next\n")
  await frames()
  await page.keyboard.type("xt")
  check(
    (await filterInput.inputValue()) === "next" && (await docNow()) === "next\n",
    "the tree's filter keeps the keyboard when the note arrives",
    JSON.stringify([await filterInput.inputValue(), await docNow()]),
  )
  await openNamed("six")
  check(await editorFocused(), "and gives it up to a note opened from there")

  // Opened again by its old name while its rename is under way: its file has
  // moved, and nib has not heard so yet.
  let answerHeld = () => {}
  const answered = new Promise<void>((resolve) => (answerHeld = resolve))
  const holdAnswer = async (route: Route) => {
    const response = await route.fetch()
    await answered
    await route.fulfill({ response })
  }
  /** Go to a note, and wait until nib has what the vault says of it. */
  const readNamed = async (name: string) => {
    const read = page.waitForResponse(
      (answer) => new URL(answer.url()).searchParams.get("path") === `${NAMED}/${name}.md`,
      { timeout: 5000 },
    )
    await goToNote(`${NAMED}/${name}`)
    await (await read).finished()
    await frames()
  }
  await page.route("**/api/rename", holdAnswer)
  try {
    await titleField.fill("seven")
    await page.keyboard.press("Enter")
    await until(() => existsSync(`${namedDir}/seven.md`))
    await goToNote(NEXT[0])
    await until(async () => (await docNow()) === "next\n")
    await readNamed("six")
    check((await docNow()) === "next\n", "a note opened while it is being renamed does not show empty", await docNow())
    answerHeld()
    await until(async () => (await titleField.inputValue()) === "seven")
    await settled()
    check(
      (await docNow()) === "named\n" && (await hashNow()) === `${NAMED}/seven.md` && namedFiles() === onlyNamed("seven"),
      "and shows its text, under its new name, once it is renamed",
      JSON.stringify([await docNow(), await hashNow(), namedFiles()]),
    )
  } finally {
    answerHeld()
    await page.unroute("**/api/rename", holdAnswer)
  }

  // Gone back to by an entry with its old name, while the links to it are looked for.
  await goToNote(NEXT[0])
  await until(async () => (await docNow()) === "next\n")
  await openNamed("seven")
  let linksHeld = () => {}
  const linksGoOn = new Promise<void>((resolve) => (linksHeld = resolve))
  const holdLinks = async (route: Route) => {
    await linksGoOn
    await route.continue()
  }
  await page.route("**/api/links", holdLinks)
  try {
    await titleField.fill("eight")
    await page.keyboard.press("Enter")
    await until(async () => (await hashNow()) === `${NAMED}/eight.md`)
    await page.evaluate(
      () =>
        new Promise((arrived) => {
          window.addEventListener("hashchange", arrived, { once: true })
          window.history.go(-2)
        }).then(() => {}),
    )
    await frames()
    check(
      (await docNow()) === "named\n" &&
        (await titleField.inputValue()) === "eight" &&
        (await hashNow()) === `${NAMED}/eight.md`,
      "going back to a note just renamed shows it under its new name",
      JSON.stringify([await docNow(), await titleField.inputValue(), await hashNow()]),
    )
  } finally {
    linksHeld()
    await page.unroute("**/api/links", holdLinks)
  }
  await settled()

  // Gone back to long after, when the vault has been read again: by its entry
  // from before, also when there is a new note by that name, after a reload,
  // and when its folder was renamed.
  const goBack = async (steps: number) => {
    await page.evaluate(
      (steps) =>
        new Promise((arrived) => {
          window.addEventListener("hashchange", arrived, { once: true })
          // Then it goes on, and the check says what shows.
          setTimeout(arrived, 2000)
          window.history.go(-steps)
        }).then(() => {}),
      steps,
    )
    await settled()
  }
  const arrivedAt = async () => JSON.stringify([await titleField.inputValue(), await docNow(), await hashNow()])
  const at = (name: string, text: string, folder = NAMED) => JSON.stringify([name, text, `${folder}/${name}.md`])
  const oldFile = `${namedDir}/old.md`
  const newFile = `${namedDir}/new.md`
  const gone = async (file: string) => {
    rmSync(file)
    await indexed(file.slice(VAULT.length + 1), true)
  }
  /** Leaves the entries: old by its old name, one of `NEXT`, and new, which it was renamed to. */
  const renameOld = async () => {
    writeFileSync(oldFile, "old text\n")
    await indexed(`${NAMED}/old.md`)
    await goToNote(`${NAMED}/old`)
    await until(async () => (await docNow()) === "old text\n")
    await goToNote(NEXT[0])
    await until(async () => (await docNow()) === "next\n")
    await goToNote(`${NAMED}/old`)
    await until(async () => (await docNow()) === "old text\n")
    await titleField.fill("new")
    await page.keyboard.press("Enter")
    await indexed(`${NAMED}/new.md`)
    await settled()
  }
  await renameOld()
  await goBack(2)
  check((await arrivedAt()) === at("new", "old text\n"), "going back to a note renamed a while ago shows it", await arrivedAt())

  await gone(newFile)
  await renameOld()
  writeFileSync(oldFile, "another\n")
  await indexed(`${NAMED}/old.md`)
  await goToNote(`${NAMED}/old`)
  await until(async () => (await docNow()) === "another\n")
  await goBack(3)
  check((await arrivedAt()) === at("new", "old text\n"), "and not a new note that has its old name", await arrivedAt())
  await goBack(-3)
  await until(async () => (await docNow()) === "another\n")
  check((await arrivedAt()) === at("old", "another\n"), "which going forward to shows", await arrivedAt())

  await gone(newFile)
  await gone(oldFile)
  await renameOld()
  await page.reload()
  await until(async () => (await docNow()) === "old text\n")
  await indexed(`${NAMED}/new.md`)
  await goBack(2)
  check((await arrivedAt()) === at("new", "old text\n"), "going back to a renamed note shows it after a reload too", await arrivedAt())

  await gone(newFile)
  await renameOld()
  renameSync(newFile, oldFile)
  await indexed(`${NAMED}/old.md`)
  await page.waitForSelector(`.nib-tree-file[data-path="${NAMED}/new.md"]`, { state: "detached" })
  await goBack(2)
  check(
    (await arrivedAt()) === at("old", "old text\n"),
    "and by its old name when another program has given it that back",
    await arrivedAt(),
  )

  const BOX = "browser-check-box"
  mkdirSync(`${VAULT}/${BOX}`)
  try {
    writeFileSync(`${VAULT}/${BOX}/boxed.md`, "boxed\n")
    await indexed(`${BOX}/boxed.md`)
    await goToNote(`${BOX}/boxed`)
    await until(async () => (await docNow()) === "boxed\n")
    await goToNote(NEXT[0])
    await until(async () => (await docNow()) === "next\n")
    await page.locator(`.nib-tree-dir[data-path="${BOX}"]`).click({ button: "right" })
    await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
    await page.locator(".nib-ask-field").fill(`${BOX} 2`)
    await page.keyboard.press("Enter")
    await indexed(`${BOX} 2/boxed.md`)
    await goBack(1)
    check(
      (await arrivedAt()) === at("boxed", "boxed\n", `${BOX} 2`),
      "going back to a note whose folder was renamed shows it",
      await arrivedAt(),
    )
  } finally {
    for (const folder of [BOX, `${BOX} 2`]) rmSync(`${VAULT}/${folder}`, { recursive: true, force: true })
  }
  await gone(oldFile)

  // And when the rename fails, as another program deleted the note.
  await openNamed("eight")
  let refusalHeld = () => {}
  const refused = new Promise<void>((resolve) => (refusalHeld = resolve))
  const holdRefusal = async (route: Route) => {
    await refused
    await route.continue()
  }
  await page.route("**/api/rename", holdRefusal)
  try {
    const asked = page.waitForRequest("**/api/rename", { timeout: 5000 })
    await titleField.fill("nine")
    await page.keyboard.press("Enter")
    await asked
    rmSync(`${namedDir}/eight.md`)
    await goToNote(NEXT[0])
    await until(async () => (await docNow()) === "next\n")
    await readNamed("eight")
    refusalHeld()
    await until(async () => (await titleField.inputValue()) === "eight")
    check(
      (await docNow()) === "" && (await titleField.inputValue()) === "eight",
      "a note that is gone, and so could not be renamed, opens as a new one",
      JSON.stringify([await docNow(), await titleField.inputValue()]),
    )
    await frames()
    check(
      (await page.locator("#status").getAttribute("data-state")) === "error",
      "and the status line still says why",
      (await textOf("#status")) ?? "",
    )
  } finally {
    refusalHeld()
    await page.unroute("**/api/rename", holdRefusal)
  }

  // Written to by another program while nib is refused a rename to a taken
  // name. nib has passed that over, as the note is being moved, once it reads
  // the note's links.
  writeFileSync(`${namedDir}/written.md`, "before\n")
  writeFileSync(`${namedDir}/taken.md`, "taken\n")
  await indexed(`${NAMED}/written.md`)
  await indexed(`${NAMED}/taken.md`)
  await goToNote(`${NAMED}/written`)
  await until(async () => (await docNow()) === "before\n")
  await settled()
  let refuseNow = () => {}
  const refusedNow = new Promise<void>((resolve) => (refuseNow = resolve))
  const holdTaken = async (route: Route) => {
    await refusedNow
    await route.continue()
  }
  await page.route("**/api/rename", holdTaken)
  try {
    const asked = page.waitForRequest("**/api/rename", { timeout: 5000 })
    await titleField.fill("taken")
    await page.keyboard.press("Enter")
    await asked
    const passedOver = page.waitForResponse("**/api/links", { timeout: LIMIT })
    writeFileSync(`${namedDir}/written.md`, "before, and after\n")
    await passedOver
    refuseNow()
    await until(async () => (await docNow()) === "before, and after\n")
    check(
      (await docNow()) === "before, and after\n" && (await titleField.inputValue()) === "written",
      "a note written to while nib is refused a rename of it shows what was written",
      JSON.stringify([await docNow(), await titleField.inputValue()]),
    )
    // Not that it says why: on a busy machine it can say that nib froze.
    const said = (await textOf("#status")) ?? ""
    check(!said.includes("reloaded"), "and the status line is not taken from what it says of the rename", said)
    await settled()
  } finally {
    refuseNow()
    await page.unroute("**/api/rename", holdTaken)
  }
  await goToNote(NEXT[0])
  await until(async () => (await docNow()) === "next\n")
  await gone(`${namedDir}/written.md`)
  await gone(`${namedDir}/taken.md`)

  // Opened during its rename by a search hit that was found by its old name.
  const FOUND = "first\nsecond\nquagga\n"
  writeFileSync(`${namedDir}/ten.md`, FOUND)
  await goToNote(`${NAMED}/ten`)
  await until(async () => (await docNow()) === FOUND)
  await settled()
  let moveHeld = () => {}
  const moveGoesOn = new Promise<void>((resolve) => (moveHeld = resolve))
  let movedHeld = () => {}
  const movedHeard = new Promise<void>((resolve) => (movedHeld = resolve))
  const holdMove = async (route: Route) => {
    await moveGoesOn
    const response = await route.fetch()
    await movedHeard
    await route.fulfill({ response })
  }
  await page.route("**/api/rename", holdMove)
  try {
    const asked = page.waitForRequest("**/api/rename", { timeout: 5000 })
    await titleField.fill("eleven")
    await page.keyboard.press("Enter")
    await asked
    await goToNote(NEXT[0])
    await until(async () => (await docNow()) === "next\n")
    await page.keyboard.press("Control+Shift+f")
    await until(() => page.evaluate(() => !!document.activeElement?.closest(".nib-search")))
    await page.keyboard.type("quagga")
    await until(async () => (await textOf(".nib-search-line mark")) === "quagga")
    moveHeld()
    await until(() => existsSync(`${namedDir}/eleven.md`))
    const read = page.waitForResponse(
      (answer) => new URL(answer.url()).searchParams.get("path") === `${NAMED}/ten.md`,
      { timeout: 5000 },
    )
    await page.keyboard.press("Enter")
    await (await read).finished()
    await frames()
    check((await docNow()) === "next\n", "nor does one opened by a search hit", await docNow())
    movedHeld()
    await until(async () => (await titleField.inputValue()) === "eleven")
    await frames()
    check(
      (await docNow()) === FOUND && (await caretLine()).number === 3,
      "and once it is renamed, it opens at the hit's line",
      JSON.stringify([await docNow(), await caretLine()]),
    )
  } finally {
    moveHeld()
    movedHeld()
    await page.unroute("**/api/rename", holdMove)
  }
  await settled()

  // Duplicated by its old name while it is being renamed: the menu was opened
  // before its file moved, and nib has not heard so yet.
  const menuOf = async (name: string) => {
    await page.locator(`.nib-tree-file[data-path="${NAMED}/${name}.md"]`).click({ button: "right" })
    await page.locator(".nib-menu-item", { hasText: "Duplicate" }).waitFor()
  }
  const duplicate = () => page.locator(".nib-menu-item", { hasText: "Duplicate" }).click()
  const inNamed = () => readdirSync(namedDir).sort().join()
  let goOn = () => {}
  const goesOn = new Promise<void>((resolve) => (goOn = resolve))
  let hear = () => {}
  const heard = new Promise<void>((resolve) => (hear = resolve))
  const holdBoth = async (route: Route) => {
    await goesOn
    const response = await route.fetch()
    await heard
    await route.fulfill({ response })
  }
  await page.route("**/api/rename", holdBoth)
  try {
    const asked = page.waitForRequest("**/api/rename", { timeout: 5000 })
    await titleField.fill("twelve")
    await page.keyboard.press("Enter")
    await asked
    await menuOf("eleven")
    goOn()
    await until(() => existsSync(`${namedDir}/twelve.md`))
    await duplicate()
    await page.waitForTimeout(300)
    hear()
    await until(async () => (await titleField.inputValue()).endsWith(" 2"))
    await settled()
    check(
      inNamed() === "twelve 2.md,twelve.md" && (await diskHolds(`${namedDir}/twelve 2.md`, FOUND)) && (await docNow()) === FOUND,
      "a note duplicated while it is being renamed is copied with its text, under its new name",
      JSON.stringify([inNamed(), await docNow()]),
    )
  } finally {
    goOn()
    hear()
    await page.unroute("**/api/rename", holdBoth)
  }

  // Renamed while the menu is open, and the vault read again since, so that
  // nothing goes by the old name any more.
  const renamedUnderMenu = async (from: string, to: string) => {
    await goToNote(`${NAMED}/${from}`)
    await until(async () => (await titleField.inputValue()) === from)
    await settled()
    const goOn = Promise.withResolvers<void>()
    const hold = async (route: Route) => {
      await goOn.promise
      await route.continue()
    }
    await page.route("**/api/rename", hold)
    try {
      const asked = page.waitForRequest("**/api/rename", { timeout: 5000 })
      await titleField.fill(to)
      await page.keyboard.press("Enter")
      await asked
      await menuOf(from)
      goOn.resolve()
      await page.locator(`.nib-tree-file[data-path="${NAMED}/${to}.md"]`).waitFor()
      await settled()
    } finally {
      goOn.resolve()
      await page.unroute("**/api/rename", hold)
    }
  }
  await renamedUnderMenu("twelve 2", "thirteen")
  await duplicate()
  await until(async () => (await titleField.inputValue()) === "thirteen 2")
  await settled()
  check(
    inNamed() === "thirteen 2.md,thirteen.md,twelve.md" && (await docNow()) === FOUND,
    "a note renamed while its menu was open is duplicated by its new name",
    JSON.stringify([inNamed(), await textOf("#status")]),
  )
  await renamedUnderMenu("thirteen 2", "fourteen")
  await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
  await page.locator(".nib-confirm-go").click()
  await until(async () => !existsSync(`${namedDir}/fourteen.md`))
  await settled()
  check(
    inNamed() === "thirteen.md,twelve.md",
    "and deleted by it",
    JSON.stringify([inNamed(), await textOf("#status")]),
  )

  // Something picked in its menu, and answered, before the rename goes on.
  const pickedWhileRenaming = async (from: string, to: string, pick: string, answer: () => Promise<void>) => {
    const goOn = Promise.withResolvers<void>()
    const hold = async (route: Route) => {
      await goOn.promise
      await route.continue()
    }
    await page.route("**/api/rename", hold)
    try {
      const asked = page.waitForRequest("**/api/rename", { timeout: 5000 })
      await titleField.fill(to)
      await page.keyboard.press("Enter")
      await asked
      await page.locator(`.nib-tree-file[data-path="${from}"]`).click({ button: "right" })
      await page.locator(".nib-menu-item", { hasText: pick }).click()
      await answer()
      // For what was answered to be asked of the vault, if it did not wait.
      await page.waitForTimeout(300)
    } finally {
      goOn.resolve()
      await page.unroute("**/api/rename", hold)
    }
  }
  writeFileSync(`${namedDir}/fifteen.md`, FOUND)
  await page.locator(`.nib-tree-file[data-path="${NAMED}/fifteen.md"]`).click({ button: "middle" })
  await until(async () => (await titleField.inputValue()) === "fifteen")
  await settled()
  await pickedWhileRenaming(`${NAMED}/fifteen.md`, "sixteen", "Move to…", async () => {
    // The vault's root comes first.
    await page.waitForSelector(".nib-switcher-input:focus")
    await page.keyboard.press("Enter")
  })
  await until(() => existsSync(`${VAULT}/sixteen.md`))
  await page.locator('.nib-tree-file[data-path="sixteen.md"]').waitFor()
  await settled()
  check(
    (await diskHolds(`${VAULT}/sixteen.md`, FOUND)) && inNamed() === "thirteen.md,twelve.md",
    "a note is moved by its new name when a folder is picked during its rename",
    JSON.stringify([inNamed(), await textOf("#status")]),
  )
  await pickedWhileRenaming("sixteen.md", "seventeen", "Delete", () => page.locator(".nib-confirm-go").click())
  await until(() => !existsSync(`${VAULT}/sixteen.md`) && !existsSync(`${VAULT}/seventeen.md`))
  await settled()
  check(
    !existsSync(`${VAULT}/sixteen.md`) && !existsSync(`${VAULT}/seventeen.md`),
    "and deleted by it when that is confirmed during its rename",
    JSON.stringify([readdirSync(VAULT).sort(), await textOf("#status")]),
  )

  // The tab of the one deleted first went with it, and checks further down
  // need more than one.
  await page.locator(`.nib-tree-file[data-path="${NAMED}/twelve.md"]`).click({ button: "middle" })
  await until(async () => (await titleField.inputValue()) === "twelve")
  await settled()

  // The copy waits its turn behind a slow save, and by then the rename is over
  // and the vault read again.
  await goToNote(`${NAMED}/thirteen`)
  await until(async () => (await titleField.inputValue()) === "thirteen")
  await settled()
  const renameOn = Promise.withResolvers<void>()
  const saveOn = Promise.withResolvers<void>()
  const holdThisRename = async (route: Route) => {
    await renameOn.promise
    await route.continue()
  }
  const holdItsSave = async (route: Route) => {
    if (route.request().method() !== "PUT") return route.fallback()
    await saveOn.promise
    await route.continue()
  }
  await page.route("**/api/rename", holdThisRename)
  await page.route("**/api/file?*", holdItsSave)
  try {
    const renameAsked = page.waitForRequest("**/api/rename", { timeout: 5000 })
    await titleField.fill("two")
    await page.keyboard.press("Enter")
    await renameAsked
    await page.locator(".cm-content").click()
    await page.keyboard.type("typed ")
    // Asked for now, so that the save of what was typed goes before the copy.
    await menuOf("thirteen")
    await duplicate()
    const saveAsked = page.waitForRequest((call) => call.method() === "PUT" && call.url().includes("/api/file"))
    renameOn.resolve()
    await saveAsked
    await page.locator(`.nib-tree-file[data-path="${NAMED}/two.md"]`).waitFor()
    // Long enough for the move to be over and the vault read after it.
    await page.waitForTimeout(1000)
    saveOn.resolve()
    await until(async () => (await titleField.inputValue()) === "two 2")
    await settled()
    check(
      inNamed() === "twelve.md,two 2.md,two.md" &&
        readFileSync(`${namedDir}/two 2.md`, "utf8") === readFileSync(`${namedDir}/two.md`, "utf8") &&
        (await docNow()).includes("typed "),
      "a copy that waits for a save until after the rename is made of the renamed note",
      JSON.stringify([inNamed(), await textOf("#status")]),
    )
  } finally {
    renameOn.resolve()
    saveOn.resolve()
    await page.unroute("**/api/rename", holdThisRename)
    await page.unroute("**/api/file?*", holdItsSave)
  }
  rmSync(`${namedDir}/two.md`)
  rmSync(`${namedDir}/two 2.md`)
  await page.locator(`.nib-tree-file[data-path="${NAMED}/two.md"]`).waitFor({ state: "detached" })
  await settled()

  // The name the copy would get was taken by another program, and nib has not
  // read the vault since.
  let readOn = () => {}
  const readsOn = new Promise<void>((resolve) => (readOn = resolve))
  const holdIndex = async (route: Route) => {
    await readsOn
    await route.continue()
  }
  await page.route("**/api/index", holdIndex)
  try {
    writeFileSync(`${namedDir}/twelve 2.md`, "another's\n")
    await menuOf("twelve")
    await duplicate()
    await until(() => existsSync(`${namedDir}/twelve 3.md`))
    readOn()
    await until(async () => (await titleField.inputValue()) === "twelve 3")
    await settled()
    check(
      (await diskHolds(`${namedDir}/twelve 2.md`, "another's\n")) && (await diskHolds(`${namedDir}/twelve 3.md`, FOUND)),
      "a copy does not write over a note nib has not heard of yet",
      inNamed(),
    )
  } finally {
    readOn()
    await page.unroute("**/api/index", holdIndex)
  }

  await menuOf("twelve 2")
  rmSync(`${namedDir}/twelve 2.md`)
  await duplicate()
  await until(async () => (await page.locator("#status").getAttribute("data-state")) === "error")
  check(
    inNamed() === "twelve 3.md,twelve.md" &&
      ((await textOf("#status")) ?? "").includes("is not there any more"),
    "a note that is gone is not copied as an empty one",
    JSON.stringify([inNamed(), await textOf("#status")]),
  )
  await settled()
} finally {
  nextRead.release()
  if (await filterInput.isVisible()) {
    await filterInput.focus()
    await page.keyboard.press("Escape")
    await page.keyboard.press("Escape")
  }
  await settled()
  rmSync(namedDir, { recursive: true, force: true })
  for (const name of NEXT) rmSync(`${VAULT}/${name}.md`, { force: true })
}

// Rename from the menu, on a note that is slow to arrive: the cursor goes to
// its title once it is shown, however long that takes, and the editor
// showing it does not take the cursor back. Held well past the 150ms the
// menu used to wait for.
const SLOW = "browser-check-slow-rename"
const slowFile = `${VAULT}/${SLOW}.md`
const COMING = "browser-check-coming"
const comingFile = `${VAULT}/${COMING}.md`
const renamedFile = `${VAULT}/browser-check-came.md`
const FOUND = "browser-check-found"
const findFile = `${VAULT}/${FOUND}.md`
writeFileSync(slowFile, "slow to arrive\n")
writeFileSync(comingFile, "coming\n")
let slowRead = { start: Promise.resolve(false), release: () => {} }
let readAgain = slowRead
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
  // And for anything that would still take the cursor.
  await settled()
  await frames()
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

  // The same on a note opened already and still on its way, while the title
  // above the text is that of the note before.
  const coming = page.locator(".nib-tree-file", { hasText: COMING }).first()
  await coming.waitFor({ timeout: 10000 })
  slowRead = holdNextRead(COMING)
  await coming.click()
  check(await slowRead.start, "a note is on its way when it is renamed from the menu")
  readAgain = holdNextRead(COMING)
  await coming.click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Rename" }).click()
  await readAgain.start
  slowRead.release()
  // Not settled(): the second read is still held.
  await page.waitForTimeout(300)
  await frames()
  check(!(await focusedOn("#note-title")), "the title of the note before is not offered for it")
  readAgain.release()
  await until(async () => (await docNow()) === "coming\n" && (await focusedOn("#note-title")))
  await page.keyboard.type("browser-check-came")
  await page.keyboard.press("Enter")
  await until(async () => existsSync(renamedFile))
  await settled()
  check(
    existsSync(renamedFile) && !existsSync(comingFile) && existsSync(slowFile),
    "and the name typed is given to the note it was asked for",
    JSON.stringify([await docNow(), await hashNow()]),
  )

  // Gone to the title above the text while waiting, which is still that of
  // the note before: the name typed there is that note's.
  await page.locator(".nib-tree-file", { hasText: SLOW }).first().click()
  await until(async () => (await docNow()) === "slow to arrive\n")
  await settled()
  writeFileSync(comingFile, "coming\n")
  await coming.waitFor({ timeout: 10000 })
  slowRead = holdNextRead(COMING)
  await coming.click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Rename" }).click()
  check(await slowRead.start, "a note is on its way when the title is gone to instead")
  const titleAbove = page.locator("#note-title")
  await titleAbove.click()
  await page.keyboard.press("End")
  await page.keyboard.type("-o")
  slowRead.release()
  await until(async () => (await docNow()) === "coming\n")
  await frames()
  await page.keyboard.type("n")
  check(
    (await titleAbove.inputValue()) === `${SLOW}-on`,
    "a title gone to while Rename waits for its note is not selected when that arrives",
    await titleAbove.inputValue(),
  )
  await page.keyboard.press("Escape")
  await settled()

  // Find opened while a note is on its way goes on in that note.
  await page.locator(".nib-tree-file", { hasText: SLOW }).first().click()
  await until(async () => (await docNow()) === "slow to arrive\n")
  await settled()
  writeFileSync(findFile, "zero\none two\none three\n")
  const toFind = page.locator(".nib-tree-file", { hasText: FOUND }).first()
  await toFind.waitFor({ timeout: 10000 })
  slowRead = holdNextRead(FOUND)
  await toFind.click()
  check(await slowRead.start, "a note is on its way when find is opened")
  await page.keyboard.press("Control+h")
  await page.keyboard.type("one")
  await page.keyboard.press("Tab")
  await page.locator(".nib-replace-field").fill("four")
  await page.locator(".nib-find-field").focus()
  await page.keyboard.press("End")
  await page.keyboard.type(" t")
  slowRead.release()
  await until(async () => (await docNow()).startsWith("zero"))
  await frames()
  await page.keyboard.type("h")
  const found = await page.evaluate(() => {
    const { state } = (window as any).__view
    const value = (name: string) => document.querySelector<HTMLInputElement>(name)?.value ?? null
    return {
      find: value(".nib-find-field"),
      replace: value(".nib-replace-field"),
      at: state.doc.lineAt(state.selection.main.from).text,
      doc: state.doc.toString(),
    }
  })
  check(
    found.find === "one th" && found.replace === "four" && found.doc === "zero\none two\none three\n",
    "find opened while a note is on its way keeps the keyboard and what was typed",
    JSON.stringify(found),
  )
  check(found.at === "one three", "and finds it in the note that arrived", JSON.stringify(found))

  // A find left for another note gives the keyboard up, and so does one still
  // open in a tab that is gone back to.
  await page.keyboard.press("Control+f")
  await page.locator(".nib-find-field").waitFor()
  await page.locator(".nib-tree-file", { hasText: SLOW }).first().click({ button: "middle" })
  await until(async () => (await docNow()) === "slow to arrive\n" && (await focusedOn(".cm-content")))
  check(await focusedOn(".cm-content"), "find gives the keyboard up to a note opened from there")
  check((await page.locator(".nib-find").count()) === 0, "and stays with the note it was opened in")
  await page.keyboard.press("Control+w")
  await until(async () => (await docNow()).startsWith("zero"))
  await frames()
  check(
    (await page.locator(".nib-find").count()) === 1 && (await focusedOn(".cm-content")),
    "a note gone back to with find open in it takes the keyboard",
    await page.evaluate(() => document.activeElement?.className ?? ""),
  )

  // On a touch screen a note does not take the keyboard from the find it
  // brings back, so Rename has to.
  const touch = await browser.newContext({
    viewport: { width: 960, height: 600 },
    hasTouch: true,
    isMobile: true,
  })
  try {
    const tapped = await touch.newPage()
    tapped.on("pageerror", (e) => pageErrors.push(`rename by touch: ${e}`))
    const on = waitsOn(tapped)
    const row = (name: string) => tapped.locator(".nib-tree-file", { hasText: name }).first()
    const textNow = () => tapped.evaluate(() => (window as any).__view.state.doc.toString() as string)
    await tapped.goto(`${APP_URL}#${encodeURIComponent(`${FOUND}.md`)}`)
    await on.until(async () => (await textNow()).startsWith("zero"))
    await on.settled()
    await tapped.locator(".cm-content").focus()
    await tapped.keyboard.press("Control+f")
    await tapped.locator(".nib-find-field").waitFor()
    await row(SLOW).click({ button: "middle" })
    await on.until(async () => (await textNow()) === "slow to arrive\n")
    await on.settled()
    await row(FOUND).click({ button: "right" })
    await tapped.locator(".nib-menu-item", { hasText: "Rename" }).click()
    await on.until(async () => (await textNow()).startsWith("zero"))
    await on.settled()
    await on.frames()
    const cursor = await tapped.evaluate(() => ({
      coarse: matchMedia("(pointer: coarse)").matches,
      find: document.querySelector(".nib-find") !== null,
      at: document.activeElement?.id || (document.activeElement?.className ?? ""),
    }))
    check(
      cursor.coarse && cursor.find && cursor.at === "note-title",
      "by touch, rename from the menu puts the cursor in the title of a note with find open in it",
      JSON.stringify(cursor),
    )
  } finally {
    await touch.close()
  }
} finally {
  slowRead.release()
  readAgain.release()
  for (const file of [slowFile, comingFile, renamedFile, findFile]) rmSync(file, { force: true })
}

// A note slow to be read leaves the one before it in the editor meanwhile.
// What is typed there is that note's, and a note opened after the slow one is
// the one to show, whichever read is answered first.
const STAYED = "browser-check-stayed"
const AWAITED = "browser-check-awaited"
const LATER = "browser-check-later"
const MOVED = "browser-check-moved-on"
const openingFiles = [STAYED, AWAITED, LATER].map((name) => `${VAULT}/${name}.md`)
const [stayedFile, awaitedFile, laterFile] = openingFiles
const movedFile = `${VAULT}/${MOVED}/${AWAITED}.md`
mkdirSync(`${VAULT}/${MOVED}`)
writeFileSync(stayedFile, "stayed\n")
writeFileSync(awaitedFile, "awaited\n")
writeFileSync(laterFile, "later\n")
const goTo = (name: string) => page.evaluate((n) => void (location.hash = encodeURIComponent(`${n}.md`)), name)
let awaitedRead = { start: Promise.resolve(false), release: () => {} }
try {
  await indexed(`${LATER}.md`)
  // The answer comes before the save is due, half a second after the typing.
  await goTo(LATER)
  await until(async () => (await docNow()) === "later\n")
  await settled()
  await page.locator(".cm-content").focus()
  await page.keyboard.press("Control+Home")
  awaitedRead = holdNextRead(AWAITED)
  await goTo(AWAITED)
  await awaitedRead.start
  await page.keyboard.type("still ")
  awaitedRead.release()
  const stillSaved = await diskHolds(laterFile, "still later\n")
  await until(async () => (await docNow()) === "awaited\n")
  await settled()
  check(
    readFileSync(awaitedFile, "utf8") === "awaited\n",
    "typing on as the next note opens does not write over that note",
    JSON.stringify(readFileSync(awaitedFile, "utf8")),
  )
  check(stillSaved, "and is saved to the note it was typed in", JSON.stringify(readFileSync(laterFile, "utf8")))

  await goTo(STAYED)
  await until(async () => (await docNow()) === "stayed\n")
  await settled()
  await page.locator(".cm-content").focus()
  await page.keyboard.press("Control+Home")

  awaitedRead = holdNextRead(AWAITED)
  await goTo(AWAITED)
  check(await awaitedRead.start, "opening a note reads it")
  await page.keyboard.type("typed ")
  check(
    await diskHolds(stayedFile, "typed stayed\n"),
    "what is typed while the next note is read is saved to the note it was typed in",
    JSON.stringify(readFileSync(stayedFile, "utf8")),
  )
  // Not saved yet when the answer comes: the debounce is half a second.
  await page.keyboard.type("twice ")
  awaitedRead.release()
  await until(async () => (await docNow()) === "awaited\n")
  await settled()
  check((await docNow()) === "awaited\n", "and the next note shows as it is on disk", JSON.stringify(await docNow()))
  check(
    await diskHolds(stayedFile, "typed twice stayed\n"),
    "and what was typed just before it showed is saved too",
    JSON.stringify(readFileSync(stayedFile, "utf8")),
  )
  check(
    readFileSync(awaitedFile, "utf8") === "awaited\n",
    "and the next note is not written over",
    JSON.stringify(readFileSync(awaitedFile, "utf8")),
  )
  await goTo(STAYED)
  await until(async () => (await docNow()) === "typed twice stayed\n")
  check((await docNow()) === "typed twice stayed\n", "and it is there on going back", JSON.stringify(await docNow()))

  // Going back took over the slow note's tab, so opening it reads it again.
  await settled()
  awaitedRead = holdNextRead(AWAITED)
  await goTo(AWAITED)
  check(await awaitedRead.start, "a note whose tab was taken over is read again")
  await goTo(LATER)
  await until(async () => (await docNow()) === "still later\n")
  awaitedRead.release()
  await settled()
  await frames()
  check(
    (await docNow()) === "still later\n" && (await hashNow()) === `${LATER}.md`,
    "a note read slowly does not show over one opened after it",
    `${JSON.stringify(await docNow())} at ${await hashNow()}`,
  )

  // Closing a note still being read goes back to the one in the editor as it
  // is there, not as it was when its tab was last left.
  const inNewTab = (name: string) =>
    page.locator(".nib-tree-file", { hasText: name }).first().click({ button: "middle" })
  await inNewTab(STAYED)
  await until(async () => (await docNow()) === "typed twice stayed\n")
  await goTo(LATER)
  await until(async () => (await docNow()) === "still later\n")
  await settled()
  await page.locator(".cm-content").focus()
  await page.keyboard.press("Control+Home")
  await page.keyboard.type("worked on ")
  check(await diskHolds(laterFile, "worked on still later\n"), "a note gone back to is saved")
  awaitedRead = holdNextRead(AWAITED)
  await inNewTab(AWAITED)
  check(await awaitedRead.start, "a note opened in a new tab is read")
  await page.keyboard.press("Control+w")
  await until(async () => (await hashNow()) === `${LATER}.md`)
  awaitedRead.release()
  await settled()
  await frames()
  check(
    (await docNow()) === "worked on still later\n",
    "closing a note still being read shows the one before it as it was",
    JSON.stringify(await docNow()),
  )
  await page.locator(".cm-content").focus()
  await page.keyboard.press("Control+Home")
  await page.keyboard.type("and ")
  check(
    await diskHolds(laterFile, "and worked on still later\n"),
    "and typing on there keeps what was saved before",
    JSON.stringify(readFileSync(laterFile, "utf8")),
  )
  // The tab opened above, so the strip is as it was.
  await goTo(STAYED)
  await until(async () => (await docNow()) === "typed twice stayed\n")
  await page.keyboard.press("Control+w")
  await until(async () => (await docNow()) === "and worked on still later\n")
  await settled()

  // Moved while it is read: it shows, and is saved, where it was moved only.
  awaitedRead = holdNextRead(AWAITED)
  await goTo(AWAITED)
  check(await awaitedRead.start, "a note about to be moved is read")
  await page.dragAndDrop(`.nib-tree-file:text-is("${AWAITED}")`, `.nib-tree-dir:has-text("${MOVED}")`)
  await until(async () => (await hashNow()) === `${MOVED}/${AWAITED}.md`)
  awaitedRead.release()
  await until(async () => (await docNow()) === "awaited\n")
  await settled()
  await page.locator(".cm-content").focus()
  await page.keyboard.press("Control+Home")
  await page.keyboard.type("moved ")
  check(
    (await diskHolds(movedFile, "moved awaited\n")) && !existsSync(awaitedFile),
    "a note moved while it is read is saved where it was moved",
    `${JSON.stringify(await docNow())}, old path ${existsSync(awaitedFile) ? "there again" : "gone"}`,
  )
} finally {
  awaitedRead.release()
  for (const file of openingFiles) if (existsSync(file)) unlinkSync(file)
  rmSync(`${VAULT}/${MOVED}`, { recursive: true, force: true })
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
  // Not settled(): the held read is a call under way until it is let go.
  await until(async () => hashNow() === `${ARRIVED}.md` && (await docNow()) === "arrived at\n")
  leftRead.release()
  // Answered, and whatever the answer set off.
  await settled()
  await frames()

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
    await until(async () => !(await page.locator("#sidebar").isVisible()))
  }
  const markedRows = await watchMarks()
  await page.locator("#note-path .nib-crumb", { hasText: CRUMB_DIR }).first().click()
  await until(async () => (await markedRows()).length > 0)
  await settled()

  check(await page.locator("#sidebar").isVisible(), "clicking a folder shows the tree")
  check(
    (await page.locator('.nib-tree-dir[aria-expanded="true"]').allTextContents()).some((row) =>
      row.includes(CRUMB_DIR),
    ),
    "opened at that folder",
    (await page.locator('.nib-tree-dir[aria-expanded="true"]').allTextContents()).join(", "),
  )
  const marked = await markedRows()
  check(
    marked.length === 1 && marked[0] === CRUMB_DIR,
    "with the folder marked, so it can be found on a long tree",
    JSON.stringify(marked),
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
  const { blockedAt, late } = await page.evaluate(async () => {
    // All that the status line says from here on: it names the freeze, and
    // then "saved" takes that place once the save has landed.
    const w = window as any
    const line = document.querySelector("#status")!
    w.__said = []
    w.__saidWatch = new MutationObserver(() => w.__said.push(line.textContent))
    w.__saidWatch.observe(line, { childList: true, characterData: true, subtree: true })
    // A save is outstanding while the window goes away, so the record has
    // something to name. `write_note` is the call it goes out as.
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, insert: "x" } })
    const waitedFrom = Date.now()
    await new Promise((r) => setTimeout(r, 520))
    const from = Date.now()
    while (Date.now() < from + 1000) {
      // Deliberately blocking: this is the thing being detected.
    }
    return { blockedAt: from, late: Math.max(0, from - waitedFrom - 520) }
  })
  // Then for the save to land, so that a second record would show too.
  await until(async () => (await page.evaluate(() => (window as any).__stalls().length)) > before)
  await settled()
  const stalls = await page.evaluate(() => (window as any).__stalls())
  check(stalls.length === before + 1, "a blocked main thread is recorded once", `${stalls.length}`)
  const last = stalls.at(-1)
  // On a busy machine the page can stand still for longer than the second it
  // was blocked for, and the record is right to say so. So it is held to the
  // time from the start of the block until it was made, less the up to 200 ms
  // the watchdog was not yet due, give or take 100. A page held up just before
  // the block is late to start it, and the record may hold that time too.
  const gone = last ? Date.parse(last.at) - blockedAt : NaN
  check(
    last && last.ms >= gone - 300 && last.ms <= gone + late + 100,
    "with roughly how long it was blocked for",
    `${last?.ms}ms, recorded ${gone}ms after the block began, ${late}ms late`,
  )
  check(
    typeof last?.doing === "string" && last.doing.includes("chars"),
    "and what the app was doing",
    String(last?.doing),
  )
  const said: string[] = await page.evaluate(() => {
    ;(window as any).__saidWatch.disconnect()
    return (window as any).__said
  })
  check(said.some((text) => text.startsWith("froze ")), "and the status line says so", JSON.stringify(said))
  // Undo the character typed to give the save something to do.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, to: 1 } })
  })
  await settled()
}

/** Wait until the find panel is up with the cursor in it, or gone. */
const findOpen = () =>
  until(() => page.evaluate(() => !!document.activeElement?.closest(".nib-find")))
const findShut = () => until(async () => (await page.locator(".nib-find").count()) === 0)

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
  await findOpen()
  check((await page.locator(".nib-find").count()) === 1, "ctrl-f opens the find panel")
  check(
    await page.evaluate(() => document.activeElement?.className.includes("nib-find-field")),
    "with the field ready to type into",
  )

  await page.keyboard.type("vault")
  await until(async () => /^1 of /.test((await textOf(".nib-find-count")) ?? ""))
  const hits = await page.locator(".cm-searchMatch").count()
  check(hits > 0, "typing highlights the matches in view", `${hits} drawn`)
  check(
    (await page.locator(".cm-searchMatch-selected").count()) === 1,
    "and lands on one of them",
  )
  const first = (await page.locator(".nib-find-count").textContent()) ?? ""
  check(/^1 of \d+/.test(first), "the count says which match this is", first)

  for (const scheme of ["dark", "light"] as const) {
    await page.emulateMedia({ colorScheme: scheme })
    const [note] = await coloursOf("body")
    const [bar] = await coloursOf(".cm-panels")
    const shown = {
      bar: contrast(bar!.background, note!.background),
      field: await textContrast(".nib-find-field"),
      count: await textContrast(".nib-find-count"),
      buttons: await textContrast(".nib-find-button"),
    }
    check(
      shown.bar === 1 && shown.field >= 4.5 && shown.count >= 4.5 && shown.buttons >= 4.5,
      `the find bar has the note's background in ${scheme} mode, and can be read`,
      JSON.stringify(shown),
    )
    const [match] = await coloursOf(".cm-searchMatch:not(.cm-searchMatch-selected)")
    const [current] = await coloursOf(".cm-searchMatch-selected")
    const selection = await page.evaluate(() =>
      getComputedStyle(document.documentElement)
        .getPropertyValue("--selection")
        .match(/[0-9a-f]{2}/gi)!
        .map((pair) => parseInt(pair, 16)),
    )
    const matches = {
      match: match!.background,
      current: current!.background,
      selection,
    }
    check(
      String(current!.background) === String(selection) &&
        contrast(current!.background, match!.background) > 1.1 &&
        contrast(match!.background, note!.background) > 1.1,
      `the matches are in the selection's colour in ${scheme} mode, the one it is on the stronger`,
      JSON.stringify(matches),
    )
  }
  await page.emulateMedia({ colorScheme: null })

  const selectedAt = () =>
    page.evaluate(() => (window as any).__view.state.selection.main.from as number)
  const wasAt = await selectedAt()
  await page.keyboard.press("Enter")
  await until(async () => /^2 of /.test((await textOf(".nib-find-count")) ?? ""))
  const second = (await page.locator(".nib-find-count").textContent()) ?? ""
  check(/^2 of \d+/.test(second) && (await selectedAt()) > wasAt, "enter goes to the next", second)

  await page.keyboard.press("Shift+Enter")
  await until(async () => (await textOf(".nib-find-count")) === first)
  check(
    (await page.locator(".nib-find-count").textContent()) === first &&
      (await selectedAt()) === wasAt,
    "shift-enter comes back",
  )

  // A word already picked out is what was meant to be searched for, so
  // opening the panel starts from it rather than asking for it again.
  await page.keyboard.press("Escape")
  await findShut()
  await page.evaluate(() => {
    const view = (window as any).__view
    const at = view.state.doc.toString().indexOf("roadmap")
    view.dispatch({ selection: { anchor: at, head: at + "roadmap".length } })
    view.focus()
  })
  await page.keyboard.press("Control+f")
  await findOpen()
  check(
    (await page.locator(".nib-find-field").inputValue()) === "roadmap",
    "a selection starts the search",
  )

  await page.keyboard.press("Escape")
  await findShut()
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
  await findOpen()
  check(
    (await page.locator(".nib-replace-row").isHidden()) === true,
    "mod-f leaves the replace row out",
  )
  await page.keyboard.press("Escape")
  await findShut()

  await page.keyboard.press("Control+h")
  await findOpen()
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
  await until(async () => (await countText()).startsWith("1 of "))
  check((await countText()).startsWith("1 of "), "typing finds as before", await countText())
  await page.keyboard.press("Control+h")
  await until(async () => (await focused()).includes("nib-replace-field"))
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
  await until(async () => (await docText()) !== original)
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
  await until(async () => (await selection()).from !== next.from)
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
  await until(async () => (await selection()).from > 0)
  check((await docText()) === once, "replace off a match only moves to one")

  await page.locator(".nib-replace-field").focus()
  await page.keyboard.press("Control+Enter")
  await until(async () => !/vault/i.test(await docText()))
  const all = await docText()
  check(
    (all.match(/vault/gi) ?? []).length === 0 &&
      (all.match(/tresor/g) ?? []).length - (original.match(/tresor/g) ?? []).length === vaults,
    "mod-enter replaces every match",
  )
  check((await countText()) === "no matches", "and the count says so", await countText())

  await page.locator(".nib-find-toggle").click()
  await until(() => page.locator(".nib-replace-row").isHidden())
  check(
    (await page.locator(".nib-replace-row").isHidden()) === true &&
      (await focused()).includes("nib-find-field"),
    "the arrow puts the replace row away",
  )

  await page.keyboard.press("Escape")
  await findShut()
  await page.keyboard.press("Control+z")
  await until(async () => (await docText()) === once)
  check((await docText()) === once, "one undo takes back replacing them all")
  await page.keyboard.press("Control+z")
  await until(async () => (await docText()) === original)
  check((await docText()) === original, "and one more the first replacement")
  // First for the saves of what was undone: until then the disk may hold the
  // text from before any of it.
  await settled()
  check(await diskHolds(ROADMAP, original), "and the note is saved as it was")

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
  await findOpen()
  check((await replacement()) === "", "a new panel starts with no replacement", await replacement())
  await page.keyboard.type("tresor")
  await selectVault(1)
  await page.keyboard.press("Control+h")
  await until(async () => (await focused()).includes("nib-replace-field"))
  check(
    (await replacement()) === "tresor" && (await focused()).includes("nib-replace-field"),
    "an open panel keeps its replacement for the next selection",
    await replacement(),
  )
  await page.keyboard.press("Enter")
  await until(async () => (await docText()) !== original)
  const reseeded = await docText()
  check(
    (reseeded.match(/vault/gi) ?? []).length === vaults - 1 &&
      reseeded.includes("tresor"),
    "and replaces with it",
  )
  await page.keyboard.press("Escape")
  await findShut()
  await page.keyboard.press("Control+z")
  await until(async () => (await docText()) === original)
  check((await docText()) === original, "one undo puts that back")
  await settled()
  check(await diskHolds(ROADMAP, original), "and the note is saved as it was again")

  // The editor still holds that search and replacement after the panel
  // closed; a panel opened again shows neither, so it uses neither.
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: 0 } })
    view.focus()
  })
  await page.keyboard.press("Control+h")
  await findOpen()
  await page.locator(".nib-replace-field").focus()
  await page.keyboard.press("Enter")
  await page.keyboard.press("Control+Enter")
  // Keys are handled before the press returns; a replacement would show by now.
  await frames()
  check(
    (await docText()) === original,
    "a panel opened again replaces nothing it does not show",
  )
  await page.keyboard.press("Escape")
  await findShut()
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
  await settled()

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
  await until(() => page.locator("#sidebar").isVisible())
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
  // Held until the menu comes, half a second on.
  await until(() => page.locator(".nib-menu").isVisible())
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
  await frames()
  check(
    await page.locator(".nib-menu").isVisible(),
    "and the tap that opened it does not choose from it",
  )
  await page.keyboard.press("Escape")
  await until(async () => !(await page.locator(".nib-menu").isVisible()))

  // A finger that moves is scrolling the tree.
  await row.dispatchEvent("pointerdown", at)
  await page.waitForTimeout(200)
  await row.dispatchEvent("pointermove", { ...at, clientY: at.clientY + 40 })
  await page.waitForTimeout(500)
  check(!(await page.locator(".nib-menu").isVisible()), "a finger that moves is a scroll, not a menu")
  await row.dispatchEvent("pointerup", { ...at, clientY: at.clientY + 40 })

  await page.locator(".nib-tree-file", { hasText: "Abc" }).first().click()
  await arrived(async () => hashNow() === "Abc.md" && !(await page.locator("#sidebar").isVisible()))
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
  await until(() => page.locator("#sidebar").isVisible())
  const opened = await page.locator("#sidebar").isVisible()
  // A click rather than a tap: the suite's browser has no touch, and what
  // is being checked is the rule -- the note taking focus -- not the finger.
  await page.mouse.click(360, 500)
  await until(async () => !(await page.locator("#sidebar").isVisible()))
  check(
    opened && !(await page.locator("#sidebar").isVisible()),
    "touching the note closes the drawer over it",
  )

  // A phone drawn edge to edge has a status bar over the top of the page,
  // and the bars start below it. Headless Chromium has no inset to report,
  // so one is given by hand, as the variable everything else reads it from.
  await page.goto(`${APP_URL}#TODO.md`)
  await page.waitForSelector(".cm-content")
  await arrived(() => hashNow() === "TODO.md")
  await page.evaluate(() => {
    document.documentElement.style.setProperty("--inset-top", "24px")
    window.scrollTo(0, 600)
  })
  await frames()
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
  await frames()
  check(
    !!(await page.evaluate(() => document.elementFromPoint(200, 2)?.closest("#tabs"))),
    "with no inset, the tabs are at the very top",
  )
}

// The keys for typing on a phone's keyboard are not on a desktop's screen.
check((await page.locator("#keybar").count()) === 0, "a desktop has no bar on the keyboard")
// Nor a count of its tabs: it has the strip, which the checks above use.
check((await page.locator(".nib-tab-count").count()) === 0, "a desktop counts no tabs in the path bar")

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

// A markdown link to a note counts from the folder of the note it is in too.
const LINKS = "browser-check-links"
try {
  mkdirSync(`${VAULT}/${LINKS}/sub`, { recursive: true })
  writeFileSync(`${VAULT}/${LINKS}/sub/links.md`, "# Links\n\n[beside](Pantry.md)\n\n[up](../Seed%20list.md#beans)\n\n[far](../other/Far.md)\n")
  writeFileSync(`${VAULT}/${LINKS}/sub/Pantry.md`, "Flour beside it\n")
  writeFileSync(`${VAULT}/${LINKS}/Seed list.md`, "Beans above it\n")
  for (const [label, path, text] of [
    ["beside", "sub/Pantry.md", "Flour beside it\n"],
    ["up", "Seed list.md", "Beans above it\n"],
  ]) {
    await page.goto(`${APP_URL}#${encodeURIComponent(`${LINKS}/sub/links.md`)}`)
    await until(async () => (await docNow()).startsWith("# Links"))
    await page.locator(".cm-md-link", { hasText: label }).click()
    await until(async () => (await docNow()) === text)
    check(
      hashNow() === `${LINKS}/${path}` && (await docNow()) === text,
      `a markdown link leads to the note its path names from the note's folder (${label})`,
      JSON.stringify([hashNow(), await docNow()]),
    )
  }

  // The note asked for never comes, so the one with the links is still in the editor.
  const failFar = (route: Route) =>
    route.request().url().includes("Far.md") ? route.fulfill({ status: 500, body: "no reading now" }) : route.fallback()
  await page.goto(`${APP_URL}#${encodeURIComponent(`${LINKS}/sub/links.md`)}`)
  await until(async () => (await docNow()).startsWith("# Links"))
  await page.route("**/api/file?*", failFar)
  try {
    const refused = page.waitForResponse((response) => response.url().includes("Far.md") && response.status() === 500)
    await page.locator(".cm-md-link", { hasText: "far" }).click()
    await refused
    const still = (await docNow()).startsWith("# Links")
    await page.locator(".cm-md-link", { hasText: "beside" }).click()
    await until(async () => (await docNow()) === "Flour beside it\n")
    check(
      still && hashNow() === `${LINKS}/sub/Pantry.md` && (await docNow()) === "Flour beside it\n",
      "a markdown link counts from the note in the editor when the one asked for could not be read",
      JSON.stringify([still, hashNow(), await docNow()]),
    )
  } finally {
    await page.unroute("**/api/file?*", failFar)
  }
} finally {
  rmSync(`${VAULT}/${LINKS}`, { recursive: true, force: true })
}

// An image has no height until it is read, which can be after a jump to the
// cursor below it: the note grows above the cursor then, which has to stay in
// sight. Each image is held until the jump is over, and has a file of its own,
// since one read before would be drawn at once.
const LATE_IMAGES = "browser-check-late-images"
const lateDir = `${VAULT}/${LATE_IMAGES}`
// More than half the window, so that it would push a hit in its middle out too.
const LATE_HEIGHT = 700
const lateImages = ["end", "wheel", "hit", "left", "above", "moved"]
let lateHeld: Promise<void> = Promise.resolve()
const holdLate = async (route: Route) => {
  await lateHeld
  await route.continue()
}
const isLateImage = (url: URL) => url.pathname === "/api/image" && (url.searchParams.get("path") ?? "").startsWith(LATE_IMAGES)
try {
  mkdirSync(lateDir)
  const filler = Array.from({ length: 80 }, (_, i) => `Line ${i} of the note.\n`).join("\n")
  for (const name of lateImages) {
    writeFileSync(
      `${lateDir}/${name}.svg`,
      `<svg xmlns="http://www.w3.org/2000/svg" width="200" height="${LATE_HEIGHT}"><rect width="200" height="${LATE_HEIGHT}" fill="teal"/></svg>`,
    )
    // Text below, so that a hit can be shown in the middle of the window, and
    // a reopened note scrolled to where it was left.
    const after = !["end", "wheel"].includes(name) ? `\n${filler}` : ""
    writeFileSync(`${lateDir}/late-${name}.md`, `${filler}\n![late](${name}.svg)\n\nlate${name}word\n${after}`)
  }
  await indexed(`${LATE_IMAGES}/late-hit.md`)
  await page.route(isLateImage, holdLate)

  const image = () =>
    page.evaluate(() => {
      const img = document.querySelector<HTMLImageElement>("img.cm-md-image")
      return img ? img.getBoundingClientRect().height : null
    })
  const caret = () =>
    page.evaluate(() => {
      const view = (window as any).__view
      const box = view.coordsAtPos(view.state.selection.main.head)
      return { top: Math.round(box?.top), bottom: Math.round(box?.bottom), scrolled: Math.round(scrollY), window: innerHeight }
    })
  const inSight = (at: Awaited<ReturnType<typeof caret>>) => at.top >= 0 && at.bottom <= at.window
  /**
   * Hold the images, do `jump`, then `meanwhile`, and let the one it drew be
   * read. The jump opens its note itself: the note before may have been
   * scrolled so far that opening it draws the image.
   */
  const jumpThenRead = async (
    jump: () => Promise<unknown>,
    meanwhile?: () => Promise<unknown>,
    inPlace: () => Promise<unknown> = caretStill,
  ) => {
    let release = () => {}
    lateHeld = new Promise((resolve) => (release = resolve))
    try {
      await jump()
      await until(async () => (await image()) !== null)
      await inPlace()
      await meanwhile?.()
      const before = { ...(await caret()), image: await image() }
      release()
      await until(async () => (await image()) === LATE_HEIGHT)
      await frames(6)
      return { before, after: { ...(await caret()), image: await image() } }
    } finally {
      release()
    }
  }
  // Not `noteOpen`, which waits for every call to the vault, the held one too.
  const lateOpen = (name: string) =>
    until(() =>
      page.evaluate(
        (title) =>
          document.querySelector<HTMLInputElement>("#note-title")?.value === title && (window as any).__view.hasFocus,
        `late-${name}`,
      ),
    )
  const toEndOf = async (name: string) => {
    await page.goto(`${APP_URL}#${encodeURIComponent(`${LATE_IMAGES}/late-${name}.md`)}`)
    await lateOpen(name)
    await page.keyboard.press("Control+End")
  }

  const end = await jumpThenRead(() => toEndOf("end"))
  check(
    inSight(end.before) && end.before.image! < LATE_HEIGHT && end.after.image === LATE_HEIGHT && inSight(end.after),
    "an image read after a jump to the end leaves the cursor in sight",
    JSON.stringify(end),
  )

  const wheel = await jumpThenRead(
    () => toEndOf("wheel"),
    async () => {
      const from = await page.evaluate(() => scrollY)
      // Inside the window, or the page scrolls without hearing of the wheel.
      const { width, height } = page.viewportSize()!
      await page.mouse.move(width / 2, height / 2)
      await page.mouse.wheel(0, -200)
      await until(async () => (await page.evaluate(() => scrollY)) <= from - 200)
      await frames()
    },
  )
  check(
    wheel.before.image! < LATE_HEIGHT && wheel.after.image === LATE_HEIGHT && wheel.after.scrolled === wheel.before.scrolled,
    "but does not scroll back to it once you have scrolled away",
    JSON.stringify(wheel),
  )

  const hit = await jumpThenRead(async () => {
    await page.keyboard.press("Control+Shift+f")
    await until(() => page.evaluate(() => !!document.activeElement?.closest(".nib-search")))
    await page.keyboard.type("latehitword")
    await arrived(async () => (await textOf(".nib-search-line mark")) === "latehitword")
    await page.keyboard.press("Enter")
    await lateOpen("hit")
  })
  check(
    inSight(hit.before) && hit.before.image! < LATE_HEIGHT && hit.after.image === LATE_HEIGHT && inSight(hit.after),
    "an image read after a search hit under it is opened leaves the hit in sight",
    JSON.stringify(hit),
  )

  /**
   * Leave the note with the cursor under its image and `top` px below the
   * window's top, and load the page again, with the image held once more.
   */
  const leaveAt = async (name: string, top: number) => {
    await page.goto(`${APP_URL}#${encodeURIComponent(`${LATE_IMAGES}/late-${name}.md`)}`)
    await lateOpen(name)
    await page.evaluate((word) => {
      const view = (window as any).__view
      view.dispatch({ selection: { anchor: view.state.doc.toString().indexOf(word) }, scrollIntoView: true })
    }, `late${name}word`)
    await until(async () => (await image()) === LATE_HEIGHT)
    await until(async () => {
      const off = (await caret()).top - top
      await page.evaluate((off) => window.scrollBy(0, off), off)
      await frames()
      return Math.abs((await caret()).top - top) <= 1
    })
    return caret()
  }
  const near = (a: number, b: number) => Math.abs(a - b) <= 2
  const reopened = async (name: string, top: number, meanwhile?: () => Promise<unknown>) => {
    const left = await leaveAt(name, top)
    const read = await jumpThenRead(async () => {
      await page.reload()
      await lateOpen(name)
      // `caretStill` waits for a cursor in sight, which it may not be.
    }, meanwhile, () => until(async () => near((await caret()).top, top)))
    return { left, ...read }
  }

  const left = await reopened("left", 780)
  check(
    near(left.left.top, 780) && left.before.image! < LATE_HEIGHT && near(left.before.top, 780) && near(left.after.top, 780),
    "an image read after a note is opened where it was left leaves the cursor where it was",
    JSON.stringify(left),
  )

  const above = await reopened("above", -150)
  check(
    near(above.left.top, -150) && above.before.image! < LATE_HEIGHT && near(above.after.top, -150),
    "and a cursor left out of sight stays as far out of it",
    JSON.stringify(above),
  )

  const moved = await reopened("moved", 780, async () => {
    const from = await page.evaluate(() => scrollY)
    const { width, height } = page.viewportSize()!
    await page.mouse.move(width / 2, height / 2)
    await page.mouse.wheel(0, 100)
    await until(async () => (await page.evaluate(() => scrollY)) >= from + 100)
    await frames()
  })
  check(
    moved.before.image! < LATE_HEIGHT && near(moved.before.top, 680) && moved.after.scrolled === moved.before.scrolled,
    "but a note scrolled since it was opened is left there",
    JSON.stringify(moved),
  )
} finally {
  await page.unroute(isLateImage, holdLate)
  rmSync(lateDir, { recursive: true, force: true })
}

// A note scrolled far from its cursor. What is between the two is not drawn
// when the note is opened again, and the editor guesses how high lines that
// wrap are, so the way from the cursor does not lead back to what was shown.
{
  const FAR = "browser-check-far"
  const OTHER = "browser-check-far-other"
  const farFiles = [FAR, OTHER].map((name) => `${VAULT}/${name}.md`)
  /** The line at the top of the window, and how far its top is from there. */
  const shown = () =>
    page.evaluate(() => {
      const view = (window as any).__view
      const block = view.lineBlockAtHeight(-view.documentTop)
      return { line: view.state.doc.lineAt(block.from).number, top: Math.round(block.top + view.documentTop) }
    })
  const go = async (name: string) => {
    await page.goto(`${APP_URL}#${name}.md`)
    await noteOpen(`${name}.md`)
  }
  try {
    const words = "with words that wrap over some lines of the window "
    const text = Array.from({ length: 200 }, (_, i) => `Paragraph ${i} ${words.repeat(1 + ((i * 7) % 9))}\n`).join("\n")
    for (const file of farFiles) writeFileSync(file, text)
    await indexed(`${OTHER}.md`)
    await go(FAR)
    await page.evaluate(() => (window as any).__view.dispatch({ selection: { anchor: 0 }, scrollIntoView: true }))
    await caretStill()
    // With the wheel, a screen at a time, so that all on the way is drawn.
    const { width, height } = page.viewportSize()!
    await page.mouse.move(width / 2, height / 2)
    for (let i = 0; i < 15; i++) {
      const from = await page.evaluate(() => scrollY)
      await page.mouse.wheel(0, 600)
      await until(async () => (await page.evaluate(() => scrollY)) > from)
      await frames()
    }
    const left = await shown()
    const isBack = (at: typeof left) => at.line === left.line && Math.abs(at.top - left.top) <= 2
    const back = async () => {
      await until(async () => isBack(await shown()))
      // It has to stay there, too.
      await frames(6)
      return shown()
    }

    await page.reload()
    await noteOpen(`${FAR}.md`)
    const reloaded = await back()
    check(
      left.line > 20 && isBack(reloaded),
      "a note left far from its cursor is opened at the line it was left at",
      JSON.stringify({ left, reloaded }),
    )

    await go(OTHER)
    await go(FAR)
    const returned = await back()
    check(isBack(returned), "and so it is when gone back to from another note", JSON.stringify({ left, returned }))

    // The cursor below the window instead of above it.
    await page.evaluate(() => {
      const view = (window as any).__view
      view.dispatch({ selection: { anchor: view.state.doc.length } })
    })
    await frames()
    const before = await shown()
    await page.reload()
    await noteOpen(`${FAR}.md`)
    const below = await back()
    check(
      isBack(before) && isBack(below),
      "and with the cursor below the window",
      JSON.stringify({ left, before, below }),
    )

    // Typed before the first frame after opening, which is when the note is put
    // back in its place: what was typed is what has to be seen. The frames are
    // held back for that, as on a slow device.
    const early = await browser.newPage()
    try {
      await early.addInitScript((key) => {
        localStorage.setItem(key, JSON.stringify({ anchor: 0, head: 0, caretTop: 136, line: null }))
        const frame = window.requestAnimationFrame.bind(window)
        const waiting: FrameRequestCallback[] = []
        let held = true
        window.requestAnimationFrame = (run) => (held ? waiting.push(run) : frame(run))
        ;(window as any).__frames = () => {
          held = false
          for (const run of waiting) frame(run)
        }
      }, `md:notes:position:${FAR}.md`)
      await early.goto(`${APP_URL}#${FAR}.md`)
      await early.waitForFunction(() => (window as any).__view?.state.doc.length > 1000)
      const typed = await early.evaluate(async () => {
        const view = (window as any).__view
        const at = view.state.doc.line(201).from
        view.dispatch({
          changes: { from: at, insert: "x" },
          selection: { anchor: at + 1 },
          scrollIntoView: true,
          userEvent: "input.type",
        })
        ;(window as any).__frames()
        for (let i = 0; i < 10; i++) await new Promise((done) => requestAnimationFrame(done))
        return { caret: Math.round(view.coordsAtPos(at + 1)?.bottom ?? -1), height: innerHeight }
      })
      check(
        typed.caret > typed.height / 2 && typed.caret <= typed.height,
        "typing in a note just opened is not scrolled to where the note was left",
        JSON.stringify(typed),
      )
    } finally {
      await early.close()
    }
  } finally {
    for (const file of farFiles) rmSync(file, { force: true })
    await indexed(`${OTHER}.md`, true)
  }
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
  const tagNotes = [TAGGED_A, TAGGED_B, UNTAGGED].map((name) => `${name}.md`)
  const tagFiles = tagNotes.map((name) => `${VAULT}/${name}`)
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
  // The first read of every note's tags that has these notes in it is held, so
  // a tag can be followed while one is out, every time, not only on a slow
  // machine. A read from before they were written, which the checks above can
  // leave on its way, goes through: held, it would come back without them.
  let releaseFullRead = () => {}
  const fullReadReleased = new Promise<void>((resolve) => (releaseFullRead = resolve))
  let fullReadAsked = () => {}
  const fullReadHeld = new Promise<void>((resolve) => (fullReadAsked = resolve))
  let holdingFullRead = true
  const holdFullRead = async (route: Route) => {
    const notes: string[] = route.request().postDataJSON()?.notes ?? []
    if (!holdingFullRead || !tagNotes.every((note) => notes.includes(note))) return route.continue()
    holdingFullRead = false
    const response = await route.fetch()
    fullReadAsked()
    await fullReadReleased
    await route.fulfill({ response })
  }
  /**
   * Whether a read of `note`'s links on its own, as a save brings back,
   * answers with `tag` among its tags. The wait takes in the save itself, so it
   * is as long as a save is given. A read of every note, such as the one a
   * page load starts, names it too, but says nothing about the save; and a
   * save can be read half written, without the tag yet.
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
        { timeout: LIMIT },
      )
      .then(
        () => true,
        () => false,
      )
  await page.route("**/api/links", holdFullRead)
  try {
    writeFileSync(
      tagFiles[0]!,
      `# Heading\n\nfiled under #${TAG} and #Other-tag\n\nnot \`#in-code\`, https://x.org/#fragment, not#glued, issue #12, C#\n\n\`\`\`\n#fenced\n\`\`\`\n`,
    )
    writeFileSync(tagFiles[1]!, `# B\n\nalso #${TAG.toUpperCase()}\n`)
    writeFileSync(tagFiles[2]!, `# None\n\n\`#${TAG}\` in code only, and #${TAG}-not-quite\n`)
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
  /**
   * The contrast of text with what is painted behind it in the list: the
   * lowest of the rows not picked and of their details, and the picked row's.
   * `pickedRow` is that of the picked row's background with the others'.
   */
  const listContrast = async () => {
    const list = ".cm-tooltip-autocomplete"
    const [picked] = await coloursOf(`${list} li[aria-selected]`)
    const [others] = await coloursOf(list)
    return {
      rows: await textContrast(`${list} li:not([aria-selected]) .cm-completionLabel`),
      details: await textContrast(`${list} li:not([aria-selected]) .cm-completionDetail`),
      picked: await textContrast(`${list} li[aria-selected] span`),
      pickedRow: contrast(picked!.background, others!.background),
    }
  }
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
    await settled()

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

    for (const scheme of ["dark", "light"] as const) {
      await page.emulateMedia({ colorScheme: scheme })
      const contrast = await listContrast()
      check(
        contrast.rows >= 4.5 && contrast.details >= 4.5 && contrast.picked >= 4.5 && contrast.pickedRow >= 1.8,
        `the list can be read in ${scheme} mode, the picked row too, which stands out`,
        JSON.stringify(contrast),
      )
    }
    await page.emulateMedia({ colorScheme: null })

    await page.keyboard.type("m")
    await until(async () => JSON.stringify(await labels()) === JSON.stringify(["sgmid"]))
    check(JSON.stringify(await labels()) === JSON.stringify(["sgmid"]), "typing on narrows the list", JSON.stringify(await labels()))
    await page.keyboard.press("Enter")
    await until(async () => (await lastLine()) === "filed #sgmid" && (await listed()) === 0)
    check(
      (await lastLine()) === "filed #sgmid" && (await listed()) === 0,
      "and Enter completes the tag and closes the list",
      `${JSON.stringify(await lastLine())}, ${await listed()} lists`,
    )
    await page.keyboard.press("Enter")
    await until(async () => (await lastLine()) === "")
    check(
      (await lastLine()) === "",
      "and Enter after it breaks the line",
      JSON.stringify(await page.evaluate(() => (window as any).__view.state.doc.toString())),
    )
    await clear()

    // The letter and the press go in together, before CodeMirror has asked for
    // the list again, so the row pressed is one of the list not yet narrowed.
    await typeAtEnd("filed", " #sg")
    await page.locator(".cm-tooltip-autocomplete").waitFor({ timeout: 3000 }).catch(() => {})
    const pressed = await page.evaluate(() => {
      const view = (window as any).__view
      view.dispatch(view.state.replaceSelection("m"), { userEvent: "input.type" })
      const row = [...document.querySelectorAll(".cm-tooltip-autocomplete li")].find((li) =>
        li.textContent?.includes("sgmid"),
      )
      row?.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))
      const { doc } = view.state
      return `${row ? "" : "no row, "}${doc.line(doc.lines).text}`
    })
    check(pressed === "filed #sgmid", "a press on a tag in the list right after a letter picks it", JSON.stringify(pressed))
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
    await until(async () => (await lastLine()) === "filed #proj/sgsub/sgnested")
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
    await until(async () => (await lastLine()) === "- call #sgrare" && (await listed()) === 0)
    check(
      (await lastLine()) === "- call #sgrare" && (await listed()) === 0,
      "in a list item, Enter picks the tag rather than starting the next item",
      JSON.stringify(await page.evaluate(() => (window as any).__view.state.doc.toString())),
    )
    await clear()

    // CodeMirror gives its parser 20 ms after each change, by `Date.now()`. A
    // clock that jumps 25 ms each time it is read is a machine too slow for
    // the parser to reach the cursor in that time.
    await page.evaluate(() => {
      const w = window as any
      w.__realNow = Date.now
      let ahead = 0
      Date.now = () => w.__realNow.call(Date) + (ahead += 25)
    })
    await typeAtEnd("filed", " #sg")
    await page.locator(".cm-tooltip-autocomplete").waitFor({ timeout: 3000 }).catch(() => {})
    const before = await labels()
    await page.keyboard.type("m")
    await until(async () => JSON.stringify(await labels()) === JSON.stringify(["sgmid"]))
    const behind = await labels()
    await page.evaluate(() => {
      Date.now = (window as any).__realNow
    })
    check(
      before.length === 5 && JSON.stringify(behind) === JSON.stringify(["sgmid"]),
      "the list comes up and stays while you type on a machine too slow to parse the note at once",
      `${JSON.stringify(before)}, then ${JSON.stringify(behind)}`,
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
    // Removed with a save still to come, it would stand in the way of the next note.
    await settled()
    for (const file of files) if (existsSync(file)) unlinkSync(file)
  }
}

// Bold and Mod-Enter on a link go by the syntax tree, which in a long note
// just opened does not reach the cursor yet. The text and the key go in
// together, so that the parser gets no time in between, and the clock jumps
// while the text does, so that a fast machine does not get there either.
{
  const LONG = "browser-check-unparsed"
  const file = `${VAULT}/${LONG}.md`
  try {
    writeFileSync(file, "Short for now.\n")
    await goTo(LONG)
    await until(async () => (await page.evaluate(() => (window as any).__view.state.doc.toString())) === "Short for now.\n")
    /** Press Ctrl and `key` with the cursor `back` characters from the end of a long note ending in `end`. */
    const pressUnparsed = (end: string, back: number, key: string) =>
      page.evaluate(
        ({ end, back, key }) => {
          const view = (window as any).__view
          const insert = "Some ordinary text.\n\n".repeat(1000) + end
          view.focus()
          const now = Date.now
          let ahead = 0
          Date.now = () => now.call(Date) + (ahead += 25)
          try {
            view.dispatch({
              changes: { from: 0, to: view.state.doc.length, insert },
              selection: { anchor: insert.length - back },
            })
          } finally {
            Date.now = now
          }
          view.contentDOM.dispatchEvent(new KeyboardEvent("keydown", { key, ctrlKey: true, bubbles: true, cancelable: true }))
          return view.state.doc.toString().slice("Some ordinary text.\n\n".length * 1000) as string
        },
        { end, back, key },
      )

    const unbolded = await pressUnparsed("last **bold words**", 5, "b")
    check(
      unbolded === "last bold words",
      "Mod-B takes bold off in a long note not parsed to the cursor yet",
      JSON.stringify(unbolded),
    )
    const around = await pressUnparsed("see [[test2]]", 4, "Enter")
    await until(() => page.evaluate(() => decodeURIComponent(location.hash.slice(1)) === "test2.md"))
    const at = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
    check(
      around === "see [[test2]]" && at === "test2.md",
      "and Mod-Enter follows a link there",
      `${JSON.stringify(around)}, at ${at}`,
    )
    await settled()
  } finally {
    if (existsSync(file)) unlinkSync(file)
  }
}

// F5 waits for a delete, but not for the note shown after it, for which the
// vault is read first. In a window of its own, whose history starts here.
{
  const names = ["first", "second", "third"].map((name) => `browser-check-gone-${name}`)
  const [FIRST, SECOND, THIRD] = names as [string, string, string]
  const fileOf = (name: string) => `${VAULT}/${name}.md`
  const FOLDER = "browser-check-gone-folder"
  const INNER = "browser-check-gone-inner"
  for (const name of names) writeFileSync(fileOf(name), `${name}\n`)
  mkdirSync(`${VAULT}/${FOLDER}`)
  writeFileSync(fileOf(`${FOLDER}/${INNER}`), `${INNER}\n`)
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  const app = await context.newPage()
  app.on("pageerror", (e) => pageErrors.push(`deleted, then reloaded: ${e}`))
  const waits = waitsOn(app)
  const shows = () =>
    app.evaluate(() => [
      document.querySelector<HTMLInputElement>("#note-title")!.value,
      (window as any).__view.state.doc.toString() as string,
    ])
  const showing = async (name: string, text = `${name}\n`) => {
    const want = JSON.stringify([name, text])
    await waits.until(async () => JSON.stringify(await shows()) === want)
    await waits.settled()
    return JSON.stringify(await shows()) === want
  }
  const tabs = () => app.locator(".nib-tab .nib-tab-label").allTextContents()
  const seen = async () => JSON.stringify([await shows(), await tabs(), hashOf(app)])
  const row = (name: string) => app.locator(`.nib-tree-file[data-path="${name}.md"]`)
  const remove = async (name: string) => {
    await row(name).click({ button: "right" })
    await app.locator(".nib-menu-item", { hasText: "Delete" }).click()
    await app.locator(".nib-confirm-go").click()
  }
  const reload = async () => {
    const loaded = app.waitForEvent("load")
    await app.keyboard.press("F5")
    await loaded
    await app.waitForSelector(".cm-content")
  }
  /** Reload once `gone` has deleted something, before the vault is read again. */
  const reloadJustAfter = async (gone: () => Promise<void>) => {
    let leaving = true
    const holdIndex = async (route: Route) => {
      if (!leaving) await route.continue()
    }
    await app.route("**/api/index", holdIndex)
    const asked = app.waitForRequest("**/api/index")
    await gone()
    await asked
    app.once("framenavigated", () => (leaving = false))
    await reload()
    return () => app.unroute("**/api/index", holdIndex)
  }
  try {
    await app.goto(`${APP_URL}#${FIRST}.md`)
    await showing(FIRST)
    for (const name of [SECOND, THIRD]) {
      await row(name).click({ button: "middle" })
      await showing(name)
    }

    let release = await reloadJustAfter(() => remove(THIRD))
    check(
      (await showing(SECOND)) && (await tabs()).join() === `${FIRST},${SECOND}` && hashOf(app) === `${SECOND}.md`,
      "F5 just after deleting the note showing shows the one before it, and no tab of the one deleted",
      await seen(),
    )
    check(!existsSync(fileOf(THIRD)), "and the note stays deleted")
    await release()

    // Going back to a deleted note and typing makes it again.
    await remove(SECOND)
    await showing(FIRST)
    await app.goBack()
    await showing(SECOND, "")
    await app.evaluate(() => (window as any).__view.focus())
    await app.keyboard.type("again")
    await diskHolds(fileOf(SECOND), "again")
    await waits.settled()
    await reload()
    check(await showing(SECOND, "again"), "F5 shows a deleted note that was gone back to and written in", await seen())

    // A folder takes the note showing with it.
    await app.evaluate((hash) => (location.hash = hash), encodeURIComponent(`${FOLDER}/${INNER}.md`))
    await showing(INNER)
    release = await reloadJustAfter(async () => {
      await app.locator(".nib-tree-dir", { hasText: FOLDER }).first().click({ button: "right" })
      await app.locator(".nib-menu-item", { hasText: "Delete folder" }).click()
      await app.locator(".nib-confirm-go").click()
    })
    check(
      (await showing(SECOND, "again")) && !(await tabs()).includes(INNER) && !existsSync(`${VAULT}/${FOLDER}`),
      "F5 just after deleting the folder of the note showing shows the one before it",
      await seen(),
    )
    await release()

    // The page stays until the new one arrives, here for a second. What is done
    // in it by then is set going first, as Playwright waits for the new one.
    const slowPage = async (route: Route) => {
      await new Promise((done) => setTimeout(done, 1000))
      await route.continue().catch(() => {})
    }
    /** Press F5, have `leaving` done once the page is on its way, and return whether the note could be typed in, by title. */
    const pressReload = async (leaving: "open" | "back", hash = "") => {
      await app.evaluate(
        ({ leaving, hash }) => {
          sessionStorage.removeItem("typable")
          const typable: Record<string, boolean> = {}
          window.addEventListener(
            "beforeunload",
            () => {
              setTimeout(() => (leaving === "back" ? history.back() : (location.hash = hash)), 100)
              setInterval(() => {
                const title = document.querySelector<HTMLInputElement>("#note-title")!.value
                typable[title] = !document.querySelector("[inert] .cm-editor")
                sessionStorage.setItem("typable", JSON.stringify(typable))
              }, 20)
            },
            { once: true },
          )
        },
        { leaving, hash },
      )
      await app.keyboard.press("F5", { noWaitAfter: true })
    }
    const typable = () => app.evaluate(() => JSON.parse(sessionStorage.getItem("typable") ?? "{}"))
    await app.route(APP_URL, slowPage)
    try {
      const loaded = app.waitForEvent("load")
      await pressReload("open", encodeURIComponent(`${FIRST}.md`))
      await loaded
      const were = JSON.stringify(await typable())
      check(
        were === JSON.stringify({ [SECOND]: false, [FIRST]: false }),
        "once F5 is reloading, neither the note showing nor one opened then takes typing",
        were,
      )
      check(await showing(FIRST), "and the note opened then is the one that shows after it", await seen())
      await app.evaluate((hash) => (location.hash = hash), encodeURIComponent(`${SECOND}.md`))
      await showing(SECOND, "again")
      await app.evaluate(() => ((window as any).__stayed = true))
      await pressReload("back")
      await waits.until(async () => (await typable())[FIRST] === true)
      check(
        (await app.evaluate(() => !!(window as any).__stayed)) && (await typable())[FIRST] === true,
        "going back meanwhile calls the reload off, and the note gone back to can be typed in",
        JSON.stringify(await typable()),
      )
      await app.evaluate((hash) => (location.hash = hash), encodeURIComponent(`${SECOND}.md`))
      await showing(SECOND, "again")
      await app.evaluate(() => {
        const view = (window as any).__view
        view.focus()
        view.dispatch({ selection: { anchor: view.state.doc.length } })
      })
      await app.keyboard.type(" and on")
      const saved = await diskHolds(fileOf(SECOND), "again and on")
      const stayed = await app.evaluate(() => !!(window as any).__stayed)
      check(
        saved && stayed,
        "and a note opened after that does not reload the page, and keeps what is typed in it",
        JSON.stringify({ saved, stayed }),
      )
    } finally {
      await app.unroute(APP_URL, slowPage)
    }
  } finally {
    await context.close()
    rmSync(`${VAULT}/${FOLDER}`, { recursive: true, force: true })
    for (const name of names) rmSync(fileOf(name), { force: true })
  }
}

// Pasting an image saves it beside the note and writes the link that shows it.
{
  const FOLDER = "Pasted here"
  const NOTE = `${FOLDER}/Pictures`
  mkdirSync(`${VAULT}/${FOLDER}`)
  writeFileSync(`${VAULT}/${NOTE}.md`, "before\n\nafter\n")
  writeFileSync(`${VAULT}/${FOLDER}/Other.md`, "another\n")
  const context = await browser.newContext({ permissions: ["clipboard-read", "clipboard-write"] })
  const app = await context.newPage()
  const waits = waitsOn(app)
  const images = () => readdirSync(`${VAULT}/${FOLDER}`).filter((name) => !name.endsWith(".md") && !name.startsWith("."))
  const text = (): Promise<string> => app.evaluate(() => (window as any).__view.state.doc.toString())
  const cursorAt = (at: number) =>
    app.evaluate((at) => {
      const view = (window as any).__view
      view.focus()
      view.dispatch({ selection: { anchor: at } })
    }, at)
  /** A dot of a PNG, pasted as Chromium has a screenshot, with text beside it if given, or several of it. */
  const pasteFile = (text = "", copies = 1) =>
    app.evaluate(async ([text, copies]) => {
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = 8
      const png = await new Promise<Blob>((resolve) => canvas.toBlob((blob) => resolve(blob!)))
      const data = new DataTransfer()
      for (let i = 0; i < copies; i++) data.items.add(new File([png], "image.png", { type: "image/png" }))
      if (text) data.setData("text/plain", text)
      const content = (window as any).__view.contentDOM
      content.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
      return [...new Uint8Array(await png.arrayBuffer())]
    }, [text, copies] as const)
  let release = () => {}
  const held = new Promise<void>((resolve) => (release = resolve))
  const slow = async (route: Route) => {
    if (route.request().method() === "PUT") await held
    await route.continue()
  }
  const refuse = (route: Route) =>
    route.request().method() === "PUT" ? route.fulfill({ status: 500, body: "disk full" }) : route.continue()
  const API = "**/api/image?*"
  try {
    await app.goto(`${APP_URL}#${encodeURIComponent(`${NOTE}.md`)}`)
    await waits.until(async () => (await text()).startsWith("before"))

    await app.route(API, slow)
    await cursorAt("before\n".length)
    const bytes = await pasteFile()
    const link = (await text()).split("\n")[1]!
    check(/^!\[\]\(\d{4}-\d\d-\d\d-\d{6}\.png\)$/.test(link), "a pasted image is linked by the date and time", link)
    const name = link.slice(4, -1)
    // Typed on, and drawn, while its file is still being written.
    await app.keyboard.press("ArrowDown")
    await app.keyboard.press("Home")
    await app.keyboard.type("on ")
    const broken = await waits.until(() =>
      app.evaluate(() => {
        const img = document.querySelector<HTMLImageElement>(".cm-md-image")
        return !!img?.complete && img.naturalWidth === 0
      }),
    )
    release()
    const drawn = await waits.until(() =>
      app.evaluate(() => document.querySelector<HTMLImageElement>(".cm-md-image")?.naturalWidth === 8),
    )
    check(broken && drawn, "and is drawn once its file is there", JSON.stringify({ broken, drawn }))
    check(
      images().join() === name && readFileSync(`${VAULT}/${FOLDER}/${name}`).equals(Buffer.from(bytes)),
      "in a file beside the note, as it was copied",
      images().join(),
    )
    check(
      await diskHolds(`${VAULT}/${NOTE}.md`, `before\n${link}\non after\n`),
      "with the link and what was typed meanwhile in the note",
      await text(),
    )
    await app.unroute(API, slow)

    await cursorAt(0)
    await pasteFile("cells ")
    check(
      (await text()).startsWith("cells before") && images().length === 1,
      "where there is text too, the text is pasted",
      (await text()).slice(0, 40),
    )

    await app.route(API, refuse)
    const was = await text()
    await cursorAt(0)
    await pasteFile()
    const said = await waits.until(() =>
      app.evaluate(() => document.querySelector("#status")!.textContent!.includes("the image was not saved: ")),
    )
    check(
      said && (await text()) === was && images().length === 1,
      "an image that cannot be saved leaves no link, and the status line says why",
      `${await app.locator("#status").textContent()}; ${(await text()).slice(0, 60)}`,
    )
    await app.unroute(API, refuse)

    // WebKitGTK tells the page nothing of the image it is about to paste.
    // Chromium does so of one that comes as HTML, which takes the same way.
    await app.evaluate(async () => {
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = 9
      const html = new Blob([`<img src="${canvas.toDataURL()}">`], { type: "text/html" })
      await navigator.clipboard.write([new ClipboardItem({ "text/html": html })])
    })
    await cursorAt(0)
    await app.keyboard.press("Control+v")
    const second = await waits.until(async () => images().length === 2)
    await app.keyboard.type("!")
    check(
      second && /^!\[\]\([\d-]+\.png\)!cells/.test(await text()),
      "an image only the browser itself can paste is saved too, and the note keeps the keyboard",
      `${(await text()).slice(0, 60)}; ${images().join()}`,
    )

    await cursorAt(0)
    await pasteFile("", 2)
    const both = await waits.until(async () => images().length === 4)
    const links = [...(await text()).split("!cells")[0]!.matchAll(/!\[\]\(([\d-]+\.png)\)/g)].map(([, name]) => name!)
    check(
      both && links.length === 3 && new Set(links).size === 3 && links.every((name) => images().includes(name)),
      "several images pasted at once are each saved and linked",
      `${links.join()}; ${images().join()}`,
    )

    // Not saved, but only known once another note is open.
    let fail = () => {}
    const failing = new Promise<void>((resolve) => (fail = resolve))
    const refuseLate = async (route: Route) => {
      if (route.request().method() === "PUT") await failing
      await refuse(route)
    }
    await app.route(API, refuseLate)
    try {
      await cursorAt(0)
      await pasteFile()
      await app.evaluate((hash) => (location.hash = hash), encodeURIComponent(`${FOLDER}/Other.md`))
      await waits.until(async () => (await text()).startsWith("another"))
      fail()
      const named = await waits.until(() =>
        app.evaluate(
          (note) => document.querySelector("#status")!.textContent!.includes(`the image linked to in ${note} was not saved: `),
          `${NOTE}.md`,
        ),
      )
      check(
        named && (await text()) === "another\n",
        "and one that fails with another note open names the note its link is left in",
        `${await app.locator("#status").textContent()}; ${(await text()).slice(0, 60)}`,
      )
    } finally {
      fail()
      await app.unroute(API, refuseLate)
    }
  } finally {
    release()
    await context.close()
    rmSync(`${VAULT}/${FOLDER}`, { recursive: true, force: true })
  }
}

// "Insert image…" in the palette asks for an image as the system does: with the
// page's file field in a browser.
{
  const FOLDER = "Inserted here"
  mkdirSync(`${VAULT}/${FOLDER}`)
  writeFileSync(`${VAULT}/${FOLDER}/Pictures.md`, "before\n\nafter\n")
  const context = await browser.newContext()
  const app = await context.newPage()
  const waits = waitsOn(app)
  const text = (): Promise<string> => app.evaluate(() => (window as any).__view.state.doc.toString())
  const rows = () => app.locator(".nib-switcher-item").allTextContents()
  const named = (rows: string[]) => rows.filter((row) => row.startsWith("Insert image…"))
  try {
    await app.goto(`${APP_URL}#${encodeURIComponent(`${FOLDER}/Pictures.md`)}`)
    await waits.until(async () => (await text()).startsWith("before"))
    await app.evaluate((at) => {
      const view = (window as any).__view
      view.focus()
      view.dispatch({ selection: { anchor: at } })
    }, "before\n".length)
    await app.keyboard.press("Control+o")
    await app.waitForSelector(".nib-switcher-input:focus")
    await waits.until(async () => (await rows()).length > 0)
    const empty = await rows()
    await app.keyboard.type("insert im")
    await waits.until(async () => named(await rows()).length > 0)
    check(
      named(empty).length === 0 && named(await rows()).length === 1 && (await rows())[0]!.startsWith("Insert image…"),
      "the palette offers to insert an image once that is typed, and not before",
      JSON.stringify([empty.slice(0, 3), await rows()]),
    )

    const buffer = Buffer.from(
      "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
      "base64",
    )
    const [chooser] = await Promise.all([app.waitForEvent("filechooser"), app.keyboard.press("Enter")])
    await chooser.setFiles({ name: "A dot.png", mimeType: "image/png", buffer })
    const LINK = "![A dot.png](<A dot.png>)"
    const file = `${VAULT}/${FOLDER}/A dot.png`
    await waits.until(async () => existsSync(file) && readFileSync(file).equals(buffer))
    await app.keyboard.type("!")
    check(
      (await text()) === `before\n${LINK}!\nafter\n` && readFileSync(file).equals(buffer),
      "and picking it puts the image chosen beside the note, and its link at the cursor",
      await text(),
    )
  } finally {
    await context.close()
    rmSync(`${VAULT}/${FOLDER}`, { recursive: true, force: true })
  }
}

// The app on a desktop asks with the system's file dialog, which gives a path.
// The page has a stand-in for the shell.
{
  const context = await browser.newContext()
  const app = await context.newPage()
  app.on("pageerror", (e) => pageErrors.push(`inserting an image: ${e}`))
  await app.addInitScript(() => {
    const shell = {
      pick: null as string | null,
      inside: null as string | null,
      refuse: "",
      filters: [] as string[],
      copied: [] as string[],
    }
    const answers: Record<string, (args: any) => unknown> = {
      current_vault: () => "/vault",
      list_index: () => ({ notes: ["trip/day/a.md"], folders: ["trip", "trip/day"] }),
      note_links: () => ({ links: {}, tags: {} }),
      read_note: () => ({ text: "start", stamp: "1-1" }),
      write_note: () => "1-1",
      "plugin:dialog|open": ({ options }) => {
        shell.filters = options.filters[0].extensions
        return shell.pick
      },
      picked_image: ({ path }) => ({ name: path.split("/").pop(), inside: shell.inside }),
      free_image_path: ({ path }) => path.replace(/(\.\w+)$/, " 2$1"),
      copy_image: ({ from, path }) => {
        if (shell.refuse) throw shell.refuse
        shell.copied.push(`${from} to ${path}`)
      },
    }
    Object.assign(window, {
      __shell: shell,
      __TAURI_INTERNALS__: {
        metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
        transformCallback: () => 0,
        convertFileSrc: (path: string) => path,
        invoke: async (command: string, args: unknown) => answers[command]?.(args) ?? null,
      },
    })
  })
  const waits = waitsOn(app)
  const text = (): Promise<string> => app.evaluate(() => (window as any).__view.state.doc.toString())
  const copied = (): Promise<string[]> => app.evaluate(() => (window as any).__shell.copied)
  const said = () => app.locator("#status").innerText()
  /** Insert the image at `pick` with the palette, at the end of the note. */
  const insert = async (shell: { pick: string | null; inside?: string; refuse?: string }) => {
    await app.evaluate((shell) => {
      Object.assign((window as any).__shell, { inside: null, refuse: "" }, shell)
      const view = (window as any).__view
      view.focus()
      view.dispatch({ selection: { anchor: view.state.doc.length } })
    }, shell)
    await app.keyboard.press("Control+o")
    await app.waitForSelector(".nib-switcher-input:focus")
    await app.keyboard.type("insert")
    await app.locator(".nib-switcher-item", { hasText: "Insert image…" }).click()
  }
  try {
    await app.goto(`${APP_URL}#${encodeURIComponent("trip/day/a.md")}`)
    await waits.until(async () => (await text()) === "start")

    await insert({ pick: "/home/me/Beach #1.JPG" })
    const COPY = "![Beach -1 2.JPG](<Beach -1 2.JPG>)"
    await waits.until(async () => (await copied()).length === 1)
    check(
      (await text()) === `start${COPY}` && (await copied()).join() === "/home/me/Beach #1.JPG to trip/day/Beach -1 2.JPG",
      "in the app, an image picked in the file dialog is copied beside the note and linked",
      JSON.stringify([await text(), await copied()]),
    )
    const filters: string[] = await app.evaluate(() => (window as any).__shell.filters)
    check(filters.includes("jpg") && filters.includes("JPG"), "the dialog shows images, whatever the case of their names", filters.join())

    await insert({ pick: "/vault/trip/maps/50% b.png", inside: "trip/maps/50% b.png" })
    const LINKED = `start${COPY}![50% b.png](<../maps/50%25 b.png>)`
    check(
      (await waits.until(async () => (await text()) === LINKED)) && (await copied()).length === 1,
      "one that is in the vault already is linked to where it is, and not copied",
      JSON.stringify([await text(), await copied()]),
    )

    await insert({ pick: "/home/me/b.png", refuse: "disk full" })
    const refused = await waits.until(async () => (await said()) === "the image was not saved: disk full")
    check(refused && (await text()) === LINKED, "one that cannot be copied leaves no link, and the status line says why", `${await said()}; ${await text()}`)

    await insert({ pick: null })
    await app.keyboard.type("!")
    check(
      (await waits.until(async () => (await text()) === `${LINKED}!`)) && (await copied()).length === 1,
      "and a dialog that is dismissed inserts nothing, with the keyboard back in the note",
      await text(),
    )
  } finally {
    await context.close()
  }
}

await finish()
