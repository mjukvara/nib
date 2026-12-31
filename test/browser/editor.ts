/**
 * Browser checks of the editor: what it draws, where a click lands, links,
 * lists, pastes and keys, then the palette, the sidebar, and tabs. After
 * those, each in a browser context of its own: composing with an input method,
 * zooming, a Mac's keys, a first run on an empty vault, and the changelog.
 */
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs"
import type { Page, Route } from "playwright"
import { createServer } from "vite"
import { seed, vault } from "../../server/vault.ts"
import { composeText } from "../phone.ts"
import {
  PORT,
  VITE_CACHE,
  APP_URL,
  scratch,
  LIMIT,
  VAULT,
  PROBE,
  probeFile,
  check,
  browser,
  page,
  pageErrors,
  openSwitcher,
  cursorOf,
  watchMarks,
  diskHolds,
  waitsOn,
  until,
  settled,
  indexed,
  arrived,
  caretStill,
  frames,
  docNow,
  checkDoc,
  hashNow,
  textOf,
  treeFiles,
  noteOpen,
  offered,
  menuItems,
  closeTabs,
  pastes,
  finish,
} from "./setup.ts"

await page.evaluate(() => {
  const view = (window as any).__view
  view.dispatch({ selection: { anchor: view.state.doc.length }, scrollIntoView: true })
})
// Scrolled to the end, CodeMirror draws and measures the lines on the way over
// a few frames, and the image near the end takes its height only once it has
// loaded, which is measured in the frame after: wait for the image, and until
// what has been measured holds still from one look to the next, with frames
// drawn in between.
{
  let last = ""
  let same = 0
  await until(async () => {
    await frames()
    const now = await page.evaluate(() => {
      const view = (window as any).__view
      const images = [...document.querySelectorAll<HTMLImageElement>(".cm-md-image")]
      if (images.length === 0 || images.some((img) => !img.complete)) return ""
      return `${view.contentHeight},${scrollY},${view.coordsAtPos(view.state.selection.main.head)?.top}`
    })
    same = now !== "" && now === last ? same + 1 : 0
    last = now
    return same >= 2
  })
}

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

// A plain click follows a wiki link. One to a note other than the roadmap,
// which is open: the address would not tell whether a link to it was followed.
const FOLLOWED = "wiki link"
await page.locator(".cm-md-wikilink", { hasText: FOLLOWED }).click()
await arrived(() => hashNow() === `${FOLLOWED}.md`)
check(hashNow() === `${FOLLOWED}.md`, "click follows a wiki link", `${FOLLOWED} -> ${hashNow()}`)
await page.evaluate(() => {
  location.hash = "TODO.md"
})
await noteOpen("TODO.md")
const link = page.locator(".cm-md-wikilink").first()
await link.scrollIntoViewIfNeeded()

// Links look followable.
const linkCursor = await cursorOf(link)
check(linkCursor === "pointer", "links show a pointer cursor", linkCursor)

// Ctrl-click on an inline link opens it in a new tab.
const external = page.locator(".cm-md-link").first()
await external.scrollIntoViewIfNeeded()
const [popup] = await Promise.all([
  page.waitForEvent("popup", { timeout: LIMIT }).catch(() => null),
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
  page.waitForEvent("popup", { timeout: LIMIT }).catch(() => null),
  page.mouse.click(box.x + box.width / 2, box.y + box.height / 2, { button: "middle" }),
])
// A paste would come with the release, which the click has sent.
await frames()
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
// The link is to a note other than the one open, so following it would show
// in the address.
await page.evaluate(() => {
  const view = (window as any).__view
  const i = view.state.doc.toString().indexOf("[[wiki link]]")
  view.dispatch({ selection: { anchor: i + 3 }, scrollIntoView: true })
})
await caretStill()
const before = page.url()
await page.locator(".cm-md-wikilink", { hasText: "wiki link" }).click()
// Following would read the note it opens.
await settled()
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
const markedRows = await watchMarks()
await page.keyboard.press("Enter")
await until(async () => (await page.locator("#sidebar").isVisible()) && (await markedRows()).length > 0)
check(await page.locator("#sidebar").isVisible(), "picking a folder in the palette shows the tree")
const marked = await markedRows()
check(marked.length === 1 && marked[0] === "test", "opened and marked at that folder", JSON.stringify(marked))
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
  await frames()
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
  // selected each one cuts a whole line. A second `cut` with no press since
  // the shortcut is that, however late a slow machine gets to it, so it cuts
  // nothing; a second press cuts again. On the phone, Cut from the selection
  // handles sends no press, so there a `cut` well after the last one still
  // cuts.
  const PAST_THE_LIMIT = 600
  const linesToCut = () =>
    page.evaluate(() => {
      const view = (window as any).__view
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: "one\n\ntwo\nthree\nfour" },
        selection: { anchor: 4 },
      })
      view.focus()
    })
  /** Fire `cut` this many times at once, with no press, and say what is left. */
  const fireCuts = (times: number) =>
    page.evaluate((times) => {
      const view = (window as any).__view
      for (let i = 0; i < times; i++)
        view.contentDOM.dispatchEvent(
          new ClipboardEvent("cut", { clipboardData: new DataTransfer(), bubbles: true, cancelable: true }),
        )
      return view.state.doc.toString()
    }, times)
  await linesToCut()
  await page.keyboard.press("Control+x")
  await page.waitForTimeout(PAST_THE_LIMIT)
  const once = await fireCuts(1)
  check(once === "one\ntwo\nthree\nfour", "one Ctrl-X fired as two cuts cuts one line, also when the second is late", JSON.stringify(once))
  await linesToCut()
  await page.keyboard.press("Control+x")
  await page.keyboard.press("Control+x")
  const twice = await fireCuts(1)
  check(twice === "one\nthree\nfour", "two Ctrl-X presses cut two lines", JSON.stringify(twice))
  await linesToCut()
  await page.evaluate(() => window.dispatchEvent(new Event("touchstart")))
  const touched = await fireCuts(2)
  check(touched === "one\ntwo\nthree\nfour", "two cuts at once after a touch cut one line", JSON.stringify(touched))
  await page.waitForTimeout(PAST_THE_LIMIT)
  const later = await fireCuts(1)
  check(later === "one\nthree\nfour", "a cut half a second after the last one still cuts, with no press between", JSON.stringify(later))
  // Shift-Delete is a shortcut that cuts. Shift with another key only types.
  const cutsAfterShiftAnd = async (key: string) => {
    await linesToCut()
    await page.evaluate((key) => window.dispatchEvent(new KeyboardEvent("keydown", { key, shiftKey: true })), key)
    await fireCuts(1)
    await page.waitForTimeout(PAST_THE_LIMIT)
    return fireCuts(1)
  }
  const shiftDelete = await cutsAfterShiftAnd("Delete")
  check(shiftDelete === "one\ntwo\nthree\nfour", "a late second cut after Shift-Delete cuts nothing", JSON.stringify(shiftDelete))
  const capital = await cutsAfterShiftAnd("A")
  check(capital === "one\nthree\nfour", "a later cut after a typed capital still cuts", JSON.stringify(capital))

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
  await page.reload()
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
  await page.reload()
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
      { timeout: LIMIT },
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
        { timeout: LIMIT },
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
      .waitForResponse((r) => r.url().includes("/api/index"), { timeout: LIMIT })
      .then(() => {
        indexReread = true
      })
      .catch(() => {})
    await page.route("**/api/links", holdLinks)
    await page.keyboard.press("Enter")
    const expected = `see [[${FINAL}]] and [[${FINAL}|a label]]`
    await diskHolds(referrerFile, expected)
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
await page.goto(APP_URL)
await page.waitForSelector(".cm-content")
await settled()
check((await page.locator(".nib-tab").count()) === 0, "one note open shows no tab strip")

