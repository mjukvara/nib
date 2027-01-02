/**
 * Browser checks at a phone's size, with touch: the bar on the keyboard, the
 * path's buttons, the switcher, what takes the keyboard and what does not, the
 * home screen's shortcuts and tapped tags. The checks `check:android` runs in
 * the app too are in `test/phone.ts`.
 */
import { existsSync, mkdirSync, statSync, unlinkSync, writeFileSync } from "node:fs"
import {
  composedKeyBar,
  composedLinkLists,
  composedTagLists,
  composedTagSuggests,
  cursorBelowBars,
  findInNote,
  findBelowStatusBar,
  keyBarMarksSelection,
  keyBarUndoesTyping,
  madeInPaletteIsWritten,
  movedByTouch,
  newFromTreeIsWritten,
  newInChosenFolder,
  pastedImageIsSaved,
  pickedImageIsSaved,
  PICKED_SIDE,
  squarePng,
  pathBarAwayOnScroll,
  pickedInPaletteIsRead,
  panelsCloseByTouch,
  panelsCloseOnBack,
  pageStill,
  searchHitIsRead,
  shown as shownIn,
  swipe,
  tappedAtCursorFollows,
  tapTile,
  tappedLinkIsRead,
  tappedMissingLinkIsWritten,
  tappedRowIsRead,
  tappedTagLists,
  tappedTileIsRead,
  todaysNoteIsWritten,
} from "../phone.ts"
import {
  APP_URL,
  VAULT,
  check,
  browser,
  pageErrors,
  waitsOn,
  hashOf,
  barBottom,
  TODAY,
  dailyDir,
  dailyFile,
  clearDaily,
  diskHolds,
  finish,
} from "./setup.ts"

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
  const { until, settled, arrived, caretStill, listStill, frames } = waitsOn(app)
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
      "Bold, Italic, Strikethrough, Code, Link to a note, Outdent, Indent, Heading, List, Checkbox, Link to an address, Insert image, Date and time, Undo, Redo",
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

    // A button takes the focus and gives it back, and CodeMirror took the
    // cursor's return for a selection dragged by touch: the letters after the
    // first went to the start of the note.
    const WIDE = "browser-check-wide-typing"
    const wideFile = `${VAULT}/${WIDE}.md`
    const wideText = () => wide.evaluate(() => (window as any).__view.state.doc.toString() as string)
    const hasFocus = () => wideWaits.until(() => wide.evaluate(() => (window as any).__view.hasFocus as boolean))
    writeFileSync(wideFile, "own b own")
    await wide.goto("about:blank")
    await wide.goto(`${APP_URL}#${encodeURIComponent(`${WIDE}.md`)}`)
    await wideWaits.until(async () => (await wideText()) === "own b own")
    await wide.locator(".cm-content").focus()
    await wide.evaluate(() => (window as any).__view.dispatch({ selection: { anchor: 5 } }))
    // Lets CodeMirror settle, so that it is the button it reacts to.
    await wide.waitForTimeout(200)
    await wide.locator("#sidebar-toggle").tap()
    await hasFocus()
    await wide.waitForTimeout(100)
    await wide.keyboard.type(" more")
    check(
      (await wideText()) === "own b more own",
      "on a wide screen, typing goes on where the cursor was after a tap on the tree's button",
      JSON.stringify(await wideText()),
    )

    await wide.evaluate(() => {
      const view = (window as any).__view
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "own b two" }, selection: { anchor: 5 } })
    })
    await diskHolds(wideFile, "own b two")
    await wide.keyboard.type("!")
    writeFileSync(wideFile, "theirs")
    const keep = wide.getByText("Keep mine", { exact: true })
    await keep.waitFor()
    await wide.waitForTimeout(200)
    await keep.tap()
    await hasFocus()
    await wide.keyboard.type(" typed")
    check(
      (await wideText()) === "own b! typed two",
      'and after "Keep mine", when the note was changed somewhere else',
      JSON.stringify(await wideText()),
    )
    await own.close()
  }

  const firstLine = () => app.evaluate(() => (window as any).__view.state.doc.line(1).text)
  const editorFocused = () => app.evaluate(() => (window as any).__view.hasFocus)
  /**
   * Wait until CodeMirror has seen the note lose the cursor, or take it, which
   * is when the bar hears of it. A focus before it has seen the blur never
   * reaches the bar.
   */
  const focusSeen = (focused: boolean) =>
    until(() =>
      app.evaluate((want) => document.querySelector(".cm-editor")!.classList.contains("cm-focused") === want, focused),
    )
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
  await focusSeen(false)
  await app.evaluate(() => {
    delete (document as any).hasFocus
    ;(window as any).__view.contentDOM.dispatchEvent(new FocusEvent("focus"))
  })
  await focusSeen(true)
  await frames()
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
  // The bar went with the keyboard already, so it does not show the blur.
  await focusSeen(false)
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
  await focusSeen(false)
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
  await arrived(async () => (await app.locator(".nib-overview").count()) === 0)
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
  await until(async () => (await app.locator(".nib-overview").count()) === 0)
  check((await app.locator(".nib-overview").count()) === 0, "and Escape puts it away too")

  // Closing from the overview keeps it up, for the next one to close, as a
  // phone browser's does; closing the note showing included.
  await app.locator("#sidebar-toggle").click()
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
    await until(async () => (await app.locator(".nib-menu-item").count()) > 0)
    await tile.dispatchEvent("pointerup", at)
    // The tap the finger ends on, which is not a pick.
    await tile.locator(".nib-overview-open").dispatchEvent("click", { detail: 1 })
    await frames()
  }
  await longPress()
  check(
    (await app.locator(".nib-menu-item").allTextContents()).join(",") === "Pin tab" &&
      (await app.locator(".nib-overview").count()) === 1,
    "a long press on an open note's tile offers to pin it, and leaves the overview up",
    JSON.stringify(await app.locator(".nib-menu-item").allTextContents()),
  )
  await app.locator(".nib-menu-item", { hasText: "Pin tab" }).tap()
  await until(async () => (await app.locator(".nib-overview-tile.is-pinned").count()) === 1)
  check(
    (await app.locator(".nib-overview-tabs .nib-overview-tile.is-pinned .nib-pin").count()) === 1 &&
      (await app.locator(".nib-overview").count()) === 1,
    "and the tile is marked as pinned",
  )
  await longPress()
  check((await app.locator(".nib-menu-item").allTextContents()).join(",") === "Unpin tab", "a pinned tile offers to unpin it")
  await app.locator(".nib-menu-item", { hasText: "Unpin tab" }).tap()
  await until(async () => (await app.locator(".nib-overview-tile.is-pinned").count()) === 0)
  check((await app.locator(".nib-overview-tile.is-pinned").count()) === 0, "and unpinning takes the mark away")
  await app.locator(".nib-overview-done").tap()
  await until(async () => (await app.locator(".nib-overview").count()) === 0)

  // A finger, not a pointer: every button along the top, on the keyboard
  // and in the tree is big enough to hit, and its icon big enough to see,
  // with all of them out at once still on the screen and the note starting
  // below them.
  await app.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: 0, head: 4 } })
    view.focus()
  })
  await until(() => app.locator("#keybar").isVisible())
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
    keyButtons.length === 15 &&
      thumbSized(keyButtons) &&
      keyButtons.filter((box) => box.label === "Undo" || box.label === "Redo").every((box) => box.right <= 390),
    "and so are the keyboard bar's fifteen, with undo and redo on the screen",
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
    icons.length === 14 && icons.every((w) => w >= 20),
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
  await until(() => app.locator(".nib-tree-tool").first().isVisible())
  const tools = await sizes(".nib-tree-tool")
  check(tools.length === 3 && thumbSized(tools), "the tree's own buttons are too", show(tools))
  await app.locator("#sidebar-toggle").click()
  await until(() => app.locator(".nib-tree-tool").first().isHidden())
  await app.evaluate(() => (window as any).__view.dispatch({ selection: { anchor: 0 } }))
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
  await until(async () => !(await undoButton.isDisabled()))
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
  // A note cut short while the bar is away has nothing left to scroll, so no
  // finger could bring the bar back.
  await scrolling.evaluate(() => {
    const view = (window as any).__view
    const lines = Array.from({ length: 80 }, (_, i) => `line ${i}`).join("\n")
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: lines } })
  })
  await scrolling.evaluate(() => (window as any).__view.focus())
  await cursorBelowBars(scrolling, check, "on a phone")
  await swipe(scrolling, 400)
  const pathBottom = () =>
    scrolling.evaluate(() => Math.round(document.querySelector("#note-path")!.getBoundingClientRect().bottom))
  const long = await pathBottom()
  // Away, the bar takes no room from the note: the line goes where it was.
  await scrolling.keyboard.press("Control+Home")
  await pageStill(scrolling)
  const start = await scrolling.evaluate(() => {
    const view = (window as any).__view
    return {
      cursor: Math.round(view.coordsAtPos(0)?.top ?? -1),
      bar: Math.round(document.querySelector("#note-path")!.getBoundingClientRect().bottom),
      height: document.querySelector<HTMLElement>("#note-path")!.offsetHeight,
    }
  })
  check(
    start.bar <= 0 && start.cursor >= 0 && start.cursor < start.height,
    "and with the path bar away, the cursor taken to the note's start goes to the top of the screen",
    JSON.stringify(start),
  )
  await scrolling.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "plain words here\n" } })
  })
  await pageStill(scrolling)
  const short = await pathBottom()
  check(
    long <= 0 && short > 0,
    "and a long note cut short while the path bar is away shows it again",
    `the bar ends at ${long}, then at ${short}`,
  )
  await scrollingWaits.settled()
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

  // As `check:android` pastes one in the app too, into the note made in Daily.
  await pastedImageIsSaved(
    app,
    check,
    async (name) => statSync(`${dailyDir}/${name}`, { throwIfNoEntry: false })?.size ?? 0,
    "on a phone",
  )

  // As `check:android` picks one in Android's own picker.
  const buffer = await squarePng(app, PICKED_SIDE)
  const pickFile = (name: string, mimeType: string) => async (press: () => Promise<unknown>) => {
    const [chooser] = await Promise.all([app.waitForEvent("filechooser"), press()])
    await chooser.setFiles({ name, mimeType, buffer })
  }
  await pickedImageIsSaved(
    app,
    check,
    { name: "IMG_20270101_120000.png", size: buffer.length },
    pickFile("IMG_20270101_120000.png", "image/png"),
    async (name) => statSync(`${dailyDir}/${name}`, { throwIfNoEntry: false })?.size ?? 0,
    "on a phone",
  )
  const beforeRefused = await app.evaluate(() => (window as any).__view.state.doc.toString())
  await pickFile("IMG_1.heic", "image/heic")(() => app.locator('#keybar [aria-label="Insert image"]').tap())
  const refusal = app.locator("#status", { hasText: "the image was not saved: nib cannot show this kind of image" })
  check(
    (await refusal.waitFor({ timeout: 5000 }).then(() => true, () => false)) &&
      (await app.evaluate(() => (window as any).__view.state.doc.toString())) === beforeRefused,
    "a picked image of a kind nib cannot show is refused, with no link left",
    (await app.locator("#status").textContent()) ?? "",
  )
  // The palette's command opens the same picker, which a browser allows only from a tap.
  await app.locator('.nib-path-button[aria-label="Open a note"]').tap()
  await app.locator(".nib-switcher-input").fill("image")
  await pickFile("From the palette.png", "image/png")(() =>
    app.locator(".nib-switcher-item", { hasText: "Insert image…" }).tap(),
  )
  const fromPalette = "![From the palette.png](<From the palette.png>)"
  check(
    await waitsOn(app).until(async () =>
      (await app.evaluate(() => (window as any).__view.state.doc.toString() as string)).includes(fromPalette),
    ),
    "an image can be inserted from the palette by touch",
    (await app.locator("#status").textContent()) ?? "",
  )

  // As `check:android` opens it in the app too.
  await todaysNoteIsWritten(app, check, "on a phone")

  // On Android CodeMirror holds an Enter until the next frame, and an update
  // of the editor before then made it let go of the key. Updated twice here,
  // in the step after the browser's own event for the Enter, and then left for
  // as long as a second line break would take to come.
  const entered = await app.evaluate(async () => {
    const view = (window as any).__view
    view.dispatch({ selection: { anchor: view.state.doc.length } })
    return view.state.doc.lines as number
  })
  await app.evaluate(() => {
    const view = (window as any).__view
    const update = () => queueMicrotask(() => (view.dispatch({}), view.dispatch({})))
    addEventListener("beforeinput", update, { once: true })
  })
  await app.keyboard.press("Enter")
  await app.waitForTimeout(200)
  const linesAfter = await app.evaluate(() => (window as any).__view.state.doc.lines as number)
  check(
    linesAfter === entered + 1,
    "an Enter is kept when the editor is updated just after it, and makes one line",
    `${entered} lines, then ${linesAfter}`,
  )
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
  const { frames } = waitsOn(app)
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
  await frames()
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
  await frames()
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
  await frames()
  check(
    (await app.locator(".nib-switcher-backdrop").count()) === 0,
    "and a word it does not know, or nothing waiting, does nothing",
  )
  await phone.close()
}

