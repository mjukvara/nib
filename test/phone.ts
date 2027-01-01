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
 * `across` moves the touch along the width, from 0 at the left to 1 at the
 * right.
 */
export const tap = async (page: Page, target: Locator, across = 0.5) => {
  // `boundingBox` waits 30s for an element that is not there.
  const box = (await target.count()) ? await target.boundingBox() : null
  if (!box) throw new Error(`nothing to tap: ${target}`)
  const point = { x: box.x + box.width * across, y: box.y + box.height / 2 }
  const cdp = await page.context().newCDPSession(page)
  try {
    // Lifted without waiting to hear that the press arrived: on a loaded
    // machine the answer can take half a second, and nib takes a finger held
    // that long on a row of the tree for a long press.
    await Promise.all([
      cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] }),
      cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] }),
    ])
  } finally {
    await cdp.detach()
  }
}

/**
 * Types `text` as a phone's keyboard does, through the input method rather
 * than key by key: a word is composed a letter at a time and committed by the
 * space or mark typed after it, and a space or mark is committed as it is.
 * A word at the end is left composing, as on the phone until the next space.
 * Playwright's `type` presses keys, which Gboard never sends.
 */
export const composeText = async (page: Page, text: string) => {
  const cdp = await page.context().newCDPSession(page)
  try {
    let word = ""
    for (const char of text) {
      if (/[\p{L}\p{N}]/u.test(char)) {
        word += char
        await cdp.send("Input.imeSetComposition", { text: word, selectionStart: word.length, selectionEnd: word.length })
        continue
      }
      if (word) await cdp.send("Input.insertText", { text: word })
      word = ""
      await cdp.send("Input.insertText", { text: char })
    }
  } finally {
    await cdp.detach()
  }
}

/**
 * Runs `act` with the page's clock held still. CodeMirror takes changes less
 * than half a second apart for one undo step, so what is typed meanwhile is
 * one step however slow the machine. Only `Date.now` is held, not timers.
 */
