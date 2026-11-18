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

/**
 * Waits until `path` is the note shown. The status names it as the last thing
 * `showNote` does, after it has or has not focused the editor, so this is the
 * moment to look.
 */
export const shown = (page: Page, path: string) =>
  page
    .waitForFunction(
      (p) =>
        decodeURIComponent(location.hash.slice(1)) === p &&
        (document.querySelector("#status")?.textContent ?? "").startsWith(p),
      path,
      { timeout: 10_000 },
    )
    .catch(() => {})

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
    .waitForFunction((n) => document.querySelector(".nib-switcher-item")?.textContent === n, tagged, { timeout: 10_000 })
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
  const hit = page.locator(".nib-search-hit", { has: page.locator(".nib-search-where", { hasText: at }) })
  // Failing here fails the check, not the suite, and says where it stopped.
  const found = await tap(page, page.locator('.nib-path-button[aria-label="Search the vault"]'))
    .then(() => page.waitForSelector(".nib-switcher-input:focus", { timeout: 10_000 }))
    .then(() => page.keyboard.type(needle))
    .then(() => hit.first().waitFor({ timeout: 10_000 }))
    .then(() => tap(page, hit.first()))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (found) return check(false, label, found)
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(showing === `${name}.md` && focused === "", label, `${showing}, focused: ${focused}`)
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
  // Failing here fails the check, not the suite, and says where it stopped.
  const tapped = await link
    .waitFor({ timeout: 10_000 })
    .then(() => tap(page, link))
    .then(() => "", (e: Error) => e.message.split("\n")[0])
  if (tapped) return check(false, label, tapped)
  await shown(page, `${name}.md`)
  const showing = await page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
  const focused = await focusedOn(page)
  check(showing === `${name}.md` && focused === "the note", label, `${showing}, focused: ${focused}`)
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
  const button = page.locator('.nib-tree-tool[aria-label^="New note"]')
  // Failing here fails the check, not the suite, and says where it stopped.
  const closed = await page.evaluate(() => document.querySelector<HTMLElement>("#sidebar")?.hidden ?? true)
  const made = await (closed ? tap(page, page.locator("#sidebar-toggle")) : Promise.resolve())
    .then(() => button.waitFor({ timeout: 10_000 }))
    .then(() => tap(page, button))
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
  const text = async () => (await page.locator(".cm-line").allInnerTexts()).join("\n")
  const settle = () => page.waitForTimeout(300)
  const failed = (e: Error) => e.message.split("\n")[0]
  // Failing here fails the check, not the suite, and says where it stopped.
  const typed = await (async () => {
    if ((await focusedOn(page)) !== "the note") await tap(page, page.locator(".cm-line").first())
    await bar.waitFor({ timeout: 10_000 })
    const before = await text()
    await page.keyboard.press("End")
    await page.keyboard.insertText(" and more")
    await settle()
    return before
  })().then(
    (before) => ({ before, error: "" }),
    (e: Error) => ({ before: "", error: failed(e) }),
  )
  const label = `${where}, the bar on the keyboard is out, and after typing its undo can be pressed`
  if (typed.error) return check(false, label, typed.error)
  const after = await text()
  check(after !== typed.before && !(await undo.isDisabled()), label, after)

  const undone = await tap(page, undo).then(settle).then(() => "", failed)
  check(
    !undone && (await text()) === typed.before && (await focusedOn(page)) === "the note",
    `${where}, the bar's undo takes the typing back and leaves the cursor in the note`,
    undone || `${await text()}, focused: ${await focusedOn(page)}`,
  )
  const redone = await tap(page, redo).then(settle).then(() => "", failed)
  check(
    !redone && (await text()) === after && (await focusedOn(page)) === "the note",
    `${where}, the bar's redo puts it back, the cursor still in the note`,
    redone || `${await text()}, focused: ${await focusedOn(page)}`,
  )
  const restored = await tap(page, undo).then(settle).then(() => "", failed)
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
  const text = async () => (await page.locator(".cm-line").allInnerTexts()).join("\n")
  const line = () =>
    page.evaluate(() => {
      const node = getSelection()?.focusNode
      const element = node instanceof Element ? node : node?.parentElement
      return (element?.closest(".cm-line") as HTMLElement | null)?.innerText ?? ""
    })
  const settle = () => page.waitForTimeout(300)
  const failed = (e: Error) => e.message.split("\n")[0]
  const press = (label: string) =>
    tap(page, bar.locator(`[aria-label="${label}"]`))
      .then(settle)
      .then(() => "", failed)
  const state = async () => `${await line()}, focused: ${await focusedOn(page)}`
  // Failing here fails the check, not the suite, and says where it stopped.
  const typed = await (async () => {
    if (!(await page.evaluate(() => document.querySelector<HTMLElement>("#sidebar")?.hidden ?? true))) {
      await tap(page, page.locator("#sidebar-toggle"))
      await settle()
    }
    if ((await focusedOn(page)) !== "the note") await tap(page, page.locator(".cm-line").first())
    await bar.waitFor({ timeout: 10_000 })
    const before = await text()
    await page.keyboard.press("End")
    await page.keyboard.press("Enter")
    await settle()
    await page.keyboard.insertText("words")
    // CodeMirror on Android reads typing off the page a moment later, and a
    // key pressed before then is applied to the text as it was.
    await settle()
    for (let i = 0; i < "words".length; i++) await page.keyboard.press("Shift+ArrowLeft")
    await settle()
    return before
  })().then(
    (before) => ({ before, error: "" }),
    (e: Error) => ({ before: "", error: failed(e) }),
  )
  const label = `${where}, the bar's bold marks the selection, the cursor still in the note`
  if (typed.error) return check(false, label, typed.error)

  const bolded = await press("Bold")
  check(
    !bolded && (await line()) === "**words**" && (await focusedOn(page)) === "the note",
    label,
    bolded || (await state()),
  )
  const unbolded = await press("Bold")
  check(
    !unbolded && (await line()) === "words" && (await focusedOn(page)) === "the note",
    `${where}, and takes the mark off again`,
    unbolded || (await state()),
  )
  await page.keyboard.press("End")
  const italic = await press("Italic")
  await page.keyboard.insertText("so")
  await settle()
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
  await settle()
  check((await text()) === typed.before, `${where}, and the note is left as it was found`, await text())
}