// A tapped tag on a phone, as `check:android` taps it in the app too.
{
  const TAGGED = "browser-check-phone-tag"
  const TAG = "browser-check-phone"
  const file = `${VAULT}/${TAGGED}.md`
  writeFileSync(file, `# Phone\n\ntagged #${TAG}\n`)
  // A tag and a link at the very start of a note, and again at the end of it.
  const TAG_FIRST = "browser-check-tag-first"
  const tagFirstFile = `${VAULT}/${TAG_FIRST}.md`
  writeFileSync(tagFirstFile, `#${TAG_FIRST} at the start\n\nand at the end\n\n#${TAG_FIRST}\n`)
  const LINK_FIRST = "browser-check-link-first"
  const linkFirstFile = `${VAULT}/${LINK_FIRST}.md`
  writeFileSync(linkFirstFile, `[[${TAGGED}]] at the start\n\nand at the end\n\n[[${TAGGED}]]\n`)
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
    await app.keyboard.press("Escape")
    const open = async (name: string) => {
      await app.evaluate((p) => {
        location.hash = encodeURIComponent(p)
      }, `${name}.md`)
      await shownIn(app, `${name}.md`)
    }
    await tappedAtCursorFollows(app, check, open, TAG_FIRST, LINK_FIRST, TAGGED, "on a phone")
  } finally {
    await phone.close()
    for (const made of [file, tagFirstFile, linkFirstFile]) if (existsSync(made)) unlinkSync(made)
  }
}

