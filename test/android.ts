/**
 * The Android check: build the app for Waydroid, install it, start it, and
 * see that it is up and has not crashed.
 *
 * Waydroid is a container rather than a virtual machine, so it runs on a
 * host where the emulator cannot. It is x86_64, so this builds for x86_64,
 * not for the phone: it answers "starts on Android", and what the app feels
 * like on a phone is still the phone's to answer.
 *
 *   bun run check:android              # NIB_APK=<signed apk> takes that one
 *   bun run check:android keyboard     # one group, while working on it
 *
 * Every run sees that nib starts, stays up and draws. The rest is in groups,
 * run one after the other in the one app; name groups to run only those:
 * `shortcuts`, what the home screen opens; `notes`, typing, saving and opening
 * notes; `bar`, the bar on the keyboard, find and composed text; `keyboard`,
 * a long note scrolled and typed in, with Android's own keyboard up.
 *
 * Needs `waydroid` initialised and `weston`; no root. A Waydroid session this
 * starts is stopped again at the end, or `NIB_KEEP_WAYDROID=<minutes>` after
 * it if all passed (`waydroid.ts`). One already running is left running,
 * but not untouched: the check shows its UI, presses back on whatever is in
 * front, and clears its crash log.
 * The screenshot it leaves is named at the end of the run.
 */
import { createHash, randomBytes } from "node:crypto"
import {
  copyFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync,
  utimesSync, writeFileSync,
} from "node:fs"
import { tmpdir } from "node:os"
import { _android, type AndroidDevice, type AndroidWebView, type Locator, type Page } from "playwright"
import {
  composedKeyBar,
  pathBarAwayOnScroll,
  composedLinkLists,
  composedTagLists,
  composedTagSuggests,
  cursorBelowBars,
  findInNote,
  findBelowStatusBar,
  focusedOn,
  keyBarMarksSelection,
  keyBarUndoesTyping,
  madeInPaletteIsWritten,
  movedByTouch,
  newFromTreeIsWritten,
  newInChosenFolder,
  pageStill,
  pickedInPaletteIsRead,
  pastedImageIsSaved,
  pickedImageIsSaved,
  PICKED_SIDE,
  squarePng,
  panelsCloseByTouch,
  panelsCloseOnBack,
  SAVE_LIMIT,
  searchHitIsRead,
  shown,
  tap,
  tappedLinkIsRead,
  tappedMissingLinkIsWritten,
  tappedRowIsRead,
  tappedAtCursorFollows,
  tappedTagLists,
  tappedTileIsRead,
  todaysNoteIsWritten,
  touchScreen,
} from "./phone.ts"
import { holdWaydroid, sleep, waitFor } from "./waydroid.ts"

const HOME = process.env.HOME
process.env.JAVA_HOME ??= `${HOME}/Android/jdk-17.0.20.1+1`
process.env.ANDROID_HOME ??= `${HOME}/Android/Sdk`
process.env.NDK_HOME ??= `${HOME}/Android/Sdk/ndk/27.3.13750724`
// apksigner wants `java` on PATH, not merely in JAVA_HOME.
process.env.PATH = `${process.env.JAVA_HOME}/bin:${HOME}/.cargo/bin:${process.env.PATH}`

const ADB = `${process.env.ANDROID_HOME}/platform-tools/adb`
const BUILD_TOOLS = `${process.env.ANDROID_HOME}/build-tools/35.0.0`
/** Where Waydroid's adb listens. `waydroid status` often says UNKNOWN. */
const DEVICE = process.env.WAYDROID_ADB ?? "192.168.240.112:5555"
/** The Kotlin package, which the activity and what its intents carry go by. */
const NAMESPACE = "org.dlon.nib"
/** The app's ID: a test build's, which a build is unless release.yml makes it. */
const PACKAGE = `${NAMESPACE}.test`
const ACTIVITY = `${PACKAGE}/${NAMESPACE}.MainActivity`
/** How many minutes Waydroid is left running for the next check, once all has passed. */
const KEEP = Number(process.env.NIB_KEEP_WAYDROID) || 0
/** The groups of checks, in the order they run. */
const GROUPS = ["shortcuts", "notes", "bar", "keyboard", "access"] as const
const asked = process.argv.slice(2)
const unknown = asked.filter((name) => !(GROUPS as readonly string[]).includes(name))
if (unknown.length) {
  console.error(`no such group: ${unknown.join(", ")}; there are ${GROUPS.join(", ")}`)
  process.exit(2)
}
const runs = (group: (typeof GROUPS)[number]) => !asked.length || asked.includes(group)
const OUT = mkdtempSync(`${tmpdir()}/nib-android-`)

const failures: string[] = []
const check = (ok: boolean, label: string, detail = "") => {
  console.log(`${ok ? "ok  " : "FAIL"}  ${label}${detail && `  ${detail}`}`)
  if (!ok) failures.push(label)
}

/** Runs a command to the end and hands back its output; throws if it fails, or takes over `limit` ms. */
const run = (cmd: string[], limit?: number) => {
  const result = Bun.spawnSync(cmd, { env: { ...process.env }, stderr: "pipe", timeout: limit })
  const out = result.stdout.toString()
  if (result.exitedDueToTimeout) throw new Error(`gave up on ${cmd.join(" ")} after ${limit! / 1000}s\n${out}`)
  if (result.exitCode !== 0)
    throw new Error(`${cmd.join(" ")} exited ${result.exitCode}\n${out}${result.stderr.toString()}`)
  return out
}
/**
 * With a limit, since `am start -W` can wait for ever: a nib that was stopped
 * while it wrote to a busy disk is not gone until that is done, over a minute
 * once, and Android does not start the next one before then.
 */
const adb = (...args: string[]) => run([ADB, "-s", DEVICE, ...args], 180_000)
/**
 * nib's entries in the crash log: those of every process that names nib in
 * one of its lines. That covers an exception in the app ("Process:
 * org.dlon.nib.test"), a native crash ("pid 1234 (org.dlon.nib.test)", and
 * crash_dump's ">>> org.dlon.nib.test <<<"), and a webview renderer whose
 * death the app does not handle, which Android turns into a crash in the app.
 * What the check's own tools crash with, such as `uiautomator dump`'s "FATAL
 * EXCEPTION: UiAutomation", is not nib's, and once failed a run with nib fine.
 */
const nibCrashes = () => {
  const lines = adb("logcat", "-d", "-b", "crash", "-v", "threadtime").split("\n").filter((line) => line.trim())
  const pidOf = (line: string) => line.match(/^\S+ \S+\s+(\d+)\s/)?.[1]
  const nibs = new Set(lines.filter((line) => line.includes(PACKAGE)).map(pidOf).filter(Boolean))
  return lines.filter((line) => nibs.has(pidOf(line)))
}
/** What `work` comes to, or an error once it has taken too long. */
const within = <T>(what: string, seconds: number, work: Promise<T>) =>
  Promise.race([
    work,
    sleep(seconds * 1000).then((): never => {
      throw new Error(`gave up waiting for ${what} after ${seconds}s`)
    }),
  ])

for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const)
  process.on(signal, () => process.exit(code))

const BUILD = ["bun", "run", "tauri", "android", "build", "--apk", "--target", "x86_64"]
/**
 * What the build is told. WebView debugging is on, unlike in the phone's
 * build, so the page can be driven on a system that is not debuggable;
 * Waydroid's `userdebug` image does not need it. Gradle keeps what its tasks
 * make in `~/.gradle`, by their inputs, so a new worktree does not shrink and
 * lint the same Kotlin again. Only here: a release is built from nothing.
 * And its daemon ends with the build, rather than hold gigabytes of memory
 * for hours, with Waydroid about to want them.
 */
const BUILD_ENV = {
  RUSTFLAGS: "-C strip=symbols",
  NIB_WEBVIEW_DEBUG: "1",
  GRADLE_OPTS: `${process.env.GRADLE_OPTS ?? ""} -Dorg.gradle.caching=true -Dorg.gradle.daemon=false`.trim(),
}