await openSwitcher()
await page.keyboard.type(TAB_A)
await page.keyboard.press("Enter")
await noteOpen(`${TAB_A}.md`)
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
  await indexed(`${EMPTY_PREVIEW}.md`)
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
  // The links are drawn again once the note is saved and the vault read with
  // it, and one drawn anew under a resting pointer is not hovered.
  await settled()
  const hashBefore = page.url()
  const hover = async (index: number) => {
    const box = (await page.locator(".cm-md-wikilink").nth(index).boundingBox())!
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
    await page.mouse.move(box.x + box.width / 2 + 1, box.y + box.height / 2)
  }
  const preview = page.locator(".nib-link-preview")
  // The page or this process can stand still for seconds while other programs
  // keep the disk busy, so the preview has as long to come and go as a save has.
  await hover(0)
  const shown = await preview.waitFor({ timeout: LIMIT }).then(() => true, () => false)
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
  await preview.waitFor({ state: "detached", timeout: LIMIT }).catch(() => {})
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
  await preview.waitFor({ state: "detached", timeout: LIMIT }).catch(() => {})

  await hover(0)
  const shownAgain = await preview.waitFor({ timeout: LIMIT }).then(() => true, () => false)
  await page.evaluate(() => {
    const view = (window as any).__view
    view.dispatch({ changes: { from: view.state.doc.length, insert: "!" }, userEvent: "input.type" })
  })
  await preview.waitFor({ state: "detached", timeout: LIMIT }).catch(() => {})
  check(shownAgain && (await preview.count()) === 0, "typing puts the preview away", shownAgain ? "" : "(none was shown)")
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
  // The second, since the first is the one showing, and a drag that opened
  // that would change nothing.
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2)
  await page.mouse.down()
  // Past the middle of the tab before it, which is what asks for the swap.
  await page.mouse.move(first.x + first.width * 0.25, first.y + first.height / 2, { steps: 12 })
  const marked = await page.locator(".nib-tab-drop").count()
  const lifted = await page.locator(".nib-tab.is-dragging").count()
  await page.mouse.up()
  // Then settled, so that a note the drop opened by mistake would show.
  await arrived(async () => (await names())[0] === order[1])

  check(marked === 1 && lifted === 1, "a held tab is lifted and shows where it would land")
  const dragged = await names()
  check(
    dragged[0] === order[1] && dragged[1] === order[0],
    "dropping it past the one before swaps them",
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
  check(
    active === showing && showing === order[0],
    "dragging a tab does not open it",
    `dragged ${order[1]}, ${showing} -> ${active}`,
  )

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
  await page.reload()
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

/** A phone's screen, touch and browser, as the phone checks' contexts have them. */
const PHONE_DEVICE = {
  viewport: { width: 390, height: 844 },
  hasTouch: true,
  isMobile: true,
  userAgent:
    "Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36",
}

/**
 * A click in a table's empty cell puts the cursor in that cell, not in the
 * text of the one beside it, which is the nearest the browser finds.
 */
const clickEmptyCells = async () => {
  const NAME = "browser-check-empty-cells"
  const file = `${VAULT}/${NAME}.md`
  const TABLE = "|  | two | three |\n|---|---|---|\n| one |  | three |\n| one || three |\n| one | two |  |\n|  |  |  |\n"
  writeFileSync(file, `${TABLE}\n`)
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  try {
    const p = await context.newPage()
    const { settled, until } = waitsOn(p)
    p.on("pageerror", (e) => pageErrors.push(`empty cells: ${e}`))
    await p.goto(`${APP_URL}#${encodeURIComponent(`${NAME}.md`)}`)
    await p.waitForSelector(".cm-content")
    await settled()
    // [row, column, the row once "x" is typed]
    const cases: [number, number, string][] = [
      [0, 0, "| x | two | three |"],
      [1, 1, "| one | x | three |"],
      [2, 1, "| one |x| three |"],
      [3, 2, "| one | two | x |"],
      [4, 1, "|  | x |  |"],
    ]
    for (const [row, column, want] of cases) {
      await p.evaluate((doc) => {
        const view = (window as any).__view
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: doc }, selection: { anchor: doc.length } })
      }, `${TABLE}\n`)
      await p.locator(".cm-md-table tr").nth(row).locator("td, th").nth(column).click({ timeout: 5000 })
      await until(async () => (await p.locator(".cm-md-table").count()) === 0)
      await p.keyboard.type("x")
      const line = () => p.evaluate(() => {
        const { state } = (window as any).__view
        return state.doc.lineAt(state.selection.main.head).text as string
      })
      await until(async () => (await line()) === want)
      const typed = await line()
      check(typed === want, `a click in an empty table cell goes there (row ${row + 1}, column ${column + 1})`, JSON.stringify(typed))
    }
  } finally {
    await context.close()
    rmSync(file, { force: true })
  }
}
await clickEmptyCells()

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
    const { settled, until, frames } = waitsOn(p)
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
      await until(() => p.evaluate(() => (window as any).__view.hasFocus))
      await frames(2)
      // A word left composing, as " two" leaves "two", is committed as
      // leaving the note does.
      await composeText(p, text)
      await frames(2)
      await p.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      // A commit doubled by the blur would land in the frames after it. The
      // wait below ends as soon as the text is right, so allow 200 ms of them.
      await frames(12)
      const want = doc.slice(0, at) + text + doc.slice(at)
      const reads = () => p.evaluate(() => {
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
      await until(async () => {
        const { doc, head, shown: line } = await reads()
        return doc === want && head === at + text.length && line === shown
      })
      const typed = await reads()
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
      await until(async () => (await p.locator(`.cm-content ${drawn}`).count()) === 1)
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

/**
 * A note opened halfway through a composed word takes the next Enter as any
 * other. The browser drops the word being composed as the note's text is
 * replaced, and does not say that composing has ended.
 */
const enterAfterDroppedWord = async (device: Parameters<typeof browser.newContext>[0], where: string) => {
  const [FROM, TO] = ["browser-check-halfway", "browser-check-halfway-list"]
  const files = [FROM, TO].map((name) => `${VAULT}/${name}.md`)
  writeFileSync(files[0]!, "\n")
  writeFileSync(files[1]!, "- one")
  const context = await browser.newContext(device)
  try {
    const p = await context.newPage()
    const { settled, until } = waitsOn(p)
    p.on("pageerror", (e) => pageErrors.push(`${where}: ${e}`))
    await p.goto(`${APP_URL}#${encodeURIComponent(`${FROM}.md`)}`)
    await p.waitForSelector(".cm-content")
    await settled()
    const text = () => p.evaluate(() => (window as any).__view.state.doc.toString() as string)
    const toEnd = () => p.evaluate(() => {
      const view = (window as any).__view
      view.focus()
      view.dispatch({ selection: { anchor: view.state.doc.length } })
    })
    await toEnd()
    await composeText(p, "half")
    const composing = await until(() => p.evaluate(() => (window as any).__view.composing))
    await p.evaluate((path) => void (location.hash = encodeURIComponent(path)), `${TO}.md`)
    await until(async () => (await text()) === "- one")
    await toEnd()
    await p.keyboard.press("Enter")
    await until(async () => (await text()) !== "- one")
    check(
      composing && (await text()) === "- one\n- ",
      `${where}, Enter continues the list in a note opened halfway through a composed word`,
      JSON.stringify({ composing, text: await text() }),
    )
    await settled()
  } finally {
    await context.close()
    for (const file of files) rmSync(file, { force: true })
  }
}
await enterAfterDroppedWord({ viewport: { width: 900, height: 1000 } }, "on a desktop")
await enterAfterDroppedWord(PHONE_DEVICE, "on a phone")

// Zooming. A browser zooms on these keys itself, so the page leaves them
// alone there; the desktop app's webview does not, and there `zoomOnKeys`
// takes them. That is driven here with what it zooms swapped for a record of
// the levels asked for, in a context of its own so the stored level starts
// empty and goes away after.
{
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  const zoom = await context.newPage()
  const { settled } = waitsOn(zoom)
  zoom.on("pageerror", (e) => pageErrors.push(String(e)))
  await zoom.goto(`${APP_URL}#TODO.md`)
  await zoom.waitForSelector(".cm-content")
  await settled()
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

  await zoom.reload()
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
  await mac.goto(`${APP_URL}#todo2.md`)
  await mac.waitForSelector(".cm-content")
  await mac.goto(`${APP_URL}#TODO.md`)
  const roadmap = readFileSync(`${VAULT}/TODO.md`, "utf8")
  await arrived(() => mac.evaluate((text) => (window as any).__view.state.doc.toString() === text, roadmap))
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

// And there Ctrl with a letter is the system's own editing key, which
// CodeMirror's keymap binds: nib's shortcuts are on Cmd alone, or one press
// would do both, such as delete a character and open today's note.
{
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  await context.addInitScript(() => {
    Object.defineProperty(Navigator.prototype, "platform", { get: () => "MacIntel" })
  })
  const file = `${VAULT}/mac-keys.md`
  const text = "one two\nthree four\n"
  writeFileSync(file, text)
  const mac = await context.newPage()
  const { settled, arrived, noteOpen } = waitsOn(mac)
  mac.on("pageerror", (e) => pageErrors.push(String(e)))
  await mac.goto(`${APP_URL}#mac-keys.md`)
  await mac.waitForSelector(".cm-content")
  const macHash = () => decodeURIComponent(mac.url().split("#")[1] ?? "")
  const doc = () => mac.evaluate(() => (window as any).__view.state.doc.toString())
  await arrived(async () => (await doc()) === text)
  const start = text.indexOf("wo\n")
  const keysTried: [key: string, does: string, after: string, line: number][] = [
    ["b", "moves left", text, 1],
    ["f", "moves right", text, 1],
    ["n", "moves down", text, 2],
    ["d", "deletes forward", "one to\nthree four\n", 1],
    ["h", "deletes back", "one wo\nthree four\n", 1],
    ["o", "splits the line", "one t\nwo\nthree four\n", 1],
  ]
  for (const [key, does, after, line] of keysTried) {
    await mac.evaluate(
      ([insert, anchor]) => {
        const view = (window as any).__view
        view.focus()
        view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert }, selection: { anchor } })
      },
      [text, start] as const,
    )
    await mac.keyboard.press(`Control+${key}`)
    // A moment for what it must not do: open a note, a question or find.
    await settled()
    const now = await mac.evaluate(() => {
      const { state } = (window as any).__view
      const head = state.selection.main.head
      return {
        doc: state.doc.toString(),
        head,
        line: state.doc.lineAt(head).number,
        opened: document.querySelectorAll(".nib-switcher-backdrop, .nib-find").length,
      }
    })
    const moved = key === "b" ? now.head === start - 1 : key === "f" ? now.head === start + 1 : true
    check(
      now.doc === after && now.line === line && moved && now.opened === 0 && macHash() === "mac-keys.md",
      `on macOS, ctrl-${key} ${does} and does nothing else`,
      `${JSON.stringify(now)} in ${macHash()}`,
    )
    // So that one key that opens something does not fail the rest.
    if (now.opened) await mac.keyboard.press("Escape")
    if (macHash() !== "mac-keys.md") {
      await mac.goto(`${APP_URL}#mac-keys.md`)
      await noteOpen("mac-keys.md")
    }
  }
  // Cmd is still nib's, and the tabs are on Ctrl there too.
  await mac.keyboard.press("Meta+o")
  await mac.waitForSelector(".nib-switcher-backdrop")
  await mac.keyboard.type("todo2")
  await mac.keyboard.press("Meta+Enter")
  await noteOpen("todo2.md")
  check(macHash() === "todo2.md", "and cmd-o still opens a note", macHash())
  await mac.keyboard.press("Control+Tab")
  await noteOpen("mac-keys.md")
  check(macHash() === "mac-keys.md", "and ctrl-tab still goes to the next tab", macHash())
  // What the system gives no meaning in a note does nothing, and neither do
  // Ctrl and Cmd together, such as the system's full screen on F.
  for (const press of ["Control+w", "Control+i", "Control+[", "Control+Meta+f", "Control+Meta+d"]) {
    await mac.evaluate(([insert, anchor]) => {
      const view = (window as any).__view
      view.focus()
      view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert }, selection: { anchor } })
    }, [text, start] as const)
    await mac.keyboard.press(press)
    await settled()
    const opened = await mac.locator(".nib-switcher-backdrop, .nib-find").count()
    const now = await doc()
    check(
      now === text && opened === 0 && macHash() === "mac-keys.md",
      `on macOS, ${press.toLowerCase().replace("control", "ctrl").replace("meta", "cmd").replaceAll("+", "-")} does nothing of nib's`,
      `${JSON.stringify(now)}, ${opened} opened, in ${macHash()}`,
    )
    if (opened) await mac.keyboard.press("Escape")
    if (macHash() !== "mac-keys.md") {
      await mac.goto(`${APP_URL}#mac-keys.md`)
      await noteOpen("mac-keys.md")
    }
  }
  await context.close()
  rmSync(file, { force: true })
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
    cacheDir: VITE_CACHE,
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
    await first.goto(`http://127.0.0.1:${PORT + 1}/`)
    await first.waitForSelector(".cm-content")
    // Its vault calls go to the other server, which `settled()` does not
    // watch: wait for the welcome note itself.
    await waitsOn(first).until(() =>
      first.evaluate((text) => (window as any).__view.state.doc.toString() === text, demo),
    )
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

