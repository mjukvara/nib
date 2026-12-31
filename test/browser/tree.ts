/**
 * Browser checks of the tree: its folders' and notes' menus, moving and
 * renaming, dragging, and several notes picked at once.
 */
import {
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
import type { Locator, Request, Response, Route } from "playwright"
import {
  APP_URL,
  LIMIT,
  VAULT,
  check,
  page,
  pageErrors,
  openSwitcher,
  cursorOf,
  docNow,
  diskHolds,
  until,
  settled,
  indexed,
  arrived,
  activeTitle,
  checkDoc,
  hashNow,
  noteOpen,
  offered,
  menuItems,
  closeTabs,
  finish,
} from "./setup.ts"

/**
 * Move what is being dragged to a place and wait until the page has heard that
 * it is there, by the label that follows the pointer. Chromium sends one
 * `dragover` at a time and keeps the latest back until the pointer moves
 * again, as a real one goes on doing, so move it in place until it comes.
 * The row under it is lit by the same event, or not.
 */
const dragTo = (x: number, y: number) =>
  until(async () => {
    await page.mouse.move(x, y)
    return page.evaluate(
      ([x, y]) => {
        const label = document.querySelector<HTMLElement>(".nib-drag-label")
        return (
          !!label &&
          Math.abs(parseFloat(label.style.left) - 12 - x) <= 1 &&
          Math.abs(parseFloat(label.style.top) - 12 - y) <= 1
        )
      },
      [x, y],
    )
  })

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

  // Dismissing what the menu asks gives the note the keyboard back.
  for (const item of ["New folder", "Rename folder", "Delete folder"]) {
    await page.locator(".nib-tree-dir", { hasText: SHELF }).click({ button: "right" })
    await page.locator(".nib-menu-item", { hasText: item }).click()
    await page.locator(".nib-confirm").waitFor({ timeout: 5000 })
    await page.keyboard.press("Escape")
    check(
      await until(() => page.evaluate(() => (window as any).__view.hasFocus as boolean)),
      `dismissing "${item}" gives the note the keyboard`,
    )
  }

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

  const noteCursor = await cursorOf(page.locator(`.nib-tree-file:text-is("${DRAGGED}")`))
  check(noteCursor === "default", "a note row that can be dragged has the regular cursor", noteCursor)

  await page.dragAndDrop(
    `.nib-tree-file:text-is("${DRAGGED}")`,
    `.nib-tree-dir:has-text("${SHELF}")`,
  )
  // For the move itself, not for a quiet moment, which can come before it.
  await arrived(() => existsSync(`${shelfDir}/${DRAGGED}.md`))
  check(
    existsSync(`${shelfDir}/${DRAGGED}.md`) && !existsSync(`${VAULT}/${DRAGGED}.md`),
    "dragging a note onto a folder moves it",
  )
  // Back out first, so the next check starts from the root.
  await page.dragAndDrop(`.nib-tree-file:text-is("${DRAGGED}")`, ".nib-tree-pane", {
    targetPosition: { x: 60, y: 300 },
  })
  await arrived(() => existsSync(`${VAULT}/${DRAGGED}.md`))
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
  await arrived(() => existsSync(`${shelfDir}/${DRAGGED}.md`))
  check(
    existsSync(`${shelfDir}/${DRAGGED}.md`),
    "dropping over an open folder's contents lands in that folder",
    existsSync(`${VAULT}/${DRAGGED}.md`) ? "went to the root instead" : "not where expected",
  )

  // And back out, onto the space below the tree, which is the vault's root.
  await page.dragAndDrop(`.nib-tree-file:text-is("${DRAGGED}")`, ".nib-tree-pane", {
    targetPosition: { x: 60, y: 300 },
  })
  await arrived(() => existsSync(`${VAULT}/${DRAGGED}.md`))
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
  check(asked.includes("everything in it, including 1 note?"), "deleting says how much goes with it", asked)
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

// A folder with files but no notes is not asked about as if it were empty.
const PICTURES = "browser-check-pictures"
try {
  mkdirSync(`${VAULT}/${PICTURES}`)
  writeFileSync(`${VAULT}/${PICTURES}/cat.png`, "not a note")
  const row = page.locator(`.nib-tree-dir[data-path="${PICTURES}"]`)
  await row.waitFor()
  await row.click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Delete folder" }).click()
  const asked = (await page.locator(".nib-confirm-text").textContent()) ?? ""
  check(
    asked === `Delete "${PICTURES}" and everything in it? This cannot be undone.`,
    "deleting a folder without notes says that what is in it goes too",
    asked,
  )
  await page.locator(".nib-confirm-cancel").click()
} finally {
  rmSync(`${VAULT}/${PICTURES}`, { recursive: true, force: true })
  await until(async () => (await page.locator(`.nib-tree-dir[data-path="${PICTURES}"]`).count()) === 0)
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
  writeFileSync(`${VAULT}/${RACK}/rack-one.md`, `[[${RACK}/rack-two]]`)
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
  // Another program writes to both open notes before nib is refused, and nib
  // has passed that over, as they are being moved, once it reads their links.
  const beside = [`${RACK}/rack-one.md`, `${RACK}/deeper/rack-three.md`]
  const unheard = new Set(beside)
  const linksRead = (response: Response) => {
    if (!response.url().includes("/api/links")) return
    const asked = `${decodeURIComponent(response.url())} ${response.request().postData() ?? ""}`
    for (const note of beside) if (asked.includes(note)) unheard.delete(note)
  }
  let refuse = () => {}
  const refusedNow = new Promise<void>((resolve) => (refuse = resolve))
  const holdFolders = async (route: Route) => {
    await refusedNow
    await route.continue()
  }
  await page.route("**/api/folders", holdFolders)
  try {
    const asked = page.waitForRequest("**/api/folders")
    await page.keyboard.press("Enter")
    await asked
    page.on("response", linksRead)
    writeFileSync(`${VAULT}/${beside[0]}`, `next to [[${RACK}/rack-two]]`)
    writeFileSync(`${VAULT}/${beside[1]}`, "three, written to")
    check(await until(() => unheard.size === 0), "nib hears of notes written to while their folder is renamed", [...unheard].join())
    check((await docNow()) === `[[${RACK}/rack-two]]`, "and leaves them as they are until that is over", await docNow())
    refuse()
    // Before the route goes, or it goes while the call is still being let on.
    await arrived(async () => ((await page.textContent("#status")) ?? "").includes("already a folder"))
  } finally {
    page.off("response", linksRead)
    refuse()
    await page.unroute("**/api/folders", holdFolders)
  }
  check(
    existsSync(`${VAULT}/${RACK}/rack-one.md`) && readdirSync(`${VAULT}/${TAKEN}`).length === 0,
    "a name another folder has is refused",
  )
  check(
    ((await page.textContent("#status")) ?? "").includes("already a folder"),
    "and the status line says why",
    (await page.textContent("#status")) ?? "",
  )
  await until(async () => (await docNow()) === `next to [[${RACK}/rack-two]]`)
  check(
    (await docNow()) === `next to [[${RACK}/rack-two]]`,
    "a note written to while nib is refused a new name for its folder shows what was written",
    await docNow(),
  )

  const tabOf = (note: string) => page.locator(`.nib-tab-label[title="${note}"]`)
  await tabOf(beside[1]!).click()
  await until(async () => (await docNow()) === "three, written to")
  check((await docNow()) === "three, written to", "and so does one open in another tab", await docNow())
  await tabOf(beside[0]!).click()
  await until(async () => (await docNow()) === `next to [[${RACK}/rack-two]]`)
  await settled()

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
  await arrived(() => existsSync(`${VAULT}/${SHELVED}/rack-two.md`))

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
  await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
  await page.locator(".nib-ask-field").fill(SHELVED_CASE)
  await page.keyboard.press("Enter")
  await arrived(() => readdirSync(VAULT).includes(SHELVED_CASE))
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
    await dragTo(to.x + 31, to.y + to.height / 2)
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
  await arrived(() => existsSync(`${VAULT}/${TAKEN}/${SHELVED_CASE}/rack-two.md`))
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
  await arrived(() => existsSync(`${VAULT}/${SHELVED_CASE}/rack-one.md`))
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

// Links to a note that is moved or renamed go on leading to it when another
// note has the same name: they get its path then, and its name otherwise.
const TWIN = "browser-check-twin"
const TWIN_HOME = "browser-check-twin-home"
const TWIN_CASE = "browser-check-Twin-Alone"
const TWIN_ALONE = "browser-check-twin-alone"
const TWIN_DIRS = ["a", "b", "c"].map((end) => `browser-check-twins-${end}`)
const TWIN_POINTER = `${VAULT}/browser-check-twin-pointer.md`
try {
  const [dirA, dirB, dirC] = TWIN_DIRS
  for (const dir of TWIN_DIRS) mkdirSync(`${VAULT}/${dir}`)
  writeFileSync(`${VAULT}/${dirA}/${TWIN}.md`, "in a")
  writeFileSync(`${VAULT}/${dirB}/${TWIN}.md`, "in b")
  writeFileSync(`${VAULT}/${TWIN_HOME}.md`, "at the top")
  writeFileSync(TWIN_POINTER, `[[${dirB}/${TWIN}|b]] and [[${TWIN}]]`)
  await indexed("browser-check-twin-pointer.md")

  await openSwitcher()
  await page.keyboard.type(`${dirB}/${TWIN}`)
  await offered(`${dirB}/${TWIN}`)
  await page.keyboard.press("Enter")
  await noteOpen(`${dirB}/${TWIN}.md`)

  const pointsAt = async (link: string, what: string) => {
    const held = await diskHolds(TWIN_POINTER, `[[${link}|b]] and [[${TWIN}]]`)
    check(held, what, readFileSync(TWIN_POINTER, "utf8"))
    await settled()
  }
  await page.dragAndDrop(`.nib-tree-file[data-path="${dirB}/${TWIN}.md"]`, `.nib-tree-dir[data-path="${dirC}"]`)
  await arrived(() => existsSync(`${VAULT}/${dirC}/${TWIN}.md`))
  await pointsAt(`${dirC}/${TWIN}`, "a link to a moved note leads to it, not to another of its name")

  const retitle = async (title: string) => {
    await page.fill("#note-title", title)
    await page.keyboard.press("Enter")
    await arrived(() => existsSync(`${VAULT}/${dirC}/${title}.md`))
  }
  await retitle(TWIN_HOME)
  await pointsAt(`${dirC}/${TWIN_HOME}`, "a link to a note given the name of one at the top leads to it, not to that one")
  await retitle(TWIN_ALONE)
  await pointsAt(TWIN_ALONE, "a link to a note renamed to a name of its own has just the name")

  // Only the case of the title. Read from the folder, as the old name also
  // finds the note where the disk ignores case.
  await page.fill("#note-title", TWIN_CASE)
  await page.keyboard.press("Enter")
  await arrived(() => readdirSync(`${VAULT}/${dirC}`).includes(`${TWIN_CASE}.md`))
  await pointsAt(TWIN_CASE, "a link to a note follows a change of only its case")
  const cased = {
    files: readdirSync(`${VAULT}/${dirC}`),
    title: await page.inputValue("#note-title"),
    rows: await page.locator(`.nib-tree-file[data-path="${dirC}/${TWIN_CASE}.md"]`).count(),
  }
  check(
    cased.files.includes(`${TWIN_CASE}.md`) &&
      !cased.files.includes(`${TWIN_ALONE}.md`) &&
      cased.title === TWIN_CASE &&
      cased.rows === 1,
    "a note can be renamed to change only its case",
    JSON.stringify(cased),
  )
} finally {
  await closeTabs()
  for (const dir of TWIN_DIRS) rmSync(`${VAULT}/${dir}`, { recursive: true, force: true })
  for (const file of [`${VAULT}/${TWIN_HOME}.md`, TWIN_POINTER]) rmSync(file, { force: true })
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
    { timeout: LIMIT },
  ).then(() => true, () => false)
/** Open `notes` in tabs of their own; the last one shows. */
const openInTabs = async (notes: string[]) => {
  for (const note of notes) {
    await openSwitcher()
    await page.keyboard.type(note)
    await offered(note)
    await page.keyboard.press("Control+Enter")
    await arrived(async () => (await activeTitle()) === `${note}.md`)
  }
}
/** Do `move` with its look for links held until the vault was read again. */
const movedDuringReread = async (move: () => Promise<void>) => {
  const reread = page
    .waitForResponse((r) => r.url().includes("/api/index"), { timeout: LIMIT })
    .then(() => true, () => false)
  const holdLinks = async (route: Route) => {
    await reread
    await page.waitForTimeout(100)
    await route.continue()
  }
  await page.route("**/api/links", holdLinks)
  await move()
  const read = await reread
  await settled()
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
    await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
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
  await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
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
  await noteOpen(`${CLASH}.md`)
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
  await noteOpen(`${SETTLED}.md`)
  await page.keyboard.type("saved once")
  check(await diskHolds(settledFile, "saved once"), "a note saves before its time moves")

  // Typing first, so the watcher's reread leaves the note alone and the next
  // save carries the stamp from before the time moved, as on the phone.
  await page.keyboard.type(", then again")
  const moved = new Date(2024, 2, 7, 9, 30)
  utimesSync(settledFile, moved, moved)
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
  // The text is on disk before the page hears that it is. Taking the note away
  // in between leaves a question about a clash over the checks after this.
  await settled()
} finally {
  if (await page.locator(".nib-choice").isVisible()) {
    await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
  }
  if (existsSync(settledFile)) unlinkSync(settledFile)
}

// Typing on through a save that is slow to answer, as on a phone's storage.
// The next save is due before the last one's stamp is back, and sent with the
// old one it would find this window's own change on disk and ask about it.
const SLOW = "browser-check-slow-save"
const slowFile = `${VAULT}/${SLOW}.md`
/** Holds writes, before or after the server has made them, until `letGo`. */
const holdWrites = async (when: "before" | "after") => {
  let letGo = () => {}
  let held = 0
  const gate = new Promise<void>((done) => (letGo = done))
  const hold = async (route: Route) => {
    if (route.request().method() !== "PUT") return route.continue()
    held++
    const response = when === "after" ? await route.fetch() : null
    await gate
    await (response ? route.fulfill({ response }) : route.continue())
  }
  await page.route("**/api/file?*", hold)
  return { letGo, held: () => held, done: () => page.unroute("**/api/file?*", hold) }
}
/** Past the save's debounce, counted on the page's own clock. */
const debounced = () => page.evaluate(() => new Promise<void>((done) => setTimeout(done, 700)))
const asking = () => page.locator(".nib-choice").isVisible()
try {
  await openSwitcher()
  await page.keyboard.type(SLOW)
  await page.keyboard.press("Enter")
  await noteOpen(`${SLOW}.md`)
  await settled()

  const own = await holdWrites("after")
  try {
    await page.keyboard.type("one")
    check(await diskHolds(slowFile, "one"), "a save is on disk before the page hears of it")
    await page.keyboard.type(" two")
    await debounced()
    await page.keyboard.type(" three")
    await debounced()
    check(own.held() === 1, "a save waits for the one under way", `${own.held()} sent`)
    own.letGo()
    const saved = await diskHolds(slowFile, "one two three")
    await settled()
    check(!(await asking()), "typing on through a slow save does not ask about a clash with itself")
    check(saved, "and all of it is written", JSON.stringify(readFileSync(slowFile, "utf8")))
  } finally {
    own.letGo()
    await own.done()
  }

  // A real clash, with more typed while the write that meets it is under way.
  const clash = await holdWrites("before")
  try {
    await page.keyboard.type(" four")
    await until(() => clash.held() === 1)
    writeFileSync(slowFile, "theirs")
    await page.keyboard.type(" five")
    await debounced()
    clash.letGo()
    check(await until(asking), "a clash met by a slow save still asks")
    await page.locator(".nib-choice-button", { hasText: "Load theirs" }).click()
    await until(() => page.evaluate(() => (window as any).__view.state.doc.toString() === "theirs"))
    await debounced()
    await settled()
    const shown = await page.evaluate(() => (window as any).__view.state.doc.toString())
    const onDisk = readFileSync(slowFile, "utf8")
    check(
      shown === "theirs" && onDisk === "theirs" && !(await asking()),
      "and loading theirs gives up what was typed during it too",
      JSON.stringify({ shown, onDisk }),
    )
  } finally {
    clash.letGo()
    await clash.done()
  }

  // What is typed while theirs is read would go with what was given up, though
  // it was typed after the choice.
  for (const way of ["read", "read after going to another note and back", "not read"] as const) {
    const mine = `theirs, mine ${way}`
    const theirs = `theirs, ${way}`
    let letGo = () => {}
    const gate = new Promise<void>((done) => (letGo = done))
    let reads = 0
    const holdRead = async (route: Route) => {
      const path = new URL(route.request().url()).searchParams.get("path")
      if (route.request().method() !== "GET" || path !== `${SLOW}.md`) return route.continue()
      reads++
      await gate
      await (way === "not read" ? route.fulfill({ status: 500, body: "no reading now" }) : route.continue())
    }
    /** Not with `noteOpen`, which waits for the read held here too. */
    const titled = (title: string) =>
      until(() => page.evaluate((title) => document.querySelector<HTMLInputElement>("#note-title")!.value === title, title))
    // The question had the focus, so the way back to typing is a click.
    const clickNote = async () => {
      const line = (await page.locator(".cm-line").first().boundingBox())!
      await page.mouse.click(line.x + 5, line.y + line.height / 2)
      await page.keyboard.press("Control+End")
    }
    const typable = () => page.evaluate(() => !document.querySelector(".cm-editor")!.closest("[inert]"))
    try {
      await page.evaluate((text) => {
        const view = (window as any).__view
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: text }, selection: { anchor: text.length }, userEvent: "input.type" })
      }, mine)
      writeFileSync(slowFile, theirs)
      check(await until(asking), `a clash asks, with theirs then ${way}`)
      // Only now, so that the read held is the one for the answer.
      await page.route("**/api/file?*", holdRead)
      await page.locator(".nib-choice-button", { hasText: "Load theirs" }).click()
      await until(() => reads > 0)
      if (way === "read after going to another note and back") {
        await page.locator('.nib-tree-file[data-path="TODO.md"]').click({ modifiers: ["Control"] })
        await titled("TODO")
        check(await typable(), "another note opened while theirs is read can be typed in")
        await page.locator(`.nib-tree-file[data-path="${SLOW}.md"]`).click()
        await titled(SLOW)
      }
      await clickNote()
      await page.keyboard.type(" lost")
      const during = await docNow()
      check(during === mine, `nothing typed is taken while theirs is ${way}`, JSON.stringify(during))
      letGo()
      const kept = way === "not read" ? mine : theirs
      await until(async () => (await docNow()) === kept && (await typable()))
      await page.unroute("**/api/file?*", holdRead)
      // Where theirs could not be read, typing goes on with no click.
      if (way === "not read") {
        await until(() => page.evaluate(() => document.activeElement === (window as any).__view.contentDOM))
        await page.keyboard.press("Control+End")
      } else await clickNote()
      await page.keyboard.type(" then")
      check((await docNow()) === `${kept} then`, `and typing goes on in the note once theirs is ${way}`, JSON.stringify(await docNow()))
      // Theirs could not be had, so what was typed is still to be asked about.
      if (way === "not read") {
        check(await until(asking), "with the clash asked about again")
        await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
      }
      check(await diskHolds(slowFile, `${kept} then`), `and is saved once theirs is ${way}`, JSON.stringify(readFileSync(slowFile, "utf8")))
      await settled()
    } finally {
      letGo()
      await page.unroute("**/api/file?*", holdRead)
    }
  }
} finally {
  if (await asking()) await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
  if (existsSync(slowFile)) unlinkSync(slowFile)
}