const atOneMoment = async <T>(page: Page, act: () => Promise<T>) => {
  await page.evaluate(() => {
    const now = Date.now()
    const w = window as unknown as { __nibNow?: typeof Date.now }
    w.__nibNow = Date.now
    Date.now = () => now
  })
  try {
    return await act()
  } finally {
    await page.evaluate(() => {
      const w = window as unknown as { __nibNow?: typeof Date.now }
      if (w.__nibNow) Date.now = w.__nibNow
      delete w.__nibNow
    })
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
 * What has the focus, which on a phone is what the keyboard types into:
 * "the note" for the editor, "" for nothing, else the element's class.
 */
export const focusedOn = (page: Page) =>
  page.evaluate(() =>
    document.activeElement?.closest(".cm-editor")
      ? "the note"
      : document.activeElement === document.body
        ? ""
        : (document.activeElement?.className ?? ""),
  )

/** The text of the note, as drawn. */
const noteText = async (page: Page) => (await page.locator(".cm-line").allInnerTexts()).join("\n")

/** The text of the line the cursor is in, as drawn. */
const cursorLine = (page: Page) =>
  page.evaluate(() => {
    const node = getSelection()?.focusNode
    const element = node instanceof Element ? node : node?.parentElement
    return (element?.closest(".cm-line") as HTMLElement | null)?.innerText ?? ""
  })

/** Waits for `n` frames to be drawn. */
const frames = (page: Page, n = 3) =>
  page.evaluate(
    (n) =>
      new Promise<void>((done) => {
        const next = (left: number) => (left ? requestAnimationFrame(() => next(left - 1)) : done())
        next(n)
      }),
    n,
  )

/**
 * Frames in which a word the keyboard composed would show up twice, or over
 * what is there, if it does: about 200 ms.
 */
const COMPOSED = 12

/**
 * Waits until `test` holds, and then for `after` frames: on Android CodeMirror
 * acts on Enter and Backspace, and reads what was typed, a frame later, so a
 * key pressed at once could meet the note as it was. Gives up after 5 seconds
 * and says so, and the check after it is the one that fails.
 */
const comesTo = async (page: Page, what: string, test: () => Promise<boolean>, after = 3) => {
  for (const end = Date.now() + 5000; !(await test().catch(() => false)); await page.waitForTimeout(30))
    if (Date.now() >= end) {
      console.log(`comesTo() gave up after 5000 ms waiting for ${what}`)
      break
    }
  await frames(page, after)
}

/** Whether CodeMirror has heard that the note has the cursor. */
const hasCursor = (page: Page) =>
  page.evaluate(() => document.querySelector(".cm-editor")?.classList.contains("cm-focused") === true)

/**
 * Takes the cursor out of the note, and waits until CodeMirror has heard of
 * it: a tap that puts it back before then never brings the bar back.
 */
const leaveNote = async (page: Page) => {
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  await comesTo(page, "the note to lose the cursor", async () => !(await hasCursor(page)))
}

/** Taps the line that holds `words`, and waits until the cursor is in it. */
const tapLine = async (page: Page, words: string, across = 0.5) => {
  await tap(page, page.locator(".cm-line", { hasText: words }), across)
  await comesTo(
    page,
    `the cursor in the line with ${JSON.stringify(words)}`,
    async () => (await hasCursor(page)) && (await cursorLine(page)).includes(words),
  )
}

/** Closes the tree if it is open, and waits until it is. */
const closeTree = async (page: Page) => {
  const closed = () => page.evaluate(() => document.querySelector<HTMLElement>("#sidebar")?.hidden !== false)
  if (await closed()) return
  await tap(page, page.locator("#sidebar-toggle"))
  await comesTo(page, "the tree to close", closed)
}

/** Puts an empty line after the cursor's, with the cursor in it, as Enter at the end of the line does. */
const newLine = async (page: Page) => {
  const before = await page.locator(".cm-line").count()
  await page.keyboard.press("End")
  await page.keyboard.press("Enter")
  await comesTo(
    page,
    "a new line",
    async () => (await page.locator(".cm-line").count()) > before && (await cursorLine(page)).trim() === "",
  )
}

/**
 * Waits until the page has not scrolled, nor what is seen of it slid, nor the
 * path bar moved, for 12 frames, about 200 ms: longer than the bar takes to
 * slide, so that one on its way out is seen going.
 */
export const pageStill = async (page: Page) => {
  const still = await page.evaluate(
    () =>
      new Promise<boolean>((done) => {
        const end = performance.now() + 5000
        let last = ""
        let same = 0
        const look = () => {
          const now = `${scrollY},${visualViewport?.offsetTop},${document.querySelector("#note-path")?.getBoundingClientRect().bottom}`
          same = now === last ? same + 1 : 0
          last = now
          if (same >= 12) done(true)
          else if (performance.now() > end) done(false)
          else requestAnimationFrame(look)
        }
        look()
      }),
  )
  if (!still) console.log("pageStill() gave up after 5000 ms")
}

/**
 * How long a save may take. nib flushes each one to the disk, and on a machine
 * whose disk is busy with something else that has taken over 30 seconds, which
 * says nothing about nib. Opening a note can wait as long: a note just made is
 * written first, and so is what was typed in the one before. So can moving one,
 * and searching, which reads every note.
 */
export const SAVE_LIMIT = 60_000

/**
 * Waits until `path` is the note shown. The path bar names it in the same step
 * in which `showNote` has or has not focused the editor, so this is the moment
 * to look. Not the status line, which names it too: a freeze is said there as
 * well, over the note's name. Says so when it was slow, and when it never came,
 * with what nib said it was doing; the check after it is the one that fails.
 */
export const shown = async (page: Page, path: string) => {
  const from = Date.now()
  const came = await page
    .waitForFunction(
      (p) =>
        decodeURIComponent(location.hash.slice(1)) === p &&
        // The first crumb is the vault.
        `${[...document.querySelectorAll("#note-path .nib-crumb")].slice(1).map((crumb) => crumb.textContent).join("/")}.md` === p,
      path,
      { timeout: SAVE_LIMIT },
    )
    .then(() => true, () => false)
  const took = Date.now() - from
  if (came && took < 5000) return
  const status = await page.evaluate(() => document.querySelector("#status")?.textContent)
  const freezes = await page.evaluate(() => JSON.stringify((window as any).__stalls?.().slice(-3) ?? []))
  console.log(`      ${path} ${came ? "was shown" : "had not been shown"} after ${took} ms, status: ${status}, freezes: ${freezes}`)
}

/**
 * A note picked in the palette is opened to be read, so the keyboard goes
 * down with the palette rather than coming up over the note. `name` is a
 * note in the vault, other than the one showing, that typing it finds first.
 */
export const pickedInPaletteIsRead = async (page: Page, check: Check, name: string, where: string) => {
  // Failing here fails the check, not the suite, and says where it stopped.
  const opened = await tap(page, page.locator('.nib-path-button[aria-label="Open a note"]'))
    .then(() => page.waitForSelector(".nib-switcher-input:focus", { timeout: 10_000 }))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (opened) return check(false, `${where}, a note picked in the palette is not typed into`, opened)
  await page.keyboard.type(name)
  await page
    .waitForFunction((n) => document.querySelector(".nib-switcher-item")?.textContent?.includes(n), name, { timeout: 10_000 })
    .catch(() => {})
  await page.keyboard.press("Enter")
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(
    showing === `${name}.md` && focused === "",
    `${where}, a note picked in the palette is not typed into`,
    `${showing}, focused: ${focused}`,
  )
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
    .waitForFunction((n) => document.querySelector(".nib-switcher-item")?.textContent === n, tagged, { timeout: SAVE_LIMIT })
    .catch(() => {})
  const items = await page.locator(".nib-switcher-item").allTextContents()
  const focused = await focusedOn(page)
  check(
    JSON.stringify(items) === JSON.stringify([tagged]) && focused === "",
    `${where}, a tapped tag lists its notes without raising the keyboard`,
    `${JSON.stringify(items)}, focused: ${focused}`,
  )
}

/**
 * A note a tapped link leads to is opened to be read, so the keyboard stays
 * down. `page` shows a note, without the cursor in it, that links to `name`,
 * a note in the vault.
 */
export const tappedLinkIsRead = async (page: Page, check: Check, name: string, where: string) => {
  const link = page.locator(".cm-md-wikilink", { hasText: name }).first()
  await link.waitFor({ timeout: 10_000 }).catch(() => {})
  await tap(page, link).catch(() => {})
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(
    showing === `${name}.md` && focused === "",
    `${where}, a note a tapped link leads to is not typed into`,
    `${showing}, focused: ${focused}`,
  )
}

/**
 * A tag or link the cursor touches is followed by a tap, unless the note has
 * the keyboard: then the tap puts the cursor in it, to edit it. A note just
 * opened has its cursor at the start, out of sight, and one the keyboard has
 * left still has it where it was. `open` shows a note as the caller can.
 * `tagFirst` starts with a tag no other note has and ends with it again;
 * `linkFirst` starts with a link to `linked` and ends with it again. Each ends
 * on a line of its own: in a wider font a longer line can reach the screen's
 * edge, or wrap in the middle of the tag or link, and a tap then misses its mark.
 */
export const tappedAtCursorFollows = async (
  page: Page,
  check: Check,
  open: (name: string) => Promise<void>,
  tagFirst: string,
  linkFirst: string,
  linked: string,
  where: string,
) => {
  const listed = () =>
    page.evaluate((n) => [...document.querySelectorAll(".nib-switcher-item")].map((item) => item.textContent).join() === n, tagFirst)
  const linkedShown = () => page.evaluate((p) => decodeURIComponent(location.hash.slice(1)) === p, `${linked}.md`)

  await open(tagFirst)
  await tappedTagLists(page, check, tagFirst, `${where}, at the start of a note just opened`)
  await page.keyboard.press("Escape")
  await leftAtFollows(page, check, page.locator(".cm-md-tag"), listed, "tag", where)
  await page.keyboard.press("Escape")

  await open(linkFirst)
  await tappedLinkIsRead(page, check, linked, `${where}, at the start of a note just opened`)
  await open(linkFirst)
  await leftAtFollows(page, check, page.locator(".cm-md-wikilink", { hasText: linked }), linkedShown, "link", where)
}

/**
 * Leaves the cursor against the last of `links`, the last thing on its line,
 * by a tap right of the line, which brings up the keyboard. A tap on it then is for
 * editing it; once the keyboard has gone, a tap follows it. `followed` says
 * whether it was.
 */
const leftAtFollows = async (
  page: Page,
  check: Check,
  links: Locator,
  followed: () => Promise<boolean>,
  what: string,
  where: string,
) => {
  const label = `${where}, a tapped ${what} the cursor was left at is followed once the keyboard is down`
  const line = page.locator(".cm-line").filter({ has: links }).last()
  // Within the line: the brackets the cursor shows make another span of it.
  const link = line.locator(links).last()
  // Failing here fails the check, not the suite, and says where it stopped.
  const typing = await link
    .waitFor({ timeout: 10_000 })
    .then(() => tap(page, line, 0.97))
    .then(() => page.waitForFunction(() => document.activeElement?.closest(".cm-editor"), undefined, { timeout: 10_000 }))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (typing) return check(false, label, typing)

  await tap(page, link)
  // Long enough for a tag's list or a note to come, were it followed.
  await page.waitForTimeout(700)
  const kept = !(await followed())
  const editing = await focusedOn(page)
  check(kept && editing === "the note", `${where}, while the keyboard is up, a tapped ${what} at the cursor takes the cursor instead`, `followed: ${!kept}, focused: ${editing}`)
  // As the keyboard going down leaves it, and so before returning too, lest the
  // next check fail for this one.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  if (!kept) return

  await tap(page, link)
  for (const end = Date.now() + 10_000; Date.now() < end && !(await followed()); ) await page.waitForTimeout(50)
  const was = await followed()
  const focused = await focusedOn(page)
  check(was && focused === "", label, `followed: ${was}, focused: ${focused}`)
}

/**
 * Opens the open note `name` from its tile. A phone's tabs are behind the
 * count of them, which opens a grid of tiles.
 */
export const tapTile = async (page: Page, name: string) => {
  await tap(page, page.locator("#note-path .nib-tab-count"))
  // The path, not the text: a tile's text also holds its note's start, which
  // can name another note.
  const open = page.locator(`.nib-overview-tabs .nib-overview-tile[data-path=${JSON.stringify(`${name}.md`)}] .nib-overview-open`)
  await open.waitFor({ timeout: 10_000 })
  await tap(page, open)
}

/**
 * A note whose tile is tapped in the open notes is opened to be read, so the
 * keyboard stays down. `name` is an open note other than the one showing.
 */
export const tappedTileIsRead = async (page: Page, check: Check, name: string, where: string) => {
  const label = `${where}, a note whose tile is tapped in the open notes is not typed into`
  // Failing here fails the check, not the suite, and says where it stopped.
  const opened = await tapTile(page, name).then(() => "", (e: Error) => e.message.split("\n")[0])
  if (opened) return check(false, label, opened)
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(showing === `${name}.md` && focused === "", label, `${showing}, focused: ${focused}`)
}

/**
 * A note tapped in the tree is opened to be read, so the keyboard stays down.
 * `name` is a note in the vault other than the one showing. The tree is opened
 * first if it is closed, as on a phone; Waydroid's page is wider than nib's
 * narrow screen, so there it is open from the start.
 */
export const tappedRowIsRead = async (page: Page, check: Check, name: string, where: string) => {
  const label = `${where}, a note tapped in the tree is not typed into`
  // The tree's own row, by its path: the backlinks below the tree are
  // `.nib-tree-file` rows too.
  const row = page.locator(`.nib-tree-pane .nib-tree-file[data-path=${JSON.stringify(`${name}.md`)}]`)
  // Failing here fails the check, not the suite, and says where it stopped.
  const closed = await page.evaluate(() => document.querySelector<HTMLElement>("#sidebar")?.hidden ?? true)
  const opened = await (closed ? tap(page, page.locator("#sidebar-toggle")) : Promise.resolve())
    .then(() => row.waitFor({ timeout: 10_000 }))
    .then(() => row.scrollIntoViewIfNeeded())
    .then(() => tap(page, row))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (opened) return check(false, label, opened)
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(showing === `${name}.md` && focused === "", label, `${showing}, focused: ${focused}`)
}

/**
 * A note a search hit leads to is opened to be read, so the keyboard goes
 * down with the search rather than coming up over the note. `needle` is text
 * in `name`, a note in the vault other than the one showing; the hit tapped is
 * the first one in `name`, wherever it is in the list.
 */
export const searchHitIsRead = async (page: Page, check: Check, needle: string, name: string, where: string) => {
  const label = `${where}, a note a search hit leads to is not typed into`
  // A hit says where it is as `<note>:<line>`.
  const at = new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}:\\d+$`)
  // Each answer redraws the whole list, and one comes for every pause in the
  // typing, so a hit drawn for the first letters is gone by the time it is
  // tapped. Only the answer to all of `needle` is the last, and its hits mark
  // all of it.
  const all = new RegExp(`^${needle.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i")
  const hit = page.locator(".nib-search-hit", {
    has: page.locator(".nib-search-where", { hasText: at }),
  }).filter({ has: page.locator("mark", { hasText: all }) })
  // Failing here fails the check, not the suite, and says where it stopped.
  const found = await tap(page, page.locator('.nib-path-button[aria-label="Search the vault"]'))
    .then(() => page.waitForSelector(".nib-switcher-input:focus", { timeout: 10_000 }))
    .then(() => page.keyboard.type(needle))
    .then(() => hit.first().waitFor({ timeout: SAVE_LIMIT }))
    .then(() => tap(page, hit.first()))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (found) return check(false, label, found)
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(showing === `${name}.md` && focused === "", label, `${showing}, focused: ${focused}`)
}

/**
 * Search and the palette close at a tap on their ✕, as a phone has no Escape
 * and, with the keyboard up and a list of hits, little backdrop to tap. The
 * note showing stays. `needle` is text the vault holds, so search lists hits
 * under the field before it is closed.
 */
export const panelsCloseByTouch = async (page: Page, check: Check, needle: string, where: string) => {
  const showing = () => page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const was = await showing()
  const closes = async (opener: string, filled: () => Promise<unknown>) => {
    // Failing here fails the check, not the suite, and says where it stopped.
    const why = await tap(page, page.locator(`.nib-path-button[aria-label="${opener}"]`))
      .then(() => page.waitForSelector(".nib-switcher-input:focus", { timeout: 10_000 }))
      .then(filled)
      .then(() => tap(page, page.locator(".nib-switcher-close")))
      .then(() => page.waitForSelector(".nib-switcher-backdrop", { state: "detached", timeout: 10_000 }))
      .then(() => "", (e: Error) => e.message.split("\n")[0])
    // Left open, it would hold the next check behind it.
    if (why && (await page.locator(".nib-switcher").count())) await page.keyboard.press("Escape")
    return why
  }
  const search = await closes("Search the vault", async () => {
    await page.keyboard.type(needle)
    await page.locator(".nib-search-hit").first().waitFor({ timeout: SAVE_LIMIT })
  })
  check(!search && (await showing()) === was, `${where}, search with hits listed closes at its ✕`, search || (await showing()))
  const palette = await closes("Open a note", async () => {})
  check(!palette && (await showing()) === was, `${where}, the palette closes at its ✕`, palette || (await showing()))
}

/**
 * Android's back closes what is open over the note -- search with hits
 * listed, the palette, find in the note, and on a narrow screen the tree's
 * drawer -- and leaves the same note showing, where it used to go back in
 * the notes' history.
 * `back` presses it: in the app Android's own back, in the browser the page's
 * half of it, `nibBack`, whose answer it returns. With nothing open the page
 * must not take back, or nib could never be left by it.
 */
export const panelsCloseOnBack = async (
  page: Page,
  check: Check,
  needle: string,
  where: string,
  back: () => Promise<boolean | undefined>,
  drawer: boolean,
) => {
  const showing = () => page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const was = await showing()
  const closes = async (open: () => Promise<unknown>, gone: string) => {
    // Failing here fails the check, not the suite, and says where it stopped.
    let taken: boolean | undefined
    const why = await open()
      .then(async () => (taken = await back()))
      .then(() => page.waitForSelector(gone, { state: "detached", timeout: 10_000 }))
      .then(() => (taken === false ? "back was not taken" : ""), (e: Error) => e.message.split("\n")[0])
    // Left open, it would hold the next check behind it.
    if (why && (await page.locator(".nib-switcher, .nib-find").count())) await page.keyboard.press("Escape")
    return why
  }
  const opened = (opener: string) => () =>
    tap(page, page.locator(`.nib-path-button[aria-label="${opener}"]`)).then(() =>
      page.waitForSelector(".nib-switcher-input:focus", { timeout: 10_000 }),
    )
  const search = await closes(async () => {
    await opened("Search the vault")()
    await page.keyboard.type(needle)
    await page.locator(".nib-search-hit").first().waitFor({ timeout: SAVE_LIMIT })
  }, ".nib-switcher-backdrop")
  check(!search && (await showing()) === was, `${where}, back closes search with hits listed`, search || (await showing()))
  const palette = await closes(opened("Open a note"), ".nib-switcher-backdrop")
  check(!palette && (await showing()) === was, `${where}, back closes the palette`, palette || (await showing()))
  const find = await closes(async () => {
    await tap(page, page.locator('#note-path .nib-path-button[aria-label="Find in the note"]'))
    await page.locator(".nib-find").waitFor({ timeout: 10_000 })
  }, ".nib-find")
  check(!find && (await showing()) === was, `${where}, back closes find in the note`, find || (await showing()))
  if (drawer) {
    const tree = await closes(async () => {
      if (await page.evaluate(() => document.querySelector<HTMLElement>("#sidebar")?.hidden ?? true))
        await tap(page, page.locator("#sidebar-toggle"))
      await page.locator(".nib-tree-pane").waitFor({ timeout: 10_000 })
    }, "#sidebar:not([hidden]) .nib-tree-pane")
    check(!tree && (await showing()) === was, `${where}, back closes the tree's drawer`, tree || (await showing()))
  }
}

/**
 * A note a tapped link leads to that is not there yet is opened to be
 * written, so the cursor goes into it and the keyboard comes up. `page` shows
 * a note that links to `name`, which is not in the vault. The cursor is taken
 * out of the note shown first, so it is the tap that puts it in.
 */
export const tappedMissingLinkIsWritten = async (page: Page, check: Check, name: string, where: string) => {
  const label = `${where}, a note a tapped link leads to that is not there yet is typed into`
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  const link = page.locator(".cm-md-wikilink", { hasText: name }).first()
  // Now and then in Waydroid the tap puts the cursor in the note shown instead,
  // and why is not known. So a failure says what it landed on, and where the
  // link was by then.
  await page.evaluate((name) => {
    const seen = window as any
    seen.nibCheckTap = "no press"
    const heard = (event: MouseEvent) => {
      const on = event.target as HTMLElement
      const links = [...document.querySelectorAll<HTMLElement>(".cm-md-wikilink")]
      const box = links.find((l) => l.textContent?.includes(name))?.getBoundingClientRect()
      seen.nibCheckTap = JSON.stringify({
        at: [event.clientX, event.clientY].map(Math.round),
        on: `${on.className || on.tagName}: ${on.textContent?.slice(0, 80)}`,
        link: box && [box.left, box.top, box.right, box.bottom].map(Math.round),
        slid: Math.round(visualViewport?.offsetTop ?? 0),
        shrunk: Math.round(innerHeight - (visualViewport?.height ?? innerHeight)),
      })
    }
    addEventListener("mousedown", heard, { capture: true, once: true })
  }, name)
  // Failing here fails the check, not the suite, and says where it stopped.
  const tapped = await link
    .waitFor({ timeout: 10_000 })
    .then(() => tap(page, link))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (tapped) return check(false, label, tapped)
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  const ok = showing === `${name}.md` && focused === "the note"
  const landed = ok ? "" : `, the tap: ${await page.evaluate(() => (window as any).nibCheckTap)}`
  check(ok, label, `${showing}, focused: ${focused}${landed}`)
}

/**
 * Taps the tree's New note button, opening the tree first if it is closed,
 * as on a phone. Under load the tree can be redrawn, or closed again by the
 * note taking the focus late, between finding the button and tapping it, so
 * a tap that found nothing to tap, and so did nothing, is tried again, up to
 * three times. Fails with what it found the last time.
 */
const tapNewNote = async (page: Page) => {
  const button = page.locator('.nib-tree-tool[aria-label^="New note"]')
  let last = ""
  for (let attempt = 0; attempt < 3; attempt++) {
    const closed = await page.evaluate(() => document.querySelector<HTMLElement>("#sidebar")?.hidden ?? true)
    if (closed) await tap(page, page.locator("#sidebar-toggle"))
    try {
      await button.waitFor({ timeout: 10_000 })
      return await tap(page, button)
    } catch (e) {
      const tree = await page.evaluate(() => (document.querySelector<HTMLElement>("#sidebar")?.hidden ? "closed" : "open"))
      last = `${(e as Error).message.split("\n")[0]} (tree ${tree}, try ${attempt + 1})`
      await page.waitForTimeout(300)
    }
  }
  throw new Error(last)
}

/**
 * A note made with the tree's New note button is opened to be written, so the
 * cursor goes into it and the keyboard comes up. `name` is not in the vault;
 * the note is made in the folder of the note showing. The tree is opened first
 * if it is closed, as on a phone, and the cursor is taken out of the note
 * shown, so it is the new note that puts it back.
 */
export const newFromTreeIsWritten = async (page: Page, check: Check, name: string, where: string) => {
  const label = `${where}, a new note made in the tree is typed into`
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  // Failing here fails the check, not the suite, and says where it stopped.
  const made = await tapNewNote(page)
    .then(() => page.waitForSelector(".nib-ask-field:focus", { timeout: 10_000 }))
    .then(() => page.keyboard.type(name))
    .then(() => page.keyboard.press("Enter"))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (made) return check(false, label, made)
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(showing === `${name}.md` && focused === "the note", label, `${showing}, focused: ${focused}`)
}

/**
 * A new note goes in the folder tapped for it. The tree's New note button
 * asks in the folder of the note showing, which is not `folder`; the name is
 * typed, the folder in the question is tapped, then `folder` in the palette,
 * and the question comes back there with the name kept. Create is tapped, as
 * on a phone, and the note opens at `folder/name` with the cursor in it.
 */
export const newInChosenFolder = async (page: Page, check: Check, name: string, folder: string, where: string) => {
  const label = `${where}, a new note goes in the folder tapped for it`
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  const closed = await page.evaluate(() => document.querySelector<HTMLElement>("#sidebar")?.hidden ?? true)
  const row = page.locator(".nib-switcher-item", { hasText: new RegExp(`^${folder}$`) })
  let asked = ""
  const made = await tapNewNote(page)
    .then(() => page.waitForSelector(".nib-ask-field:focus", { timeout: 10_000 }))
    .then(() => page.keyboard.type(name))
    .then(() => tap(page, page.locator(".nib-ask-where")))
    .then(() => row.waitFor({ timeout: 10_000 }))
    .then(() => tap(page, row))
    .then(() => page.locator(".nib-ask-where", { hasText: folder }).waitFor({ timeout: 10_000 }))
    .then(async () => {
      asked = `${await page.locator(".nib-ask .nib-confirm-text").textContent()}: ${await page.locator(".nib-ask-field").inputValue()}`
    })
    .then(() => tap(page, page.locator(".nib-ask .nib-choice-button")))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (made) {
    // Escape in the palette asks again, and Escape there drops the question,
    // so the checks after this one start with neither open, and with the
    // tree closed again if this opened it.
    for (let i = 0; i < 2 && (await page.locator(".nib-ask, .nib-switcher").count()); i++) {
      await page.keyboard.press("Escape")
      await page.waitForTimeout(200)
    }
    const open = await page.evaluate(() => !(document.querySelector<HTMLElement>("#sidebar")?.hidden ?? true))
    if (closed && open) await tap(page, page.locator("#sidebar-toggle")).catch(() => {})
    return check(false, label, made)
  }
  await shown(page, `${folder}/${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(
    asked === `New note in ${folder}: ${name}` && showing === `${folder}/${name}.md` && focused === "the note",
    label,
    `${asked}; ${showing}, focused: ${focused}`,
  )
}

/**
 * A note is moved into a folder by touch, where a mouse would drag it: a
 * long press on its row in the tree opens its menu, "Move to…" is tapped,
 * then `folder` in the palette. `name` is a note at the vault's root, and
 * `folder` a folder in it. The press is dispatched as pointer events rather
 * than held over CDP, as the browser suite's long press is: CDP's touch ends
 * a held finger with a click, which a phone's long press does not, and that
 * click lands outside the menu and closes it. The taps after it are real.
 * The tree is opened first if it is closed, as on a phone, and closed again
 * after if this opened it.
 */
export const movedByTouch = async (page: Page, check: Check, name: string, folder: string, where: string) => {
  const label = `${where}, a long press on a note in the tree moves it to the folder tapped`
  const row = (path: string) => page.locator(`.nib-tree-pane .nib-tree-file[data-path=${JSON.stringify(path)}]`)
  const item = page.locator(".nib-switcher-item", { hasText: new RegExp(`^${folder.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`) })
  const closed = await page.evaluate(() => document.querySelector<HTMLElement>("#sidebar")?.hidden ?? true)
  // Found, scrolled to and pressed in one go: the tree is drawn again when the
  // vault has been read, which takes away a row found a moment before.
  const hold = async (path: string) => {
    const at = await page.evaluate((path) => {
      const target = document.querySelector(`.nib-tree-pane .nib-tree-file[data-path=${JSON.stringify(path)}]`)
      if (!target) return null
      target.scrollIntoView({ block: "nearest" })
      const box = target.getBoundingClientRect()
      const at = { pointerType: "touch", isPrimary: true, clientX: Math.round(box.x + 20), clientY: Math.round(box.y + box.height / 2) }
      target.dispatchEvent(new PointerEvent("pointerdown", { ...at, bubbles: true, cancelable: true, composed: true }))
      return at
    }, path)
    if (!at) throw new Error(`nothing to press: ${path}`)
    await page.locator(".nib-menu-item").first().waitFor({ timeout: 5_000 })
    await row(path).dispatchEvent("pointerup", at, { timeout: 5_000 })
  }
  let offered = ""
  // Failing here fails the check, not the suite, and says where it stopped.
  const moved = await (closed ? tap(page, page.locator("#sidebar-toggle")) : Promise.resolve())
    .then(() => row(`${name}.md`).waitFor({ timeout: SAVE_LIMIT }))
    .then(() => hold(`${name}.md`))
    .then(async () => {
      offered = (await page.locator(".nib-menu-item").allTextContents()).join(",")
    })
    .then(() => tap(page, page.locator(".nib-menu-item", { hasText: "Move to…" })))
    .then(() => item.waitFor({ timeout: 10_000 }))
    .then(() => tap(page, item))
    .then(() => row(`${name}.md`).waitFor({ state: "detached", timeout: SAVE_LIMIT }))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  // Neither the menu nor the palette is left open for the checks after this.
  for (let i = 0; i < 2 && (await page.locator(".nib-menu, .nib-switcher").count()); i++) {
    await page.keyboard.press("Escape")
    await page.waitForTimeout(200)
  }
  const open = await page.evaluate(() => !(document.querySelector<HTMLElement>("#sidebar")?.hidden ?? true))
  if (closed && open) await tap(page, page.locator("#sidebar-toggle")).catch(() => {})
  check(!moved && offered.includes("Move to…"), label, moved || `offered: ${offered}`)
}

/** The size of the picture `pastedImageIsSaved` pastes, which no other in a note has. */
const PASTED_SIDE = 7

/**
 * An image pasted into the note showing is saved beside it, linked, and drawn
 * from its file; one with nothing in it leaves no link. `saved` waits for the
 * file of that name beside the note, and says how many bytes it has.
 *
 * The paste is the page's own, as Chromium makes one of a screenshot, since
 * Waydroid answers every app that reads the clipboard with the text on the
 * host's. So this does not show that Android makes such an event.
 */
export const pastedImageIsSaved = async (
  page: Page,
  check: Check,
  saved: (name: string) => Promise<number>,
  where: string,
) => {
  /** Pastes a square of `side`, or a file with nothing in it, and says how many bytes that was. */
  const paste = (side: number) =>
    page.evaluate(async (side) => {
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = side
      const png = side ? await new Promise<Blob>((done) => canvas.toBlob((blob) => done(blob!), "image/png")) : new Blob()
      const data = new DataTransfer()
      data.items.add(new File([png], "image.png", { type: "image/png" }))
      document
        .querySelector(".cm-content")!
        .dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
      return png.size
    }, side)
  const links = async () => [...(await noteText(page)).matchAll(/!\[\]\(([\d-]+\.png)\)/g)].map(([, name]) => name!)

  await page.locator(".cm-content").click()
  await page.keyboard.press("Control+End")
  await page.keyboard.press("Enter")
  // On Android CodeMirror acts on Enter a frame later, which would be after the paste.
  await frames(page, COMPOSED)
  const bytes = await paste(PASTED_SIDE)
  // Drawn only once the cursor is on another line.
  const [name = ""] = await links()
  await page.keyboard.press("Enter")
  const drawn = await page
    .waitForFunction(
      (side) => [...document.querySelectorAll<HTMLImageElement>(".cm-md-image")].some((img) => img.naturalWidth === side),
      PASTED_SIDE,
      { timeout: SAVE_LIMIT },
    )
    .then(() => true, () => false)
  const size = name ? await saved(name) : 0
  check(
    drawn && size === bytes,
    `${where}, a pasted image is saved beside the note and drawn`,
    `${name || "no link"}: ${size} of ${bytes} bytes, ${drawn ? "drawn" : "not drawn"}`,
  )

  await frames(page, COMPOSED)
  const before = await noteText(page)
  await paste(0)
  const said = page.locator("#status", { hasText: "the image was not saved: " })
  const refused = await said.waitFor({ timeout: SAVE_LIMIT }).then(() => true, () => false)
  const after = await noteText(page)
  check(
    refused && after === before,
    `${where}, one with nothing in it leaves no link, and the status line says so`,
    JSON.stringify([await page.locator("#status").textContent(), after]),
  )
}

/** A PNG, `side` pixels square, made by the page. */
export const squarePng = async (page: Page, side: number) =>
  Buffer.from(
    await page.evaluate((side) => {
      const canvas = document.createElement("canvas")
      canvas.width = canvas.height = side
      return canvas.toDataURL("image/png").split(",")[1]!
    }, side),
    "base64",
  )

/** The side of the picture picked in `pickedImageIsSaved`, which no other in a note has. */
export const PICKED_SIDE = 11

/**
 * An image picked with the button over the keyboard is saved beside the note
 * under its own name, whole, linked and drawn; picked again, it gets a number
 * and the first stays. `picture` is what it is called and how many bytes it
 * has. `pick` presses the button with what it is given, and picks the image in
 * whatever comes up. `saved` is as for `pastedImageIsSaved`.
 */
export const pickedImageIsSaved = async (
  page: Page,
  check: Check,
  picture: { name: string; size: number },
  pick: (press: () => Promise<unknown>) => Promise<void>,
  saved: (name: string) => Promise<number>,
  where: string,
) => {
  const { name, size } = picture
  const second = name.replace(/(\.\w+)$/, " 2$1")
  const button = page.locator('#keybar [aria-label="Insert image"]')
  const pickOne = async (link: string) => {
    // Android's picker takes the keyboard down, and the bar with it, until the
    // note is gone into again.
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
    await page.locator(".cm-content").click()
    await page.keyboard.press("Control+End")
    await page.keyboard.press("Enter")
    await frames(page, COMPOSED)
    await button.scrollIntoViewIfNeeded()
    await pick(() => tap(page, button))
    await comesTo(page, `the link ${link}`, async () => (await noteText(page)).includes(link), COMPOSED)
    // Drawn only once the cursor is on another line.
    await page.keyboard.press("Enter")
  }
  const drawn = (count: number) =>
    page
      .waitForFunction(
        ([side, count]) =>
          [...document.querySelectorAll<HTMLImageElement>(".cm-md-image")].filter((img) => img.naturalWidth === side)
            .length === count,
        [PICKED_SIDE, count] as const,
        { timeout: SAVE_LIMIT },
      )
      .then(() => true, () => false)

  await pickOne(`![${name}](${name})`)
  const first = { drawn: await drawn(1), bytes: await saved(name) }
  check(
    first.drawn && first.bytes === size,
    `${where}, an image picked with the button over the keyboard is saved by its own name and drawn`,
    `${JSON.stringify(first)} ${await page.locator("#status").textContent()}`,
  )
  await pickOne(`![${second}](<${second}>)`)
  const again = { drawn: await drawn(2), bytes: await saved(second), first: await saved(name) }
  check(
    again.drawn && again.bytes === size && again.first === size,
    `${where}, picked again it gets a number, and the first stays`,
    `${JSON.stringify(again)} ${await page.locator("#status").textContent()}`,
  )
}

/**
 * A note made in the palette is opened to be written, so the cursor goes into
 * it and the keyboard comes up. `name` is not in the vault, and no note in it
 * is called so; the row the palette offers to make it is tapped, as on a
 * phone. The cursor is taken out of the note shown first, so it is the new
 * note that puts it back.
 */
export const madeInPaletteIsWritten = async (page: Page, check: Check, name: string, where: string) => {
  const label = `${where}, a new note made in the palette is typed into`
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  // The row that offers a new note carries a "new" hint.
  const row = page.locator(".nib-switcher-item", { has: page.locator(".nib-switcher-hint") })
  // Failing here fails the check, not the suite, and says where it stopped.
  const made = await tap(page, page.locator('.nib-path-button[aria-label="Open a note"]'))
    .then(() => page.waitForSelector(".nib-switcher-input:focus", { timeout: 10_000 }))
    .then(() => page.keyboard.type(name))
    .then(() => row.waitFor({ timeout: 10_000 }))
    .then(() => tap(page, row))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (made) return check(false, label, made)
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(showing === `${name}.md` && focused === "the note", label, `${showing}, focused: ${focused}`)
}

/**
 * Today's note, opened from its button, is opened to be written, so the
 * cursor goes into it and the keyboard comes up, even when it is there
 * already and so is opened rather than made. The caller puts it in the vault
 * first: a note made takes the cursor whatever opened it. The day is the
 * page's own, read off its clock as nib does, so it is the app's in Waydroid.
 * The cursor is taken out of the note shown first, so it is the button that
 * puts it in.
 */
export const todaysNoteIsWritten = async (page: Page, check: Check, where: string) => {
  const label = `${where}, today's note is typed into`
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
  const today = await page.evaluate(() => {
    const now = new Date()
    const pad = (part: number) => String(part).padStart(2, "0")
    return `Daily/${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}.md`
  })
  // Failing here fails the check, not the suite, and says where it stopped.
  const tapped = await tap(page, page.locator(`.nib-path-button[aria-label="Today's note"]`)).then(
    () => "",
    (e: Error) => e.message.split("\n")[0],
  )
  if (tapped) return check(false, label, tapped)
  await shown(page, today)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(showing === today && focused === "the note", label, `${showing}, focused: ${focused}`)
}

/**
 * The bar on the keyboard is out while the note has the cursor, and its undo
 * and redo take typing back and put it back without taking the cursor, and so
 * the keyboard, out of the note. The text goes in as one insertion, as a phone
 * keyboard commits a word, so one undo takes all of it. Pressing End first
 * moves the cursor, and a cursor that moves ends the undo step before it, so
 * an edit made just before stays out of this one. Without End, or with the
 * cursor already at the end of a line just edited, that edit would join it
 * when made less than half a second earlier. The note is left as it was found.
 */
export const keyBarUndoesTyping = async (page: Page, check: Check, where: string) => {
  const bar = page.locator("#keybar")
  const undo = bar.locator('.nib-path-button[aria-label="Undo"]')
  const redo = bar.locator('.nib-path-button[aria-label="Redo"]')
  const text = () => noteText(page)
  const failed = (e: Error) => e.message.split("\n")[0]
  // Failing here fails the check, not the suite, and says where it stopped.
  const typed = await (async () => {
    if ((await focusedOn(page)) !== "the note") await tap(page, page.locator(".cm-line").first())
    await bar.waitFor({ timeout: 10_000 })
    const before = await text()
    await page.keyboard.press("End")
    await page.keyboard.insertText(" and more")
    await comesTo(page, "the typing", async () => (await text()) !== before && !(await undo.isDisabled()))
    return before
  })().then(
    (before) => ({ before, error: "" }),
    (e: Error) => ({ before: "", error: failed(e) }),
  )
  const label = `${where}, the bar on the keyboard is out, and after typing its undo can be pressed`
  if (typed.error) return check(false, label, typed.error)
  const after = await text()
  check(after !== typed.before && !(await undo.isDisabled()), label, after)

  const press = (button: Locator, want: string) =>
    tap(page, button)
      .then(() => comesTo(page, JSON.stringify(want), async () => (await text()) === want))
      .then(() => "", failed)
  const undone = await press(undo, typed.before)
  check(
    !undone && (await text()) === typed.before && (await focusedOn(page)) === "the note",
    `${where}, the bar's undo takes the typing back and leaves the cursor in the note`,
    undone || `${await text()}, focused: ${await focusedOn(page)}`,
  )
  const redone = await press(redo, after)
  check(
    !redone && (await text()) === after && (await focusedOn(page)) === "the note",
    `${where}, the bar's redo puts it back, the cursor still in the note`,
    redone || `${await text()}, focused: ${await focusedOn(page)}`,
  )
  const restored = await press(undo, typed.before)
  check(
    !restored && (await text()) === typed.before,
    `${where}, a last undo on the bar leaves the note as it was found`,
    restored || (await text()),
  )
}

/**
 * The bar's bold and italic mark what is selected, and take a mark off again,
 * without taking the cursor out of the note; with nothing selected, a mark is
 * put down to type into. The word is typed on a line of its own after the
 * cursor's, and selected with Shift and the arrow keys, as a hardware keyboard
 * does, since a page drives no long press. A line of its own, because after an
 * edit Android's keyboard takes up the word at the cursor as its composition
 * again, and text inserted then replaces that word. The text checked is the
 * cursor's line as drawn: the marks show while the cursor touches them. A
 * tree open beside the note, as on Waydroid's wide screen, lies over the
 * bar's marks, so it is closed first, and it stays closed. The note is left
 * as it was found.
 */
export const keyBarMarksSelection = async (page: Page, check: Check, where: string) => {
  const bar = page.locator("#keybar")
  const text = () => noteText(page)
  const line = () => cursorLine(page)
  const failed = (e: Error) => e.message.split("\n")[0]
  const lineIs = (want: string, after?: number) =>
    comesTo(page, JSON.stringify(want), async () => (await line()) === want, after)
  const press = (label: string, want: string) =>
    tap(page, bar.locator(`[aria-label="${label}"]`))
      .then(() => lineIs(want))
      .then(() => "", failed)
  const state = async () => `${await line()}, focused: ${await focusedOn(page)}`
  // Failing here fails the check, not the suite, and says where it stopped.
  const typed = await (async () => {
    await closeTree(page)
    if ((await focusedOn(page)) !== "the note") await tap(page, page.locator(".cm-line").first())
    await bar.waitFor({ timeout: 10_000 })
    const before = await text()
    await newLine(page)
    await page.keyboard.insertText("words")
    await lineIs("words")
    for (let i = 0; i < "words".length; i++) await page.keyboard.press("Shift+ArrowLeft")
    await comesTo(page, "the word selected", () => page.evaluate(() => getSelection()?.toString() === "words"))
    return before
  })().then(
    (before) => ({ before, error: "" }),
    (e: Error) => ({ before: "", error: failed(e) }),
  )
  const label = `${where}, the bar's bold marks the selection, the cursor still in the note`
  if (typed.error) return check(false, label, typed.error)

  const bolded = await press("Bold", "**words**")
  check(
    !bolded && (await line()) === "**words**" && (await focusedOn(page)) === "the note",
    label,
    bolded || (await state()),
  )
  const unbolded = await press("Bold", "words")
  check(
    !unbolded && (await line()) === "words" && (await focusedOn(page)) === "the note",
    `${where}, and takes the mark off again`,
    unbolded || (await state()),
  )
  await page.keyboard.press("End")
  const italic = await press("Italic", "words**")
  await page.keyboard.insertText("so")
  await lineIs("words*so*")
  check(
    !italic && (await line()) === "words*so*" && (await focusedOn(page)) === "the note",
    `${where}, and a mark with nothing selected is typed into`,
    italic || (await state()),
  )

  // The line typed, and the line break before it.
  await page.keyboard.press("End")
  const typedLine = (await line()).length
  for (let i = 0; i <= typedLine; i++) await page.keyboard.press("Shift+ArrowLeft")
  await page.keyboard.press("Backspace")
  await comesTo(page, "the note as it was", async () => (await text()) === typed.before)
  check((await text()) === typed.before, `${where}, and the note is left as it was found`, await text())
}

/**
 * Find in the note has no key on a phone, so the path bar has a button for
 * it, and the panel's buttons are for a thumb. `needle` is in the note at
 * least twice, in lower case and in text drawn as it is written, and the
 * cursor is after the last of them, so that the first match found is the
 * first in the note. The panel is closed again, the note as it was found.
 */
export const findInNote = async (page: Page, check: Check, needle: string, where: string) => {
  const until = (predicate: () => boolean) =>
    page.waitForFunction(predicate, undefined, { timeout: 5000 }).then(
      () => true,
      () => false,
    )
  const inField = () => document.activeElement?.className.includes("nib-find-field") === true
  const counting = (text: string) =>
    page
      .waitForFunction((t) => document.querySelector(".nib-find-count")?.textContent === t, text, { timeout: 5000 })
      .then(
        () => true,
        () => false,
      )
  const findCount = async () => (await page.locator(".nib-find-count").textContent().catch(() => "")) ?? ""
  const text = () => noteText(page)
  const failed = (e: Error) => e.message.split("\n")[0]
  // The panel is inside the editor, so `focusedOn` would say the note.
  const focused = () => page.evaluate(() => document.activeElement?.className ?? "")
  const before = await text()
  const matches = before.split(needle).length - 1
  const findButton = page.locator('#note-path .nib-path-button[aria-label="Find in the note"]')

  // Failing here fails the check, not the suite, and says where it stopped.
  const opened = await tap(page, findButton).then(() => "", failed)
  check(
    !opened && (await until(inField)) && (await page.locator(".nib-find").count()) === 1,
    `${where}, the path bar's find button opens find in the note, ready to type into`,
    opened || `focused: ${await focused()}`,
  )
  if (opened) return
  const panelBox = await page.locator(".nib-find").boundingBox()
  const screen = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  check(
    panelBox !== null &&
      panelBox.x >= 0 &&
      panelBox.x + panelBox.width <= screen.width &&
      panelBox.y >= 0 &&
      panelBox.y + panelBox.height <= screen.height,
    `${where}, and the panel is on the screen`,
    `${JSON.stringify(panelBox)} on ${JSON.stringify(screen)}`,
  )
  await page.keyboard.type(needle)
  check(
    matches >= 2 && (await counting(`1 of ${matches}`)),
    `${where}, typing finds the matches in the note`,
    `${await findCount()}, ${matches} in the note`,
  )

  const sizes = await page
    .locator(".nib-find-row:not([hidden]) .nib-find-button")
    .evaluateAll((els) =>
      els.map((el) => {
        const box = el.getBoundingClientRect()
        return { height: Math.round(box.height), width: Math.round(box.width) }
      }),
    )
  check(
    sizes.length === 4 && sizes.every((size) => size.height >= 40 && size.width >= 40),
    `${where}, with buttons a thumb can hit`,
    sizes.map((size) => `${size.width}x${size.height}`).join(" "),
  )
  const fieldWidth = async () => (await page.locator(".nib-find-field").boundingBox())?.width ?? 0
  const widthAtOne = await fieldWidth()
  check(widthAtOne >= 90, `${where}, and still room in the field to see what was typed`, `${widthAtOne}`)

  await page.keyboard.type("zq")
  const noMatches = await counting("no matches")
  const widthAtNone = await fieldWidth()
  check(
    noMatches && widthAtNone === widthAtOne,
    `${where}, a query with no matches leaves the field as wide as it was`,
    `${await findCount()}: ${widthAtOne} to ${widthAtNone}`,
  )
  const countFits = await page
    .locator(".nib-find-count")
    .evaluate((el) => ({ needs: el.scrollWidth, has: el.clientWidth }))
  check(countFits.needs <= countFits.has, `${where}, and shows the count in full`, JSON.stringify(countFits))
  await page.keyboard.press("Backspace")
  await page.keyboard.press("Backspace")
  await counting(`1 of ${matches}`)

  const next = await tap(page, page.locator(".nib-find-button", { hasText: "›" })).then(() => "", failed)
  check(
    !next && (await counting(`2 of ${matches}`)) && (await page.evaluate(inField)),
    `${where}, a tap on next walks to the next match and leaves the typing in the field`,
    next || `${await findCount()}, focused: ${await focused()}`,
  )

  const toggled = await tap(page, page.locator(".nib-find-toggle")).then(() => "", failed)
  const replaceShown = await page
    .locator(".nib-replace-row")
    .waitFor({ state: "visible", timeout: 5000 })
    .then(
      () => true,
      () => false,
    )
  const replaceHeights = await page
    .locator(".nib-replace-row .nib-find-button")
    .evaluateAll((els) => els.map((el) => Math.round(el.getBoundingClientRect().height)))
  check(
    !toggled &&
      replaceShown &&
      replaceHeights.length === 2 &&
      replaceHeights.every((h) => h >= 40) &&
      (await page.evaluate(() => document.activeElement?.className === "nib-replace-field")),
    `${where}, the arrow opens replace, with buttons as big, ready to type the replacement`,
    toggled || `${replaceHeights.join(" ")}, focused: ${await focused()}`,
  )

  const again = await tap(page, findButton).then(() => "", failed)
  check(
    !again &&
      (await until(inField)) &&
      (await page.locator(".nib-find").count()) === 1 &&
      (await page.locator(".nib-find-field").inputValue()) === needle,
    `${where}, a second tap on the button keeps the panel and its query, back in the field`,
    again || `focused: ${await focused()}`,
  )

  const closed = await tap(page, page.locator(".nib-find-button", { hasText: "✕" })).then(() => "", failed)
  check(
    !closed && (await until(() => document.querySelector(".nib-find") === null)) && (await text()) === before,
    `${where}, and a tap on close puts it away, the note as it was`,
    closed || (await text()),
  )
}

/**
 * Find in the note stays below the status bar while the note is scrolled
 * down under it, where its close button can be pressed. A long note is
 * showing at its top, with the path bar; this leaves it there, find closed.
 * The status bar's height is the strip `body::before` covers it with, which
 * is the inset the page was given, or none.
 */
export const findBelowStatusBar = async (page: Page, check: Check, where: string) => {
  const failed = (e: Error) => e.message.split("\n")[0]
  const close = page.locator(".nib-find-button", { hasText: "✕" })
  await page.evaluate(() => scrollTo(0, 0))
  const opened = await tap(page, page.locator('#note-path .nib-path-button[aria-label="Find in the note"]')).then(
    () => "",
    failed,
  )
  await close.waitFor({ timeout: 5000 }).catch(() => {})
  // A finger scrolls the note, as the skipper did, which puts the path bar
  // away too.
  await swipe(page, 600)
  const seen = await page.evaluate(() => {
    const inset = parseFloat(getComputedStyle(document.body, "::before").height) || 0
    const panel = document.querySelector(".cm-panels-top")?.getBoundingClientRect()
    const button = [...document.querySelectorAll(".nib-find-button")].find((b) => b.textContent === "✕")
    const box = button?.getBoundingClientRect()
    const there = box && document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return {
      y: Math.round(scrollY),
      inset: Math.round(inset),
      top: panel ? Math.round(panel.top) : null,
      pressable: !!button && !!there && button.contains(there),
    }
  })
  check(
    !opened && seen.y > 300 && seen.top !== null && seen.top >= seen.inset && seen.pressable,
    `${where}, find in a scrolled note stays below the status bar, its ✕ in reach`,
    opened || JSON.stringify(seen),
  )
  const closed = await tap(page, close).then(() => "", failed)
  check(
    !closed &&
      (await page
        .waitForFunction(() => document.querySelector(".nib-find") === null, undefined, { timeout: 5000 })
        .then(
          () => true,
          () => false,
        )),
    `${where}, and a tap on it closes find there`,
    closed,
  )
  await page.evaluate(() => scrollTo(0, 0))
}

/**
 * Starts counting the compositions that end on the note's EditContext, and
 * returns whether one has ended since. False where there is no EditContext.
 */
const compositionEnds = async (page: Page) => {
  const before = await page.evaluate(() => {
    const w = window as unknown as { __nibCompositionEnds?: number }
    const context = (document.querySelector(".cm-content") as (HTMLElement & { editContext?: EventTarget }) | null)
      ?.editContext
    if (!context) return -1
    if (w.__nibCompositionEnds === undefined) {
      w.__nibCompositionEnds = 0
      context.addEventListener("compositionend", () => w.__nibCompositionEnds!++)
    }
    return w.__nibCompositionEnds
  })
  return async () =>
    before >= 0 &&
    (await page.evaluate(() => (window as unknown as { __nibCompositionEnds: number }).__nibCompositionEnds)) > before
}

/**
 * Waits until the list of completions offers only what has `start` in it. A
 * list that opened before `start` was typed offers everything at first, what
 * is looked for included, and is drawn again as it narrows: a tap on a row of
 * it then finds no row, or another one.
 */
const narrowedTo = (page: Page, start: string) =>
  page
    .waitForFunction(
      (s) => {
        const names = [...document.querySelectorAll(".cm-tooltip-autocomplete li")].map((li) => li.textContent ?? "")
        return names.length > 0 && names.every((n) => n.toLowerCase().includes(s))
      },
      start.toLowerCase(),
      { timeout: 5000 },
    )
    .catch(() => {})

/**
 * Two brackets and the start of a name, typed as the phone's keyboard types
 * them, offer the notes to link to while the name is still being composed,
 * and a tap on one picks it. `name` is a note in the vault whose first three
 * letters start no word in the note. It is typed on a line of its own after
 * the cursor's, for the reason `keyBarMarksSelection` gives, and the note is
 * left as it was found.
 */
export const composedLinkLists = async (
  page: Page,
  check: Check,
  name: string,
  where: string,
) => {
  const text = () => noteText(page)
  const line = () => cursorLine(page)
  const failed = (e: Error) => e.message.split("\n")[0]
  const option = page.locator(".cm-tooltip-autocomplete li", {
    hasText: new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
  })
  // Failing here fails the check, not the suite, and says where it stopped.
  const typed = await (async () => {
    if ((await focusedOn(page)) !== "the note") await tap(page, page.locator(".cm-line").first())
    const before = await text()
    await newLine(page)
    await composeText(page, `see [[${name.slice(0, 3)}`)
    await narrowedTo(page, name.slice(0, 3))
    return before
  })().then(
    (before) => ({ before, error: "" }),
    (e: Error) => ({ before: "", error: failed(e) }),
  )
  const offered = await page.locator(".cm-tooltip-autocomplete li").allTextContents()
  check(
    !typed.error && offered.includes(name),
    `${where}, two brackets typed as the phone's keyboard does offer the notes to link to`,
    typed.error || `${await line()}: ${offered.slice(0, 5).join(", ")}`,
  )
  if (typed.error) return
  const ended = await compositionEnds(page)
  const picked = await tap(page, option)
    .then(() => comesTo(page, "the pick", async () => (await line()) === `see [[${name}`))
    .then(() => "", failed)
  check(
    !picked && (await line()) === `see [[${name}` && (await focusedOn(page)) === "the note",
    `${where}, and a tap on one picks it, the cursor still in the note`,
    picked || `${await line()}, focused: ${await focusedOn(page)}`,
  )
  // The pick changed the word the keyboard was composing, and a keyboard
  // still composing over its first letters would replace them with the
  // next word it commits.
  if (!picked) await comesTo(page, "the composition to end", ended)
  const over = !picked && (await ended())
  check(over, `${where}, and the pick ends what the keyboard was composing`, picked || (over ? "" : "it is still composing"))
  if (!picked) {
    await composeText(page, " ")
    await comesTo(page, "the space", async () => (await line()) === `see [[${name} `, COMPOSED)
  }
  check(
    !picked && (await line()) === `see [[${name} `,
    `${where}, and a space typed after the pick keeps the link`,
    picked || (await line()),
  )

  // Then the line typed, and the line break before it, with the cursor put
  // back by leaving the note, as it is left when a check fails midway.
  await leaveNote(page)
  const cleared = await tapLine(page, `see [[${name.slice(0, 3)}`).then(() => "", failed)
  await page.keyboard.press("End")
  const typedLine = (await line()).length
  for (let i = 0; i <= typedLine; i++) await page.keyboard.press("Shift+ArrowLeft")
  await page.keyboard.press("Backspace")
  await comesTo(page, "the note as it was", async () => (await text()) === typed.before)
  check(!cleared && (await text()) === typed.before, `${where}, and the note is left as it was found`, cleared || (await text()))
}

/**
 * A `#` and the start of a tag, typed as the phone's keyboard types them,
 * offer the vault's tags while the name is still being composed, and a tap
 * on one picks it. `tag` is in a note other than the open one, and no other
 * tag in the vault starts with its first four letters, nor does a word in
 * the note. It is typed on a line of its own after the cursor's, for the
 * reason `keyBarMarksSelection` gives, and the note is left as it was found.
 */
export const composedTagSuggests = async (
  page: Page,
  check: Check,
  tag: string,
  where: string,
) => {
  const text = () => noteText(page)
  const line = () => cursorLine(page)
  const failed = (e: Error) => e.message.split("\n")[0]
  const start = tag.slice(0, 4)
  const option = page.locator(".cm-tooltip-autocomplete li .cm-completionLabel", {
    hasText: new RegExp(`^${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`),
  })
  // Failing here fails the check, not the suite, and says where it stopped.
  const typed = await (async () => {
    if ((await focusedOn(page)) !== "the note") await tap(page, page.locator(".cm-line").first())
    const before = await text()
    await newLine(page)
    await composeText(page, `see #${start}`)
    await narrowedTo(page, start)
    return before
  })().then(
    (before) => ({ before, error: "" }),
    (e: Error) => ({ before: "", error: failed(e) }),
  )
  const offered = await page.locator(".cm-tooltip-autocomplete li .cm-completionLabel").allTextContents()
  check(
    !typed.error && JSON.stringify(offered) === JSON.stringify([tag]),
    `${where}, a tag's start typed as the phone's keyboard does offers the vault's tags`,
    typed.error || `${await line()}: ${offered.slice(0, 5).join(", ")}`,
  )
  if (typed.error) return
  const ended = await compositionEnds(page)
  const picked = await tap(page, option)
    .then(() => comesTo(page, "the pick", async () => (await line()) === `see #${tag}`))
    .then(() => "", failed)
  check(
    !picked && (await line()) === `see #${tag}` && (await focusedOn(page)) === "the note",
    `${where}, and a tap on one picks it, the cursor still in the note`,
    picked || `${await line()}, focused: ${await focusedOn(page)}`,
  )
  // As in `composedLinkLists`.
  if (!picked) await comesTo(page, "the composition to end", ended)
  const over = !picked && (await ended())
  check(over, `${where}, and the pick ends what the keyboard was composing`, picked || (over ? "" : "it is still composing"))
  if (!picked) {
    await composeText(page, " ")
    await comesTo(page, "the space", async () => (await line()) === `see #${tag} `, COMPOSED)
  }
  check(
    !picked && (await line()) === `see #${tag} `,
    `${where}, and a space typed after the pick keeps the tag`,
    picked || (await line()),
  )

  // As in `composedLinkLists`: the note is left, then the line typed goes,
  // and the line break before it.
  await leaveNote(page)
  const cleared = await tapLine(page, `see #${start}`, 0.95).then(() => "", failed)
  if (await page.locator(".nib-switcher").count()) await page.keyboard.press("Escape")
  await page.keyboard.press("End")
  const typedLine = (await line()).length
  for (let i = 0; i <= typedLine; i++) await page.keyboard.press("Shift+ArrowLeft")
  await page.keyboard.press("Backspace")
  await comesTo(page, "the note as it was", async () => (await text()) === typed.before)
  const open = (await page.locator(".nib-switcher").count()) > 0
  check(
    !cleared && !open && (await text()) === typed.before,
    `${where}, and the note is left as it was found`,
    cleared || `${await text()}${open ? ", the palette open" : ""}`,
  )
}

/**
 * A tag typed as the phone's keyboard types it, the `#` committed on its own
 * and the name composed, is drawn as a tag, and once the note is saved a tap
 * on it lists the note. `tag` is in no note in the vault, and `note` is the
 * open note as the palette names it. It is typed on a line of its own after
 * the cursor's, for the reason `keyBarMarksSelection` gives, and the note is
 * left as it was found. Keep `tag` short: the cleanup taps that line near its
 * right end to land past the tag, which works only while the line fits on
 * one line of the screen.
 */
export const composedTagLists = async (page: Page, check: Check, tag: string, note: string, where: string) => {
  const text = () => noteText(page)
  const failed = (e: Error) => e.message.split("\n")[0]
  const typedTag = page.locator(".cm-md-tag", { hasText: new RegExp(`^#${tag}$`) })
  const items = () => page.locator(".nib-switcher-item").allTextContents()
  // Failing here fails the check, not the suite, and says where it stopped.
  const typed = await (async () => {
    if ((await focusedOn(page)) !== "the note") await tap(page, page.locator(".cm-line").first())
    const before = await text()
    await newLine(page)
    // The space after the name commits it, as the phone's keyboard does.
    await composeText(page, `filed #${tag} `)
    await typedTag.waitFor({ timeout: 5000 }).catch(() => {})
    return before
  })().then(
    (before) => ({ before, error: "" }),
    (e: Error) => ({ before: "", error: failed(e) }),
  )
  const drawn = await page.locator(".cm-md-tag").allTextContents()
  check(
    !typed.error && (await typedTag.count()) === 1 && (await focusedOn(page)) === "the note",
    `${where}, a tag typed as the phone's keyboard does is drawn as a tag`,
    typed.error || `${JSON.stringify(drawn)}, focused: ${await focusedOn(page)}`,
  )
  if (typed.error) return

  // The palette lists the note as it was saved last, and the vault is read
  // again a moment after a save, so the tap is tried again until it is.
  let listed: string[] = []
  let tapped = ""
  // What an empty answer was: no list at all, or one with nothing in it; and
  // whether the note was saved by then.
  let last = ""
  for (const until = Date.now() + SAVE_LIMIT; Date.now() < until; ) {
    await page
      .waitForFunction(() => document.querySelector("#status")?.textContent?.startsWith("saved"), null, { timeout: 5000 })
      .catch(() => {})
    tapped = await tap(page, typedTag).then(() => "", failed)
    // The list is what it was when it opened, so a wrong one stays wrong.
    await page.locator(".nib-switcher").waitFor({ timeout: 3000 }).catch(() => {})
    await frames(page)
    listed = await items()
    if (JSON.stringify(listed) === JSON.stringify([note])) break
    last = await page.evaluate(() => {
      const field = document.querySelector<HTMLInputElement>(".nib-switcher-input")
      return `${field ? `a list headed ${JSON.stringify(field.placeholder)}` : "no list"}, status: ${document.querySelector("#status")?.textContent}`
    })
    if (await page.locator(".nib-switcher").count()) await page.keyboard.press("Escape")
    // Long enough that the next tap is not the second of a double tap.
    await page.waitForTimeout(400)
  }
  check(
    !tapped && JSON.stringify(listed) === JSON.stringify([note]),
    `${where}, and once saved a tap on it lists the note`,
    tapped || `${JSON.stringify(listed)}${last && `, the last try without it: ${last}`}`,
  )

  // The line typed, and the line break before it. The line is tapped near
  // its right end, past the tag, which a tap would follow again.
  if (await page.locator(".nib-switcher").count()) await page.keyboard.press("Escape")
  await comesTo(page, "the palette to close", async () => (await page.locator(".nib-switcher").count()) === 0)
  const cleared = await tapLine(page, `filed #${tag}`, 0.95).then(() => "", failed)
  await page.keyboard.press("End")
  const typedLine = `filed #${tag} `.length
  for (let i = 0; i <= typedLine; i++) await page.keyboard.press("Shift+ArrowLeft")
  await page.keyboard.press("Backspace")
  await comesTo(page, "the note as it was", async () => (await text()) === typed.before)
  const open = (await page.locator(".nib-switcher").count()) > 0
  check(
    !cleared && !open && (await text()) === typed.before,
    `${where}, and the note is left as it was found, the palette closed`,
    cleared || `${await text()}${open ? ", the palette open" : ""}`,
  )
}

/**
 * The bar on the keyboard with words typed as the phone's keyboard types
 * them: undo and redo take back and put back words the keyboard committed,
 * a mark put down with nothing selected takes the words composed after it,
 * and the link button's brackets offer the notes to link to while a name is
 * composed in them, the cursor in the note all along, and a mark put down
 * while a word is still composing keeps the word. `name` is a note in the
 * vault whose first three letters start no word in the note. It is typed on
 * a line of its own after the cursor's, for the reason `keyBarMarksSelection`
 * gives, with the tree closed, and the note is left as it was found. Keep
 * `name` short: the cleanup selects the line with Shift-Home, which goes to
 * the start of the line on the screen, so it works only while the line fits
 * on one line of the screen.
 */
export const composedKeyBar = async (page: Page, check: Check, name: string, where: string) => {
  const bar = page.locator("#keybar")
  const text = () => noteText(page)
  const line = () => cursorLine(page)
  const failed = (e: Error) => e.message.split("\n")[0]
  const state = async () => `${await line()}, focused: ${await focusedOn(page)}`
  // An empty line is drawn with a line break in it.
  const inNote = async (want: string) =>
    (await line()).replace(/\n$/, "") === want && (await focusedOn(page)) === "the note"
  const noteIs = (want: string, after?: number) => comesTo(page, JSON.stringify(want), () => inNote(want), after)
  const press = (label: string, want: string) =>
    tap(page, bar.locator(`[aria-label="${label}"]`))
      .then(() => noteIs(want))
      .then(() => "", failed)
  // Ends a word left composing as leaving the note ends it, which keeps the
  // text, and puts the cursor back at the end of the line typed. The line is
  // found by its first words, since the marks are drawn only while the
  // cursor touches them. When the line is not found, as when the words came
  // out doubled, the cursor is left outside the note, so the steps after it
  // fail their checks with why instead of typing into the wrong place. The
  // cursor goes back into the note at its first line, so the checks after
  // these find the keyboard bar up, as they would have.
  let lost = ""
  const endComposing = async () => {
    if (lost) return
    await leaveNote(page)
    lost = await tapLine(page, "more words", 0.95).then(
      () => "",
      (e: Error) => `the cursor was not put back: ${failed(e)}`,
    )
    if (lost) {
      await tap(page, page.locator(".cm-line").first()).catch(() => {})
      return await comesTo(page, "the cursor in the note", () => hasCursor(page))
    }
    await page.keyboard.press("End")
    await frames(page)
  }
  // Failing here fails the check, not the suite, and says where it stopped.
  const typed = await (async () => {
    await closeTree(page)
    if ((await focusedOn(page)) !== "the note") await tap(page, page.locator(".cm-line").first())
    await bar.waitFor({ timeout: 10_000 })
    const before = await text()
    await page.keyboard.press("End")
    await page.keyboard.press("Enter")
    // Past the time CodeMirror joins changes into one undo step, so the
    // line break is a step of its own and the undo takes only the words.
    await page.waitForTimeout(700)
    await atOneMoment(page, async () => {
      await composeText(page, "more words ")
      await noteIs("more words ", COMPOSED)
    })
    return before
  })().then(
    (before) => ({ before, error: "" }),
    (e: Error) => ({ before: "", error: failed(e) }),
  )
  const label = `${where}, words the phone's keyboard committed reach the note, the bar's undo enabled`
  if (typed.error) return check(false, label, typed.error)
  check((await line()) === "more words " && !(await bar.locator('[aria-label="Undo"]').isDisabled()), label, await state())
  const undone = await press("Undo", "")
  check(!undone && (await inNote("")), `${where}, and the bar's undo takes them back, the cursor still in the note`, undone || (await state()))
  const redone = await press("Redo", "more words ")
  check(
    !redone && (await inNote("more words ")),
    `${where}, and its redo puts them back, the cursor still in the note`,
    redone || (await state()),
  )

  const italic = await press("Italic", "more words **")
  if (!italic) {
    await composeText(page, "so far")
    await noteIs("more words *so far*", COMPOSED)
  }
  check(
    !italic && (await inNote("more words *so far*")),
    `${where}, a mark with nothing selected takes the words composed after it`,
    italic || (await state()),
  )
  await endComposing()

  // The keyboard is still composing `w` when the bar puts the marks down
  // after it, and would replace it with the next word it commits. The
  // italic's marks are not drawn now that the cursor has left them.
  const bold = lost || (await composeText(page, " w").then(() => press("Bold", "more words so far w****"), failed))
  if (!bold) {
    await composeText(page, "x ")
    await noteIs("more words so far w**x **", COMPOSED)
  }
  check(
    !bold && (await inNote("more words so far w**x **")),
    `${where}, and a mark put down while a word is composing keeps the word`,
    bold || (await state()),
  )
  await endComposing()

  // Undo while `y` is composing takes back the space and `y`, a step of
  // their own after the wait, and the keyboard would put the next word it
  // commits over where `y` was. Both have to go in one undo: with the space
  // left, that place is still the right one, and a second undo can hide the
  // wrong one.
  await page.waitForTimeout(700)
  const undoBoth = async () => {
    await atOneMoment(page, async () => {
      await composeText(page, " y")
      await noteIs("more words so far w**x ** y")
    })
    return press("Undo", "more words so far w**x **")
  }
  const undo = lost || (await undoBoth().catch(failed))
  if (!undo) {
    await composeText(page, "z ")
    await noteIs("more words so far w**x **z ", COMPOSED)
  }
  check(
    !undo && (await inNote("more words so far w**x **z ")),
    `${where}, and the bar's undo while a word is composing leaves the next word whole`,
    undo || (await state()),
  )
  await endComposing()

  // The brackets offer every note at first, so what counts is the list
  // narrowed to the letters composed. CodeMirror narrows a list already open
  // itself, without asking `completeWikiLink` again, so this does not cover
  // the source while composing; `composedLinkLists` does.
  const start = name.slice(0, 3).toLowerCase()
  const narrowed = (names: string[]) => names.length > 0 && names.every((n) => n.toLowerCase().includes(start))
  const linked = lost || (await press("Link to a note", "more words so far w**x **z [[]]"))
  if (!linked) {
    await composeText(page, name.slice(0, 3))
    await narrowedTo(page, start)
  }
  const names = await page.locator(".cm-tooltip-autocomplete li").allTextContents()
  check(
    !linked && narrowed(names) && names.includes(name) && (await focusedOn(page)) === "the note",
    `${where}, and the link button's brackets offer the notes named by the letters composed in them`,
    linked || `${await line()}: ${names.slice(0, 5).join(", ")}, focused: ${await focusedOn(page)}`,
  )
  await page.keyboard.press("Escape")
  await endComposing()

  // The line typed, and the line break before it, selected from its end,
  // where the cursor hides the italic's marks, so they cannot be counted.
  if (!lost) {
    await page.keyboard.press("Shift+Home")
    await page.keyboard.press("Shift+ArrowLeft")
    await page.keyboard.press("Backspace")
    await comesTo(page, "the note as it was", async () => (await text()) === typed.before)
  }
  const open = (await page.locator(".cm-tooltip-autocomplete").count()) > 0
  check(
    !lost && !open && (await text()) === typed.before,
    `${where}, and the note is left as it was found, the list closed`,
    lost || `${await text()}${open ? ", the list open" : ""}`,
  )
}

/**
 * Drags a finger `down` pixels up the screen, which scrolls the page down,
 * and lifts it without a fling: negative drags it down again. Over CDP, as
 * `tap` is, for the same reason.
 */
export const swipe = async (page: Page, down: number) => {
  const cdp = await page.context().newCDPSession(page)
  try {
    const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
    const x = Math.round(width / 2)
    // From a third of the way down for a scroll down, two thirds for one up,
    // so the drag stays on the screen either way.
    const from = Math.round(down > 0 ? (height * 2) / 3 : height / 3)
    const steps = Math.max(4, Math.ceil(Math.abs(down) / 20))
    const at = (y: number) => [{ x, y }]
    await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: at(from) })
    for (let i = 1; i <= steps; i++) {
      await cdp.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: at(from - (down * i) / steps) })
      await page.waitForTimeout(16)
    }
    // Held still before lifting, so the scroll stops where the finger did.
    await page.waitForTimeout(200)
    await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] })
  } finally {
    await cdp.detach()
  }
  // The bar's slide, and the scroll's last events.
  await pageStill(page)
}