/** Where what checks built is kept: the APKs, each named after what it was built from, and `GENERATED`. */
const BUILT = "src-tauri/target/check-android"
/**
 * What the build scripts of Tauri and wry write into the Android project. The
 * build calls cargo twice, the second time from Gradle, and the scripts watch
 * these files. In a new worktree the first call writes them, so the second
 * finds them newer than the scripts' last run, and compiles Tauri and nib all
 * over again. The scripts leave a file alone that is as they would write it,
 * so one that was there before the build is compiled for once.
 */
const GENERATED = ["tauri.settings.gradle", "app/tauri.build.gradle.kts", "app/src/main/java/org/dlon/nib/generated"]
const PROJECT = "src-tauri/gen/android"
const LOCK = "src-tauri/Cargo.lock"
const KEPT_GENERATED = `${BUILT}/generated`

/**
 * Puts the files an earlier build generated into a worktree that has none.
 * Only those of the same crates: a file that newer ones no longer write would
 * stay, and be built into the app. So without any of the same crates, those
 * already in the project go too, and the build writes them anew.
 */
const restoreGenerated = () => {
  const lock = `${KEPT_GENERATED}/Cargo.lock`
  if (!existsSync(lock) || !readFileSync(lock).equals(readFileSync(LOCK))) {
    for (const path of GENERATED) rmSync(`${PROJECT}/${path}`, { recursive: true, force: true })
    return
  }
  if (GENERATED.some((path) => existsSync(`${PROJECT}/${path}`))) return
  for (const path of GENERATED) cpSync(`${KEPT_GENERATED}/${path}`, `${PROJECT}/${path}`, { recursive: true })
}

/** Keeps them for the next worktree; the lockfile last, which says that the rest is whole. */
const keepGenerated = () => {
  rmSync(KEPT_GENERATED, { recursive: true, force: true })
  for (const path of GENERATED) cpSync(`${PROJECT}/${path}`, `${KEPT_GENERATED}/${path}`, { recursive: true })
  copyFileSync(LOCK, `${KEPT_GENERATED}/Cargo.lock`)
}

/** The release build, for x86_64, aligned and signed with the debug keystore. */
const build = () => {
  console.log("building for x86_64, a minute to a few")
  restoreGenerated()
  const tauri = Bun.spawnSync(BUILD, {
    env: { ...process.env, ...BUILD_ENV },
    stdout: "inherit",
    stderr: "inherit",
  })
  if (tauri.exitCode !== 0) throw new Error(`the build exited ${tauri.exitCode}`)
  keepGenerated()
  const unsigned =
    "src-tauri/gen/android/app/build/outputs/apk/universal/release/app-universal-release-unsigned.apk"
  const aligned = `${OUT}/aligned.apk`
  const signed = `${OUT}/nib-x86_64.apk`
  run([`${BUILD_TOOLS}/zipalign`, "-f", "-p", "4", unsigned, aligned])
  run([
    `${BUILD_TOOLS}/apksigner`, "sign",
    "--ks", `${HOME}/.android/debug.keystore`, "--ks-pass", "pass:android",
    "--ks-key-alias", "androiddebugkey", "--key-pass", "pass:android",
    "--out", signed, aligned,
  ])
  return signed
}

/** How many are kept: the change's, its base's and one more. */
const KEPT = 3
/**
 * What the app is built from, as one hash: the tools, and every file git
 * tracks or would but for those named here, which no build reads. Not every
 * note at the root is one: the app shows `CHANGELOG.md`. A file this does not
 * know about counts, so at worst it builds once too often. Of the packages, it
 * is the installed ones that count: the lockfile can be ahead of them.
 */
const NOT_BUILT = /^((test|docs|\.github)\/|(README|AGENTS|CLAUDE)\.md$)/
const builtFrom = () => {
  const hash = createHash("sha256")
  const tools = [run(["rustc", "-V"]), process.env.JAVA_HOME, process.env.NDK_HOME, BUILD_TOOLS, process.env.NIB_RELEASE_ID]
  hash.update(JSON.stringify([BUILD, BUILD_ENV, tools]))
  const installed = [...new Bun.Glob("node_modules/**/package.json").scanSync()]
  const files = run(["git", "ls-files", "-z", "--cached", "--others", "--exclude-standard"]).split("\0").concat(installed)
  for (const file of [...new Set(files)].sort()) {
    // A file deleted but still in the index has no part in the build.
    if (!file || NOT_BUILT.test(file) || !existsSync(file)) continue
    const bytes = readFileSync(file)
    hash.update(`\0${file}\0${bytes.length}\0`).update(bytes)
  }
  return hash.digest("hex").slice(0, 16)
}

/**
 * The APK of the app as it is now: the one an earlier check built, when
 * nothing the app is built from has changed since, or a new one.
 */
const builtApk = () => {
  const key = builtFrom()
  const kept = `${BUILT}/${key}.apk`
  if (existsSync(kept)) {
    console.log(`the app has not changed since ${kept} was built, so using that`)
    // The oldest go first, by when they were last of use.
    utimesSync(kept, new Date(), new Date())
    return kept
  }
  const apk = build()
  // An edit made meanwhile may or may not be in it.
  if (builtFrom() !== key) return apk
  mkdirSync(BUILT, { recursive: true })
  // Under its name only once it is whole.
  copyFileSync(apk, `${kept}.new`)
  renameSync(`${kept}.new`, kept)
  const age = (name: string) => statSync(`${BUILT}/${name}`).mtimeMs
  const old = readdirSync(BUILT).filter((name) => name.endsWith(".apk")).sort((a, b) => age(b) - age(a)).slice(KEPT)
  for (const name of old) rmSync(`${BUILT}/${name}`)
  return kept
}

/**
 * The line of Android's that names the window with the focus. Asked of the
 * displays alone: once an app has stopped answering, as the launcher does in
 * a slow boot, all of `dumpsys window` starts with the windows as they were
 * then, and that has a line like this too.
 */
const focused = () =>
  adb("shell", "dumpsys", "window", "displays")
    .split("\n")
    .find((line) => line.includes("mCurrentFocus"))
    ?.trim() ?? ""