// Back and forward stay in the vault that is open. Only the app can switch
// vaults, so this page has a stand-in for its shell: vaults held in memory,
// and a folder picker that answers with `pick`.
{
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  try {
    const app = await context.newPage()
    app.on("pageerror", (e) => pageErrors.push(`vaults: ${e}`))
    await app.addInitScript(() => {
      const vaults: Record<string, Record<string, string>> = {
        "/one": { "a.md": "one a", "b.md": "one b", "c.md": "one c" },
        "/two": { "x.md": "two x", "y.md": "two y" },
      }
      // The shell remembers the vault, so it outlives a reload.
      const shell = { pick: "/two", root: sessionStorage.getItem("root") ?? "/one" }
      const answers: Record<string, (args: any) => unknown> = {
        current_vault: () => shell.root,
        list_index: () => ({ notes: Object.keys(vaults[shell.root]), folders: [] }),
        note_links: () => ({ links: {}, tags: {} }),
        read_note: ({ path }) => {
          const text = vaults[shell.root][path] ?? null
          return { text, stamp: text === null ? null : "1-1" }
        },
        write_note: () => "1-1",
        "plugin:dialog|open": () => shell.pick,
        set_vault: ({ path }) => {
          sessionStorage.setItem("root", path)
          return (shell.root = path)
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
    const { until } = waitsOn(app)
    const text = () => app.evaluate(() => (window as any).__view.state.doc.toString() as string)
    const shows = (want: string) => until(async () => (await text()) === want)
    const open = async (name: string, want: string) => {
      await app.locator(".nib-tree-file", { hasText: name }).first().click()
      await shows(want)
    }
    const switchTo = async (root: string, want: string) => {
      await app.evaluate((to) => void ((window as any).__shell.pick = to), root)
      await app.getByTitle("Open another vault…").click()
      await shows(want)
    }
    /** Press a history key that should go nowhere, and give it time to. */
    const staysOn = async (key: string, want: string) => {
      await app.keyboard.press(key)
      await app.waitForTimeout(500)
      const now = {
        text: await text(),
        hash: decodeURIComponent(new URL(app.url()).hash.slice(1)),
        title: await app.inputValue("#note-title"),
      }
      const name = want.split(" ")[1]
      return { ok: now.text === want && now.hash === `${name}.md` && now.title === name, now: JSON.stringify(now) }
    }
    const session = await context.newCDPSession(app)
    const entry = async () => (await session.send("Page.getNavigationHistory")).currentIndex

    await app.goto(`${APP_URL}#a.md`)
    await shows("one a")
    // The app's window starts at nib, with no empty page before it.
    await session.send("Page.resetNavigationHistory")
    const first = await entry()
    await open("b", "one b")
    await open("c", "one c")
    await app.keyboard.press("Alt+ArrowLeft")
    check(await shows("one b"), "in the app, alt-left goes back a note", await text())
    await app.keyboard.press("Alt+ArrowRight")
    await shows("one c")

    await switchTo("/two", "two x")
    check((await entry()) === first, "a vault just opened has nothing to go back to", `${first} -> ${await entry()}`)
    const back = await staysOn("Alt+ArrowLeft", "two x")
    check(back.ok, "going back does not reach notes of the vault open before", back.now)
    const forward = await staysOn("Alt+ArrowRight", "two x")
    check(forward.ok, "nor does going forward", forward.now)

    await open("y", "two y")
    await app.keyboard.press("Alt+ArrowLeft")
    check(await shows("two x"), "back goes through the new vault's own notes", await text())
    await app.keyboard.press("Alt+ArrowRight")
    check(await shows("two y"), "and forward too", await text())

    // A reload keeps the history, and a switch after one still starts it again.
    await app.reload()
    await shows("two y")
    await app.keyboard.press("Alt+ArrowLeft")
    check(await shows("two x"), "back still goes a note back after a reload", await text())
    await app.keyboard.press("Alt+ArrowRight")
    await shows("two y")
    await switchTo("/one", "one c")
    const again = await staysOn("Alt+ArrowLeft", "one c")
    check(again.ok && (await entry()) === first, "and switching back starts the history again", again.now)

    // The browser keeps fifty entries. With the first one gone there is no
    // going back to it, and the old vault's notes are still behind.
    await app.evaluate(() => {
      for (let i = 0; i < 60; i++) location.hash = i % 2 ? "a.md" : "b.md"
    })
    await shows("one a")
    await switchTo("/two", "two y")
    const far = await staysOn("Alt+ArrowLeft", "two y")
    check(far.ok && (await entry()) > first, "nor are they reached when the history was too long to start again", far.now)
    await open("x", "two x")
    await app.keyboard.press("Alt+ArrowLeft")
    check(await shows("two y"), "and back still goes through the new vault's own", await text())
  } finally {
    await context.close()
  }
}

/** Select the notes `a` and `b` in the tree, and delete both. */
async function deleteBoth(app: Page) {
  const row = (name: string) => app.locator(".nib-tree-file", { hasText: name }).first()
  // Alt-click takes the note showing along, as the one last selected.
  await row("a").click()
  await row("b").click({ modifiers: ["Alt"] })
  await row("b").click({ button: "right" })
  await app.locator(".nib-menu-item", { hasText: "Delete 2 notes" }).click()
  await app.getByRole("button", { name: "Delete" }).click()
}

/** Select the notes `a` and `b` in the tree, and move both into the folder `f`. */
async function moveBoth(app: Page) {
  const row = (name: string) => app.locator(".nib-tree-file", { hasText: name }).first()
  await row("a").click()
  await row("b").click({ modifiers: ["Alt"] })
  await row("b").click({ button: "right" })
  await app.locator(".nib-menu-item", { hasText: "Move 2 notes to…" }).click()
  await app.waitForSelector(".nib-switcher-input:focus")
  await app.keyboard.type("f")
  await app.keyboard.press("Enter")
}

// The app's window closes once what was typed is written. The page has a
// stand-in for the shell again: it asks the page to close, and each write
// waits until the check answers it.
{
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  try {
    const app = await context.newPage()
    app.on("pageerror", (e) => pageErrors.push(`closing: ${e}`))
    await app.addInitScript(() => {
      const callbacks: ((event: unknown) => void)[] = []
      const shell = {
        closed: false,
        disk: { "a.md": "start", "b.md": "other" } as Record<string, string>,
        writes: [] as { text: string; answer: (error?: string) => void }[],
        askToClose: () => {},
        // Every delete waits for this.
        deleting: Promise.resolve(),
        deleted: [] as string[],
        // Every rename waits for this.
        renaming: Promise.resolve(),
        renamed: [] as string[],
        // What the shell refuses to delete or rename.
        refuse: "",
      }
      const answers: Record<string, (args: any) => unknown> = {
        current_vault: () => "/one",
        list_index: () => ({ notes: ["a.md", "b.md"], folders: [] }),
        note_links: () => ({ links: {}, tags: {} }),
        read_note: ({ path }) => ({ text: shell.disk[path], stamp: "1-1" }),
        write_note: ({ path, text }) =>
          new Promise((resolve, reject) => {
            const answer = (error?: string) => {
              if (error) return reject(error)
              // The real shell is gone with its window, and the write with it.
              if (!shell.closed) shell.disk[path] = text
              resolve("1-1")
            }
            shell.writes.push({ text, answer })
          }),
        delete_note: async ({ path }) => {
          await shell.deleting
          if (path === shell.refuse) throw "permission denied"
          if (!shell.closed) shell.deleted.push(path)
        },
        list_folders: () => ["f"],
        rename_note: async ({ from }) => {
          await shell.renaming
          if (from === shell.refuse) throw "permission denied"
          if (!shell.closed) shell.renamed.push(from)
        },
        "plugin:event|listen": ({ event, handler }) => {
          if (event === "tauri://close-requested") {
            shell.askToClose = () => callbacks[handler]({ event, id: handler, payload: null })
          }
          return handler
        },
        "plugin:window|destroy": () => void (shell.closed = true),
      }
      Object.assign(window, {
        __shell: shell,
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
          transformCallback: (callback: (event: unknown) => void) => callbacks.push(callback) - 1,
          convertFileSrc: (path: string) => path,
          invoke: async (command: string, args: unknown) => answers[command]?.(args) ?? null,
        },
      })
    })
    const { until } = waitsOn(app)
    const shell = () =>
      app.evaluate(() => {
        const { closed, disk, writes } = (window as any).__shell
        return { closed, disk: disk["a.md"], other: disk["b.md"], waiting: writes.length } as {
          closed: boolean
          disk: string
          other: string
          waiting: number
        }
      })
    const askToClose = () => app.evaluate(() => void (window as any).__shell.askToClose())
    /** Answer the write that has waited longest, once there is one. */
    const answer = async (error?: string) => {
      await until(async () => (await shell()).waiting > 0)
      await app.evaluate((error) => (window as any).__shell.writes.shift()?.answer(error), error)
    }
    const said = () => app.locator("#status").innerText()
    const opened = async () => {
      await app.goto("about:blank")
      await app.goto(`${APP_URL}#a.md`)
      await until(async () => (await app.locator(".cm-content").innerText()).includes("start"))
      await app.evaluate(() => {
        const view = (window as any).__view
        view.focus()
        view.dispatch({ selection: { anchor: view.state.doc.length } })
      })
    }

    await opened()
    await app.keyboard.type(" one")
    await askToClose()
    await until(async () => (await shell()).waiting > 0)
    check(!(await shell()).closed, "closing the app's window right after typing waits for the save")
    await app.keyboard.type(" two")
    await answer()
    await answer()
    check(await until(async () => (await shell()).closed), "and closes it once that is written")
    check((await shell()).disk === "start one two", "with what was typed meanwhile", (await shell()).disk)

    await opened()
    await askToClose()
    check(await until(async () => (await shell()).closed), "with nothing typed the window closes at once")

    await opened()
    await app.keyboard.type(" one")
    await askToClose()
    await answer("disk full")
    check(
      await until(async () => (await said()).startsWith("not closed")),
      "a save that fails keeps the window open, and the status line says so",
      await said(),
    )
    check(!(await shell()).closed, "so the text is not lost with it")
    await app.keyboard.type(" two")
    await askToClose()
    await answer()
    check(
      (await until(async () => (await shell()).closed)) && (await shell()).disk === "start one two",
      "and it closes after a later save that works",
      JSON.stringify(await shell()),
    )

    await opened()
    await app.keyboard.type(" one")
    await answer("disk full")
    await until(async () => (await said()).includes("disk full"))
    await askToClose()
    await answer("still full")
    check(
      await until(async () => (await said()).includes("still full")),
      "closing tries a save that failed once more, and stays if it fails again",
      await said(),
    )
    await app.evaluate(() => void (location.hash = "b.md"))
    await until(async () => (await app.locator(".cm-content").innerText()).includes("other"))
    await app.evaluate(() => {
      const view = (window as any).__view
      view.focus()
      view.dispatch({ selection: { anchor: view.state.doc.length } })
    })
    await app.keyboard.type(" two")
    await answer()
    await until(async () => (await shell()).other === "other two")
    await askToClose()
    await answer()
    const left = (await until(async () => (await shell()).closed)) && (await shell())
    check(
      left && left.disk === "start one" && left.other === "other two",
      "a save that failed in another note is not forgotten for one that worked since",
      JSON.stringify(await shell()),
    )

    await opened()
    await app.evaluate(() => {
      const shell = (window as any).__shell
      shell.deleting = new Promise<void>((resolve) => (shell.letDelete = resolve))
    })
    await deleteBoth(app)
    await until(async () => (await app.locator(".nib-confirm-text").count()) === 0)
    await askToClose()
    // Long enough for a window that does not wait to have closed.
    await app.waitForTimeout(200)
    const early = (await shell()).closed
    await app.evaluate(() => (window as any).__shell.letDelete())
    const closed = await until(async () => (await shell()).closed)
    const deleted = await app.evaluate(() => (window as any).__shell.deleted.join() as string)
    check(
      !early && closed && deleted === "a.md,b.md",
      "closing the window while notes are being deleted waits for the last of them",
      `${early}, ${closed}, ${deleted}`,
    )

    // A change that fails while the window waits keeps it open, so that what
    // it left half done is seen: here the second of two notes.
    const failsAsItCloses = async (change: () => Promise<void>, held: "deleting" | "renaming", what: string) => {
      await opened()
      await app.evaluate((held) => {
        const shell = (window as any).__shell
        shell.refuse = "b.md"
        shell[held] = new Promise<void>((resolve) => (shell.release = resolve))
      }, held)
      await change()
      await askToClose()
      await app.waitForTimeout(200)
      await app.evaluate(() => (window as any).__shell.release())
      // Either the window's "not closed, as ..." or the change's own error,
      // which can come after it.
      const told = await until(async () => (await said()).includes("permission denied"))
      // Long enough for a window that does not wait to have closed.
      await app.waitForTimeout(300)
      check(
        told && !(await shell()).closed,
        `${what} that fails while the window waits to close keeps it open, and the status line says why`,
        `${await said()}, ${JSON.stringify(await shell())}`,
      )
      await askToClose()
      check(await until(async () => (await shell()).closed), `and asked again after ${what} failed, it closes`)
    }
    await failsAsItCloses(() => deleteBoth(app), "deleting", "a delete")
    await failsAsItCloses(
      async () => {
        await moveBoth(app)
        await until(async () => (await app.locator(".nib-switcher").count()) === 0)
      },
      "renaming",
      "a move",
    )
    const renamed = await app.evaluate(() => (window as any).__shell.renamed.join() as string)
    check(renamed === "a.md", "where the first note moved and the second did not", renamed)
  } finally {
    await context.close()
  }
}

// Another vault opens once what was typed is written to the one it was typed
// in. The stand-in for the shell has a write go to the vault that is open when
// it is asked for, as the real one does, and fails it while `error` is set.
{
  const context = await browser.newContext({ viewport: { width: 900, height: 1000 } })
  try {
    const app = await context.newPage()
    app.on("pageerror", (e) => pageErrors.push(`leaving a vault: ${e}`))
    await app.addInitScript(() => {
      let picked = () => {}
      const folderPicked = new Promise<void>((resolve) => (picked = resolve))
      // Which vault nib starts in, and what of the second cannot be read then.
      const start = new URLSearchParams(location.search)
      const shell = {
        root: start.get("root") ?? "/one",
        error: "",
        clash: false,
        pick: "/two",
        typing: false,
        // What the shell is asked for is answered once this settles.
        held: {} as Record<string, Promise<void> | undefined>,
        // How many times the vault has been listed.
        listed: 0,
        // What the shell refuses in the second vault: a command, or a note.
        unreadable: start.get("unreadable") ?? "",
        vaults: {
          "/one": { "a.md": "one a", "b.md": "one b", ...(start.has("folder") && { "f/c.md": "one c" }) },
          "/two": { "a.md": "two a", ...(start.has("both") && { "b.md": "two b" }), ...(start.has("folder") && { "f/c.md": "two c" }) },
        } as Record<string, Record<string, string>>,
      }
      const answers: Record<string, (args: any) => unknown> = {
        current_vault: () => shell.root,
        list_index: () => {
          shell.listed++
          if (shell.root === "/two" && shell.unreadable === "list_index") throw "permission denied"
          const notes = Object.keys(shell.vaults[shell.root])
          return { notes, folders: notes.includes("f/c.md") ? ["f"] : [] }
        },
        note_links: ({ paths }) => {
          const links: Record<string, string[]> = {}
          for (const path of paths ?? Object.keys(shell.vaults[shell.root])) {
            const named = [...(shell.vaults[shell.root][path] ?? "").matchAll(/\[\[(.*?)\]\]/g)]
            if (named.length) links[path] = named.map((link) => link[1])
          }
          return { links, tags: {} }
        },
        rename_note: ({ from, to }) => {
          const vault = shell.vaults[shell.root]
          vault[to] = vault[from]
          delete vault[from]
        },
        list_folders: () => ("f/c.md" in shell.vaults[shell.root] ? ["f"] : []),
        rename_folder: ({ from, to }) => {
          const vault = shell.vaults[shell.root]
          vault[`${to}/c.md`] = vault[`${from}/c.md`]
          delete vault[`${from}/c.md`]
        },
        read_note: ({ path }) => {
          if (shell.root === "/two" && shell.unreadable === path) throw "permission denied"
          return { text: shell.vaults[shell.root][path] ?? null, stamp: "1-1" }
        },
        write_note: async ({ path, text }) => {
          if (shell.error) throw shell.error
          if (shell.clash) {
            shell.clash = false
            // The note saves itself half a second after the typing, which on a
            // slow machine is before the click on the button. The question
            // about the clash would then cover the button.
            await folderPicked
            throw "changed on disk"
          }
          shell.vaults[shell.root][path] = text
          return "1-1"
        },
        delete_note: ({ path }) => void delete shell.vaults[shell.root][path],
        delete_folder: ({ path }) => void delete shell.vaults[shell.root][`${path}/c.md`],
        "plugin:dialog|open": () => {
          picked()
          return shell.pick
        },
        set_vault: ({ path }) => {
          shell.typing = !!document.activeElement?.closest(".cm-editor")
          if (!shell.vaults[path]) throw `not a directory: ${path}`
          return (shell.root = path)
        },
      }
      // A command held from the start, before `hold` can be asked to.
      const slow = start.get("slow")
      if (slow)
        shell.held[slow] = new Promise<void>((resolve) => void ((window as any).__release = { [slow]: resolve }))
      Object.assign(window, {
        __shell: shell,
        __TAURI_INTERNALS__: {
          metadata: { currentWindow: { label: "main" }, currentWebview: { label: "main", windowLabel: "main" } },
          transformCallback: () => 0,
          convertFileSrc: (path: string) => path,
          invoke: async (command: string, args: unknown) => {
            const answer = await answers[command]?.(args)
            await shell.held[command]
            return answer ?? null
          },
        },
      })
    })
    const { until } = waitsOn(app)
    const shell = () =>
      app.evaluate(() => {
        const { root, vaults } = (window as any).__shell
        return { root, one: vaults["/one"]["a.md"], two: vaults["/two"]["a.md"] } as Record<string, string>
      })
    const fail = (error: string) => app.evaluate((error) => void ((window as any).__shell.error = error), error)
    const text = () => app.evaluate(() => (window as any).__view.state.doc.toString() as string)
    const said = () => app.locator("#status").innerText()
    const typed = async (words: string) => {
      await app.evaluate(() => {
        const view = (window as any).__view
        view.focus()
        view.dispatch({ selection: { anchor: view.state.doc.length } })
      })
      await app.keyboard.type(words)
    }
    const opened = async () => {
      await app.goto("about:blank")
      await app.goto(`${APP_URL}#a.md`)
      await until(async () => (await text()) === "one a")
    }
    const openOther = () => app.getByTitle("Open another vault…").click()
    const inOther = () => until(async () => (await text()) === "two a")
    const question = app.locator(".nib-confirm-text")
    const asked = () => until(async () => (await question.count()) > 0)

    await opened()
    await typed(" typed")
    await openOther()
    await inOther()
    const switched = await shell()
    check(switched.one === "one a typed", "opening another vault right after typing saves it first", JSON.stringify(switched))
    check(
      switched.two === "two a" && (await question.count()) === 0,
      "and leaves the new vault's note of the same name alone",
      JSON.stringify(switched),
    )
    check(
      await until(async () => (await said()) === "vault is now /two"),
      "the status line names the new vault, with its note shown",
      await said(),
    )

    // With a note of the old vault to go back to, the new vault's history
    // starts by going back through it, which changes the address.
    await opened()
    await app.locator(".nib-tree-file", { hasText: "b" }).first().click()
    await until(async () => (await text()) === "one b")
    await openOther()
    await inOther()
    await until(async () => (await said()) === "vault is now /two")
    await app.waitForTimeout(300)
    check(
      (await said()) === "vault is now /two",
      "after going through notes of the old vault, the status line still names the new one once its note is shown",
      await said(),
    )

    await opened()
    await app.evaluate(() => void ((window as any).__shell.clash = true))
    await typed(" typed")
    await openOther()
    await app.getByRole("button", { name: "Keep mine" }).click()
    await inOther()
    const kept = await shell()
    check(
      kept.one === "one a typed" && !(await app.evaluate(() => (window as any).__shell.typing)),
      "a clash answered on the way out is saved in the old vault, and the note is not typed in while vaults change",
      JSON.stringify(kept),
    )

    await opened()
    await fail("disk full")
    await typed(" typed")
    await until(async () => (await said()).includes("disk full"))
    await app.locator(".nib-tree-file", { hasText: "b" }).first().click()
    await until(async () => (await text()) === "one b")
    await fail("")
    await openOther()
    await inOther()
    const retried = await shell()
    check(
      retried.root === "/two" && retried.one === "one a typed",
      "a save that failed, in a note left since, is tried again before another vault opens",
      JSON.stringify(retried),
    )

    await opened()
    await fail("disk full")
    await typed(" typed")
    await openOther()
    check(
      (await asked()) && /"a\.md".*disk full/.test(await question.innerText()),
      "if it fails again nib asks before it goes",
    )
    check((await shell()).root === "/one", "with the old vault still open meanwhile")
    await app.keyboard.press("Escape")
    await until(async () => (await question.count()) === 0)
    await app.keyboard.type(" on")
    check(
      (await shell()).root === "/one" && (await text()) === "one a typed on",
      "Escape stays in the old vault, with the text and the cursor where they were",
      await text(),
    )
    await openOther()
    await asked()
    await app.keyboard.press("Enter")
    await until(async () => (await question.count()) === 0)
    await app.waitForTimeout(300)
    check(
      (await shell()).root === "/one" && (await text()) === "one a typed on",
      "and so does Enter, with the focus on Cancel",
      await text(),
    )
    await openOther()
    await asked()
    await app.getByRole("button", { name: "Open anyway" }).click()
    check((await inOther()) && (await shell()).root === "/two", "and the other vault can be opened anyway")
    await fail("")
    await app.waitForTimeout(800)
    const left = await shell()
    check(left.two === "two a", "with nothing of the old note written to it", JSON.stringify(left))

    // Typed at while the vault changes, as by someone who clicks back into the
    // note: once the shell has changed it, and once its notes are being read.
    const hold = (command: string) =>
      app.evaluate((command) => {
        const { held } = (window as any).__shell
        let release = () => {}
        let refuse = (_error: string) => {}
        held[command] = new Promise<void>((resolve, reject) => ([release, refuse] = [resolve, reject]))
        ;((window as any).__release ??= {})[command] = release
        ;((window as any).__refuse ??= {})[command] = refuse
      }, command)
    /** Later calls are answered at once from here on; those waiting, on `release`. */
    const holdNoMore = (command: string) =>
      app.evaluate((command) => void delete (window as any).__shell.held[command], command)
    const release = async (command: string) => {
      await holdNoMore(command)
      await app.evaluate((command) => (window as any).__release[command](), command)
    }
    const inNote = () => app.evaluate(() => (window as any).__view.hasFocus as boolean)
    const typeAnyway = async () => {
      const box = (await app.locator(".cm-line").first().boundingBox())!
      await app.mouse.click(box.x + 20, box.y + box.height / 2)
      await app.keyboard.type("lost")
    }
    for (const [command, when] of [
      ["set_vault", "while the shell changes vaults"],
      ["list_index", "while the new vault is read"],
      ["read_note", "while the new vault's note is read"],
    ]) {
      await opened()
      await hold(command)
      await openOther()
      await until(async () => (await shell()).root === "/two")
      // Past the steps before the one held, which answer at once.
      await app.waitForTimeout(200)
      await typeAnyway()
      const during = await text()
      // Longer than a note waits before it saves itself.
      await app.waitForTimeout(700)
      const written = await shell()
      await release(command)
      await inOther()
      check(
        during === "one a" && written.one === "one a" && written.two === "two a" && (await text()) === "two a",
        `the note takes no typing ${when}`,
        `${during}, ${JSON.stringify(written)}`,
      )
      await until(inNote)
      await app.keyboard.type("x")
      check(
        await until(async () => (await shell()).two.length === "two a".length + 1),
        "and the new vault's note has the cursor and takes it after",
        JSON.stringify(await shell()),
      )
    }

    await opened()
    await hold("set_vault")
    await openOther()
    await until(async () => (await shell()).root === "/two")
    await app.keyboard.press("Control+n")
    await app.waitForTimeout(200)
    check((await app.locator(".nib-switcher-backdrop").count()) === 0, "nor does a shortcut open anything meanwhile")
    await release("set_vault")
    await inOther()

    await opened()
    await hold("read_note")
    await hold("list_index")
    await app.locator(".nib-tree-file", { hasText: "b" }).first().click()
    await openOther()
    await until(async () => (await shell()).root === "/two")
    await release("read_note")
    await app.waitForTimeout(200)
    const late = await text()
    await release("list_index")
    await inOther()
    check(late === "one a", "a note of the old vault that arrives late is not shown in the new one", late)

    // A vault too big to wait for: back to the first before it has been read.
    await opened()
    await hold("list_index")
    await openOther()
    await until(async () => (await shell()).root === "/two")
    await holdNoMore("list_index")
    await app.evaluate(() => void ((window as any).__shell.pick = "/one"))
    await openOther()
    const back = await until(async () => (await said()) === "vault is now /one")
    await release("list_index")
    await app.waitForTimeout(200)
    const rows = await app.locator(".nib-tree-file").allInnerTexts()
    check(
      back && (await text()) === "one a" && rows.length === 2 && (await said()) === "vault is now /one",
      "a vault still being read can be left for another, and changes nothing when it has been",
      `${await text()}, ${rows.join(" ")}, ${await said()}`,
    )
    await until(inNote)
    await app.keyboard.type("x")
    check(
      await until(async () => (await shell()).one.length === "one a".length + 1),
      "which can be typed in",
      JSON.stringify(await shell()),
    )

    // The same, with the vault that was left refused in the end.
    await opened()
    await hold("list_index")
    await openOther()
    await until(async () => (await shell()).root === "/two")
    await holdNoMore("list_index")
    await app.evaluate(() => void ((window as any).__shell.pick = "/one"))
    await openOther()
    const returned = await until(async () => (await said()) === "vault is now /one")
    await app.evaluate(() => (window as any).__refuse["list_index"]("permission denied"))
    await app.waitForTimeout(200)
    check(
      returned && (await said()) === "vault is now /one",
      "nor is an error from reading it shown over the vault it was left for",
      await said(),
    )

    // Refused a third vault while the second is being read: the note showing is
    // still the first's, so it is not to be let go of yet.
    await opened()
    await hold("list_index")
    await openOther()
    await until(async () => (await shell()).root === "/two")
    await app.evaluate(() => void ((window as any).__shell.pick = "/gone"))
    await openOther()
    const refused = await until(async () => (await said()).includes("not a directory"))
    await typeAnyway()
    const meanwhile = await text()
    await release("list_index")
    await inOther()
    check(
      refused && meanwhile === "one a" && (await text()) === "two a",
      "a folder refused while a vault is read does not let the old note be typed in",
      `${meanwhile}, ${await text()}`,
    )
    await until(inNote)
    await app.keyboard.type("x")
    check(
      await until(async () => (await shell()).two.length === "two a".length + 1),
      "and the note of the vault that was read can be",
      JSON.stringify(await shell()),
    )

    await opened()
    await app.evaluate(() => void ((window as any).__shell.pick = "/gone"))
    await openOther()
    await until(async () => (await said()).includes("not a directory"))
    await until(inNote)
    await app.keyboard.type("x")
    check(
      await until(async () => (await shell()).one.length === "one a".length + 1),
      "a vault that cannot be opened leaves the old one to be typed in",
      JSON.stringify(await shell()),
    )

    // The shell has changed vaults, but the new one, or its first note, cannot
    // be read: the text showing is still the old vault's, with nowhere to go.
    const unreadable = (what: string) =>
      app.evaluate((what) => void ((window as any).__shell.unreadable = what), what)
    await opened()
    await unreadable("list_index")
    await openOther()
    const explained = await until(async () => (await said()) === "could not read /two: permission denied")
    await typeAnyway()
    check(
      explained && (await text()) === "one a" && !(await inNote()),
      "a vault whose notes cannot be listed says so, and the old note takes no typing",
      `${await said()}, ${await text()}`,
    )
    await unreadable("")
    await openOther()
    await inOther()
    await until(inNote)
    await app.keyboard.type("x")
    check(
      await until(async () => (await shell()).two.length === "two a".length + 1),
      "and it can be opened again once they can",
      JSON.stringify(await shell()),
    )

    await opened()
    await app.evaluate(() => void ((window as any).__shell.vaults["/two"]["b.md"] = "two b"))
    await unreadable("a.md")
    await openOther()
    const noted = await until(async () => (await said()) === "could not read /two/a.md: permission denied")
    await typeAnyway()
    check(
      noted && (await text()) === "one a" && !(await inNote()),
      "nor does it when the new vault's first note cannot be read, which is named",
      `${await said()}, ${await text()}`,
    )
    await app.locator(".nib-tree-file", { hasText: "b" }).first().click()
    await until(async () => (await text()) === "two b")
    await until(inNote)
    await app.keyboard.type("x")
    check(
      await until(() => app.evaluate(() => (window as any).__shell.vaults["/two"]["b.md"].length === "two b".length + 1)),
      "and another one opened from the tree can be typed in",
      await text(),
    )

    // The same as nib starts, with no note shown before: the editor is empty,
    // and nothing typed in it would be saved.
    const started = async (how: string) => {
      await app.goto("about:blank")
      await app.goto(`${APP_URL}?root=/two&${how}`)
    }
    const startedSaying = async (words: string) => {
      const explained = await until(async () => (await said()) === words)
      await typeAnyway()
      return explained && (await text()) === "" && !(await inNote())
    }
    await app.evaluate(() => localStorage.clear())
    await started("unreadable=list_index")
    check(
      await startedSaying("could not read /two: permission denied"),
      "a vault that cannot be read as nib starts is named, and the empty editor takes no typing",
      `${await said()}, ${await text()}`,
    )
    await unreadable("")
    await openOther()
    await inOther()
    await until(inNote)
    await app.keyboard.type("x")
    check(
      await until(async () => (await shell()).two.length === "two a".length + 1),
      "and a vault opened from there can be typed in",
      JSON.stringify(await shell()),
    )

    await started("unreadable=a.md#a.md")
    check(
      await startedSaying("could not read a.md: permission denied"),
      "nor does it when the note nib starts with cannot be read",
      `${await said()}, ${await text()}`,
    )
    await app.keyboard.press("Control+o")
    check(
      await until(async () => (await app.locator(".nib-switcher-backdrop").count()) > 0),
      "where the shortcuts still work",
    )
    await app.keyboard.press("Escape")
    await unreadable("")
    await app.locator(".nib-tree-file", { hasText: "a" }).first().click()
    await inOther()
    await until(inNote)
    await app.keyboard.type("x")
    check(
      await until(async () => (await shell()).two.length === "two a".length + 1),
      "and it can be typed in once it opens from the tree",
      JSON.stringify(await shell()),
    )

    await started("unreadable=list_index#a.md")
    await inOther()
    check(
      await until(async () => (await said()) === "could not read /two: permission denied"),
      "a vault that cannot be listed says so with its note open too",
      await said(),
    )
    await until(inNote)
    await app.keyboard.type("x")
    check(
      await until(async () => (await shell()).two.length === "two a".length + 1),
      "and that note takes typing",
      JSON.stringify(await shell()),
    )

    await app.evaluate(() => localStorage.clear())
    await started("slow=list_index")
    check(
      await startedSaying("reading the vault…"),
      "nor does the empty editor take typing while a slow vault is read as nib starts",
      `${await said()}, ${await text()}`,
    )
    await release("list_index")
    await inOther()
    await until(inNote)
    await app.keyboard.type("x")
    check(
      await until(async () => (await shell()).two.length === "two a".length + 1),
      "and its first note can be typed in once it has been",
      JSON.stringify(await shell()),
    )
    // The first note waits for it, seconds for a big vault on a phone.
    await started("")
    await inOther()
    const listed = await app.evaluate(() => (window as any).__shell.listed as number)
    check(listed === 1, "the vault is read once before the first note shows", String(listed))

    // The note showing is closed or deleted, and the next one is slow to come
    // or cannot be read: the text left in the editor is no note's.
    // The next one's tab is from before a restart, so it is still to be read.
    const strip = () => app.locator(".nib-tab-label").allInnerTexts()
    const beside = async () => {
      await app.evaluate(() => localStorage.clear())
      await started("both#a.md")
      await inOther()
      await app.locator(".nib-tree-file", { hasText: "b" }).first().click({ modifiers: ["Control"] })
      await until(async () => (await text()) === "two b" && (await strip()).join() === "a,b")
      await started("both#b.md")
      await until(async () => (await text()) === "two b" && (await strip()).join() === "a,b")
      await until(async () => (await app.locator(".nib-tree-file").count()) === 2)
    }
    const close = () => app.keyboard.press("Control+w")
    const removed = async (row: ReturnType<typeof app.locator>, path: string, vault = "/two") => {
      await row.first().click({ button: "right" })
      await app.locator(".nib-menu-item", { hasText: "Delete" }).click()
      await app.getByRole("button", { name: "Delete" }).click()
      await until(() =>
        app.evaluate(([vault, path]) => !(path in (window as any).__shell.vaults[vault]), [vault, path]),
      )
    }
    const remove = () => removed(app.locator(".nib-tree-file", { hasText: "b" }), "b.md")
    const removeFolder = () => removed(app.locator(".nib-tree-dir", { hasText: "f" }), "f/c.md")
    const takesNone = async (left = "two b") => {
      await typeAnyway()
      return (await text()) === left && !(await inNote())
    }
    // Asked once the next note has the focus, as its name is said right then.
    const stillSaid = async (what: string) => {
      await until(inNote)
      check(await until(async () => (await said()) === "could not read /two: permission denied"), what, await said())
    }
    const nextTakesTyping = async (what: string) => {
      await inOther()
      await until(inNote)
      await app.keyboard.type("x")
      check(
        await until(async () => (await shell()).two.length === "two a".length + 1),
        what,
        JSON.stringify(await shell()),
      )
    }
    for (const [how, leave] of [
      ["closed", close],
      ["deleted", remove],
    ] as const) {
      await beside()
      await unreadable("a.md")
      // Whether the editor still has the focus as the error is shown, asked in
      // that same task: the browser's own blur of what turned inert comes later.
      await app.evaluate(() => {
        const w = window as any
        w.__focusedAsSaid = null
        const watch = new MutationObserver(() => {
          if (!document.getElementById("status")!.textContent!.startsWith("could not read")) return
          w.__focusedAsSaid = w.__view.hasFocus
          watch.disconnect()
        })
        watch.observe(document.getElementById("status")!, { childList: true, subtree: true, characterData: true })
      })
      await leave()
      const told = await until(async () => (await said()) === "could not read a.md: permission denied")
      const focusedThen = await app.evaluate(() => (window as any).__focusedAsSaid !== false)
      check(
        (await takesNone()) && told && !focusedThen,
        `a note ${how} takes no typing when the next one cannot be read`,
        `${await said()}, ${await text()}${focusedThen ? ", focused as it was said" : ""}${(await inNote()) ? ", focused" : ""}`,
      )
      const tabs = await strip()
      check(!tabs.includes("b"), "and its tab is gone", tabs.join())
      await unreadable("")
      await app.locator(".nib-tree-file", { hasText: "a" }).first().click()
      await nextTakesTyping("which can be typed in once it opens from there")
    }

    await beside()
    await hold("read_note")
    await close()
    // Past the steps before the read, which answer at once.
    await app.waitForTimeout(200)
    check(await takesNone(), "nor does a closed note while the next one is read", await text())
    await release("read_note")
    await nextTakesTyping("and the next one does once it shows")

    // In the same task as the tab closes, before the hash change that shows the
    // next note. One already read has its text held for its tab.
    for (const read of [false, true]) {
      await beside()
      if (read) {
        await app.locator(".nib-tab-label", { hasText: "a" }).click()
        await inOther()
        await app.locator(".nib-tab-label", { hasText: "b" }).click()
        await until(async () => (await text()) === "two b")
      }
      await until(inNote)
      const typedAt = await app.evaluate(async () => {
        const doc = () => (window as any).__view.state.doc.toString() as string
        const from = location.hash
        let shown = false
        window.addEventListener("hashchange", () => (shown = true), { once: true })
        document.querySelector<HTMLElement>(".nib-tab.is-active .nib-tab-close")!.click()
        for (let turns = 0; turns < 1000 && location.hash === from; turns++) await null
        const closed = location.hash !== from
        document.execCommand("insertText", false, "lost")
        // The editor hears of it in a microtask.
        for (let turns = 0; turns < 10; turns++) await null
        return { closed, shown, text: doc() }
      })
      check(
        typedAt.closed && !typedAt.shown && typedAt.text === "two b",
        `nor does it right as its tab closes, with the next one ${read ? "read before" : "still to be read"}`,
        JSON.stringify(typedAt),
      )
      await nextTakesTyping("and the next one takes it at once")
    }

    // The shell answers at once here, so the rename is done before the hash changes.
    await beside()
    await app.locator("#note-title").fill("c")
    await close()
    await until(() => app.evaluate(() => "c.md" in (window as any).__shell.vaults["/two"]))
    await app.waitForTimeout(200)
    const renamedTo = await app.evaluate(() => (window as any).__shell.vaults["/two"] as Record<string, string>)
    check(
      (await text()) === "two a" && !(await strip()).includes("c") && app.url().endsWith("#a.md"),
      "a note closed while its name is being typed stays closed",
      `${await text()}, ${await strip()}, ${app.url()}`,
    )
    check(
      renamedTo["c.md"] === "two b" && !("b.md" in renamedTo),
      "and gets that name",
      JSON.stringify(renamedTo),
    )

    // Pressed with the mouse, which takes the cursor out of the title as the
    // button goes down: the note is renamed, and the tabs drawn again, before it
    // comes up. Or after that, when the rename is slow.
    const tabOf = (name: string) => app.locator(".nib-tab", { has: app.locator(".nib-tab-label", { hasText: name }) })
    const PRESS_MS = 150
    for (const slow of [false, true]) {
      await beside()
      if (slow) await hold("rename_note")
      await app.locator("#note-title").fill("c")
      await tabOf("b").locator(".nib-tab-close").click({ delay: PRESS_MS })
      if (slow) await release("rename_note")
      const closed = await until(async () => (await text()) === "two a" && !/[bc]/.test((await strip()).join()))
      // Past the end of the rename, which draws the tabs too.
      await app.waitForTimeout(200)
      const notes = await app.evaluate(() => (window as any).__shell.vaults["/two"] as Record<string, string>)
      check(
        closed && !/[bc]/.test((await strip()).join()) && app.url().endsWith("#a.md") && notes["c.md"] === "two b",
        `a tab's close button closes it with its note's name just changed${slow ? ", and the rename slow" : ""}`,
        `${await text()}, ${await strip()}, ${app.url()}, ${JSON.stringify(notes)}`,
      )
    }
    await beside()
    await app.locator("#note-title").fill("c")
    await tabOf("a").locator(".nib-tab-label").click({ delay: PRESS_MS })
    check(
      (await inOther()) && (await strip()).join() === "a,c",
      "and a click on another tab then opens that one",
      `${await text()}, ${await strip()}`,
    )

    await beside()
    await tabOf("a").click({ button: "right" })
    await app.locator(".nib-menu-item", { hasText: "Pin tab" }).click()
    const mark = app.locator(".nib-tab .nib-pin")
    await mark.waitFor()
    await app.locator("#note-title").fill("c")
    const at = (await mark.boundingBox())!
    await app.mouse.move(at.x + at.width / 2, at.y + at.height / 2)
    await app.mouse.down()
    await app.waitForTimeout(PRESS_MS)
    await app.mouse.up()
    check(
      (await inOther()) && (await strip()).join() === "a,c",
      "and so does a click on its pin mark",
      `${await text()}, ${await strip()}`,
    )

    await beside()
    await hold("list_index")
    await remove()
    await app.waitForTimeout(200)
    check(await takesNone(), "nor does a deleted note while the vault is read", await text())
    await release("list_index")
    await nextTakesTyping("and the next one does after that")

    await beside()
    await unreadable("list_index")
    await remove()
    await inOther()
    await stillSaid("a vault that cannot be listed after a delete is named, with the next note open")
    await nextTakesTyping("and that note can be typed in")

    // With no tab left, the next note comes from the list read before.
    await app.evaluate(() => localStorage.clear())
    await started("both#a.md")
    await inOther()
    await until(async () => (await app.locator(".nib-tree-file").count()) === 2)
    await unreadable("list_index")
    await removed(app.locator(".nib-tree-file", { hasText: "a" }), "a.md")
    check(await until(async () => (await text()) === "two b"), "and it is never the note just deleted", await text())

    const inFolder = async () => {
      await app.evaluate(() => localStorage.clear())
      await started(`folder#${encodeURIComponent("f/c.md")}`)
      await until(async () => (await text()) === "two c" && (await app.locator(".nib-tree-dir").count()) === 1)
    }
    await inFolder()
    await hold("list_index")
    await removeFolder()
    await app.waitForTimeout(200)
    check(await takesNone("two c"), "nor does a note take typing once its folder is deleted", await text())
    await release("list_index")
    await nextTakesTyping("and the next one does after that too")

    await inFolder()
    await unreadable("list_index")
    await removeFolder()
    await inOther()
    await stillSaid("a vault that cannot be listed is named after a folder is deleted too")
    await nextTakesTyping("and the next note can be typed in")

    // Another vault opened while notes are being changed: the shell does each
    // step in whichever vault is open when it is asked for.
    const vaults = () =>
      app.evaluate(() => (window as any).__shell.vaults as Record<string, Record<string, string>>)
    const fromOne = async (more = "") => {
      await app.evaluate(() => localStorage.clear())
      await app.goto("about:blank")
      await app.goto(`${APP_URL}?both${more}#a.md`)
      await until(async () => (await text()) === "one a" && (await app.locator(".nib-tree-file").count()) >= 2)
    }
    const rename = async (name: string) => {
      await app.keyboard.press("Control+a")
      await app.keyboard.type(name)
      await app.keyboard.press("Enter")
    }
    /** Open the other vault while `command` is unanswered, then answer it. */
    const leaveDuring = async (command: string) => {
      await openOther()
      // Long enough for a switch that does not wait to have been made.
      await app.waitForTimeout(200)
      await release(command)
      await inOther()
    }

    await fromOne()
    await hold("delete_note")
    await deleteBoth(app)
    await until(async () => !("a.md" in (await vaults())["/one"]))
    await leaveDuring("delete_note")
    const afterDelete = await vaults()
    check(
      Object.keys(afterDelete["/two"]).join() === "a.md,b.md",
      "another vault opened while notes are being deleted loses none of its own",
      JSON.stringify(afterDelete),
    )
    check(!Object.keys(afterDelete["/one"]).length, "and all of them go from the old one", JSON.stringify(afterDelete))

    await fromOne()
    await app.evaluate(() => void ((window as any).__shell.vaults["/one"]["b.md"] = "see [[a]]"))
    await hold("rename_note")
    await app.locator("#note-title").click()
    await rename("c")
    await until(async () => "c.md" in (await vaults())["/one"])
    await leaveDuring("rename_note")
    const afterRename = await vaults()
    check(
      afterRename["/one"]["b.md"] === "see [[c]]" && afterRename["/two"]["b.md"] === "two b",
      "a note renamed as another vault opens still has the links to it updated",
      JSON.stringify(afterRename),
    )

    await fromOne()
    await hold("rename_note")
    await fail("disk full")
    await typed(" typed")
    await until(async () => (await said()).includes("disk full"))
    await app.locator("#note-title").click()
    await rename("c")
    await until(async () => "c.md" in (await vaults())["/one"])
    await fail("")
    await leaveDuring("rename_note")
    const afterRetry = await vaults()
    check(
      afterRetry["/one"]["c.md"] === "one a typed" && !("a.md" in afterRetry["/one"]),
      "and text of it whose save had failed is saved under the new name",
      JSON.stringify(afterRetry),
    )

    const fileRow = (name: string) => app.locator(".nib-tree-file", { hasText: name }).first()
    const pick = (label: string) => app.locator(".nib-menu-item", { hasText: label }).click()
    const otherAsItWas = (all: Record<string, Record<string, string>>) =>
      Object.entries(all["/two"]).sort().join(";") === "a.md,two a;b.md,two b;f/c.md,two c"

    await fromOne("&folder")
    await hold("rename_note")
    await fileRow("a").click()
    await fileRow("b").click({ modifiers: ["Alt"] })
    await fileRow("b").click({ button: "right" })
    await pick("Move")
    await app.locator(".nib-switcher-item", { hasText: "f" }).first().click()
    await until(async () => "f/a.md" in (await vaults())["/one"])
    await leaveDuring("rename_note")
    const afterMove = await vaults()
    check(
      Object.keys(afterMove["/one"]).sort().join() === "f/a.md,f/b.md,f/c.md" && otherAsItWas(afterMove),
      "notes moved as another vault opens are all moved in the old one",
      JSON.stringify(afterMove),
    )

    await fromOne("&folder")
    await app.evaluate(() => void ((window as any).__shell.vaults["/one"]["b.md"] = "see [[f/c.md]]"))
    await hold("rename_folder")
    await app.locator(".nib-tree-dir", { hasText: "f" }).first().click({ button: "right" })
    await pick("Rename folder")
    await rename("g")
    await until(async () => "g/c.md" in (await vaults())["/one"])
    await leaveDuring("rename_folder")
    const afterFolder = await vaults()
    check(
      afterFolder["/one"]["b.md"] === "see [[g/c.md]]" && otherAsItWas(afterFolder),
      "a folder renamed as another vault opens still has the links into it updated",
      JSON.stringify(afterFolder),
    )

    await fromOne("&folder")
    await hold("read_note")
    await fileRow("b").click({ button: "right" })
    await pick("Duplicate")
    await leaveDuring("read_note")
    const afterCopy = await vaults()
    check(
      afterCopy["/one"]["b 2.md"] === "one b" && otherAsItWas(afterCopy),
      "a note duplicated as another vault opens is copied in the old one",
      JSON.stringify(afterCopy),
    )

    // Reading the vault after a delete is not waited for, as that can be long.
    for (const [how, end] of [
      ["is read", () => release("list_index")],
      ["cannot be read", () => app.evaluate(() => (window as any).__refuse["list_index"]("permission denied"))],
    ] as const) {
      await fromOne()
      await hold("list_index")
      await removed(app.locator(".nib-tree-file", { hasText: "a" }), "a.md", "/one")
      await holdNoMore("list_index")
      await openOther()
      const there = await until(async () => (await said()) === "vault is now /two")
      await end()
      await app.waitForTimeout(200)
      check(
        there && (await text()) === "two a" && (await said()) === "vault is now /two",
        `a vault left after a delete opens nothing in the new one once it ${how}`,
        `${await text()}, ${await said()}`,
      )
    }

    // What was opened over the old vault's notes while the folder picker is up
    // would act on the new one's.
    const panels = app.locator(".nib-switcher-backdrop, .nib-menu")
    /** Open the other vault with `open` done while the picker is up, then try `answer`. */
    const leaveOver = async (what: string, open: () => Promise<unknown>, answer: () => Promise<unknown>) => {
      await fromOne("&folder")
      await hold("plugin:dialog|open")
      await openOther()
      await open()
      await panels.first().waitFor()
      await release("plugin:dialog|open")
      await inOther()
      await until(async () => (await said()) === "vault is now /two")
      const left = await panels.count()
      if (left) await answer()
      await app.waitForTimeout(200)
      const all = await vaults()
      check(
        !left && (await panels.count()) === 0 && otherAsItWas(all) && Object.keys(all["/one"]).length === 3,
        `${what} is closed as another vault opens, with nothing done in either`,
        `${left} open, ${JSON.stringify(all)}`,
      )
    }
    const menuOn = (row: ReturnType<typeof app.locator>) => row.first().click({ button: "right" })
    const folderRow = app.locator(".nib-tree-dir", { hasText: "f" })
    const confirmDelete = () => app.getByRole("button", { name: "Delete" }).click()
    const askName = async () => {
      await menuOn(folderRow)
      await pick("New note")
      await app.keyboard.type("new")
    }

    await leaveOver(
      "the question before deleting a note",
      async () => {
        await menuOn(fileRow("b"))
        await pick("Delete")
      },
      confirmDelete,
    )
    await leaveOver(
      "the question before deleting a folder",
      async () => {
        await menuOn(folderRow)
        await pick("Delete folder")
      },
      confirmDelete,
    )
    await leaveOver("the question for a new note's name", askName, () => app.keyboard.press("Enter"))
    await leaveOver(
      "the palette for a new note's folder, and the question it goes back to,",
      async () => {
        await askName()
        await app.locator(".nib-ask-where").click()
        await app.locator(".nib-switcher-item").first().waitFor()
      },
      () => app.keyboard.press("Enter"),
    )
    await leaveOver(
      "the palette for moving a note",
      async () => {
        await menuOn(fileRow("b"))
        await pick("Move")
        await app.locator(".nib-switcher-item").first().waitFor()
      },
      () => app.locator(".nib-switcher-item", { hasText: "f" }).first().click(),
    )
    await leaveOver(
      "a note's menu",
      () => menuOn(fileRow("b")),
      async () => {
        await pick("Delete")
        await confirmDelete()
      },
    )

    await fromOne("&folder")
    await hold("list_folders")
    await menuOn(fileRow("b"))
    await pick("Move")
    await openOther()
    await inOther()
    await release("list_folders")
    await app.waitForTimeout(200)
    check(
      (await panels.count()) === 0,
      "nor does the palette for moving a note open once another vault has",
    )

    // A name typed in the title is given to the note once the title is left.
    for (const [command, when] of [
      ["plugin:dialog|open", "while the folder picker is up"],
      ["write_note", "while a save is waited for"],
    ]) {
      await fromOne("&folder")
      await hold(command)
      if (command === "write_note") await typed(" typed")
      await openOther()
      if (command === "write_note") await until(async () => (await said()).startsWith("saving before"))
      await app.locator("#note-title").click()
      await app.keyboard.press("Control+a")
      await app.keyboard.type("c")
      await release(command)
      await inOther()
      await until(async () => (await said()) === "vault is now /two")
      const all = await vaults()
      check(
        (all["/one"]["c.md"] ?? "").startsWith("one a") && !("a.md" in all["/one"]) && otherAsItWas(all),
        `a name typed in the title ${when} renames the note in the old vault`,
        JSON.stringify(all),
      )
    }

    // The question about a save that failed leaves the title in reach of Tab.
    const anyway = app.getByRole("button", { name: "Open anyway" })
    const renamedUnderQuestion = async () => {
      await fromOne("&folder")
      await fail("disk full")
      await typed(" typed")
      await openOther()
      await anyway.waitFor()
      await app.locator("#note-title").focus()
      await app.keyboard.press("Control+a")
      await app.keyboard.type("c")
    }
    const renamedInOne = (all: Record<string, Record<string, string>>) =>
      all["/one"]["c.md"] === "one a" && !("a.md" in all["/one"]) && otherAsItWas(all)

    await renamedUnderQuestion()
    // Answered with the cursor still in the title, as a screen reader can.
    await anyway.evaluate((button: HTMLElement) => button.click())
    await inOther()
    await until(async () => (await said()) === "vault is now /two")
    const answered = await vaults()
    check(
      renamedInOne(answered),
      "a name typed in the title while \"Open anyway\" is asked renames the note in the old vault",
      JSON.stringify(answered),
    )

    await renamedUnderQuestion()
    await hold("rename_note")
    await anyway.click()
    await until(async () => "c.md" in (await vaults())["/one"])
    // Long enough for a switch that does not wait to have been made.
    await app.waitForTimeout(200)
    const rootMeanwhile = (await shell()).root
    await release("rename_note")
    await inOther()
    const finished = await vaults()
    check(
      rootMeanwhile === "/one" && renamedInOne(finished),
      "and the other vault opens only once that is done",
      `${rootMeanwhile}, ${JSON.stringify(finished)}`,
    )
  } finally {
    await context.close()
  }
}

// After an update, the entries the changelog gained since the last start are
// shown once, and never again once the box says so. The first start shows
// nothing. Its own context, so its storage starts empty.
{
  const SEEN = "md:changelog:seen"
  const NEVER = "md:changelog:never"
  // Read from the file the app bundles, independently of the app's reading.
  const entries: { heading: string; text: string }[] = []
  {
    let day = ""
    let heading = ""
    let open: { heading: string; text: string } | null = null
    for (const line of readFileSync(new URL("../../CHANGELOG.md", import.meta.url), "utf8").split("\n")) {
      if (line.startsWith("## ")) (day = line.slice(3).trim()), (heading = ""), (open = null)
      else if (line.startsWith("### ")) (heading = line.slice(4).trim()), (open = null)
      else if (line.startsWith("- ") && day) entries.push((open = { heading, text: line.slice(2).trim() }))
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

    // The two newest, the first with code in it, which may be one of them, and
    // one of each kind. The one that is new is the oldest there is, below the
    // others in the file, so listing them as they come there fails.
    const headings = ["", "Fixes", "Smaller changes"]
    const coded = entries.findIndex((entry) => /`[^`]+`/.test(entry.text))
    const [fixed, small] = headings.slice(1).map((heading) => entries.findIndex((entry) => entry.heading === heading))
    const added = entries.findLastIndex((entry) => entry.heading === "")
    const dropped = new Set([0, 1, coded, fixed, small, added])
    const missed = entries.filter((_, index) => dropped.has(index))
    const fresh = headings.flatMap((heading) => missed.filter((entry) => entry.heading === heading))
    await startWith(all.filter((_, index) => !dropped.has(index)))
    await dialog.waitFor({ timeout: 5000 }).catch(() => {})
    const items = await dialog.locator("li").allTextContents()
    check(
      JSON.stringify(items) === JSON.stringify(fresh.map((entry) => shown(entry.text))),
      "a start after the changelog gained entries shows those entries, and only those, new things first",
      JSON.stringify(items),
    )
    const groups = await dialog
      .locator(".nib-changelog-list ul")
      .evaluateAll((lists) =>
        lists.map((list) => {
          const above = list.previousElementSibling
          return [above?.matches("h3") ? above.textContent : "", list.children.length]
        }),
      )
    check(
      JSON.stringify(groups) ===
        JSON.stringify(headings.map((heading) => [heading, fresh.filter((entry) => entry.heading === heading).length])),
      "with the fixes and the smaller changes each under a heading",
      JSON.stringify(groups),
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

await finish()