/** How many lines up from the end of a long note is more than a screen. */
const LINES_UP = 80

/**
 * The cursor stays below the bars at the top as it is taken up a long note
 * that has the focus: a line at a time, and all at once. On a desktop too.
 */
export const cursorBelowBars = async (page: Page, check: Check, where: string) => {
  const place = async () => {
    await pageStill(page)
    return page.evaluate(() => {
      const bottom = (bar: string) => document.querySelector(bar)?.getBoundingClientRect().bottom ?? 0
      // From the page's selection, as the app has no way to the editor. It has
      // no rectangle on an empty line, which is then as high as the cursor.
      const selection = getSelection()
      const at = selection?.rangeCount ? selection.getRangeAt(0) : null
      const node = at?.startContainer
      const line = (node instanceof Element ? node : node?.parentElement)?.closest(".cm-line")
      return {
        cursor: Math.round((at?.getClientRects()[0] ?? line?.getBoundingClientRect())?.top ?? -1),
        bars: Math.round(Math.max(bottom("#tabs"), bottom("#note-path"))),
        y: Math.round(scrollY),
      }
    })
  }
  const below = (at: Awaited<ReturnType<typeof place>>) => at.bars > 0 && at.cursor >= at.bars

  await page.keyboard.press("Control+End")
  const end = await place()
  for (let i = 0; i < LINES_UP; i++) await page.keyboard.press("ArrowUp")
  const up = await place()
  check(
    up.y > 0 && up.y < end.y && below(up),
    `${where}, the cursor taken up a long note stays below the bars at the top`,
    JSON.stringify({ end, up }),
  )
  await page.keyboard.press("Control+End")
  await pageStill(page)
  await page.keyboard.press("Control+Home")
  const home = await place()
  check(below(home), `${where}, and so it does taken to the note's start at once`, JSON.stringify(home))
}