/** Waydroid, booted, with the home screen showing. */
const startWaydroid = async () => {
  const held = await holdWaydroid()
  // Usually a minute or two, but with other work on the machine a boot has run
  // past three and still come up. Giving up on one that slow costs more than
  // waiting for it, since the next try boots again.
  const from = Date.now()
  await waitFor("Android to boot", 600, () => {
    // Each with a limit of its own: an adb that hangs would hold the wait past its end.
    Bun.spawnSync([ADB, "connect", DEVICE], { timeout: 20_000 })
    const boot = Bun.spawnSync([ADB, "-s", DEVICE, "shell", "getprop", "sys.boot_completed"], { timeout: 20_000 })
    return boot.exitCode === 0 && boot.stdout.toString().trim() === "1"
  })
  const took = Math.round((Date.now() - from) / 1000)
  if (took > 180) console.log(`      Android took ${took} s to boot`)
  // Android says it has booted while a stand-in, FallbackHome, still holds the
  // screen for the launcher. nib started then can have the launcher come up
  // after it.
  await waitFor("the home screen", 60, () => /=Window\{/.test(focused()) && !focused().includes("FallbackHome")).catch(
    () => console.log(`no home screen after a minute: ${focused()}`),
  )
  // A "USB debugging" prompt left in front would take the launch's place.
  adb("shell", "input", "keyevent", "KEYCODE_BACK")
  return held
}

/** Which of the home-screen shortcuts `dumpsys shortcut` lists as opening this app, not a released nib beside it. */
const ownShortcuts = (published: string) =>
  ["today", "new", "search"].filter((word) => published.includes(`act=${NAMESPACE}.shortcut.${word} cmp=${ACTIVITY} `))

const apk = process.env.NIB_APK ?? builtApk()
const waydroid = await startWaydroid()

// Longer than `adb` gives: this writes the whole APK to what may be a busy disk.
run([ADB, "-s", DEVICE, "install", "-r", apk], 600_000)
// What an earlier run left in the app's data is not the change under test:
// the app asks for storage once ever and remembers having asked, for one.
adb("shell", "pm", "clear", PACKAGE)
// Android takes the app's shortcuts away only once its other parts hear of
// the clearing, which on a busy disk was seconds after `pm clear` was done:
// a nib started by then lost the ones it had just published. So this waits
// until that news is out and the old shortcuts, if any, are gone.
// Neither wait ends the check: only the shortcut checks need them.
const goOn = (error: Error) => console.log(`      ${error.message}`)
try {
  adb("shell", "am", "wait-for-broadcast-idle")
} catch (error) {
  goOn(error as Error)
}
await waitFor("the last run's shortcuts to go", 60, () => !ownShortcuts(adb("shell", "dumpsys", "shortcut")).length).catch(goOn)
// Granted up front, as on the owner's phone: without it the app opens
// Android's settings for it, and that, not nib, is what is in front.
adb("shell", "appops", "set", PACKAGE, "MANAGE_EXTERNAL_STORAGE", "allow")
adb("shell", "am", "force-stop", PACKAGE)
/**
 * The notes the checks write, removed on the way out however that comes, an
 * interrupt included: Waydroid's /sdcard outlasts `pm clear`, and notes an
 * interrupted run left there failed the next run's today's-note and new-note
 * checks. Waydroid is there until this process has ended, so adb still
 * reaches them. And removed before nib starts: a run killed along with its
 * Waydroid could not, and nib opens a note that is there already to be read,
 * not written.
 */
const testNotes = new Set<string>()
const RENAMED_FOLDER = "what_ check"
const testNote = (name: string) => {
  const path = `/sdcard/nib/notes/${name}.md`
  testNotes.add(path)
  return path
}
const removeTestNotes = () => {
  if (!testNotes.size) return
  const paths = [...testNotes].map((path) => `"${path}"`).join(" ")
  // Their folders too, if nothing else is in them.
  const script = `'rm -f ${paths}; cd /sdcard/nib/notes && rmdir Daily "${RENAMED_FOLDER}" 2>/dev/null; true'`
  Bun.spawnSync([ADB, "-s", DEVICE, "shell", "sh", "-c", script], { timeout: 10_000 })
}
process.prependListener("exit", removeTestNotes)

const DAY = adb("shell", "date", "+%F").trim()
const NOTE = testNote(`Daily/${DAY}`)
const PINNED = "pinned check"
const PINNED_FILE = testNote(PINNED)
const TYPED = "typed check"
const TYPED_FILE = testNote(TYPED)
const TYPING = "typed on Android"
const BEFORE = "shown before"
const BEFORE_FILE = testNote(BEFORE)
const TAGGED = "tagged check"
const TAGGED_FILE = testNote(TAGGED)
const TAG_FIRST = "tag first check"
const TAG_FIRST_FILE = testNote(TAG_FIRST)
const LINK_FIRST = "link first check"
const LINK_FIRST_FILE = testNote(LINK_FIRST)
const MISSING = "missing check"
const MISSING_FILE = testNote(MISSING)
const NEW = "new check"
const NEW_FILE = testNote(NEW)
const MADE = "palette check"
const MADE_FILE = testNote(MADE)
const PLACED = "placed check"
const PLACED_FILE = testNote(`Daily/${PLACED}`)
// Where the move by touch puts the palette's note.
testNote(`Daily/${MADE}`)
const WAITED = "waited check"
const WAITED_FILE = testNote(WAITED)
// A name /sdcard refuses, for the folder as for the note, and what it becomes.
const ODD = "what? check/at 12:30"
const RENAMED_FILE = testNote(`${RENAMED_FOLDER}/at 12_30`)
const REFUSED = "refused check"
const REFUSED_FILE = testNote(REFUSED)
const LONG = "long check"
const LONG_FILE = testNote(LONG)
removeTestNotes()

// The notification shade can be down from an earlier session, and it sits
// over the app with nib still counted as resumed.
adb("shell", "cmd", "statusbar", "collapse")
adb("logcat", "-b", "crash", "-c")
// Android's own time, for what its log says from here on: a session left
// running still has the lines of the check before.
const startedAt = adb("shell", "date", "+%s.000").trim()
const launch = adb("shell", "am", "start", "-W", "-n", ACTIVITY)
check(/Status: ok/.test(launch), "the activity starts", launch.trim().split("\n").join("; "))

/** Waydroid as Playwright drives it, if it finds it. */
const connected = () =>
  within(
    "Playwright to find Waydroid's device",
    30,
    _android.devices({ omitDriverInstall: true }).then((all) => all.find((d) => d.serial() === DEVICE)),
  )
let device: AndroidDevice | undefined
/** The process nib runs in now, or nothing when it does not, or when adb does not say. */
const pid = () =>
  Bun.spawnSync([ADB, "-s", DEVICE, "shell", "pidof", PACKAGE], { timeout: 10_000 }).stdout.toString().trim()
/** Lets go of the device, which may not answer either. */
const disconnect = () => within("Playwright to let go of the device", 10, device?.close() ?? Promise.resolve()).catch(() => {})
/**
 * nib's page, once the front end has drawn in it, over DevTools as Playwright
 * drives the browser checks. The page of the process that runs now:
 * Playwright keeps a WebView until it sees its socket go, so after a
 * force-stop it can still list a dead one, which never answers.
 *
 * Attaching takes a second or two, but on a busy disk nib can take over 20
 * seconds to answer as it starts, and now and then an attempt is never
 * answered while a new one is, at once. Playwright sets no limit of its own.
 * So it is tried for two minutes, 20 seconds at a time, each on a new
 * connection to the device, since the old one would hand back the same
 * attempt.
 */
const nibsPage = async () => {
  const ours = () => {
    const running = Number(pid())
    return device?.webViews().find((view) => view.pkg() === PACKAGE && view.pid() === running)
  }
  let page: Page | undefined
  for (let tries = 1; !page; tries++) {
    // One that never shows up is not waited for again: only the attach is.
    let view: AndroidWebView | undefined
    await waitFor("nib's WebView", 60, () => (view = ours()) !== undefined)
    page = await within("nib's WebView to let Playwright attach", 20, view!.page()).catch(async (error: Error) => {
      if (tries === 6) throw error
      console.log(`      ${error.message.split("\n")[0]}, so trying again`)
      await disconnect()
      device = await connected()
      return undefined
    })
  }
  await page.locator('.nib-path-button[aria-label="Open a note"]').waitFor({ timeout: 60_000 })
  return page
}
/** Why the last attach to nib's page failed, for the check that asked. */
let why = ""
const failed = (error: Error) => void (why = error.message.split("\n")[0])

// A crash after a clean start comes while the front end loads, so all of what
// follows is asked once it has drawn.
device = await connected()
check(device !== undefined, "Playwright finds Waydroid's device", DEVICE)
const first = device && (await nibsPage().catch(failed))
check(!!first, "the editor has drawn", why)

const resumed = adb("shell", "dumpsys", "activity", "activities")
  .split("\n")
  .find((line) => line.includes("topResumedActivity"))
  ?.trim() ?? ""
check(resumed.includes(ACTIVITY), "nib is the resumed activity", resumed)
await waitFor("nib's window to have the focus", 10, () => focused().includes(`${PACKAGE}/`)).catch(() => {})
const focus = focused()
check(focus.includes(`${PACKAGE}/`), "and its window is the one in front", focus)
check(Bun.spawnSync([ADB, "-s", DEVICE, "shell", "pidof", PACKAGE]).exitCode === 0, "and its process is alive")
const crashes = nibCrashes()
check(crashes.length === 0, "nothing of nib's in the crash log", crashes.slice(0, 5).join("; "))

// The home-screen shortcuts: what the launcher is offered, then what its
// intent does, in the window already open and then from nothing. A launcher
// starts a published shortcut with just this flag, FLAG_ACTIVITY_NEW_TASK.
const SHORTCUT = (word: string) => [
  "shell", "am", "start", "-W", "-f", "0x10000000", "-n", ACTIVITY, "-a", `${NAMESPACE}.shortcut.${word}`,
]
/** Opens a note as one pinned to the home screen does: its intent names the note by its path. */
const pinned = (path: string) => [...SHORTCUT("note"), "--es", `${NAMESPACE}.note`, `'${path}'`]
const noteThere = () => Bun.spawnSync([ADB, "-s", DEVICE, "shell", "ls", NOTE]).exitCode === 0
const appears = (what: string) =>
  waitFor(what, SAVE_LIMIT / 1000, noteThere).then(() => true, () => false)
/** Whether `what` comes to show in nib's page, which may not have been had. */
const shows = async (page: Page | void | undefined, what: (page: Page) => Locator) =>
  !!page && what(page).waitFor({ timeout: SAVE_LIMIT }).then(() => true, () => false)
/** Search, open with nothing typed; and the question that names a new note. */
const emptySearch = (page: Page) => page.locator(".nib-switcher", { hasText: "Type to search" })
const newNoteAsked = (page: Page) => page.locator(".nib-ask .nib-choice-button", { hasText: "Create" })

/** nib's page, as the checks so far leave it. */
let reopened = first
if (runs("shortcuts")) {
  const published = adb("shell", "dumpsys", "shortcut")
  const offered = ["today", "new", "search"].filter((word) =>
    new RegExp(`id=${word}\\b[^\\n]*`).test(published.slice(published.indexOf(`Package: ${PACKAGE}`))),
  )
  check(offered.length === 3, "the launcher is offered three shortcuts", offered.join(", "))
  // A released nib can be installed beside this one, with shortcuts of its own.
  const own = ownShortcuts(published)
  check(own.length === 3, "and each opens this app, not a released nib", own.join(", "))

  const before = pid()
  adb("shell", "rm", "-f", NOTE)
  adb(...SHORTCUT("today"))
  check(await appears("today's note"), "with nib open, today's shortcut writes today's note", NOTE)
  check(pid() === before, "in the same process", `${before} then ${pid()}`)
  adb(...SHORTCUT("search"))
  check(await shows(first, emptySearch), "the search shortcut opens search")
  adb(...SHORTCUT("new"))
  check(await shows(first, newNoteAsked), "the new-note shortcut asks for a name")
  check(!!first && (await emptySearch(first).count()) === 0, "in place of the search that was open")

  // The launcher's own question, which pins a note, is not driven here.
  adb("shell", "sh", "-c", `'echo pinned > "${PINNED_FILE}"'`)
  adb(...pinned(`${PINNED}.md`))
  check(await shows(first, (page) => page.locator(".cm-line", { hasText: /^pinned$/ })), "a pinned note's shortcut opens that note")
  adb(...pinned("gone since pinned.md"))
  check(
    await shows(first, (page) => page.locator("#status", { hasText: "gone since pinned.md is not in the vault any more" })),
    "and one whose note has gone says so",
  )
  adb("shell", "rm", "-f", `"${PINNED_FILE}"`)

  adb("shell", "am", "force-stop", PACKAGE)
  adb("shell", "rm", "-f", NOTE)
  adb(...SHORTCUT("today"))
  check(await appears("today's note from a cold start"), "from a cold start too")
  adb("shell", "rm", "-f", NOTE)

  // Recents starts a task that has gone again with the intent that began it,
  // flagged FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY. Nobody picked anything then.
  adb("shell", "am", "force-stop", PACKAGE)
  adb(
    "shell", "am", "start", "-W", "-f", "0x10100000", "-n", ACTIVITY, "-a", `${NAMESPACE}.shortcut.new`,
  )
  reopened = device && (await nibsPage().catch(failed))
  // nib asks after a shortcut once the note it starts on is there, which the
  // path bar names. Not the status line, which names it too: a freeze is said
  // there as well, over the note's name, and a start on a busy machine can be
  // one. Nothing says that nib found no shortcut, so this gives it a second more
  // to ask for a name.
  const startNote = await shows(reopened, (page) => page.locator("#note-path .nib-crumb.is-current"))
  await sleep(1000)
  check(
    !!reopened && startNote && (await newNoteAsked(reopened).count()) === 0,
    "reopening from Recents does not act on the shortcut again",
    !reopened ? why : startNote ? "" : "the note it starts on never opened",
  )
}

// The page itself, over DevTools, as Playwright drives the browser checks:
// type into a note as its user would, see the Rust vault write it to
// Android's storage, and see nib read it back after a cold start. Another
// note shows first, so the typed one replaces it in the editor: Android's
// keyboard once edited the note before, through a stale copy of its text.
adb("shell", "sh", "-c", `'echo first line > "${TYPED_FILE}"'`)
adb("shell", "sh", "-c", `'echo "SHOWN BEFORE THE TYPED NOTE, see [[${TYPED}]] and [[${MISSING}]]" > "${BEFORE_FILE}"'`)
adb("shell", "sh", "-c", `'echo "tagged #android-check-tag" > "${TAGGED_FILE}"'`)
// A tag and a link at the very start of a note, and again at the end of it.
adb("shell", "sh", "-c", `'printf "%s\\n\\n%s\\n\\n%s\\n" "#first-check-tag at the start" "and at the end" "#first-check-tag" > "${TAG_FIRST_FILE}"'`)
adb("shell", "sh", "-c", `'printf "%s\\n\\n%s\\n\\n%s\\n" "[[${TAGGED}]] at the start" "and at the end" "[[${TAGGED}]]" > "${LINK_FIRST_FILE}"'`)
// Screens of it, to scroll through.
adb("shell", "sh", "-c", `'for i in $(seq 1 200); do echo "long line $i"; echo; done > "${LONG_FILE}"'`)
// Today's note, there already, so its button opens it rather than makes it.
adb("shell", "sh", "-c", `'mkdir -p "${NOTE.slice(0, NOTE.lastIndexOf("/"))}"; echo written earlier today > "${NOTE}"'`)
let todaysFile = NOTE
adb(...pinned(`${BEFORE}.md`))
await shows(reopened, (page) => page.locator(".cm-line", { hasText: "SHOWN BEFORE" }))
/** nib's page, as `nibsPage` gives it, once the typed note has opened in it. */
const openTyped = async () => {
  adb(...pinned(`${TYPED}.md`))
  const page = await nibsPage()
  await page.locator(".cm-line", { hasText: "first line" }).waitFor({ timeout: SAVE_LIMIT })
  return { page }
}
/** All-files access, as Android's settings give it and take it away. */
const allFiles = (mode: "allow" | "deny") =>
  adb("shell", "appops", "set", PACKAGE, "MANAGE_EXTERNAL_STORAGE", mode)
/**
 * Notes written before nib has all-files access, in the app's own storage,
 * are in the shared vault once it has: when the window comes back to the
 * front, and when nib starts with the access already there. Last of the
 * groups, since it clears the app's data.
 *
 * The notes are written through the page's own commands. No one but the app
 * can look into its storage, so what is asked is which vault it has open.
 */
const notesComeAlong = async () => {
  const text = async (file: string) =>
    Bun.spawnSync([ADB, "-s", DEVICE, "shell", "cat", `"${file}"`], { timeout: 20_000 }).stdout.toString().trim()
  const arrives = (file: string, what: string) =>
    waitFor(file, SAVE_LIMIT / 1000, async () => (await text(file)) === what).then(() => true, () => false)
  const invoke = (page: Page, command: string, args: object = {}) =>
    page.evaluate(([command, args]) => (window as any).__TAURI_INTERNALS__.invoke(command, args), [command, args] as const)
  /** Writes a note in nib as it is without the access, and says which vault that went to. */
  const writtenWithout = async (name: string, what: string) => {
    const page = await nibsPage()
    await invoke(page, "write_note", { path: `${name}.md`, text: `${what}\n`, expected: null, check: false })
    return (await invoke(page, "current_vault")) as string
  }
  const own = (root: string) => !root.startsWith("/sdcard")

  adb("shell", "am", "force-stop", PACKAGE)
  adb("shell", "pm", "clear", PACKAGE)
  allFiles("deny")
  // Android's settings come up over nib, which asks for the access once.
  adb("shell", "am", "start", "-W", "-n", ACTIVITY)
  const first = await writtenWithout(WAITED, "written while waiting")
  check(own(first), "without all-files access, notes are kept in the app's own storage", first)
  await writtenWithout(ODD, "written under an odd name")
  // Let go of first: a page Playwright drives always counts as focused and
  // visible, and would not hear that it comes back to the front.
  await disconnect()
  allFiles("allow")
  adb("shell", "input", "keyevent", "KEYCODE_HOME")
  await waitFor("the home screen", 20, () => !focused().includes(`${PACKAGE}/`) && /=Window\{/.test(focused()))
  adb("shell", "am", "start", "-W", "-n", ACTIVITY)
  check(await arrives(WAITED_FILE, "written while waiting"), "and are in the shared vault once nib has the access", WAITED_FILE)
  check(await arrives(RENAMED_FILE, "written under an odd name"), "one whose name is refused there too, under another", RENAMED_FILE)

  // Taken away again, and given while nib is not running.
  device = await connected()
  adb("shell", "am", "force-stop", PACKAGE)
  adb("shell", "pm", "clear", PACKAGE)
  allFiles("deny")
  adb("shell", "am", "start", "-W", "-n", ACTIVITY)
  const second = await writtenWithout(REFUSED, "written while refused")
  check(own(second), "again without it, in the app's own storage", second)
  adb("shell", "am", "force-stop", PACKAGE)
  allFiles("allow")
  adb("shell", "am", "start", "-W", "-n", ACTIVITY)
  check(await arrives(REFUSED_FILE, "written while refused"), "and a start with the access brings them too", REFUSED_FILE)
}
/** Waits for a pasted image to be on /sdcard, in the folder the checks make notes in, and says how large it is. */
const pastedBytes = async (name: string) => {
  const path = `/sdcard/nib/notes/Daily/${name}`
  testNotes.add(path)
  const size = () =>
    Number(Bun.spawnSync([ADB, "-s", DEVICE, "shell", "stat", "-c", "%s", `"${path}"`], { timeout: 20_000 }).stdout.toString()) || 0
  await waitFor(path, SAVE_LIMIT / 1000, () => size() > 0).catch(() => {})
  return size()
}
/** A picture in the phone's own pictures, for `pickedInAndroid`. */
const PICTURE = "IMG_nib_check.png"
const PICTURE_FILE = `/sdcard/Pictures/${PICTURE}`
testNotes.add(PICTURE_FILE)
/** As many bytes as a large photo has, after the end of the PNG, where nothing reads them. */
const PICTURE_PADDING = 12_000_000
/** Puts it there, and says its number among the phone's media and its size. */
const putPicture = async (page: Page) => {
  const png = Buffer.concat([await squarePng(page, PICKED_SIDE), randomBytes(PICTURE_PADDING)])
  const local = `${process.env.TMPDIR ?? "/tmp"}/${PICTURE}`
  writeFileSync(local, png)
  adb("push", local, PICTURE_FILE)
  rmSync(local)
  adb("shell", "content", "call", "--uri", "content://media", "--method", "scan_file", "--arg", PICTURE_FILE)
  const row = () =>
    adb("shell", "content", "query", "--uri", "content://media/external/images/media", "--projection", "_id:_display_name")
      .split("\n")
      .find((line) => line.includes(PICTURE))
  await waitFor("the picture among the phone's media", 20, () => !!row())
  return { id: Number(row()!.match(/_id=(\d+)/)![1]), size: png.length }
}
/** Presses the button that `press` does, and taps the picture in the picker Android brings up. */
const pickedInAndroid = async (press: () => Promise<unknown>) => {
  await press()
  await waitFor("Android's picker", 20, () => !inFront())
  let at: RegExpMatchArray | null = null
  await waitFor(`${PICTURE} in Android's picker`, 30, () => {
    const screen = Bun.spawnSync([ADB, "-s", DEVICE, "exec-out", "uiautomator", "dump", "/dev/tty"], { timeout: 20_000 })
    const node = screen.stdout.toString().match(/<node [^>]*>/g)?.find((node) => node.includes(PICTURE))
    at = node?.match(/bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/) ?? null
    return !!at
  })
  const [left, top, right, bottom] = at!.slice(1).map(Number) as [number, number, number, number]
  adb("shell", "input", "tap", `${Math.round((left + right) / 2)}`, `${Math.round((top + bottom) / 2)}`)
  await waitFor("nib in front again", 20, inFront)
}
/** Whether Android's own keyboard is up. */
const keyboardShown = () => /mInputShown=true/.test(adb("shell", "dumpsys", "input_method"))
/**
 * Typing at the end of a long note with Android's own keyboard up keeps the
 * typed line just above the bar on the keyboard: not behind it, and not
 * pushed further up the screen. Only here, since a browser has no keyboard
 * to come up. A tap from Android's input, not the page's, is what raises it,
 * and the keys come through Android's input too.
 *
 * Just above, not merely on the screen: this screen is tall and the note
 * can only scroll so far past its end, so counting the keyboard twice, as
 * nib once did, leaves the line some 60 pixels short of the bar here rather
 * than under the tabs as on the phone.
 */
const typedLineInSight = async (page: Page) => {
  const where = (text: string) =>
    page.evaluate((text) => {
      const line = [...document.querySelectorAll(".cm-line")].find((l) => l.textContent?.includes(text))
      const box = (selector: string) => document.querySelector(selector)?.getBoundingClientRect()
      const bar = box("#keybar")
      const path = box("#note-path")
      return {
        top: Math.round(line?.getBoundingClientRect().top ?? -1),
        bottom: Math.round(line?.getBoundingClientRect().bottom ?? -1),
        height: Math.round(line?.getBoundingClientRect().height ?? 0),
        bar: Math.round(bar?.top ?? -1),
        path: Math.round(Math.max(0, path?.bottom ?? 0)),
        // What the keyboard takes off the page's bottom, as the app says or
        // as the webview shrinks the view for it, whichever is more.
        keyboard: Math.round(
          Math.max((window as any).nibAndroid?.keyboard?.() ?? 0, innerHeight - (visualViewport?.height ?? innerHeight)),
        ),
      }
    }, text)
  const { width, height } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const ratio = await page.evaluate(() => devicePixelRatio)
  // Into the note, at the middle of the screen, in the device's pixels.
  adb("shell", "input", "tap", `${Math.round((width / 2) * ratio)}`, `${Math.round((height / 3) * ratio)}`)
  const up = await waitFor("the keyboard", 10, async () => keyboardShown() && (await where("long line")).keyboard > 100)
    .then(() => true, () => false)
  check(up, "in the app, a tap in the note brings up Android's keyboard", `covers ${(await where("long line")).keyboard}px`)
  if (!up) return
  await page.keyboard.press("Control+End")
  await pageStill(page)
  const seen: Awaited<ReturnType<typeof where>>[] = []
  for (const n of [1, 2, 3]) {
    adb("shell", "input", "keyevent", "KEYCODE_ENTER")
    adb("shell", "input", "text", `typed%sover%sthe%skeyboard%s${n}`)
    await waitFor(`line ${n}`, 10, async () => (await where(`keyboard ${n}`)).height > 0).catch(() => {})
    // CodeMirror scrolls on the next frame.
    await pageStill(page)
    seen.push(await where(`keyboard ${n}`))
  }
  const inSight = seen.every((at) => at.height > 0 && at.top >= at.path && at.bottom <= at.bar + 1)
  check(inSight, "in the app, typing at the end of a long note keeps the line above the keyboard", JSON.stringify(seen))
  // Less than a line of slack, which the double count is over.
  const close = seen.every((at) => at.bar - at.bottom < at.height)
  check(close, "and just above it, not pushed up the screen", JSON.stringify(seen.map((at) => at.bar - at.bottom)))
  check(keyboardShown(), "and the keyboard is still up after it")
  await cursorBelowBars(page, check, "in the app")
  await barFollowsScroll(page)
  await barGoesWithKeyboard(page)
  adb("shell", "input", "keyevent", "KEYCODE_BACK")
}
/**
 * Back with Android's keyboard up puts the keyboard away and leaves the
 * cursor in the note, and the bar on the keyboard goes with it; a tap into
 * the note brings both back. Only here: the page hears of the keyboard
 * going from the app. The keyboard is up already, from `typedLineInSight`.
 */
const barGoesWithKeyboard = async (page: Page) => {
  const state = () =>
    page.evaluate(() => ({
      bar: !(document.querySelector<HTMLElement>("#keybar")?.hidden ?? true),
      keyboard: (window as any).nibAndroid?.keyboard?.() ?? -1,
    }))
  const before = await state()
  const ready = before.bar && before.keyboard > 100
  check(ready, "in the app, the bar is out on the keyboard before back", JSON.stringify(before))
  if (!ready) return
  adb("shell", "input", "keyevent", "KEYCODE_BACK")
  // To nothing: a window that Android had moved down for the cursor left 25 pixels.
  const down = await waitFor("the keyboard to go", 10, async () => !keyboardShown() && (await state()).keyboard === 0)
    .then(() => true, () => false)
  const after = await state()
  const focus = await focusedOn(page)
  check(
    down && !after.bar && focus === "the note" && inFront(),
    "in the app, back puts the keyboard away and the bar with it, the cursor still in the note and nib still open",
    `${JSON.stringify(after)}, focused: ${focus}, ${androidInput()}`,
  )
  const { width, height, ratio } = await page.evaluate(() => ({ width: innerWidth, height: innerHeight, ratio: devicePixelRatio }))
  adb("shell", "input", "tap", `${Math.round((width / 2) * ratio)}`, `${Math.round((height / 3) * ratio)}`)
  const back = await waitFor("the keyboard and the bar", 10, async () => {
    const now = await state()
    return keyboardShown() && now.bar && now.keyboard > 100
  }).then(() => true, () => false)
  check(back, "and a tap into the note brings both back", JSON.stringify(await state()))
}
/**
 * Scrolling a note with Android's keyboard up leaves the bar on the
 * keyboard. The WebView shrinks its visual viewport for the keyboard, and a
 * swipe first slides that down the page, which once took the bar up the
 * screen with the text. Swiped through Android's own input, since that slide
 * is the WebView's answer to a finger, not something the page can do.
 * The keyboard is up already, from `typedLineInSight`.
 */
const barFollowsScroll = async (page: Page) => {
  const where = () =>
    page.evaluate(() => {
      const view = visualViewport!
      const keyboard = Math.max((window as any).nibAndroid?.keyboard?.() ?? 0, innerHeight - view.height)
      return {
        bar: Math.round(document.querySelector("#keybar")?.getBoundingClientRect().bottom ?? -1),
        // The keyboard's top edge, on the page.
        seen: Math.round(innerHeight - keyboard + view.offsetTop),
        moved: Math.round(view.offsetTop),
        inner: innerHeight,
        view: Math.round(view.height),
        y: Math.round(scrollY),
        keyboard: Math.round(keyboard),
      }
    })
  const { width, height, ratio } = await page.evaluate(() => ({
    width: innerWidth,
    height: innerHeight,
    ratio: devicePixelRatio,
  }))
  const px = (css: number) => `${Math.round(css * ratio)}`
  const swipe = async (from: number, to: number) => {
    adb("shell", "input", "swipe", px(width / 2), px(height * from), px(width / 2), px(height * to), "600")
    // Past the fling after it.
    await pageStill(page)
    return where()
  }
  // From the top, so there is note to scroll both ways.
  await page.keyboard.press("Control+Home")
  await pageStill(page)
  const down = [await where()]
  for (let i = 0; i < 3; i++) down.push(await swipe(0.45, 0.2))
  const up: typeof down = []
  for (let i = 0; i < 3; i++) up.push(await swipe(0.2, 0.45))
  const all = [...down, ...up]
  // Without both of these the checks after them would say nothing.
  check(all.every((at) => at.keyboard > 100), "in the app, the keyboard stays up while the note scrolls", JSON.stringify(all))
  check(down.at(-1)!.y > down[0].y && up.at(-1)!.y < down.at(-1)!.y, "and the swipes scroll the note", JSON.stringify(all))
  // What a webview from 139 on does when told of the keyboard: it shrinks
  // the view by the keyboard's height, and a swipe slides it down the page by
  // as much, on the compositor, so that the bar trailed the finger. The app
  // keeps it from being told. Nor may Android move the window for the cursor,
  // as it does when the manifest does not say otherwise: going to the top of
  // the note then moved it down by 25 pixels, and the view was short by as
  // much. A pixel is for rounding.
  check(
    all.every((at) => Math.abs(at.inner - at.view) <= 1 && at.moved === 0),
    "and the view is as tall as the page, so it cannot slide down it",
    JSON.stringify(all.map((at) => ({ shrunk: at.inner - at.view, moved: at.moved }))),
  )
  const on = (at: (typeof all)[number]) => Math.abs(at.bar - at.seen) <= 1
  check(down.every(on), "and the bar stays on the keyboard when scrolling down", JSON.stringify(down))
  check(up.every(on), "and when scrolling back up", JSON.stringify(up))
  await barDuringSwipe(page, px, width, height, ratio)
}
/**
 * The bar stays on the keyboard during a swipe too, not only once it is
 * over. Where the page puts the bar can be right on every frame the page
 * draws and still trail the finger, if the WebView moves what is seen
 * without the page, so this looks where Android draws it: in screenshots
 * taken while a slow swipe is under way, by a line drawn across the bar's
 * top, against where that line is once the swipe is over.
 */
const barDuringSwipe = async (
  page: Page,
  px: (css: number) => string,
  width: number,
  height: number,
  ratio: number,
) => {
  await page.addStyleTag({
    content: `#keybar::before { content: ""; position: absolute; left: 0; right: 0; top: 0; height: 3px;
      background: #f0f; z-index: 1; pointer-events: none; }`,
  })
  const column = Math.round((width / 2) * ratio)
  /**
   * The topmost row of the line in a screenshot, in the device's pixels: -1
   * when the line is not in it, null when no screenshot came.
   */
  const barTop = () => {
    const raw = Bun.spawnSync([ADB, "-s", DEVICE, "exec-out", "screencap"], { timeout: 10_000 }).stdout
    if (raw.length < 12) return null
    const w = raw.readUInt32LE(0)
    const h = raw.readUInt32LE(4)
    // Android 13 adds a colour space to the header; older ones do not.
    const header = raw.length - w * h * 4
    if (header < 12 || column >= w) return null
    for (let y = 0; y < h; y++) {
      const at = header + (y * w + column) * 4
      if (raw[at] > 220 && raw[at + 1] < 40 && raw[at + 2] > 220) return y
    }
    return -1
  }
  /** Where the line is during a slow swipe, and where once it is over. */
  const during = async (from: number, to: number) => {
    const finger = Bun.spawn(
      [ADB, "-s", DEVICE, "shell", "input", "swipe", px(width / 2), px(height * from), px(width / 2), px(height * to), "2500"],
      { stdout: "ignore", stderr: "ignore" },
    )
    let over = false
    void finger.exited.then(() => (over = true))
    const seen: (number | null)[] = []
    // A moment for the finger to start moving.
    await sleep(300)
    while (!over) {
      seen.push(barTop())
      await sleep(0)
    }
    await pageStill(page)
    return { seen, after: barTop() }
  }
  await page.keyboard.press("Control+Home")
  await pageStill(page)
  // A loaded machine takes only two or three screenshots in a swipe, so one
  // without the line can leave too few to go by. Swiped down and up again
  // then, up to three times, and all of them count, but for a swipe whose last
  // screenshot never came: there is nothing to hold the others against.
  const swipes: (Awaited<ReturnType<typeof during>> & { way: string })[] = []
  const measured = () => swipes.flatMap(({ way, seen, after }) => (after === null ? [] : [{ way, seen, after }]))
  const enough = (way: string) => {
    const there = measured().filter((swipe) => swipe.way === way)
    const taken = there.flatMap(({ seen }) => seen).filter((y) => y !== null)
    return there.every(({ after }) => after >= 0) &&
      taken.filter((y) => y >= 0).length >= Math.max(2, taken.length / 2)
  }
  const shows = () => enough("down") && enough("up")
  for (let round = 0; round < 3 && !(round && shows()); round++)
    swipes.push({ way: "down", ...(await during(0.5, 0.2)) }, { way: "up", ...(await during(0.2, 0.5)) })
  // A screenshot with no line in it says nothing about where the bar was.
  const off = measured().flatMap(({ seen, after }) =>
    seen.filter((y) => y !== null && y >= 0).map((y) => Math.abs(y! - after)),
  )
  check(
    shows(),
    "in the app, the bar shows in screenshots taken during a swipe",
    JSON.stringify(swipes),
  )
  // Two CSS pixels, a frame's worth of a slow finger at most.
  check(
    off.length > 0 && off.every((d) => d <= 2 * ratio),
    "and the bar stays on the keyboard during the swipe, not only after it",
    JSON.stringify(swipes),
  )
}
/**
 * Which images the app's content policy refuses, read in the app's own
 * WebView, where `tauri.conf.json`'s policy applies and the dev server's
 * does not. The policy refuses an image before fetching it, so no network
 * is needed: the `securitypolicyviolation` event says what it turned away.
 * An `http:` image is the control, refused before and after, so a listener
 * that heard nothing cannot pass for an `https:` image let through.
 */
const refusedImages = (page: Page) =>
  page.evaluate(async () => {
    const refused: string[] = []
    const heard = (event: SecurityPolicyViolationEvent) => {
      if (event.effectiveDirective === "img-src") refused.push(event.blockedURI)
    }
    document.addEventListener("securitypolicyviolation", heard)
    const urls = ["https://nib-check.invalid/web.png", "http://nib-check.invalid/plain.png"]
    const images = urls.map((url) => {
      const image = document.createElement("img")
      image.src = url
      document.body.append(image)
      return image
    })
    // The one that is always refused, asked for last, is heard of last.
    for (const end = performance.now() + 5000; !refused.some((url) => url.startsWith("http:")) && performance.now() < end; )
      await new Promise((resolve) => setTimeout(resolve, 20))
    document.removeEventListener("securitypolicyviolation", heard)
    for (const image of images) image.remove()
    return refused
  })
const fileHolds = (text: string) =>
  waitFor(`the note to hold ${JSON.stringify(text)}`, SAVE_LIMIT / 1000, () =>
    Bun.spawnSync([ADB, "-s", DEVICE, "shell", "cat", `"${TYPED_FILE}"`]).stdout.toString() === text,
  ).then(() => true, () => false)
/**
 * Whether Android's own keyboard is up and which activity is in front, read
 * without throwing, so a failing check can say so. Each read gives up after
 * ten seconds, so an `adb` stuck on a dead device cannot stall the suite.
 */
const androidInput = () => {
  const dumpsys = (...args: string[]) =>
    Bun.spawnSync([ADB, "-s", DEVICE, "shell", "dumpsys", ...args], { timeout: 10_000 }).stdout.toString()
  const shown = dumpsys("input_method").match(/mInputShown=\w+/)?.[0] ?? "mInputShown unknown"
  const top =
    dumpsys("activity", "activities")
      .split("\n")
      .find((line) => line.includes("topResumedActivity"))
      ?.trim() ?? "topResumedActivity unknown"
  return `${shown}, ${top}`
}
/** Whether nib is the activity in front. */
const inFront = () =>
  adb("shell", "dumpsys", "activity", "activities")
    .split("\n")
    .some((line) => line.includes("topResumedActivity") && line.includes(ACTIVITY))
/**
 * Presses Android's back. With its keyboard up, the first back only puts
 * the keyboard away, as on the phone, so that one is pressed first.
 */
const androidBack = async () => {
  if (keyboardShown()) {
    adb("shell", "input", "keyevent", "KEYCODE_BACK")
    await waitFor("the keyboard to go", 5, () => !keyboardShown()).catch(() => {})
  }
  adb("shell", "input", "keyevent", "KEYCODE_BACK")
  return undefined
}
/**
 * `check` for the checks that compose over DevTools, which under load have
 * now and then had the composed text doubled. A failure also says what
 * `androidInput` reads then, since whether Android's keyboard was up, or nib
 * was not in front, is what tells the likely causes apart.
 */
const checkComposed = (ok: boolean, label: string, detail = "") =>
  check(ok, label, ok ? detail : `${detail}  [${androidInput()}]`)
/**
 * Turns Waydroid's own keyboard, AOSP's LatinIME, off for the checks that
 * compose over DevTools, and back on. With it up, those checks under load
 * typed parts of a word twice (`mormorewor`), in 48 of 50 lines composed
 * at a load of 13 to 20, and in none of 50 with it off (run
 * 2026-11-20-124023). Likely it ends a composition it did not start when the
 * cursor moves under it, so the next update over DevTools begins a new one.
 * On the phone the keyboard composing is the only one, so these checks
 * stand in for it alone.
 */
// A run killed before it turned the keyboard back on may leave no default;
// LatinIME is the only keyboard Waydroid has.
const defaultKeyboard = adb("shell", "settings", "get", "secure", "default_input_method").trim()
const keyboard = defaultKeyboard && defaultKeyboard !== "null" ? defaultKeyboard : "com.android.inputmethod.latin/.LatinIME"
let keyboardOff = false
const androidKeyboard = (on: boolean) => {
  if (keyboardOff === !on) return
  adb("shell", "ime", on ? "enable" : "disable", keyboard)
  if (on) adb("shell", "ime", "set", keyboard)
  keyboardOff = !on
}
// Interrupted, too: a Waydroid left with no keyboard would fail the next
// run's keyboard checks.
process.prependListener("exit", () => {
  try {
    if (keyboardOff) androidKeyboard(true)
  } catch {}
})
try {
  if (device && (runs("notes") || runs("bar") || runs("keyboard"))) {
    if (runs("notes")) {
      const opened = await openTyped().catch(failed)
      check(!!opened, "and attaches to nib's page, with a note open in it", why)
      if (opened) {
        const { page } = opened
        // The phone's WebView updates on its own, so a difference between the
        // two starts with which version this was.
        const agent = await page.evaluate(() => navigator.userAgent)
        console.log(`      WebView ${agent.match(/Chrome\/([\d.]+)/)?.[1] ?? agent}`)
        await page.locator(".cm-content").click()
        await page.keyboard.press("Control+End")
        await page.keyboard.type(TYPING)
        const saved = await fileHolds(`first line\n${TYPING}`)
        check(
          saved,
          "what is typed in the page is saved to Android's storage",
          Bun.spawnSync([ADB, "-s", DEVICE, "shell", "cat", `"${TYPED_FILE}"`]).stdout.toString().trim().split("\n").join(" / "),
        )
      }
    }
    // Started again whatever the group, so that its index has the notes written above.
    adb("shell", "am", "force-stop", PACKAGE)
    const again = await openTyped().catch(failed)
    const lines = (await again?.page.locator(".cm-line").allInnerTexts()) ?? []
    if (!runs("notes")) check(!!again, "nib starts again, with a note open in it", why)
    else check(lines.join("\n") === `first line\n${TYPING}`, "and is in the note when nib starts again", again ? lines.join(" / ") : why)
    if (again && runs("notes")) {
      const refused = await refusedImages(again.page)
      check(!refused.some((url) => url.startsWith("https:")), "in the app, an image from an https: address may load", JSON.stringify(refused))
      check(refused.some((url) => url.startsWith("http:")), "and one from a plain http: address is still refused", JSON.stringify(refused))
    }
    // The browser suite's phone checks, in the app: its WebView, its vault,
    // with a touch screen where Waydroid has a mouse.
    if (again) {
      await touchScreen(again.page)
      // The note shown since the cold start was opened on a mouse, which put
      // the cursor in it; on a phone a note opened to be read has none.
      await again.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
      if (runs("notes")) {
        adb(...pinned(`${TAGGED}.md`))
        await again.page.locator(".cm-line", { hasText: "tagged" }).waitFor({ timeout: SAVE_LIMIT }).catch(() => {})
        await tappedTagLists(again.page, check, TAGGED, "in the app")
        await again.page.keyboard.press("Escape")
        const openPinned = async (name: string) => {
          adb(...pinned(`${name}.md`))
          await shown(again.page, `${name}.md`)
        }
        await tappedAtCursorFollows(again.page, check, openPinned, TAG_FIRST, LINK_FIRST, TAGGED, "in the app")
        await pickedInPaletteIsRead(again.page, check, BEFORE, "in the app")
        await tappedLinkIsRead(again.page, check, TYPED, "in the app")
        // On Android every note opened takes a tab, so the palette's is one.
        await tappedTileIsRead(again.page, check, BEFORE, "in the app")
        await tappedRowIsRead(again.page, check, TYPED, "in the app")
        await searchHitIsRead(again.page, check, "SHOWN BEFORE THE TYPED NOTE", BEFORE, "in the app")
        await panelsCloseByTouch(again.page, check, "SHOWN BEFORE THE TYPED NOTE", "in the app")
        // Android's own back, which goes to the page before Wry's history.
        // Waydroid's page is wide, so the tree is no drawer there.
        await panelsCloseOnBack(again.page, check, "SHOWN BEFORE THE TYPED NOTE", "in the app", androidBack, false)
        check(inFront(), "and nib is still in front after it", androidInput())
        // Opened here, not left by the search hit, so a failure there is not two.
        // Not when it is showing already: there would be nothing to wait for, and
        // Android's word of the shortcut, late on a busy machine, could reach nib
        // after the tap below and open this note over the one tapped.
        const left = await again.page.evaluate(() => decodeURIComponent(location.hash.slice(1)))
        if (left !== `${BEFORE}.md`) adb(...pinned(`${BEFORE}.md`))
        await again.page.locator(".cm-line", { hasText: "SHOWN BEFORE" }).waitFor({ timeout: SAVE_LIMIT }).catch(() => {})
        await tappedMissingLinkIsWritten(again.page, check, MISSING, "in the app")
        await newFromTreeIsWritten(again.page, check, NEW, "in the app")
        await madeInPaletteIsWritten(again.page, check, MADE, "in the app")
        // The note the palette made is at the root; Daily is there already.
        await newInChosenFolder(again.page, check, PLACED, "Daily", "in the app")
        // Into the note just made in Daily.
        await pastedImageIsSaved(again.page, check, pastedBytes, "in the app")
        const picture = await putPicture(again.page)
        await pickedImageIsSaved(again.page, check, { name: PICTURE, size: picture.size }, pickedInAndroid, pastedBytes, "in the app")
        // As the photo picker, which Waydroid's Android does not use here, gives a photo.
        const named = await again.page.evaluate(
          ({ id, size }) => [window.nibAndroid!.photoName!(id, size), window.nibAndroid!.photoName!(id, size + 1)],
          picture,
        )
        check(named[0] === PICTURE && !named[1], "and a photo's name is found by its number and size", JSON.stringify(named))
        // The palette's note, at the root, into the folder made above.
        await movedByTouch(again.page, check, MADE, "Daily", "in the app")
      }
      if (runs("bar")) {
        // Opens today's note with the cursor in it, for the checks after it.
        // The device's midnight may have passed since DAY was read; the check
        // reads the day when it runs, so that day's note has to be there too.
        const todaysNote = `Daily/${adb("shell", "date", "+%F").trim()}`
        todaysFile = testNote(todaysNote)
        adb("shell", "sh", "-c", `'[ -e "${todaysFile}" ] || echo written earlier today > "${todaysFile}"'`)
        await todaysNoteIsWritten(again.page, check, "in the app")
        // Today's note has the cursor now, and nothing typed into it yet.
        await keyBarUndoesTyping(again.page, check, "in the app")
        await keyBarMarksSelection(again.page, check, "in the app")
        // "written earlier today", with the cursor at its end: two of "i".
        await findInNote(again.page, check, "i", "in the app")
        androidKeyboard(false)
        // Turned off while up, the keyboard took the bar with it, as back does.
        // Once the page has heard it go, the cursor leaves the note, so the
        // checks below bring the bar out again as they put the cursor in.
        await waitFor("the keyboard to go", 10, async () =>
          (await again.page.evaluate(() => (window as any).nibAndroid?.keyboard?.() ?? 0)) < 100,
        ).catch(() => {})
        await again.page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
        try {
          await composedLinkLists(again.page, checkComposed, TYPED, "in the app")
          await composedTagLists(again.page, checkComposed, "appcomposed", todaysNote, "in the app")
          await composedTagSuggests(again.page, checkComposed, "android-check-tag", "in the app")
          await composedKeyBar(again.page, checkComposed, TYPED, "in the app")
        } finally {
          // `typedLineInSight` types with it.
          androidKeyboard(true)
        }
      }
      if (runs("keyboard")) {
        // Beside an open tree on a page this wide, the tree's button stays when
        // the path bar goes. Of the groups before, only `notes` closes the tree.
        if (await again.page.evaluate(() => document.querySelector<HTMLElement>("#sidebar")?.hidden === false))
          await tap(again.page, again.page.locator("#sidebar-toggle"))
        adb(...pinned(`${LONG}.md`))
        await again.page.locator(".cm-line", { hasText: "long line 1" }).first().waitFor({ timeout: SAVE_LIMIT })
        await pathBarAwayOnScroll(again.page, check, BEFORE, "in the app")
        adb(...pinned(`${LONG}.md`))
        await again.page.locator(".cm-line", { hasText: "long line 1" }).first().waitFor({ timeout: SAVE_LIMIT })
        await findBelowStatusBar(again.page, check, "in the app")
        adb(...pinned(`${LONG}.md`))
        await again.page.locator(".cm-line", { hasText: "long line 1" }).first().waitFor({ timeout: SAVE_LIMIT })
        await typedLineInSight(again.page)
      }
    }
  }
  if (runs("access")) {
    if (device) await notesComeAlong().catch((error: Error) => check(false, "the access checks ran to the end", error.message.split("\n")[0]))
    else check(false, "the access checks ran", "no device")
  }
} finally {
  // All of Android's log since nib started, kept since the next run's Waydroid
  // starts a new one: it says why a page closed or a process was killed.
  const log = Bun.spawnSync([ADB, "-s", DEVICE, "logcat", "-d", "-T", startedAt, "-v", "time"], { timeout: 30_000 }).stdout.toString()
  writeFileSync(`${OUT}/logcat.txt`, log)
  console.log(`\nAndroid's log: ${OUT}/logcat.txt`)
  // nib's shell says on stderr, which Android keeps in its log, when a vault
  // operation was slow. A wait on one over a second long is most likely the
  // disk's doing, so it is worth knowing whatever the checks said.
  const slow = log.split("\n").filter((line) => /RustStdoutStderr.* took \d{4,}ms/.test(line))
  if (slow.length) console.log(`\nvault operations that took over a second:\n${slow.join("\n")}`)
  await disconnect()
  removeTestNotes()
}

const crashesAfter = nibCrashes()
check(crashesAfter.length === 0, "and still nothing of nib's in the crash log", crashesAfter.slice(0, 5).join("; "))

const shot = `${OUT}/nib.png`
writeFileSync(shot, Bun.spawnSync([ADB, "-s", DEVICE, "exec-out", "screencap", "-p"]).stdout)
console.log(`\nscreenshot: ${shot}`)

if (KEEP && !failures.length) {
  // nib in front draws all the time, half a core's worth.
  adb("shell", "am", "force-stop", PACKAGE)
  await waydroid.keep(KEEP)
  console.log(`Waydroid is left running for ${KEEP} minutes`)
}

const skipped = GROUPS.filter((group) => !runs(group))
if (skipped.length) console.log(`not run: ${skipped.join(", ")}`)
console.log(failures.length ? `${failures.length} failing` : "all checks passed")
process.exit(failures.length ? 1 : 0)