// Another note opens while the last one's save is still under way, and what is
// typed in it waits its turn instead of taking that save's place. Opening the
// note being saved again waits for the save, so that it is not read from
// before it.
const LEFT = "browser-check-left-saving"
const NEXT = "browser-check-opened-meanwhile"
const leftFile = `${VAULT}/${LEFT}.md`
const nextFile = `${VAULT}/${NEXT}.md`
const leftCopy = `${VAULT}/${LEFT} 2.md`
const LEFT_DIR = "browser-check-left dir"
const leftDir = `${VAULT}/${LEFT_DIR}`
const leftMoved = `${leftDir}/${LEFT}.md`
const showing = (name: string, text: string) =>
  page.evaluate(
    ({ name, text }) =>
      document.querySelector<HTMLInputElement>("#note-title")?.value === name &&
      (window as any).__view.state.doc.toString() === text,
    { name, text },
  )
const pick = async (name: string) => {
  await openSwitcher()
  await page.keyboard.type(name)
  await offered(name)
  await page.keyboard.press("Enter")
}
try {
  writeFileSync(nextFile, "next")
  writeFileSync(leftFile, "")
  await indexed(`${NEXT}.md`)
  await indexed(`${LEFT}.md`)
  await pick(LEFT)
  await noteOpen(`${LEFT}.md`)
  await settled()

  const held = await holdWrites("before")
  try {
    // Typed on through the save, so that there is more to write when the next
    // note is asked for, which used to wait for both writes.
    await page.keyboard.type("le")
    await until(() => held.held() === 1)
    await page.keyboard.type("ft")
    await pick(NEXT)
    check(
      await until(() => showing(NEXT, "next"), 5_000),
      "another note opens while the last one's save is under way",
      `${held.held()} writes held`,
    )
    await page.keyboard.press("Control+End")
    await page.keyboard.type(" too")
    await debounced()
    await pick(LEFT)
    await page.waitForTimeout(300)
    check(
      !(await showing(LEFT, "")),
      "the note being saved is not read again before its save lands",
      JSON.stringify(await page.evaluate(() => (window as any).__view.state.doc.toString())),
    )
    held.letGo()
    const back = await until(() => showing(LEFT, "left"))
    await settled()
    check(
      back &&
        (await diskHolds(leftFile, "left")) &&
        (await diskHolds(nextFile, "next too")) &&
        !(await asking()),
      "and once it lands, each note has what was typed in it, without a clash",
      JSON.stringify({ left: readFileSync(leftFile, "utf8"), next: readFileSync(nextFile, "utf8") }),
    )
  } finally {
    held.letGo()
    await held.done()
  }

  // Duplicated from the tree while its save waits, with another note showing,
  // the copy has what was typed in it.
  const again = await holdWrites("before")
  try {
    await page.keyboard.press("Control+End")
    await page.keyboard.type("!")
    await until(() => again.held() === 1)
    await page.keyboard.type("?")
    await pick(NEXT)
    await until(() => showing(NEXT, "next too"), 5_000)
    await page.locator(`.nib-tree-file[data-path="${LEFT}.md"]`).click({ button: "right" })
    await page.locator(".nib-menu-item", { hasText: "Duplicate" }).click()
    await page.waitForTimeout(300)
    again.letGo()
    await until(() => existsSync(leftCopy))
    await settled()
    check(
      existsSync(leftCopy) && readFileSync(leftCopy, "utf8") === "left!?",
      "a note duplicated while its save waits, from another note, is copied with all that was typed",
      JSON.stringify(existsSync(leftCopy) ? readFileSync(leftCopy, "utf8") : null),
    )
  } finally {
    again.letGo()
    await again.done()
  }

  // Moved or deleted from the tree while its save is under way, with another
  // note showing and nothing more to write, the note is saved first: a save
  // that came after would find it gone, and ask about a clash with itself.
  const leaveSaving = async (name: string, typed: string) => {
    await pick(name)
    await noteOpen(`${name}.md`)
    const save = await holdWrites("before")
    await page.keyboard.press("Control+End")
    await page.keyboard.type(typed)
    await until(() => save.held() === 1)
    await pick(NEXT)
    await until(() => showing(NEXT, "next too"), 5_000)
    await page.locator(`.nib-tree-file[data-path="${name}.md"]`).click({ button: "right" })
    return save
  }
  mkdirSync(leftDir, { recursive: true })
  writeFileSync(`${leftDir}/inside.md`, "")
  await indexed(`${LEFT_DIR}/inside.md`)

  const move = await leaveSaving(LEFT, " moved")
  try {
    await page.locator(".nib-menu-item", { hasText: "Move to…" }).click()
    await page.waitForSelector(".nib-switcher-input:focus")
    await page.keyboard.type(LEFT_DIR)
    await page.keyboard.press("Enter")
    await page.waitForTimeout(300)
    check(!existsSync(leftMoved), "a note is not moved before its save lands")
    move.letGo()
    await until(() => existsSync(leftMoved))
    await settled()
    check(
      existsSync(leftMoved) &&
        readFileSync(leftMoved, "utf8") === "left!? moved" &&
        !existsSync(leftFile) &&
        !(await asking()),
      "and then moves with all that was typed, without a clash",
      JSON.stringify({ moved: existsSync(leftMoved) && readFileSync(leftMoved, "utf8"), old: existsSync(leftFile) }),
    )
  } finally {
    move.letGo()
    await move.done()
  }

  const remove = await leaveSaving(`${LEFT} 2`, " gone")
  try {
    await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
    await page.locator(".nib-confirm-go").click()
    await page.waitForTimeout(300)
    check(existsSync(leftCopy), "a note is not deleted before its save lands")
    remove.letGo()
    await until(() => !existsSync(leftCopy))
    await settled()
    check(
      !existsSync(leftCopy) && !(await asking()),
      "and then is deleted, without a clash",
      JSON.stringify({ there: existsSync(leftCopy), asking: await asking() }),
    )
  } finally {
    remove.letGo()
    await remove.done()
  }

  // Typed on in a note while it is being renamed, moved with its folder or
  // deleted: that belongs to the note under its new name, or to no note at
  // all, and never to a file under the old one.
  /** Hold the first request to `path` made with `method`, until let go. */
  const holdCall = async (path: string, method: string, when: "before" | "after") => {
    let letGo = () => {}
    const gate = new Promise<void>((done) => (letGo = done))
    let [caught, held] = [false, false]
    const hold = async (route: Route) => {
      if (caught || route.request().method() !== method) return route.continue()
      caught = true
      const response = when === "after" ? await route.fetch() : null
      held = true
      await gate
      await (response ? route.fulfill({ response }) : route.continue())
    }
    await page.route(`**/api/${path}`, hold)
    return {
      reached: () => until(() => held),
      release: async () => {
        letGo()
        await settled()
        await page.unroute(`**/api/${path}`, hold)
      },
    }
  }
  const typeOn = async (typed: string) => {
    await page.locator(".cm-content").click()
    await page.keyboard.press("Control+End")
    await page.keyboard.type(typed)
    await debounced()
  }
  const holds = (file: string) => (existsSync(file) ? readFileSync(file, "utf8") : null)
  const TYPED = "browser-check-typed on"
  const typedFile = (name: string) => `${VAULT}/${name}.md`
  writeFileSync(typedFile(TYPED), "one")
  await indexed(`${TYPED}.md`)
  await pick(TYPED)
  await noteOpen(`${TYPED}.md`)

  let [name, text] = [TYPED, "one"]
  for (const [path, when, during] of [
    ["links", "before", "while links to it are looked for"],
    ["rename", "after", "before nib hears that it is renamed"],
  ] as const) {
    const [to, typed] = [`${TYPED} ${path}`, ` ${path}`]
    const call = await holdCall(path, "POST", when)
    await page.fill("#note-title", to)
    await page.keyboard.press("Enter")
    await call.reached()
    await typeOn(typed)
    await call.release()
    const got = { asking: await asking(), old: holds(typedFile(name)), new: holds(typedFile(to)), shown: await docNow() }
    check(
      !got.asking && got.old === null && got.new === text + typed && got.shown === text + typed,
      `what is typed in a note ${during} is saved in the renamed note`,
      JSON.stringify(got),
    )
    if (got.asking) await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
    ;[name, text] = [to, text + typed]
  }

  // Until the vault is read again the tree has the old name, which has to
  // open the renamed note and not an empty one under that name.
  let readOn = () => {}
  const reading = new Promise<void>((done) => (readOn = done))
  const holdIndex = async (route: Route) => {
    await reading
    await route.continue()
  }
  await page.route("**/api/index", holdIndex)
  const renamed = `${TYPED} tree`
  await page.fill("#note-title", renamed)
  await page.keyboard.press("Enter")
  await until(() => existsSync(typedFile(renamed)))
  await page.waitForTimeout(300)
  await page.locator(`.nib-tree-file[data-path="${name}.md"]`).click()
  await page.waitForTimeout(300)
  const reached = { title: await page.inputValue("#note-title"), shown: await docNow() }
  readOn()
  await settled()
  await page.unroute("**/api/index", holdIndex)
  check(
    reached.title === renamed && reached.shown === text,
    "a renamed note opens from its old name, which the tree has until the vault is read again",
    JSON.stringify(reached),
  )
  name = renamed

  // A read of the vault from before a rename, answered after the one that
  // follows the rename, must not bring the old name back. The reads after those
  // two are held, as they would put the tree right again.
  let answerEarly = () => {}
  const early = new Promise<void>((done) => (answerEarly = done))
  let answerRest = () => {}
  const rest = new Promise<void>((done) => (answerRest = done))
  let [asked, earlyRead, earlyAnswered] = [0, false, false]
  const reorder = async (route: Route) => {
    const nth = ++asked
    if (nth === 2) return route.continue()
    if (nth > 2) {
      await rest
      return route.continue()
    }
    const response = await route.fetch()
    earlyRead = true
    await early
    await route.fulfill({ response })
    earlyAnswered = true
  }
  const inTree = (note: string) => page.locator(`.nib-tree-file[data-path="${note}.md"]`).count()
  const overtaking = `${TYPED} overtaking`
  await page.route("**/api/index", reorder)
  try {
    mkdirSync(`${leftDir}/read`)
    await until(() => earlyRead)
    await page.fill("#note-title", overtaking)
    await page.keyboard.press("Enter")
    const shown = await until(async () => (await inTree(overtaking)) === 1)
    answerEarly()
    await until(() => earlyAnswered)
    await page.waitForTimeout(300)
    const got = { earlyRead, shown, new: await inTree(overtaking), old: await inTree(name) }
    check(
      earlyRead && shown && got.new === 1 && got.old === 0,
      "a slow read of the vault from before a rename does not bring the old name back",
      JSON.stringify(got),
    )
  } finally {
    answerEarly()
    answerRest()
    await settled()
    await page.unroute("**/api/index", reorder)
  }
  name = overtaking

  // Written by another program after the move, before nib hears that it is done.
  const elsewhere = `${TYPED} elsewhere`
  const heard = await holdCall("rename", "POST", "after")
  await page.fill("#note-title", elsewhere)
  await page.keyboard.press("Enter")
  await heard.reached()
  text = "written elsewhere"
  writeFileSync(typedFile(elsewhere), text)
  await page.waitForTimeout(1_000)
  await heard.release()
  check(
    (await docNow()) === text,
    "a note changed by another program while it is renamed shows the change",
    JSON.stringify(await docNow()),
  )
  name = elsewhere

  // Typed on while the links in that very note are updated, here one it has to
  // itself: the save must not be written over, nor taken for a clash.
  const LINKED = `${TYPED} linked`
  writeFileSync(typedFile(LINKED), `[[${LINKED}]]`)
  await indexed(`${LINKED}.md`)
  await pick(LINKED)
  await noteOpen(`${LINKED}.md`)
  let linked = LINKED
  for (const [method, when, step] of [
    ["GET", "after", "read"],
    ["PUT", "before", "written"],
  ] as const) {
    const [to, typed, was] = [`${LINKED} ${step}`, ` ${step}`, await docNow()]
    const call = await holdCall("file?*", method, when)
    await page.fill("#note-title", to)
    await page.keyboard.press("Enter")
    await call.reached()
    await typeOn(typed)
    await page.waitForTimeout(300)
    await call.release()
    const want = was.replace(`[[${linked}]]`, `[[${to}]]`) + typed
    await until(async () => holds(typedFile(to)) === want || (await asking()), 5_000)
    const got = { asking: await asking(), disk: holds(typedFile(to)), shown: await docNow() }
    check(
      !got.asking && got.disk === want && got.shown === want,
      `what is typed in a note as its links are ${step} after a rename is kept, and so are the new links`,
      JSON.stringify(got),
    )
    if (got.asking) await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
    linked = to
  }

  // One with a link to it, in another tab, has the new link there too, and can
  // still have undone what was typed in it.
  const REFERS = `${TYPED} refers`
  writeFileSync(typedFile(REFERS), `[[${linked}]]`)
  await indexed(`${REFERS}.md`)
  await pick(REFERS)
  await noteOpen(`${REFERS}.md`)
  await typeOn(" undone")
  await settled()
  await openSwitcher()
  await page.keyboard.type(linked)
  await offered(linked)
  await page.keyboard.press("Control+Enter")
  await noteOpen(`${linked}.md`)
  await page.fill("#note-title", LINKED)
  await page.keyboard.press("Enter")
  await until(() => holds(typedFile(REFERS)) === `[[${LINKED}]] undone`)
  await settled()
  await pick(REFERS)
  await noteOpen(`${REFERS}.md`)
  const relinked = await docNow()
  await page.keyboard.press("Control+z")
  await checkDoc(`[[${LINKED}]]`, "a note in another tab keeps its undo when a link in it is updated")
  check(relinked === `[[${LINKED}]] undone`, "and shows the new link", JSON.stringify(relinked))
  await settled()

  // A link taken out before the rename comes back with the new name, in a note
  // in another tab, and in the one showing as a folder is renamed.
  const [SOURCE, TARGET, TARGET_DIR] = [`${TYPED} source`, `${TYPED} target`, `${TYPED} dir`]
  mkdirSync(`${VAULT}/${TARGET_DIR}`)
  writeFileSync(typedFile(SOURCE), `[[${TARGET}]] [[${TARGET_DIR}/in]]`)
  writeFileSync(typedFile(TARGET), "target")
  writeFileSync(`${VAULT}/${TARGET_DIR}/in.md`, "in")
  await indexed(`${TARGET_DIR}/in.md`)
  await indexed(`${TARGET}.md`)
  await pick(SOURCE)
  await noteOpen(`${SOURCE}.md`)
  const takeOut = async () => {
    await page.evaluate(() => {
      const view = (window as any).__view
      view.dispatch({ changes: { from: 0, to: view.state.doc.length }, userEvent: "delete" })
    })
    await until(() => holds(typedFile(SOURCE)) === "")
    await settled()
  }
  /** Undo, and see that the links are back, in the note and then on disk. */
  const backAs = async (want: string, label: string) => {
    await page.locator(".cm-content").focus()
    await page.keyboard.press("Control+z")
    await checkDoc(want, label)
    check(await diskHolds(typedFile(SOURCE), want), "and is saved so", JSON.stringify(holds(typedFile(SOURCE))))
    await settled()
  }
  await takeOut()
  await openSwitcher()
  await page.keyboard.type(TARGET)
  await offered(TARGET)
  await page.keyboard.press("Control+Enter")
  await noteOpen(`${TARGET}.md`)
  await page.fill("#note-title", `${TARGET} 2`)
  await page.keyboard.press("Enter")
  await indexed(`${TARGET} 2.md`)
  await pick(SOURCE)
  await noteOpen(`${SOURCE}.md`)
  await backAs(`[[${TARGET} 2]] [[${TARGET_DIR}/in]]`, "undo brings back a link taken out before a rename with the new name")
  await takeOut()
  await page.locator(`.nib-tree-dir[data-path="${TARGET_DIR}"]`).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
  await page.locator(".nib-ask-field").fill(`${TARGET_DIR} 2`)
  await page.keyboard.press("Enter")
  await indexed(`${TARGET_DIR} 2/in.md`)
  await backAs(`[[${TARGET} 2]] [[${TARGET_DIR} 2/in]]`, "and one to a note whose folder was renamed")
  rmSync(`${VAULT}/${TARGET_DIR} 2`, { recursive: true })
  await indexed(`${TARGET_DIR} 2`, true)

  // Another program that changes it before each write of its links keeps its
  // change, and nib says that the links are as they were.
  let theirs = ""
  const changeFirst = async (route: Route) => {
    const request = route.request()
    if (request.method() === "PUT" && decodeURIComponent(request.url()).includes(REFERS)) {
      theirs += " theirs"
      writeFileSync(typedFile(REFERS), `[[${LINKED}]]${theirs}`)
    }
    await route.continue()
  }
  await pick(LINKED)
  await noteOpen(`${LINKED}.md`)
  await page.route("**/api/file?*", changeFirst)
  await page.fill("#note-title", `${LINKED} unsaid`)
  await page.keyboard.press("Enter")
  const saidSo = await until(async () => ((await page.textContent("#status")) ?? "").includes("links were not updated"))
  await indexed(`${LINKED} unsaid.md`)
  await settled()
  await page.unroute("**/api/file?*", changeFirst)
  const kept = { saidSo, said: await page.textContent("#status"), theirs, disk: holds(typedFile(REFERS)) }
  check(
    saidSo && kept.said!.includes("links were not updated") && theirs !== "" && kept.disk === `[[${LINKED}]]${theirs}`,
    "links that could not be updated after a rename are said to be so, and what another program wrote is kept",
    JSON.stringify(kept),
  )

  // The same through its folder.
  renameSync(typedFile(name), `${leftDir}/${TYPED}.md`)
  await indexed(`${LEFT_DIR}/${TYPED}.md`)
  await pick(`${LEFT_DIR}/${TYPED}`)
  await noteOpen(`${LEFT_DIR}/${TYPED}.md`)
  const folderCall = await holdCall("rename-dir", "POST", "after")
  await page.locator(`.nib-tree-dir[data-path="${LEFT_DIR}"]`).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
  await page.locator(".nib-ask-field").fill(`${LEFT_DIR} 2`)
  await page.keyboard.press("Enter")
  await folderCall.reached()
  await typeOn(" folder")
  await folderCall.release()
  const folder = {
    asking: await asking(),
    old: existsSync(leftDir),
    new: holds(`${leftDir} 2/${TYPED}.md`),
  }
  check(
    !folder.asking && !folder.old && folder.new === `${text} folder`,
    "what is typed in a note while its folder is renamed is saved in the folder's new place",
    JSON.stringify(folder),
  )
  if (folder.asking) await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()

  // A link followed to a note that is not there leaves it open, empty. A note
  // moved to that name is the one there from then on, with its own text.
  const [ONTO, inFolder] = [`${TYPED} onto`, `${LEFT_DIR} 2/${TYPED} onto.md`]
  writeFileSync(typedFile(ONTO), "moved here")
  await indexed(`${ONTO}.md`)
  await pick(ONTO)
  await noteOpen(`${ONTO}.md`)
  await page.evaluate((path) => (location.hash = encodeURIComponent(path)), inFolder)
  await noteOpen(inFolder)
  await page.locator(`.nib-tree-file[data-path="${ONTO}.md"]`).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Move to" }).click()
  await page.locator(".nib-switcher-input").fill(`${LEFT_DIR} 2`)
  await offered(`${LEFT_DIR} 2`)
  await page.keyboard.press("Enter")
  await until(() => existsSync(`${VAULT}/${inFolder}`))
  await settled()
  const ontoShown = await docNow()
  await typeOn(" and on")
  await settled()
  const ontoDisk = holds(`${VAULT}/${inFolder}`)
  check(
    ontoShown === "moved here" && ontoDisk === "moved here and on",
    "a note moved to the name of an empty one that is open shows its own text, and keeps it",
    JSON.stringify({ shown: ontoShown, disk: ontoDisk }),
  )
  if (await asking()) await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()

  // The note showing gives way to one given its name when it has no file, and
  // what is typed in it meanwhile would be lost with it.
  for (const way of ["removed", "there", "by its folder"] as const) {
    const [GIVEN, TAKEN] = [`${TYPED} given ${way}`, `${TYPED} taken ${way}`]
    const folder = way === "by its folder"
    const [from, to] = folder ? [`${GIVEN}/in.md`, `${TAKEN}/in.md`] : [`${GIVEN}.md`, `${TAKEN}.md`]
    if (folder) mkdirSync(`${VAULT}/${GIVEN}`)
    writeFileSync(`${VAULT}/${from}`, "given")
    if (!folder) writeFileSync(`${VAULT}/${to}`, "taken")
    await indexed(from)
    if (!folder) await indexed(to)
    const call = await holdCall(folder ? "rename-dir" : "rename", "POST", "before")
    // Not with `noteOpen`, which waits for the rename held here too.
    const shows = (text: string) => until(async () => (await docNow()) === text)
    if (folder) {
      // As a link to a note there is not leads to it.
      await page.evaluate((path) => (location.hash = encodeURIComponent(path)), to)
      await noteOpen(to)
      await page.locator(`.nib-tree-dir[data-path="${GIVEN}"]`).click({ button: "right" })
      await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
      await page.locator(".nib-ask-field").fill(TAKEN)
      await page.keyboard.press("Enter")
      await call.reached()
      // The question had the focus. Not with a locator, which waits for a line that takes clicks.
      const line = (await page.locator(".cm-line").first().boundingBox())!
      await page.mouse.click(line.x + 5, line.y + line.height / 2)
    } else {
      await pick(GIVEN)
      await noteOpen(from)
      await page.fill("#note-title", TAKEN)
      await page.keyboard.press("Enter")
      await call.reached()
      await page.locator(`.nib-tree-file[data-path="${to}"]`).click()
      await shows("taken")
      if (way === "removed") unlinkSync(`${VAULT}/${to}`)
    }
    const was = folder ? "" : "taken"
    await page.keyboard.type(" lost")
    const during = await docNow()
    check(during === was, `nothing typed is taken in a note whose name another is given, ${way}`, JSON.stringify(during))
    await call.release()
    const then = way === "there" ? "taken" : "given"
    await shows(then)
    // With no click, as the note has the keyboard again.
    await until(() => page.evaluate(() => document.activeElement === (window as any).__view.contentDOM))
    await page.keyboard.press("Control+End")
    await page.keyboard.type(" on")
    await debounced()
    await settled()
    const got = { asking: await asking(), shown: await docNow(), to: holds(`${VAULT}/${to}`), from: holds(`${VAULT}/${from}`) }
    check(
      !got.asking && got.shown === `${then} on` && got.to === `${then} on` && got.from === (way === "there" ? "given" : null),
      `and typing goes on in the note that has the name then, ${way}`,
      JSON.stringify(got),
    )
    if (got.asking) await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
  }

  // A folder renamed while a note in it still is, and then by case alone
  // before the vault has been read again since a note in it was renamed and
  // another made.
  const [HOLDER, HELD] = [`${TYPED} holder`, `${TYPED} held`]
  const HELD_CASE = HELD.toUpperCase()
  const renameDir = async (from: string, to: string) => {
    await page.locator(`.nib-tree-dir[data-path="${from}"]`).click({ button: "right" })
    await page.locator(".nib-menu-item", { hasText: "Rename folder" }).click()
    await page.locator(".nib-ask-field").fill(to)
    await page.keyboard.press("Enter")
  }
  const LINKS_IN = `${TYPED} links in`
  mkdirSync(`${VAULT}/${HOLDER}`)
  writeFileSync(`${VAULT}/${HOLDER}/in.md`, "in")
  writeFileSync(typedFile(LINKS_IN), `[[${HELD}/made]]`)
  await indexed(`${HOLDER}/in.md`)
  await indexed(`${LINKS_IN}.md`)
  await pick(`${HOLDER}/in`)
  await noteOpen(`${HOLDER}/in.md`)
  const noteCall = await holdCall("rename", "POST", "before")
  await page.fill("#note-title", "in 2")
  await page.keyboard.press("Enter")
  await noteCall.reached()
  await renameDir(HOLDER, HELD)
  await noteCall.release()
  await until(() => existsSync(`${VAULT}/${HELD}`))
  await settled()
  await typeOn(" on")
  await settled()
  const along = { asking: await asking(), old: existsSync(`${VAULT}/${HOLDER}`), new: holds(`${VAULT}/${HELD}/in 2.md`) }
  check(
    !along.asking && !along.old && along.new === "in on",
    "a note still being renamed as its folder is renamed goes along with it",
    JSON.stringify(along),
  )
  if (along.asking) await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()

  await indexed(`${HELD}/in 2.md`)
  let letRead = () => {}
  const readAgain = new Promise<void>((done) => (letRead = done))
  const holdReads = async (route: Route) => {
    await readAgain
    await route.continue()
  }
  await page.route("**/api/index", holdReads)
  try {
    await page.fill("#note-title", "in 3")
    await page.keyboard.press("Enter")
    // Followed by nib too, not only made on disk: a link followed in the
    // moment the rename is answered can be lost.
    await until(() => existsSync(`${VAULT}/${HELD}/in 3.md`) && hashNow() === `${HELD}/in 3.md`)
    // As a link to a note there is not leads to it.
    await page.evaluate((path) => (location.hash = encodeURIComponent(path)), `${HELD}/made.md`)
    await until(async () => (await activeTitle()) === `${HELD}/made.md` && (await docNow()) === "")
    await typeOn("made")
    await until(() => holds(`${VAULT}/${HELD}/made.md`) === "made")
    await renameDir(HELD, HELD_CASE)
    await until(() => readdirSync(VAULT).includes(HELD_CASE), 5_000)
    const cased = {
      dirs: readdirSync(VAULT).filter((dir) => dir.toLowerCase() === HELD.toLowerCase()),
      status: await page.textContent("#status"),
    }
    check(
      cased.dirs.join() === HELD_CASE,
      "a folder can change only its case right after a note in it was renamed",
      JSON.stringify(cased),
    )
    await until(() => holds(typedFile(LINKS_IN)) === `[[${HELD_CASE}/made]]`, 5_000)
    check(
      holds(typedFile(LINKS_IN)) === `[[${HELD_CASE}/made]]`,
      "and the links to a note just made in it follow",
      JSON.stringify(holds(typedFile(LINKS_IN))),
    )
  } finally {
    letRead()
    await settled()
    await page.unroute("**/api/index", holdReads)
  }
  if (await asking()) await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
  for (const dir of [HOLDER, HELD, HELD_CASE]) rmSync(`${VAULT}/${dir}`, { recursive: true, force: true })
  unlinkSync(typedFile(LINKS_IN))

  // A folder deleted while a note in it is being renamed, one is being moved
  // into it, or it is being renamed itself.
  const [DOOMED, SPARED] = [`${TYPED} doomed`, `${TYPED} spared`]
  const deleteDir = async (dir: string) => {
    await page.locator(`.nib-tree-dir[data-path="${dir}"]`).click({ button: "right" })
    await page.locator(".nib-menu-item", { hasText: "Delete folder" }).click()
    const asked = (await page.locator(".nib-confirm-text").textContent()) ?? ""
    await page.locator(".nib-confirm-go").click()
    return asked
  }
  const said = () => page.textContent("#status")

  // Another program removes one note and renames another, both read here before.
  mkdirSync(`${VAULT}/${DOOMED}`)
  for (const name of ["kept", "removed", "renamed"]) writeFileSync(`${VAULT}/${DOOMED}/${name}.md`, name)
  await indexed(`${DOOMED}/renamed.md`)
  for (const name of ["removed", "renamed", "kept"]) {
    await pick(`${DOOMED}/${name}`)
    await noteOpen(`${DOOMED}/${name}.md`)
  }
  unlinkSync(`${VAULT}/${DOOMED}/removed.md`)
  renameSync(`${VAULT}/${DOOMED}/renamed.md`, `${VAULT}/${DOOMED}/other.md`)
  const rowsIn = () =>
    page.locator(`.nib-tree-file[data-path^="${DOOMED}/"]`).evaluateAll((rows) => rows.map((row) => (row as HTMLElement).dataset.path))
  await until(async () => (await rowsIn()).sort().join() === `${DOOMED}/kept.md,${DOOMED}/other.md`)
  await settled()
  const counted = { question: await deleteDir(DOOMED), rows: await rowsIn() }
  check(
    counted.question.includes("everything in it, including 2 notes?"),
    "deleting a folder does not count notes another program removed or renamed",
    JSON.stringify(counted),
  )
  await until(() => !existsSync(`${VAULT}/${DOOMED}`))
  await settled()

  mkdirSync(`${VAULT}/${DOOMED}`)
  writeFileSync(`${VAULT}/${DOOMED}/in.md`, "in")
  await indexed(`${DOOMED}/in.md`)
  await pick(`${DOOMED}/in`)
  await noteOpen(`${DOOMED}/in.md`)
  const renaming = await holdCall("rename", "POST", "before")
  await page.fill("#note-title", "in 2")
  await page.keyboard.press("Enter")
  await renaming.reached()
  await deleteDir(DOOMED)
  await renaming.release()
  await until(() => !existsSync(`${VAULT}/${DOOMED}`))
  await settled()
  const after = { title: await activeTitle(), asking: await asking(), back: existsSync(`${VAULT}/${DOOMED}`) }
  check(
    !after.title?.startsWith(DOOMED) && !after.asking && !after.back,
    "a note still being renamed as its folder is deleted goes with it",
    JSON.stringify(after),
  )
  if (after.asking) await page.locator(".nib-choice-button", { hasText: "Load theirs" }).click()

  // One just made there is on disk before the index has it.
  mkdirSync(`${VAULT}/${SPARED}`)
  await until(async () => (await page.locator(`.nib-tree-dir[data-path="${SPARED}"]`).count()) === 1)
  await settled()
  let listAgain = () => {}
  const unread = new Promise<void>((done) => (listAgain = done))
  const unlisted = async (route: Route) => {
    await unread
    await route.continue()
  }
  await page.route("**/api/index", unlisted)
  await openSwitcher()
  await page.keyboard.type(`${SPARED}/made`)
  await page.keyboard.press("Enter")
  await noteOpen(`${SPARED}/made.md`)
  await deleteDir(SPARED)
  await until(async () => /was not deleted|^deleted/.test((await said()) ?? "") || !existsSync(`${VAULT}/${SPARED}`))
  const made = { said: await said(), there: existsSync(`${VAULT}/${SPARED}/made.md`) }
  check(
    made.there && !!made.said?.includes("was not deleted"),
    "a folder is not deleted with a note just made there that the question did not count",
    JSON.stringify(made),
  )
  listAgain()
  await settled()
  await page.unroute("**/api/index", unlisted)
  rmSync(`${VAULT}/${SPARED}`, { recursive: true, force: true })
  await until(async () => (await page.locator(`.nib-tree-dir[data-path="${SPARED}"]`).count()) === 0)
  await settled()

  {
    // One asked for while the folder is being deleted is made after that, and so
    // is a folder.
    mkdirSync(`${VAULT}/${DOOMED}`)
    writeFileSync(`${VAULT}/${DOOMED}/old.md`, "old")
    await indexed(`${DOOMED}/old.md`)
    await pick(`${DOOMED}/old`)
    await noteOpen(`${DOOMED}/old.md`)
    await settled()
    const deleting = await holdCall("dir?*", "DELETE", "before")
    await deleteDir(DOOMED)
    await deleting.reached()
    const askNew = async (item: string, name: string, dir = DOOMED) => {
      await page.locator(`.nib-tree-dir[data-path="${dir}"]`).click({ button: "right" })
      await page.locator(".nib-menu-item", { hasText: item }).click()
      await page.waitForSelector(".nib-ask-field:focus")
      await page.keyboard.type(name)
      await page.keyboard.press("Enter")
    }
    await askNew("New note", "new")
    await askNew("New folder", "inner")
    await page.waitForTimeout(300)
    const early = readdirSync(`${VAULT}/${DOOMED}`)
    await deleting.release()
    await until(() => hashNow() === `${DOOMED}/new.md` && existsSync(`${VAULT}/${DOOMED}/inner`))
    await settled()
    await typeOn("typed")
    await until(() => holds(`${VAULT}/${DOOMED}/new.md`) === "typed")
    const anew = {
      early,
      shows: hashNow(),
      there: existsSync(`${VAULT}/${DOOMED}`) ? readdirSync(`${VAULT}/${DOOMED}`).sort() : [],
      text: holds(`${VAULT}/${DOOMED}/new.md`),
    }
    check(
      anew.early.join() === "old.md" && anew.shows === `${DOOMED}/new.md` && anew.there.join() === "inner,new.md" && anew.text === "typed",
      "a note and a folder made in a folder being deleted are not deleted with it, and the note stays open",
      JSON.stringify(anew),
    )
    rmSync(`${VAULT}/${DOOMED}`, { recursive: true, force: true })
    await until(async () => (await page.locator(`.nib-tree-dir[data-path="${DOOMED}"]`).count()) === 0)
    await settled()

    // The note that went is replaced by the tab to its left only once the vault
    // has been read again. The new one is open by then, and stays.
    mkdirSync(`${VAULT}/${DOOMED}`)
    writeFileSync(`${VAULT}/${DOOMED}/old.md`, "old")
    await indexed(`${DOOMED}/old.md`)
    await openSwitcher()
    await page.keyboard.type(`${DOOMED}/old`)
    await offered(`${DOOMED}/old`)
    await page.keyboard.press("Control+Enter")
    await noteOpen(`${DOOMED}/old.md`)
    await settled()
    const tabs = await page.locator(".nib-tab").count()
    let readAgain = () => {}
    const rereading = new Promise<void>((done) => (readAgain = done))
    const reread = async (route: Route) => {
      await rereading
      await route.continue()
    }
    const going = await holdCall("dir?*", "DELETE", "before")
    await deleteDir(DOOMED)
    await going.reached()
    await page.route("**/api/index", reread)
    await askNew("New note", "newer")
    await page.waitForTimeout(300)
    const released = going.release()
    await until(() => hashNow() === `${DOOMED}/newer.md`)
    const first = hashNow()
    const listed = () => page.locator(`.nib-tree-file[data-path="${DOOMED}/old.md"]`).count()
    const before = await listed()
    readAgain()
    await released
    await until(async () => (await listed()) === 0)
    // Another note would be opened only after that.
    await page.waitForTimeout(500)
    await settled()
    await page.unroute("**/api/index", reread)
    const kept = { tabs, before, first, then: hashNow() }
    check(
      kept.tabs > 1 && kept.before === 1 && kept.first === `${DOOMED}/newer.md` && kept.then === kept.first,
      "a note made while its folder is being deleted stays open once the vault has been read again",
      JSON.stringify(kept),
    )
    rmSync(`${VAULT}/${DOOMED}`, { recursive: true, force: true })
    await until(async () => (await page.locator(`.nib-tree-dir[data-path="${DOOMED}"]`).count()) === 0)
    await settled()

    // Opening a note changes the address, and the note is asked for a task
    // later. The vault can have been read again between the two.
    mkdirSync(`${VAULT}/${DOOMED}`)
    writeFileSync(`${VAULT}/${DOOMED}/old.md`, "old")
    await indexed(`${DOOMED}/old.md`)
    // The tab to the left, which would be opened instead.
    await pick("TODO")
    await noteOpen("TODO.md")
    await openSwitcher()
    await page.keyboard.type(`${DOOMED}/old`)
    await offered(`${DOOMED}/old`)
    await page.keyboard.press("Control+Enter")
    await noteOpen(`${DOOMED}/old.md`)
    await settled()
    const beside = await page.locator(".nib-tab").count()
    // The first read of it is answered in the very task that changes the address.
    await page.evaluate((address) => {
      const real = window.fetch
      let answer: (() => void) | null = null
      window.fetch = async (input, init) => {
        if (input !== "/api/index") return real(input, init)
        if (!answer) {
          const between = new Promise<void>((done) => (answer = done))
          const index = await (await real(input, init)).json()
          await between
          window.fetch = real
          Object.assign(window, { answeredBetween: true })
          return { ok: true, json: async () => index } as unknown as globalThis.Response
        }
        const answered = real(input, init)
        // A new note is opened right after the read it asks for.
        for (let turn = 0; turn < 10; turn++) await null
        if (location.hash === address) answer()
        return answered
      }
    }, `#${encodeURIComponent(`${DOOMED}/newest.md`)}`)
    const removing = await holdCall("dir?*", "DELETE", "before")
    await deleteDir(DOOMED)
    await removing.reached()
    await askNew("New note", "newest")
    await page.waitForTimeout(300)
    await removing.release()
    await page.waitForFunction(() => "answeredBetween" in window)
    await settled()
    const newest = { shows: hashNow(), title: await page.inputValue("#note-title") }
    check(
      beside > 1 && newest.shows === `${DOOMED}/newest.md` && newest.title === "newest",
      "a note made as the vault is read again after its folder was deleted stays open",
      JSON.stringify({ beside, ...newest }),
    )
    rmSync(`${VAULT}/${DOOMED}`, { recursive: true, force: true })
    await until(async () => (await page.locator(`.nib-tree-dir[data-path="${DOOMED}"]`).count()) === 0)
    await settled()

    // The same after a note is deleted, for as long as the vault is read.
    const [GOING, CHOSEN] = ["browser-check-going", "browser-check-chosen"]
    for (const name of [GOING, CHOSEN]) writeFileSync(`${VAULT}/${name}.md`, name)
    await indexed(`${GOING}.md`)
    await indexed(`${CHOSEN}.md`)
    await openSwitcher()
    await page.keyboard.type(GOING)
    await offered(GOING)
    await page.keyboard.press("Control+Enter")
    await noteOpen(`${GOING}.md`)
    await settled()
    const walking = await holdCall("index", "GET", "before")
    await page.locator(`.nib-tree-file[data-path="${GOING}.md"]`).click({ button: "right" })
    await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
    await page.locator(".nib-confirm-go").click()
    await walking.reached()
    await page.locator(`.nib-tree-file[data-path="${CHOSEN}.md"]`).click()
    // Not `noteOpen`, which waits for the read held here.
    await until(async () => hashNow() === `${CHOSEN}.md` && (await page.inputValue("#note-title")) === CHOSEN)
    await walking.release()
    await until(async () => (await page.locator(`.nib-tree-file[data-path="${GOING}.md"]`).count()) === 0)
    // Another note would be opened only after that.
    await page.waitForTimeout(500)
    await settled()
    const chosen = { shows: hashNow(), title: await page.inputValue("#note-title") }
    await typeOn(" typed")
    check(
      (await diskHolds(`${VAULT}/${CHOSEN}.md`, `${CHOSEN} typed`)) && chosen.shows === `${CHOSEN}.md`,
      "a note opened while the vault is read again after another was deleted stays open",
      JSON.stringify({ ...chosen, text: holds(`${VAULT}/${CHOSEN}.md`) }),
    )
    rmSync(`${VAULT}/${CHOSEN}.md`, { force: true })
    await until(async () => (await page.locator(`.nib-tree-file[data-path="${CHOSEN}.md"]`).count()) === 0)
    await settled()

    // One asked for before the yes, and still being written then.
    mkdirSync(`${VAULT}/${SPARED}`)
    await until(async () => (await page.locator(`.nib-tree-dir[data-path="${SPARED}"]`).count()) === 1)
    const writing = await holdCall("file?*", "PUT", "before")
    await openSwitcher()
    await page.keyboard.type(`${SPARED}/early`)
    await page.keyboard.press("Enter")
    await writing.reached()
    await deleteDir(SPARED)
    await page.waitForTimeout(300)
    const still = existsSync(`${VAULT}/${SPARED}`)
    await writing.release()
    await until(async () => /was not deleted|^deleted/.test((await said()) ?? ""))
    const stayed = { still, said: await said(), there: existsSync(`${VAULT}/${SPARED}/early.md`) }
    check(
      stayed.still && stayed.there && !!stayed.said?.includes("was not deleted"),
      "a folder is not deleted with a note still being written there",
      JSON.stringify(stayed),
    )
    await settled()
    rmSync(`${VAULT}/${SPARED}`, { recursive: true, force: true })
    await until(async () => (await page.locator(`.nib-tree-dir[data-path="${SPARED}"]`).count()) === 0)
    await settled()

    // In a folder being renamed, they are made under its new name, whether or
    // not disk has that yet. Once it has, the tree can have heard of it, so the
    // note is then asked for by its path, whose case does not count.
    const [LEAVING, ARRIVED] = [`${TYPED} leaving`, `${TYPED} arrived`]
    const clear = async () => {
      for (const dir of [LEAVING, ARRIVED]) {
        rmSync(`${VAULT}/${dir}`, { recursive: true, force: true })
        await until(async () => (await page.locator(`.nib-tree-dir[data-path="${dir}"]`).count()) === 0)
      }
      await settled()
    }
    const inDir = (dir: string) => (existsSync(`${VAULT}/${dir}`) ? readdirSync(`${VAULT}/${dir}`).sort() : null)
    for (const [when, asked] of [
      ["before", LEAVING],
      ["after", LEAVING],
      ["after", LEAVING.toUpperCase()],
    ] as const) {
      const otherCase = asked !== LEAVING
      // Another name each time: the text of a note removed by another program stays open.
      const name = `new ${when}${otherCase ? " in capitals" : ""}`
      mkdirSync(`${VAULT}/${LEAVING}`)
      writeFileSync(`${VAULT}/${LEAVING}/old.md`, "old")
      await indexed(`${LEAVING}/old.md`)
      const renaming = await holdCall("rename-dir", "POST", when)
      await renameDir(LEAVING, ARRIVED)
      await renaming.reached()
      if (when === "before") {
        await askNew("New folder", "inner", LEAVING)
        await askNew("New note", name, LEAVING)
      } else {
        await openSwitcher()
        await page.keyboard.type(`${asked}/${name}`)
        await page.keyboard.press("Enter")
      }
      await page.waitForTimeout(300)
      const during = { old: inDir(LEAVING), new: inDir(ARRIVED) }
      await renaming.release()
      const made = when === "before" ? `inner,${name}.md,old.md` : `${name}.md,old.md`
      await until(() => hashNow() === `${ARRIVED}/${name}.md` && inDir(ARRIVED)?.join() === made)
      await settled()
      await typeOn("typed")
      await until(() => holds(`${VAULT}/${ARRIVED}/${name}.md`) === "typed")
      const got = { during, shows: hashNow(), old: inDir(LEAVING), new: inDir(ARRIVED), text: holds(`${VAULT}/${ARRIVED}/${name}.md`) }
      check(
        (during.old ?? during.new)?.join() === "old.md" &&
          got.shows === `${ARRIVED}/${name}.md` &&
          got.old === null &&
          inDir(asked) === null &&
          got.new?.join() === made &&
          got.text === "typed",
        `what is made in a folder being renamed is made under its new name, ${when} disk has it${otherCase ? ", asked for in another case" : ""}`,
        JSON.stringify(got),
      )
      await clear()
    }

    // In a new folder that took the old name, while the links are still updated.
    mkdirSync(`${VAULT}/${LEAVING}`)
    writeFileSync(`${VAULT}/${LEAVING}/old.md`, "old")
    await indexed(`${LEAVING}/old.md`)
    const linking = await holdCall("links", "POST", "before")
    await renameDir(LEAVING, ARRIVED)
    await linking.reached()
    mkdirSync(`${VAULT}/${LEAVING}`)
    await openSwitcher()
    await page.keyboard.type(`${LEAVING}/again`)
    await page.keyboard.press("Enter")
    await until(() => hashNow().endsWith("/again.md"))
    await linking.release()
    const retaken = { shows: hashNow(), old: inDir(LEAVING), new: inDir(ARRIVED) }
    check(
      retaken.shows === `${LEAVING}/again.md` && retaken.old?.join() === "again.md" && retaken.new?.join() === "old.md",
      "a note asked for in a new folder with a renamed one's old name is made there",
      JSON.stringify(retaken),
    )
    await clear()

    // One asked for before the rename, and still being written then.
    mkdirSync(`${VAULT}/${LEAVING}`)
    await until(async () => (await page.locator(`.nib-tree-dir[data-path="${LEAVING}"]`).count()) === 1)
    const slowly = await holdCall("file?*", "PUT", "before")
    await openSwitcher()
    await page.keyboard.type(`${LEAVING}/early`)
    await page.keyboard.press("Enter")
    await slowly.reached()
    await renameDir(LEAVING, ARRIVED)
    await page.waitForTimeout(300)
    const waited = existsSync(`${VAULT}/${LEAVING}`)
    await slowly.release()
    await until(() => hashNow() === `${ARRIVED}/early.md`)
    await settled()
    await typeOn("typed")
    await until(() => holds(`${VAULT}/${ARRIVED}/early.md`) === "typed")
    const followed = { waited, shows: hashNow(), old: inDir(LEAVING), text: holds(`${VAULT}/${ARRIVED}/early.md`) }
    check(
      followed.waited && followed.shows === `${ARRIVED}/early.md` && followed.old === null && followed.text === "typed",
      "a note still being written as its folder is renamed goes along with it",
      JSON.stringify(followed),
    )
    await clear()

    // Notes and a folder dragged into a folder whose rename has not had its
    // turn, and a note moved to one picked by its old name after that.
    const [FIRST, SECOND, BOX] = [`${TYPED} first`, `${TYPED} second`, `${TYPED} box`]
    const row = (path: string) => page.locator(`.nib-tree-file[data-path="${path}"]`)
    const dirRow = (path: string) => page.locator(`.nib-tree-dir[data-path="${path}"]`)
    mkdirSync(`${VAULT}/${LEAVING}`)
    writeFileSync(`${VAULT}/${LEAVING}/old.md`, "old")
    mkdirSync(`${VAULT}/${BOX}`)
    writeFileSync(`${VAULT}/${BOX}/boxed.md`, "boxed")
    for (const name of [FIRST, SECOND]) writeFileSync(typedFile(name), name)
    for (const note of [`${LEAVING}/old`, `${BOX}/boxed`, FIRST, SECOND]) await indexed(`${note}.md`)
    await pick(SECOND)
    await noteOpen(`${SECOND}.md`)
    await settled()

    const waiting = await holdCall("rename-dir", "POST", "before")
    await renameDir(LEAVING, ARRIVED)
    await waiting.reached()
    // Beside the note showing, which is picked already.
    await row(`${FIRST}.md`).click({ modifiers: ["Alt"] })
    await row(`${FIRST}.md`).dragTo(dirRow(LEAVING))
    await dirRow(BOX).dragTo(dirRow(LEAVING))
    await waiting.release()
    const all = [BOX, `${FIRST}.md`, `${SECOND}.md`, "old.md"].join()
    await until(() => inDir(ARRIVED)?.join() === all)
    await until(() => hashNow() === `${ARRIVED}/${SECOND}.md`)
    await settled()
    await typeOn(" typed")
    const typedIn = `${VAULT}/${ARRIVED}/${SECOND}.md`
    await until(() => holds(typedIn) === `${SECOND} typed`)
    const dragged = {
      shows: hashNow(),
      old: inDir(LEAVING),
      new: inDir(ARRIVED),
      box: inDir(`${ARRIVED}/${BOX}`),
      text: holds(typedIn),
    }
    check(
      dragged.shows === `${ARRIVED}/${SECOND}.md` &&
        dragged.old === null &&
        dragged.new?.join() === all &&
        dragged.box?.join() === "boxed.md" &&
        dragged.text === `${SECOND} typed`,
      "what is dragged into a folder waiting to be renamed goes to its new place",
      JSON.stringify(dragged),
    )
    await clear()

    // Several notes, moved in the tree's order: one between them is in the folder already.
    mkdirSync(`${VAULT}/${LEAVING}`)
    mkdirSync(`${VAULT}/${BOX}`)
    writeFileSync(`${VAULT}/${LEAVING}/old.md`, "old")
    writeFileSync(`${VAULT}/${BOX}/boxed.md`, "boxed")
    writeFileSync(typedFile(SECOND), SECOND)
    for (const note of [`${BOX}/boxed`, `${LEAVING}/old`, SECOND]) await indexed(`${note}.md`)
    await pick(`${BOX}/boxed`)
    await noteOpen(`${BOX}/boxed.md`)
    await settled()
    if ((await dirRow(LEAVING).getAttribute("aria-expanded")) !== "true") await dirRow(LEAVING).click()
    const among = await holdCall("rename-dir", "POST", "before")
    await renameDir(LEAVING, ARRIVED)
    await among.reached()
    await row(`${LEAVING}/old.md`).click({ modifiers: ["Alt"] })
    await row(`${SECOND}.md`).click({ modifiers: ["Alt"] })
    await row(`${BOX}/boxed.md`).dragTo(dirRow(LEAVING))
    await among.release()
    const three = ["boxed.md", `${SECOND}.md`, "old.md"].join()
    await until(() => inDir(ARRIVED)?.join() === three)
    await settled()
    const together = { old: inDir(LEAVING), new: inDir(ARRIVED), said: await said() }
    check(
      together.old === null && together.new?.join() === three,
      "notes dragged into a folder waiting to be renamed all go there, with one that is in it already",
      JSON.stringify(together),
    )
    rmSync(typedFile(SECOND), { force: true })
    rmSync(`${VAULT}/${BOX}`, { recursive: true, force: true })
    await clear()

    mkdirSync(`${VAULT}/${LEAVING}`)
    writeFileSync(`${VAULT}/${LEAVING}/old.md`, "old")
    writeFileSync(typedFile(FIRST), FIRST)
    for (const note of [`${LEAVING}/old`, FIRST]) await indexed(`${note}.md`)
    const picking = await holdCall("rename-dir", "POST", "before")
    await renameDir(LEAVING, ARRIVED)
    await picking.reached()
    await row(`${FIRST}.md`).click({ button: "right" })
    await page.locator(".nib-menu-item", { hasText: "Move to…" }).click()
    await page.waitForSelector(".nib-switcher-input:focus")
    await picking.release()
    await until(async () => (await dirRow(ARRIVED).count()) === 1)
    await settled()
    await page.keyboard.type(LEAVING)
    await page.keyboard.press("Enter")
    await until(() => !existsSync(typedFile(FIRST)))
    await settled()
    const picked = { old: inDir(LEAVING), new: inDir(ARRIVED) }
    check(
      picked.old === null && picked.new?.join() === `${FIRST}.md,old.md`,
      "a note moved to a folder renamed while it was being picked goes to its new place",
      JSON.stringify(picked),
    )
    await clear()

    // Moved out of a folder whose rename has not had its turn, or whose links
    // are still being updated: a note, a folder and a note given a new title.
    // The links name them by the folder's old path.
    const [OUT, INNER, RETITLED] = [`${TYPED} out`, `${TYPED} inner`, `${TYPED} retitled`]
    for (const [path, stage] of [
      ["rename-dir", "waiting to be renamed"],
      ["links", "whose links are being updated"],
    ] as const) {
      mkdirSync(`${VAULT}/${LEAVING}/${INNER}`, { recursive: true })
      mkdirSync(`${VAULT}/${BOX}`)
      writeFileSync(`${VAULT}/${BOX}/boxed.md`, "boxed")
      for (const name of [OUT, "old", `${INNER}/deep`]) writeFileSync(`${VAULT}/${LEAVING}/${name}.md`, name)
      const linking = (paths: string[]) => paths.map((path) => `[[${path}]]`).join(" ")
      writeFileSync(typedFile(FIRST), linking([`${LEAVING}/${OUT}`, `${LEAVING}/${INNER}/deep`, `${LEAVING}/old`]))
      for (const note of [`${BOX}/boxed`, `${LEAVING}/${INNER}/deep`, `${LEAVING}/${OUT}`, `${LEAVING}/old`, FIRST]) {
        await indexed(`${note}.md`)
      }
      await pick(`${LEAVING}/old`)
      await noteOpen(`${LEAVING}/old.md`)
      await settled()

      const leaving = await holdCall(path, "POST", "before")
      await renameDir(LEAVING, ARRIVED)
      await leaving.reached()
      const from = path === "links" ? ARRIVED : LEAVING
      await until(async () => (await row(`${from}/${OUT}.md`).count()) === 1)
      await row(`${from}/${OUT}.md`).dragTo(dirRow(BOX))
      await dirRow(`${from}/${INNER}`).dragTo(dirRow(BOX))
      await page.fill("#note-title", RETITLED)
      await page.keyboard.press("Enter")
      await leaving.release()
      const boxed = [INNER, `${OUT}.md`, "boxed.md"].sort().join()
      const linked = linking([OUT, `${BOX}/${INNER}/deep`, RETITLED])
      await until(() => inDir(BOX)?.join() === boxed && hashNow() === `${ARRIVED}/${RETITLED}.md`)
      await until(() => holds(typedFile(FIRST)) === linked)
      await settled()
      await typeOn(" typed")
      await until(() => holds(`${VAULT}/${ARRIVED}/${RETITLED}.md`) === "old typed")
      const out = {
        old: inDir(LEAVING),
        new: inDir(ARRIVED),
        box: inDir(BOX),
        links: holds(typedFile(FIRST)),
        text: holds(`${VAULT}/${ARRIVED}/${RETITLED}.md`),
        said: await said(),
      }
      check(
        out.old === null &&
          out.new?.join() === `${RETITLED}.md` &&
          out.box?.join() === boxed &&
          out.links === linked &&
          out.text === "old typed",
        `what is in a folder ${stage} can be moved out and renamed, and its links follow`,
        JSON.stringify(out),
      )
      rmSync(typedFile(FIRST), { force: true })
      rmSync(`${VAULT}/${BOX}`, { recursive: true, force: true })
      await until(async () => (await dirRow(BOX).count()) === 0)
      await clear()
    }

    // A note and a folder given a name while the folder they are in waits to be
    // renamed, and dragged out by the old one before that is made. The name was
    // asked for first, and is not to be lost to the drag.
    const NAMED = `${TYPED} named`
    for (const kind of ["note", "folder"] as const) {
      mkdirSync(`${VAULT}/${LEAVING}/${INNER}`, { recursive: true })
      mkdirSync(`${VAULT}/${BOX}`)
      for (const note of [`${BOX}/boxed`, `${LEAVING}/${INNER}/deep`, `${LEAVING}/old`]) {
        writeFileSync(typedFile(note), note)
      }
      const to = kind === "note" ? `${LEAVING}/old` : `${LEAVING}/${INNER}/deep`
      writeFileSync(typedFile(FIRST), `[[${to}]]`)
      for (const note of [`${BOX}/boxed`, `${LEAVING}/${INNER}/deep`, `${LEAVING}/old`, FIRST]) await indexed(`${note}.md`)
      await pick(`${LEAVING}/old`)
      await noteOpen(`${LEAVING}/old.md`)
      await settled()

      const ordered = await holdCall("rename-dir", "POST", "before")
      await renameDir(LEAVING, ARRIVED)
      await ordered.reached()
      if (kind === "note") {
        await page.fill("#note-title", NAMED)
        await page.keyboard.press("Enter")
        await row(`${LEAVING}/old.md`).dragTo(dirRow(BOX))
      } else {
        await renameDir(`${LEAVING}/${INNER}`, NAMED)
        await dirRow(`${LEAVING}/${INNER}`).dragTo(dirRow(BOX))
      }
      await ordered.release()
      const inside = (kind === "note" ? [INNER, `${NAMED}.md`] : [NAMED, "old.md"]).sort().join()
      const link = `[[${kind === "note" ? NAMED : `${ARRIVED}/${NAMED}/deep`}]]`
      await until(() => inDir(ARRIVED)?.join() === inside && holds(typedFile(FIRST)) === link)
      await until(async () => (await said())?.includes("is not there any more") === true)
      await settled()
      const inOrder = { old: inDir(LEAVING), new: inDir(ARRIVED), box: inDir(BOX), links: holds(typedFile(FIRST)), said: await said() }
      check(
        inOrder.old === null &&
          inOrder.new?.join() === inside &&
          inOrder.box?.join() === "boxed.md" &&
          inOrder.links === link &&
          inOrder.said?.includes("is not there any more") === true,
        `a ${kind} named and then dragged while its folder waits to be renamed keeps the name, and the drag is refused`,
        JSON.stringify(inOrder),
      )
      rmSync(typedFile(FIRST), { force: true })
      rmSync(`${VAULT}/${BOX}`, { recursive: true, force: true })
      await until(async () => (await dirRow(BOX).count()) === 0)
      await clear()
    }

    // The folder itself, renamed again while the links to it are being updated.
    const AGAIN = `${TYPED} again`
    mkdirSync(`${VAULT}/${LEAVING}`)
    writeFileSync(`${VAULT}/${LEAVING}/old.md`, "old")
    writeFileSync(typedFile(FIRST), `[[${LEAVING}/old]]`)
    for (const note of [`${LEAVING}/old`, FIRST]) await indexed(`${note}.md`)
    const twice = await holdCall("links", "POST", "before")
    await renameDir(LEAVING, ARRIVED)
    await twice.reached()
    await until(async () => (await dirRow(ARRIVED).count()) === 1)
    await renameDir(ARRIVED, AGAIN)
    await page.waitForTimeout(300)
    await twice.release()
    await until(() => inDir(AGAIN) !== null && holds(typedFile(FIRST)) === `[[${AGAIN}/old]]`)
    await settled()
    const renamedTwice = { arrived: inDir(ARRIVED), again: inDir(AGAIN), links: holds(typedFile(FIRST)) }
    check(
      renamedTwice.arrived === null && renamedTwice.again?.join() === "old.md" && renamedTwice.links === `[[${AGAIN}/old]]`,
      "the links to a folder renamed twice in a row have its last name",
      JSON.stringify(renamedTwice),
    )
    rmSync(typedFile(FIRST), { force: true })
    rmSync(`${VAULT}/${AGAIN}`, { recursive: true, force: true })
    await until(async () => (await dirRow(AGAIN).count()) === 0)
    await clear()

    // Other moves asked for while the links to what was moved are being updated:
    // the note renamed again, the note with the link in it renamed, and the
    // folder around the renamed one renamed too. The link ends up where the note is.
    const LINKING = `${TYPED} linking`
    const retitle = async (title: string) => {
      await page.fill("#note-title", title)
      await page.keyboard.press("Enter")
    }
    // Not with `noteOpen`, which waits for the call held back.
    const pickToRetitle = async (note: string, title: string) => {
      await pick(note)
      await until(async () => hashNow() === `${note}.md` && (await page.inputValue("#note-title")) === note)
      await retitle(title)
    }
    const expand = async (dir: string) => {
      await until(async () => (await dirRow(dir).count()) === 1)
      if ((await dirRow(dir).getAttribute("aria-expanded")) !== "true") await dirRow(dir).click()
    }
    for (const { then, note, link, linkedFrom = FIRST, first, second } of [
      {
        then: "the note is renamed again",
        note: AGAIN,
        link: AGAIN,
        first: () => pickToRetitle(SECOND, ARRIVED),
        second: () => retitle(AGAIN),
      },
      {
        then: "the note with the link is renamed",
        note: ARRIVED,
        link: ARRIVED,
        linkedFrom: LINKING,
        first: () => pickToRetitle(SECOND, ARRIVED),
        second: () => pickToRetitle(FIRST, LINKING),
      },
      {
        then: "the folder around the one renamed is renamed",
        note: `${AGAIN}/${ARRIVED}/deep`,
        link: `${AGAIN}/${ARRIVED}/deep`,
        first: () => renameDir(`${LEAVING}/${INNER}`, ARRIVED),
        second: () => renameDir(LEAVING, AGAIN),
      },
    ]) {
      const inFolder = note.includes("/")
      const before = inFolder ? `${LEAVING}/${INNER}/deep` : SECOND
      if (inFolder) mkdirSync(`${VAULT}/${LEAVING}/${INNER}`, { recursive: true })
      writeFileSync(typedFile(before), "linked")
      writeFileSync(typedFile(FIRST), `[[${before}]]`)
      for (const made of [before, FIRST]) await indexed(`${made}.md`)
      if (inFolder) await expand(LEAVING)
      const repointing = await holdCall("links", "POST", "before")
      await first()
      await repointing.reached()
      await second()
      await page.waitForTimeout(300)
      await repointing.release()
      await until(() => holds(typedFile(note)) === "linked" && holds(typedFile(linkedFrom)) === `[[${link}]]`)
      await settled()
      const ended = { note: holds(typedFile(note)), links: holds(typedFile(linkedFrom)), said: await said() }
      check(
        ended.note === "linked" && ended.links === `[[${link}]]`,
        `a link being updated leads to its note when ${then} meanwhile`,
        JSON.stringify(ended),
      )
      for (const left of [FIRST, SECOND, LINKING, ARRIVED, AGAIN]) rmSync(typedFile(left), { force: true })
      rmSync(`${VAULT}/${AGAIN}`, { recursive: true, force: true })
      await until(async () => (await dirRow(AGAIN).count()) === 0 && (await row(`${linkedFrom}.md`).count()) === 0)
      await clear()
    }

    // Two titles given to a note in a row while the folder it is in waits to be
    // renamed. The last one is the one it keeps, also when that is its old name.
    for (const { last, how } of [
      { last: AGAIN, how: "another title" },
      { last: "old", how: "its old title again" },
      { last: NAMED, how: "another title, left with Escape" },
    ]) {
      mkdirSync(`${VAULT}/${LEAVING}`)
      writeFileSync(`${VAULT}/${LEAVING}/old.md`, "old")
      writeFileSync(typedFile(FIRST), `[[${LEAVING}/old]]`)
      for (const note of [`${LEAVING}/old`, FIRST]) await indexed(`${note}.md`)
      await pick(`${LEAVING}/old`)
      await noteOpen(`${LEAVING}/old.md`)
      await settled()
      const waiting = await holdCall("rename-dir", "POST", "before")
      await renameDir(LEAVING, ARRIVED)
      await waiting.reached()
      await retitle(NAMED)
      if (last === NAMED) {
        await page.fill("#note-title", AGAIN)
        await page.keyboard.press("Escape")
      } else await retitle(last)
      const typed = await page.inputValue("#note-title")
      await waiting.release()
      const isLast = () => inDir(ARRIVED)?.join() === `${last}.md` && hashNow() === `${ARRIVED}/${last}.md`
      await until(isLast)
      await settled()
      const kept = {
        old: inDir(LEAVING),
        new: inDir(ARRIVED),
        links: holds(typedFile(FIRST)),
        typed,
        title: await page.inputValue("#note-title"),
        said: await said(),
      }
      check(
        isLast() &&
          kept.old === null &&
          (kept.links === `[[${last}]]` || kept.links === `[[${ARRIVED}/${last}]]`) &&
          kept.typed === last &&
          kept.title === last,
        `a note given a title and then ${how}, before the first is made, ends up with the right one`,
        JSON.stringify(kept),
      )
      rmSync(typedFile(FIRST), { force: true })
      rmSync(`${VAULT}/${ARRIVED}`, { recursive: true, force: true })
      await until(async () => (await dirRow(ARRIVED).count()) === 0 && (await row(`${FIRST}.md`).count()) === 0)
      await clear()
    }

    // A note dragged into a folder and then given a title, before the drag is
    // made. The title was typed above that note, so it gets it where it is by then.
    mkdirSync(`${VAULT}/${LEAVING}`)
    mkdirSync(`${VAULT}/${BOX}`)
    for (const note of [`${LEAVING}/old`, `${BOX}/boxed`, SECOND]) writeFileSync(typedFile(note), note)
    writeFileSync(typedFile(FIRST), `[[${SECOND}]]`)
    for (const note of [`${LEAVING}/old`, `${BOX}/boxed`, SECOND, FIRST]) await indexed(`${note}.md`)
    await pick(SECOND)
    await noteOpen(`${SECOND}.md`)
    await settled()
    const dragWaits = await holdCall("rename-dir", "POST", "before")
    await renameDir(LEAVING, ARRIVED)
    await dragWaits.reached()
    await row(`${SECOND}.md`).dragTo(dirRow(BOX))
    await retitle(NAMED)
    await dragWaits.release()
    const boxedToo = ["boxed.md", `${NAMED}.md`].sort().join()
    const linkNamed = () => [`[[${NAMED}]]`, `[[${BOX}/${NAMED}]]`].includes(holds(typedFile(FIRST)) ?? "")
    await until(() => inDir(BOX)?.join() === boxedToo && hashNow() === `${BOX}/${NAMED}.md` && linkNamed())
    await settled()
    const titledAfter = {
      root: holds(typedFile(SECOND)),
      box: inDir(BOX),
      text: holds(typedFile(`${BOX}/${NAMED}`)),
      links: holds(typedFile(FIRST)),
      title: await page.inputValue("#note-title"),
      hash: hashNow(),
      said: await said(),
    }
    check(
      titledAfter.root === null &&
        titledAfter.box?.join() === boxedToo &&
        titledAfter.text === SECOND &&
        linkNamed() &&
        titledAfter.title === NAMED &&
        titledAfter.hash === `${BOX}/${NAMED}.md`,
      "a note dragged and then given a title, before the drag is made, gets the title in its new folder",
      JSON.stringify(titledAfter),
    )
    for (const left of [FIRST, SECOND, NAMED]) rmSync(typedFile(left), { force: true })
    rmSync(`${VAULT}/${BOX}`, { recursive: true, force: true })
    await until(async () => (await dirRow(BOX).count()) === 0 && (await row(`${FIRST}.md`).count()) === 0)
    await clear()

    // Notes moved out of a folder before that is deleted, while they wait for
    // the folder's links to be updated.
    for (const way of ["dragged", "moved from the menu"] as const) {
      mkdirSync(`${VAULT}/${LEAVING}`)
      mkdirSync(`${VAULT}/${BOX}`)
      const inside = ["old", "out", "out too"].map((name) => `${LEAVING}/${name}`)
      for (const note of [...inside, `${BOX}/boxed`]) writeFileSync(typedFile(note), note)
      for (const note of [...inside, `${BOX}/boxed`]) await indexed(`${note}.md`)
      await expand(LEAVING)
      const updating = await holdCall("links", "POST", "before")
      await renameDir(LEAVING, ARRIVED)
      await updating.reached()
      await expand(ARRIVED)
      await until(async () => (await row(`${ARRIVED}/out too.md`).count()) === 1)
      // Shown, so that it is picked already when the other is added.
      await row(`${ARRIVED}/out.md`).click()
      await until(async () => hashNow() === `${ARRIVED}/out.md`)
      await row(`${ARRIVED}/out too.md`).click({ modifiers: ["Alt"] })
      if (way === "dragged") await row(`${ARRIVED}/out.md`).dragTo(dirRow(BOX))
      else {
        await row(`${ARRIVED}/out.md`).click({ button: "right" })
        await page.locator(".nib-menu-item", { hasText: "Move" }).click()
        await page.waitForSelector(".nib-switcher-input:focus")
        await page.keyboard.type(BOX)
        await page.keyboard.press("Enter")
      }
      await deleteDir(ARRIVED)
      await page.waitForTimeout(300)
      await updating.release()
      await until(() => inDir(ARRIVED) === null)
      await settled()
      const rescued = {
        folder: inDir(ARRIVED),
        box: inDir(BOX),
        texts: ["out", "out too"].map((name) => holds(typedFile(`${BOX}/${name}`))),
        said: await said(),
      }
      check(
        rescued.folder === null &&
          rescued.box?.join() === "boxed.md,out too.md,out.md" &&
          rescued.texts.join() === `${LEAVING}/out,${LEAVING}/out too`,
        `notes ${way} out of a folder just before that is deleted are not deleted with it`,
        JSON.stringify(rescued),
      )
      rmSync(`${VAULT}/${BOX}`, { recursive: true, force: true })
      await until(async () => (await dirRow(BOX).count()) === 0)
      await clear()
    }

    // A note just renamed and dragged by its old name, which the tree has until
    // the vault is read again, together with another. Both are moved, and so
    // are not deleted with the folder they were in.
    mkdirSync(`${VAULT}/${LEAVING}`)
    mkdirSync(`${VAULT}/${BOX}`)
    const inside = ["old", "out", "out too"].map((name) => `${LEAVING}/${name}`)
    for (const note of [...inside, `${BOX}/boxed`]) writeFileSync(typedFile(note), note)
    for (const note of [...inside, `${BOX}/boxed`]) await indexed(`${note}.md`)
    await expand(LEAVING)
    await row(`${LEAVING}/out.md`).click()
    await noteOpen(`${LEAVING}/out.md`)
    await settled()
    let readTree = () => {}
    const unread = new Promise<void>((done) => (readTree = done))
    const holdTree = async (route: Route) => {
      await unread
      await route.continue()
    }
    await page.route("**/api/index", holdTree)
    await retitle(NAMED)
    await until(() => existsSync(typedFile(`${LEAVING}/${NAMED}`)))
    await until(() => hashNow() === `${LEAVING}/${NAMED}.md`)
    for (const name of ["out", "out too"]) await row(`${LEAVING}/${name}.md`).click({ modifiers: ["Alt"] })
    await row(`${LEAVING}/out.md`).dragTo(dirRow(BOX))
    const question = await deleteDir(LEAVING)
    await until(() => inDir(LEAVING) === null)
    const byOldName = { folder: inDir(LEAVING), box: inDir(BOX), question, said: await said() }
    readTree()
    await settled()
    await page.unroute("**/api/index", holdTree)
    check(
      byOldName.folder === null && byOldName.box?.join() === ["boxed.md", `${NAMED}.md`, "out too.md"].sort().join(),
      "a note just renamed is moved with another when dragged by its old name, and not deleted with its folder",
      JSON.stringify(byOldName),
    )
    rmSync(`${VAULT}/${BOX}`, { recursive: true, force: true })
    await until(async () => (await dirRow(BOX).count()) === 0)
    await clear()
  }

  mkdirSync(`${VAULT}/${SPARED}`)
  writeFileSync(typedFile(`${TYPED} arriving`), "arriving")
  await indexed(`${TYPED} arriving.md`)
  await until(async () => (await page.locator(`.nib-tree-dir[data-path="${SPARED}"]`).count()) === 1)
  const moving = await holdCall("rename", "POST", "before")
  await page.locator(`.nib-tree-file[data-path="${TYPED} arriving.md"]`).dragTo(page.locator(`.nib-tree-dir[data-path="${SPARED}"]`))
  await moving.reached()
  const question = await deleteDir(SPARED)
  await moving.release()
  await until(async () => /was not deleted|^deleted/.test((await said()) ?? ""))
  await settled()
  const spared = { question, note: holds(`${VAULT}/${SPARED}/${TYPED} arriving.md`) }
  check(
    !question.includes("note") && spared.note === "arriving",
    "a folder is not deleted with a note that came there after the question",
    JSON.stringify(spared),
  )

  if (existsSync(`${VAULT}/${SPARED}`)) {
    await indexed(`${SPARED}/${TYPED} arriving.md`)
    const dirCall = await holdCall("rename-dir", "POST", "before")
    await renameDir(SPARED, DOOMED)
    await dirCall.reached()
    await deleteDir(SPARED)
    await dirCall.release()
    await settled()
    const gone = { said: await said(), there: existsSync(`${VAULT}/${DOOMED}`) }
    check(
      // What the rename says can come after that the folder is not there.
      gone.there && !gone.said?.startsWith("deleted"),
      "nib does not say a folder was deleted that was renamed first",
      JSON.stringify(gone),
    )
  }
  for (const dir of [DOOMED, SPARED]) rmSync(`${VAULT}/${dir}`, { recursive: true, force: true })
  await settled()

  // The note in the editor has no tab while the one that took it is read. A
  // change made to it meanwhile is there on going back to it.
  const [LEAVING, SLOW] = [`${TYPED} leaving`, `${TYPED} slow`]
  for (const note of [LEAVING, SLOW]) writeFileSync(typedFile(note), note)
  await indexed(`${LEAVING}.md`)
  await indexed(`${SLOW}.md`)
  await pick(LEAVING)
  await noteOpen(`${LEAVING}.md`)
  let readSlow = () => {}
  const slowRead = new Promise<void>((done) => (readSlow = done))
  let slowAsked = false
  const holdSlow = async (route: Route) => {
    if (!decodeURIComponent(route.request().url().replaceAll("+", " ")).includes(SLOW)) return route.continue()
    slowAsked = true
    await slowRead
    await route.continue()
  }
  await page.route("**/api/file?*", holdSlow)
  await page.locator(`.nib-tree-file[data-path="${SLOW}.md"]`).click()
  await until(() => slowAsked)
  writeFileSync(typedFile(LEAVING), "changed elsewhere")
  await page.waitForTimeout(1_000)
  await page.locator(`.nib-tree-file[data-path="${LEAVING}.md"]`).click()
  await page.waitForTimeout(300)
  const back = { title: await page.inputValue("#note-title"), shown: await docNow() }
  readSlow()
  await settled()
  await page.unroute("**/api/file?*", holdSlow)
  check(
    back.title === LEAVING && back.shown === "changed elsewhere",
    "a note gone back to before the next one was read shows what another program changed meanwhile",
    JSON.stringify(back),
  )
  for (const note of [LEAVING, SLOW]) unlinkSync(typedFile(note))
  await pick(`${LEFT_DIR} 2/${TYPED}`)
  await noteOpen(`${LEFT_DIR} 2/${TYPED}.md`)

  const gone = `${LEFT_DIR} 2/${TYPED}.md`
  const deleteCall = await holdCall("file?*", "DELETE", "after")
  await page.locator(`.nib-tree-file[data-path="${gone}"]`).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
  await page.locator(".nib-confirm-go").click()
  await deleteCall.reached()
  await typeOn(" after")
  await deleteCall.release()
  const deleted = { asking: await asking(), there: holds(`${VAULT}/${gone}`) }
  check(
    !deleted.asking && deleted.there === null,
    "what is typed in a note while it is deleted goes with it, without a clash",
    JSON.stringify(deleted),
  )
} finally {
  if (await asking()) await page.locator(".nib-choice-button", { hasText: "Keep mine" }).click()
  for (const file of [leftFile, nextFile, leftCopy]) if (existsSync(file)) unlinkSync(file)
  for (const dir of [leftDir, `${leftDir} 2`]) rmSync(dir, { recursive: true, force: true })
}