/**
 * The path bar goes while a long note is scrolled down and comes back as it
 * is scrolled up, and a note opened shows it whatever was scrolled before.
 * A note of more than a few screens is showing at its top; `other` is
 * another note in the vault, which this leaves showing.
 */
export const pathBarAwayOnScroll = async (page: Page, check: Check, other: string, where: string) => {
  // The middle of the bar where it shows, below any status bar.
  let middle = -1
  const bars = () =>
    page.evaluate((at) => {
      const bar = document.querySelector("#note-path")!.getBoundingClientRect()
      const toggle = document.querySelector("#sidebar-toggle")!.getBoundingClientRect()
      const y = at < 0 ? bar.top + bar.height / 2 : at
      // What a finger lands on at the bar's place: the bar, or the note.
      const there = document.elementFromPoint(innerWidth / 2, y)
      return {
        middle: y,
        y: Math.round(scrollY),
        bar: Math.round(bar.bottom),
        toggle: Math.round(toggle.bottom),
        onBar: !!there?.closest("#note-path"),
      }
    }, middle)
  const showing = (b: Awaited<ReturnType<typeof bars>>) => b.bar > 0 && b.toggle > 0
  const gone = (b: Awaited<ReturnType<typeof bars>>) => b.bar <= 0 && b.toggle <= 0

  await page.evaluate(() => {
    ;(document.activeElement as HTMLElement | null)?.blur()
    scrollTo(0, 0)
  })
  await pageStill(page)
  const top = await bars()
  middle = top.middle
  check(
    top.y === 0 && showing(top) && top.onBar,
    `${where}, the path bar shows at the top of a long note`,
    JSON.stringify(top),
  )

  // As nib does to put a note back where it was left.
  await page.evaluate(() => scrollTo(0, 600))
  await pageStill(page)
  const put = await bars()
  await page.evaluate(() => scrollTo(0, 0))
  await pageStill(page)
  check(
    put.y > 300 && showing(put),
    `${where}, and stays when the page is moved there by nib rather than a finger`,
    JSON.stringify(put),
  )

  // A tap on the bar, as on a key above the keyboard, and the page moved by
  // nib right after it, as an Undo or a typed key does.
  await page.evaluate(() => {
    const bar = document.querySelector("#note-path")!
    bar.dispatchEvent(new Event("touchstart", { bubbles: true }))
    bar.dispatchEvent(new Event("touchend", { bubbles: true }))
    scrollTo(0, 600)
  })
  await pageStill(page)
  const tapped = await bars()
  await page.evaluate(() => scrollTo(0, 0))
  await pageStill(page)
  check(
    tapped.y > 300 && showing(tapped),
    `${where}, and stays when nib moves the page just after a tap on a button`,
    JSON.stringify(tapped),
  )

  await swipe(page, 500)
  const scrolled = await bars()
  check(
    scrolled.y > 250 && gone(scrolled) && !scrolled.onBar,
    `${where}, scrolling the note down puts the path bar and the tree's button away`,
    JSON.stringify(scrolled),
  )

  await swipe(page, -120)
  const back = await bars()
  check(
    back.y > 100 && back.y < scrolled.y && showing(back),
    `${where}, and scrolling up a little brings them back, still far from the top`,
    JSON.stringify(back),
  )

  // As a search hit or an Undo does, well after the finger has lifted.
  await swipe(page, 300)
  const before = await bars()
  await page.evaluate(() => scrollTo(0, 0))
  await pageStill(page)
  const jumped = await bars()
  check(
    gone(before) && jumped.y === 0 && showing(jumped),
    `${where}, and the top of the note shows them, also when nib moves the page there`,
    JSON.stringify({ before, jumped }),
  )

  await swipe(page, 300)
  const again = await bars()
  await page.evaluate((path) => (location.hash = encodeURIComponent(`${path}.md`)), other)
  await shown(page, `${other}.md`)
  await pageStill(page)
  const opened = await bars()
  check(
    gone(again) && showing(opened),
    `${where}, and another note opened shows the path bar again`,
    JSON.stringify({ again, opened }),
  )
}