// A phone's vault moves out of the app's own storage once nib comes back to
// the front with all-files access, and the notes in it move along. What is not
// on disk yet has to be written before, since the shell moves files. The
// stand-in moves them as the shell does, a taken name getting a number, and
// fails writes while `error` is set.
{
  const phone = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
    userAgent:
      "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
  })
  try {
    const app = await phone.newPage()
    app.on("pageerror", (e) => pageErrors.push(`moving to the shared vault: ${e}`))
    await app.addInitScript(() => {
      const shell = {
        root: "/own",
        access: false,
        error: "",
        asked: 0,
        // What an icon on the home screen asked for.
        shortcut: "",
        // Whether the move is refused after all, once it is asked for.
        refuses: false,
        // The answers about the move come once these settle: whether there is
        // one to make, and that it is made.
        waits: undefined as Promise<void> | undefined,
        answer: undefined as Promise<void> | undefined,
        vaults: {
          "/own": { "a.md": "own a", "b.md": "own b" },
          "/shared": { "b.md": "shared b" },
        } as Record<string, Record<string, string>>,
      }
      const stamp = (text: string | undefined) => (text === undefined ? null : `1-${text}`)
      const answers: Record<string, (args: any) => unknown> = {
        current_vault: () => shell.root,
        list_index: () => ({ notes: Object.keys(shell.vaults[shell.root]), folders: [] }),
        note_links: () => ({ links: {}, tags: {} }),
        read_note: ({ path }) => {
          const text = shell.vaults[shell.root][path]
          return { text: text ?? null, stamp: stamp(text) }
        },
        write_note: ({ path, text, expected, check }) => {
          if (shell.error) throw shell.error
          const vault = shell.vaults[shell.root]
          if (check && stamp(vault[path]) !== expected) throw "changed on disk"
          vault[path] = text
          return stamp(text)
        },
        rename_note: ({ from, to }) => {
          const vault = shell.vaults[shell.root]
          vault[to] = vault[from]
          delete vault[from]
        },
        shared_vault_waits: () => shell.access && shell.root === "/own",
        adopt_shared_vault: () => {
          shell.asked++
          if (!shell.access || shell.refuses || shell.root === "/shared") return null
          const { "/own": own, "/shared": shared } = shell.vaults
          for (const [path, text] of Object.entries(own))
            shared[path in shared ? path.replace(".md", " 2.md") : path] = text
          shell.vaults["/own"] = {}
          return (shell.root = "/shared")
        },
      }
      Object.assign(window, {
        __shell: shell,
        nibAndroid: { takeShortcut: () => shell.shortcut },
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
          transformCallback: () => 0,
          convertFileSrc: (path: string) => path,
          invoke: async (command: string, args: unknown) => {
            const answer = answers[command]?.(args) ?? null
            if (command === "shared_vault_waits") await shell.waits
            if (command === "adopt_shared_vault") await shell.answer
            return answer
          },
        },
      })
    })
    const { until } = waitsOn(app)
    const shell = () =>
      app.evaluate(() => {
        const { answer: _, waits: __, ...rest } = (window as any).__shell
        return structuredClone(rest)
      }) as Promise<any>
    const set = (to: object) => app.evaluate((to) => void Object.assign((window as any).__shell, to), to)
    const text = () => app.evaluate(() => (window as any).__view.state.doc.toString() as string)
    const said = () => app.locator("#status").innerText()
    const opened = async (note: string) => {
      await app.goto("about:blank")
      await app.goto(`${APP_URL}#${note}.md`)
      await until(async () => (await text()) === `own ${note}`)
    }
    const type = (words: string) =>
      app.evaluate((words) => {
        const view = (window as any).__view
        view.dispatch({ changes: { from: view.state.doc.length, insert: words }, userEvent: "input.type" })
      }, words)
    // As when Android's settings, where the access is given, go away.
    const toFront = () => app.evaluate(() => void window.dispatchEvent(new Event("focus")))
    const moved = () => until(async () => (await said()) === "vault moved to /shared")

    await opened("a")
    await set({ error: "disk full" })
    await type(" typed")
    await until(async () => (await said()).includes("disk full"))
    await set({ error: "", access: true })
    await toFront()
    await moved()
    const retried = await shell()
    check(
      retried.vaults["/shared"]["a.md"] === "own a typed" && (await text()) === "own a typed",
      "a save that failed is tried again before the vault moves to the shared one",
      JSON.stringify(retried.vaults),
    )

    await opened("b")
    await set({ access: true })
    await app.evaluate(() => {
      const view = (window as any).__view
      view.dispatch({ changes: { from: view.state.doc.length, insert: " typed" }, userEvent: "input.type" })
      window.dispatchEvent(new Event("focus"))
    })
    await moved()
    const numbered = (await shell()).vaults["/shared"]
    check(
      numbered["b 2.md"] === "own b typed" && numbered["b.md"] === "shared b",
      "what was just typed moves with its note, also where the note gets a number",
      JSON.stringify(numbered),
    )
    check(
      (await app.locator(".nib-confirm-text").count()) === 0,
      "with no question about the other note of that name",
    )

    await opened("a")
    await set({ error: "disk full", access: true })
    await type(" typed")
    await until(async () => (await said()).includes("disk full"))
    await toFront()
    await app.waitForTimeout(500)
    const kept = await shell()
    check(
      kept.root === "/own" && (await text()) === "own a typed" && (await said()).includes("disk full"),
      "while a save still fails the vault stays where it is, and the status line says why",
      `${kept.root}, ${await text()}, ${await said()}`,
    )
    await set({ error: "" })
    await toFront()
    await moved()
    const after = (await shell()).vaults["/shared"]
    check(after["a.md"] === "own a typed", "and moves with the text once it can be saved", JSON.stringify(after))

    // "b" is another note in the shared vault, so the one here gets a number
    // there, and what is typed as "b" meanwhile would go to the wrong note.
    const holdAnswer = (which: "waits" | "answer") =>
      app.evaluate((which) => {
        ;(window as any).__shell[which] = new Promise<void>((resolve) => ((window as any).__answer = resolve))
      }, which)
    const answer = () => app.evaluate(() => (window as any).__answer())
    const moving = async () => {
      await opened("b")
      await set({ access: true })
      await holdAnswer("answer")
      await app.locator(".cm-content").focus()
      await toFront()
      await until(async () => (await shell()).asked > 0)
    }
    // Focused by script, which an element that takes no typing refuses too.
    const typeIn = async (where: string, words: string) => {
      await app.evaluate((where) => document.querySelector<HTMLElement>(where)!.focus(), where)
      await app.keyboard.type(words)
    }

    await moving()
    await typeIn(".cm-content", "lost ")
    await typeIn("#note-title", "lost")
    // From outside the page, so it comes through all the same.
    await set({ shortcut: "today" })
    await app.evaluate(() => void window.dispatchEvent(new Event("nib-shortcut")))
    // Longer than a save waits for more typing.
    await app.waitForTimeout(800)
    check((await text()) === "own b", "while the shell moves the notes, the note takes no typing", await text())
    await answer()
    const arrived = await moved()
    const untouched = (await shell()).vaults["/shared"]
    check(
      arrived &&
        untouched["b.md"] === "shared b" &&
        untouched["b 2.md"] === "own b" &&
        Object.keys(untouched).length === 3 &&
        (await app.locator(".nib-confirm-text").count()) === 0,
      "so nothing is written to another note that has its name there, asked about it, or made by a shortcut",
      JSON.stringify(untouched),
    )
    const shows = await text()
    await typeIn(".cm-content", "new ")
    check((await text()) !== shows, "and it takes typing again once the notes have moved", await text())

    // The waits let CodeMirror settle before the move and see the focus go
    // during it. Without them the cursor jumped after the first letter typed
    // only now and then; with them it did each time.
    await opened("b")
    await app.locator(".cm-content").focus()
    await app.evaluate(() => {
      const view = (window as any).__view
      view.dispatch({ selection: { anchor: view.state.doc.length } })
    })
    await app.waitForTimeout(200)
    await set({ access: true, refuses: true })
    await holdAnswer("answer")
    await toFront()
    await until(async () => (await shell()).asked > 0)
    await app.waitForTimeout(200)
    await answer()
    check(
      await until(async () => app.evaluate(() => (window as any).__view.hasFocus as boolean)),
      "a move that comes to nothing gives the note the keyboard back",
    )
    await app.waitForTimeout(100)
    await app.keyboard.type(" more")
    check(
      await until(async () => (await shell()).vaults["/own"]["b.md"] === "own b more"),
      "and what is typed then goes where the cursor was, in the note where it still is",
      JSON.stringify((await shell()).vaults),
    )

    // Asking whether there is a move to make does not stop the typing.
    await opened("b")
    await set({ access: true })
    await holdAnswer("waits")
    await toFront()
    await typeIn(".cm-content", "kept ")
    await answer()
    await moved()
    const along = (await shell()).vaults["/shared"]
    check(
      along["b 2.md"]?.includes("kept ") && along["b.md"] === "shared b",
      "what is typed before the move starts goes along with its note",
      JSON.stringify(along),
    )

    await opened("b")
    await app.locator(".cm-content").focus()
    await toFront()
    await app.waitForTimeout(200)
    check(
      (await shell()).asked === 0 && (await app.evaluate(() => (window as any).__view.hasFocus as boolean)),
      "with nothing to move, coming back to the front leaves the keyboard with the note",
    )

    // A name being typed in the title is given to the note before it moves.
    await opened("b")
    await set({ access: true })
    await app.locator("#note-title").focus()
    await app.keyboard.press("Control+a")
    await app.keyboard.type("c")
    await toFront()
    await moved()
    // Long enough for a rename that comes after the move.
    await app.waitForTimeout(200)
    const named = (await shell()).vaults["/shared"]
    check(
      named["b.md"] === "shared b" && named["c.md"] === "own b" && !("b 2.md" in named),
      "a name being typed in the title as the notes move goes to its own note, and no other",
      JSON.stringify(named),
    )
  } finally {
    await phone.close()
  }
}

await finish()