// A reload drops nothing typed within the save debounce. By the keys, the
// write comes first: it is held here, and a reload that did not wait for it
// asks for the page meanwhile. The file alone does not tell: a page slow to
// load can find the write landed by then.
const RELOADED = "browser-check-reloaded"
const reloadedFile = `${VAULT}/${RELOADED}.md`
const namedFile = `${VAULT}/${RELOADED}-named.md`
let writeHeld = false
let reloadedEarly = false
const slowWrite = async (route: Route) => {
  if (route.request().method() === "PUT") {
    writeHeld = true
    await new Promise((done) => setTimeout(done, 700))
    writeHeld = false
  }
  await route.continue()
}
const seeReload = (request: Request) => {
  if (request.isNavigationRequest() && writeHeld) reloadedEarly = true
}
try {
  await openSwitcher()
  await page.keyboard.type(RELOADED)
  await page.keyboard.press("Enter")
  await noteOpen(`${RELOADED}.md`)
  await page.keyboard.type("typed")
  await diskHolds(reloadedFile, "typed")
  const noteNow = () => page.evaluate(() => (window as any).__view.state.doc.toString())

  for (const key of ["Control+r", "F5"]) {
    const word = key === "F5" ? " again" : " then"
    const before = await noteNow()
    reloadedEarly = false
    await page.route("**/api/file?*", slowWrite)
    page.on("request", seeReload)
    try {
      await page.keyboard.type(word)
      const loaded = page.waitForEvent("load", { timeout: LIMIT }).then(
        () => true,
        () => false,
      )
      await page.keyboard.press(key)
      const reloaded = await loaded
      const onDisk = existsSync(reloadedFile) ? readFileSync(reloadedFile, "utf8") : ""
      check(
        reloaded && !reloadedEarly && onDisk === before + word,
        `${key} reloads only once the last typing is written`,
        JSON.stringify({ reloaded, reloadedEarly, onDisk }),
      )
    } finally {
      page.off("request", seeReload)
      await page.unroute("**/api/file?*", slowWrite)
    }
    await page.waitForSelector(".cm-content")
    await page
      .waitForFunction((text) => (window as any).__view?.state.doc.toString() === text, before + word, {
        timeout: LIMIT,
      })
      .catch(() => {})
  }

  // A name being typed in the title is the note's before the page goes.
  await page.locator("#note-title").click()
  await page.keyboard.press("Control+a")
  await page.keyboard.type(`${RELOADED}-named`)
  const again = page.waitForEvent("load")
  await page.keyboard.press("F5")
  await again
  await noteOpen(`${RELOADED}-named.md`)
  check(
    existsSync(namedFile) && !existsSync(reloadedFile) && readFileSync(namedFile, "utf8") === (await noteNow()),
    "F5 gives the note the name being typed in the title",
    JSON.stringify([existsSync(namedFile), existsSync(reloadedFile), await noteNow()]),
  )

  // The browser's own reload button gives no chance to wait, and the write
  // is handed over as the page goes.
  await page.locator(".cm-content").click()
  await page.keyboard.press("Control+End")
  await page.keyboard.type(" kept")
  await page.reload({ waitUntil: "networkidle" })
  check(
    await diskHolds(namedFile, "typed then again kept"),
    "a reload from the browser's button still writes the last typing",
    JSON.stringify(existsSync(namedFile) ? readFileSync(namedFile, "utf8") : ""),
  )
  await page.waitForSelector(".cm-content")
} finally {
  for (const file of [reloadedFile, namedFile]) if (existsSync(file)) unlinkSync(file)
}

// Right click in the tree: duplicate, rename, delete.
const MENU = "browser-check-menu"
const menuFile = `${VAULT}/${MENU}.md`
const copyFile = `${VAULT}/${MENU} 2.md`
try {
  await openSwitcher()
  await page.keyboard.type(MENU)
  await page.keyboard.press("Enter")
  await noteOpen(`${MENU}.md`)
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: "original" } })
  })
  await settled()

  await page.locator(".nib-tree-file", { hasText: MENU }).first().click({ button: "right" })
  const noteMenu = await menuItems()
  check(
    noteMenu.join(",") === "Duplicate,Rename,Move to…,Delete",
    "right click offers duplicate, rename, move and delete",
    JSON.stringify(noteMenu),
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
  await page.locator(".nib-menu-item", { hasText: "Rename" }).click()
  await arrived(() => page.evaluate(() => document.activeElement?.id === "note-title"))
  check(
    await page.evaluate(() => document.activeElement?.id === "note-title"),
    "rename puts the cursor in the title",
  )
  await page.keyboard.press("Escape")

  // Delete asks first, and cancelling means cancelled.
  await page.locator(".nib-tree-file", { hasText: `${MENU} 2` }).first().click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
  await until(() => page.locator(".nib-confirm").isVisible())
  check(await page.locator(".nib-confirm").isVisible(), "delete asks before deleting")
  await page.locator(".nib-confirm-cancel").click()
  await arrived(async () => (await page.locator(".nib-confirm").count()) === 0)
  check(existsSync(copyFile), "cancelling leaves the note alone")

  await page.locator(".nib-tree-file", { hasText: `${MENU} 2` }).first().click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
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
  /** Wait until the notes selected are `names`, whatever the order. */
  const selectedAre = (...names: string[]) =>
    until(async () => JSON.stringify(await picked()) === JSON.stringify([...names].sort()))
  /** Open the first one, which drops the selection. */
  const openFirst = async () => {
    await pickRow(0).click()
    await arrived(async () => (await picked()).length === 0)
  }

  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(PICK[0], PICK[2])
  check(
    JSON.stringify(await picked()) === JSON.stringify([PICK[0], PICK[2]]),
    "alt-click selects a second note along with the one open",
    JSON.stringify(await picked()),
  )
  await pickRow(1).click({ modifiers: ["Shift"] })
  await selectedAre(PICK[1], PICK[2])
  check(
    JSON.stringify(await picked()) === JSON.stringify([PICK[1], PICK[2]]),
    "shift-click selects from the last note alt-clicked to this one",
    JSON.stringify(await picked()),
  )
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(PICK[1])
  check(
    JSON.stringify(await picked()) === JSON.stringify([PICK[1]]),
    "alt-click on a selected note takes it out",
    JSON.stringify(await picked()),
  )
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(PICK[1], PICK[2])

  await pickRow(1).click({ button: "right" })
  const pickMenu = await menuItems()
  check(
    pickMenu.join(",") === "Move 2 notes to…,Delete 2 notes",
    "right click on a selected note offers to move or delete them all",
    JSON.stringify(pickMenu),
  )
  await page.locator(".nib-menu-item", { hasText: "Delete" }).click()
  check(
    ((await page.locator(".nib-confirm-text").textContent()) ?? "").startsWith("Delete 2 notes?"),
    "and asks once for all of them",
    JSON.stringify(await page.locator(".nib-confirm-text").textContent()),
  )
  await page.locator(".nib-confirm-cancel").click()
  await arrived(async () => (await page.locator(".nib-confirm").count()) === 0)
  check(pickFiles.every((f) => existsSync(f)), "cancelling leaves them all alone")

  // A menu on a note outside the selection is about that note alone.
  await pickRow(0).click({ button: "right" })
  const aloneMenu = await menuItems()
  check(
    aloneMenu.join(",") === "Duplicate,Rename,Move to…,Delete" &&
      (await picked()).length === 0,
    "right click outside the selection is about that note, and drops the selection",
    `${JSON.stringify(aloneMenu)} ${JSON.stringify(await picked())}`,
  )
  await page.keyboard.press("Escape")
  await until(async () => (await page.locator(".nib-menu").count()) === 0)

  // Typing in the filter drops it too: a note it hides would go unseen.
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(PICK[0], PICK[2])
  await page.locator(".nib-tree-tool[aria-pressed]").click()
  await page.locator(".nib-tree-filter").fill("pick")
  await selectedAre()
  check((await picked()).length === 0, "typing in the filter drops the selection", JSON.stringify(await picked()))
  await page.locator(".nib-tree-filter").press("Escape")
  await page.locator(".nib-tree-filter").press("Escape")
  await until(async () => (await page.locator(".nib-tree-tool[aria-pressed]").getAttribute("aria-pressed")) === "false")

  // A folder shut over a selected note hides it, and the menu leaves it be.
  const pickDirRow = page.locator(".nib-tree-pane .nib-tree-dir", { hasText: PICK_DIR })
  const dirIsOpen = async () => (await pickDirRow.getAttribute("aria-expanded")) === "true"
  const openDir = async () => {
    if (!(await dirIsOpen())) await pickDirRow.click()
    await until(dirIsOpen)
  }
  const shutDir = async () => {
    if (await dirIsOpen()) await pickDirRow.click()
    await until(async () => !(await dirIsOpen()))
  }
  await openDir()
  await page.locator(`.nib-tree-pane .nib-tree-file:text-is("inside")`).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(PICK[0], PICK[2], "inside")
  await shutDir()
  await pickRow(2).click({ button: "right" })
  const shutMenu = await menuItems()
  check(
    shutMenu.join(",") === "Move 2 notes to…,Delete 2 notes",
    "a selected note in a folder shut since is left out of the menu",
    JSON.stringify(shutMenu),
  )
  await page.keyboard.press("Escape")
  await until(async () => (await page.locator(".nib-menu").count()) === 0)
  await openFirst()

  // Dragging a selected note onto a folder moves every selected note there,
  // the open one among them.
  // A note at the root, which is not a folder of its own: what it is dropped
  // on is the pane behind it, which is the vault's root.
  const root = `.nib-tree-pane > .nib-tree > li > .nib-tree-file:text-is("TODO")`
  const inPickDir = PICK.map((name) => `${pickDir}/${name}.md`)
  /** Whether all of them are in the folder, and the window has followed the one open in it. */
  const allInPickDir = () => inPickDir.every((f) => existsSync(f)) && hashNow() === `${PICK_DIR}/${PICK[0]}.md`
  const where = () =>
    PICK.map((name, i) => (existsSync(inPickDir[i]) ? `${PICK_DIR}/${name}` : existsSync(pickFiles[i]) ? name : "?"))
  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(...PICK)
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
    await dragTo(pointer.x, pointer.y)
    const seen = { pointer, label: await labelSeen(), lit: await to.evaluate((row) => !!row.closest(".is-drop-target")) }
    await page.mouse.up()
    await until(async () => (await label.count()) === 0)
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
  // The notes move one at a time, so wait for the last and not for a pause.
  await arrived(allInPickDir)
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
  await openDir()
  await pickRow(1).click({ modifiers: ["Alt"] })
  await selectedAre(PICK[0], PICK[1])
  const aloneDrag = await dragByHand(pickRow(2), page.locator(root))
  check(
    aloneDrag.label?.text === PICK[2],
    "a note dragged alone shows its name",
    JSON.stringify(aloneDrag.label),
  )
  await arrived(() => existsSync(pickFiles[2]))
  check(
    existsSync(pickFiles[2]) && existsSync(inPickDir[0]) && existsSync(inPickDir[1]),
    "dragging a note outside the selection moves that note alone",
    JSON.stringify(where()),
  )
  await page.dragAndDrop(`.nib-tree-pane .nib-tree-file:text-is("${PICK[1]}")`, root)
  await arrived(() => pickFiles.every((f) => existsSync(f)))
  check(
    pickFiles.every((f) => existsSync(f)),
    "and dropping the selection on the vault's root moves it back",
    JSON.stringify(where()),
  )

  // A selected note in a folder shut since stays where it is.
  await page.locator(`.nib-tree-pane .nib-tree-file:text-is("inside")`).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(PICK[0], PICK[2], "inside")
  await shutDir()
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
  await settled()
  check(
    pageErrors.length === errorsBefore,
    "a drop carrying something other than paths is ignored",
    pageErrors.slice(errorsBefore).join("; "),
  )
  // Holding a drag near the tree's edge scrolls it, with the pointer at rest,
  // so a folder off screen can be reached. In a window too short for the tree,
  // with the note lifted at the tree's end and its folder up off screen.
  await openFirst()
  await openDir()
  const viewportWas = page.viewportSize()!
  const resize = async (size: { width: number; height: number }) => {
    await page.setViewportSize(size)
    await until(() => page.evaluate((height) => innerHeight === height, size.height))
  }
  await resize({ width: viewportWas.width, height: 320 })
  const pane = page.locator(".nib-tree-pane")
  const paneScroll = () => pane.evaluate((el) => el.scrollTop)
  const paneBox = (await pane.boundingBox())!
  const paneX = Math.round(paneBox.x + paneBox.width / 2)
  const nearTop = Math.round(paneBox.y + 26)
  const nearBottom = Math.round(paneBox.y + paneBox.height - 26)
  const middle = Math.round(paneBox.y + paneBox.height / 2)
  const restAt = async (y: number) => {
    await page.mouse.move(paneX, y, { steps: 4 })
    await dragTo(paneX, y)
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
  await until(async () => (await paneScroll()) > downFrom)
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
  await arrived(() => existsSync(inPickDir[2]))
  check(
    existsSync(inPickDir[2]) && !existsSync(pickFiles[2]),
    "and a drop there moves the note into it",
    JSON.stringify(where()),
  )
  await resize(viewportWas)
  await page.dragAndDrop(`.nib-tree-pane .nib-tree-file:text-is("${PICK[2]}")`, root)
  await arrived(() => existsSync(pickFiles[2]))
  check(existsSync(pickFiles[2]), "and it can be dragged back", JSON.stringify(where()))

  // With room to scroll for a while: how fast it goes, and what stops it.
  await resize({ width: viewportWas.width, height: 320 })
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
  // Far enough down that it cannot reach the top, where it stops, before it
  // has been measured.
  await restAt(middle)
  await pane.evaluate((el) => { el.scrollTop = 2000 })
  const upward = pastTop >= 0 ? await speedAt(pastTop) : -1
  check(upward < 0, "and on past the edge, up here", `${upward} from y ${pastTop}`)

  // WebKit sends this between rows, and then nothing while the pointer rests.
  await restAt(middle)
  await restAt(nearBottom)
  await page.evaluate(() => document.dispatchEvent(new DragEvent("dragleave", { bubbles: true })))
  await page.waitForTimeout(100)
  const afterLeave = await paneScroll()
  await until(async () => (await paneScroll()) > afterLeave)
  check((await paneScroll()) > afterLeave, "a dragleave between rows does not stop it", `${afterLeave} to ${await paneScroll()}`)

  await page.mouse.up()
  await until(async () => (await label.count()) === 0)
  const droppedAt = await paneScroll()
  await page.waitForTimeout(300)
  check((await paneScroll()) === droppedAt, "a drop stops it", `${droppedAt} to ${await paneScroll()}`)
  await pane.evaluate((el) => {
    el.querySelector(".browser-check-room")?.remove()
    el.scrollTop = 0
  })
  await resize(viewportWas)

  await openFirst()

  // The menu moves the selection too, to a folder picked in the palette.
  const choices = () => page.locator(".nib-switcher-item").allTextContents()
  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(...PICK)
  await pickRow(2).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Move 3 notes to" }).click()
  await page.waitForSelector(".nib-switcher-input:focus")
  check(
    (await page.locator(".nib-switcher-input").getAttribute("placeholder")) === "Move 3 notes to…" &&
      (await choices()).includes(PICK_DIR) &&
      !(await choices()).includes("/"),
    "moving from the menu offers the folders, but not the one the notes are in",
    JSON.stringify(await choices()),
  )
  await page.keyboard.type("zzzq")
  await until(async () => (await choices()).length === 0)
  check((await choices()).length === 0, "and offers no new folder for a name nothing matches", JSON.stringify(await choices()))
  await page.keyboard.press("Escape")
  await arrived(async () => (await page.locator(".nib-switcher").count()) === 0)
  check(pickFiles.every((f) => existsSync(f)), "escape in the palette moves nothing")

  await pickRow(2).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Move 3 notes to" }).click()
  await page.waitForSelector(".nib-switcher-input:focus")
  await page.keyboard.type(PICK_DIR)
  await offered(PICK_DIR)
  await page.keyboard.press("Enter")
  await arrived(allInPickDir)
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
  await openDir()
  await pickRow(1).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Move to…" }).click()
  await page.waitForSelector(".nib-switcher-input:focus")
  check(
    (await page.locator(".nib-switcher-input").getAttribute("placeholder")) === `Move "${PICK[1]}" to…` &&
      (await choices())[0] === "/" &&
      !(await choices()).includes(PICK_DIR),
    "moving one note offers the vault's root first",
    JSON.stringify(await choices()),
  )
  await page.keyboard.press("Enter")
  await arrived(() => existsSync(pickFiles[1]))
  check(
    existsSync(pickFiles[1]) && existsSync(inPickDir[0]) && existsSync(inPickDir[2]),
    "and picking it moves that note alone",
    JSON.stringify(where()),
  )

  // A selection spread over two folders is offered both, and moving it into
  // one of them moves only the notes that are elsewhere.
  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(...PICK)
  await pickRow(2).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Move 3 notes to" }).click()
  await page.waitForSelector(".nib-switcher-input:focus")
  check(
    (await choices()).includes("/") && (await choices()).includes(PICK_DIR),
    "a selection spread over two folders is offered both",
    JSON.stringify(await choices()),
  )
  await page.keyboard.type(PICK_DIR)
  await offered(PICK_DIR)
  await page.keyboard.press("Enter")
  await arrived(allInPickDir)
  check(
    inPickDir.every((f) => existsSync(f)) && pickFiles.every((f) => !existsSync(f)),
    "and picking one moves the notes from the other into it",
    JSON.stringify(where()),
  )
  await openFirst()

  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(...PICK)
  await pickRow(2).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Move 3 notes to" }).click()
  await page.waitForSelector(".nib-switcher-input:focus")
  await page.keyboard.press("Enter")
  await arrived(() => pickFiles.every((f) => existsSync(f)))
  check(pickFiles.every((f) => existsSync(f)), "and they all move back to the root", JSON.stringify(where()))
  await openFirst()

  // Alt-click on the open note, with nothing else selected, selects it.
  await pickRow(0).click({ modifiers: ["Alt"] })
  await selectedAre(PICK[0])
  check(
    JSON.stringify(await picked()) === JSON.stringify([PICK[0]]),
    "alt-click on the open note selects it",
    JSON.stringify(await picked()),
  )
  await pickRow(0).click({ modifiers: ["Alt"] })
  await selectedAre()

  // All three, the open one among them.
  await pickRow(1).click({ modifiers: ["Alt"] })
  await pickRow(2).click({ modifiers: ["Alt"] })
  await selectedAre(...PICK)
  await pickRow(2).click({ button: "right" })
  await page.locator(".nib-menu-item", { hasText: "Delete 3 notes" }).click()
  await page.locator(".nib-confirm-go").click()
  await arrived(() => pickFiles.every((f) => !existsSync(f)))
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

// A name the vault leaves out of the tree is refused: the note or folder would
// be on the disk, and look deleted.
const HIDDEN = "browser-check-hidden"
const hiddenFile = `${VAULT}/${HIDDEN}.md`
const hiddenDir = `${VAULT}/${HIDDEN} folder`
try {
  mkdirSync(hiddenDir)
  writeFileSync(hiddenFile, "see [[...later]]")
  await indexed(`${HIDDEN}.md`)
  await pick(HIDDEN)
  await noteOpen(`${HIDDEN}.md`)
  const said = async () => (await page.textContent("#status")) ?? ""
  const refused = (name: string) => until(async () => (await said()).endsWith(`start with a dot, such as ${name}`))
  const dotted = () => readdirSync(VAULT).filter((name) => name.startsWith(".") && name.includes("browser-check"))

  await page.fill("#note-title", `.${HIDDEN}`)
  await page.keyboard.press("Enter")
  check(await refused(`.${HIDDEN}.md`), "a title that starts with a dot is refused, and the status line says why", await said())
  check(
    existsSync(hiddenFile) && !dotted().length && (await page.inputValue("#note-title")) === HIDDEN,
    "and the note keeps the name it had",
    JSON.stringify([dotted(), await page.inputValue("#note-title")]),
  )

  const folderRow = page.locator(`.nib-tree-dir[data-path="${HIDDEN} folder"]`)
  for (const [item, what] of [
    ["Rename folder", "a folder's new name"],
    ["New folder", "a new folder's name"],
    ["New note", "a new note's name"],
  ] as const) {
    const name = `.${HIDDEN} ${item}`
    await folderRow.click({ button: "right" })
    await page.locator(".nib-menu-item", { hasText: item }).click()
    await page.locator(".nib-ask-field").fill(name)
    await page.keyboard.press("Enter")
    check(await refused(item === "New note" ? `${name}.md` : name), `so is ${what}`, await said())
  }
  check(
    existsSync(hiddenDir) && !dotted().length && !readdirSync(hiddenDir).length,
    "and nothing is made or renamed",
    JSON.stringify([dotted(), existsSync(hiddenDir) && readdirSync(hiddenDir)]),
  )

  // A link to a note there is not opens it to be made, which this cannot be.
  await page.locator(".cm-md-wikilink", { hasText: "...later" }).click({ modifiers: ["Control"] })
  check(await refused("...later.md"), "a link to a note by such a name says why it does not open", await said())
  check(!existsSync(`${VAULT}/...later.md`), "and makes no note")
} finally {
  rmSync(hiddenFile, { force: true })
  rmSync(hiddenDir, { recursive: true, force: true })
}

// Nor is a name that no link can hold given, as the links to the note would be
// rewritten to lead elsewhere. One with brackets in pairs is.
const HELD = "browser-check-held"
const heldFile = `${VAULT}/${HELD}.md`
const heldLinks = `${VAULT}/${HELD} links.md`
const bracketed = `${HELD} [b]`
try {
  writeFileSync(heldFile, "held")
  writeFileSync(heldLinks, `[see [[${HELD}]]]`)
  await indexed(`${HELD}.md`)
  await indexed(`${HELD} links.md`)
  await pick(HELD)
  await noteOpen(`${HELD}.md`)
  const said = async () => (await page.textContent("#status")) ?? ""

  for (const name of [`${HELD}|b`, `${HELD}]] b`]) {
    await page.fill("#note-title", name)
    await page.keyboard.press("Enter")
    const refused = await until(async () => (await said()).endsWith(`in this name: ${name}.md`))
    check(refused, `the title "${name}" is refused, and the status line says why`, await said())
    check(
      existsSync(heldFile) && readFileSync(heldLinks, "utf8") === `[see [[${HELD}]]]`,
      "and the note and the link to it are as they were",
      readFileSync(heldLinks, "utf8"),
    )
  }

  await page.fill("#note-title", bracketed)
  await page.keyboard.press("Enter")
  const followed = await until(() => readFileSync(heldLinks, "utf8") === `[see [[${bracketed}]]]`)
  check(followed, "a link follows its note to a name with brackets", readFileSync(heldLinks, "utf8"))
  await noteOpen(`${bracketed}.md`)
  await pick(`${HELD} links`)
  await noteOpen(`${HELD} links.md`)
  await page.locator(".cm-md-wikilink", { hasText: bracketed }).click({ modifiers: ["Control"] })
  check(await until(async () => (await page.inputValue("#note-title")) === bracketed), "and leads to it")
} finally {
  for (const file of [heldFile, heldLinks, `${VAULT}/${bracketed}.md`]) rmSync(file, { force: true })
}

await finish()
