/**
 * Waydroid for `check:android`, and the process that holds it.
 *
 * Android's boot is about a third of the check, so a check that passed can
 * leave Waydroid running for the next one: `NIB_KEEP_WAYDROID=<minutes>`. The
 * check cannot hold it itself, since it ends. So the first check starts this
 * file as a process of its own, which starts Waydroid and stops it again. A
 * check keeps a connection to it open for as long as it runs. Once the last
 * one closes, Waydroid is stopped: at once, or after the minutes that check
 * asked for as it ended. One that failed or was killed has asked for none, so
 * that the next starts from a fresh boot.
 *
 * A session that was running already is used, and left running.
 */
import { spawn, type ChildProcess } from "node:child_process"
import { createConnection, createServer, type Socket } from "node:net"

process.env.XDG_RUNTIME_DIR ??= `/run/user/${process.getuid?.()}`

/** Waydroid shows its UI on this compositor, which no one has to look at. */
const DISPLAY = "wayland-ops"
/** Where the holder listens: a name with no file, so a killed one leaves nothing behind. */
const HOLDER = `\0nib-waydroid-${process.getuid?.()}`

export const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))
export const waitFor = async (what: string, seconds: number, ready: () => boolean | Promise<boolean>) => {
  for (const until = Date.now() + seconds * 1000; Date.now() < until; await sleep(200))
    if (await ready()) return
  throw new Error(`gave up waiting for ${what} after ${seconds}s`)
}

/**
 * A connection to the holder once it says Waydroid is up, or nothing when
 * there is no holder, or one on its way out.
 */
const connect = () =>
  new Promise<Socket | undefined>((resolve, reject) => {
    const socket = createConnection(HOLDER)
    socket.on("error", () => resolve(undefined))
    socket.on("close", () => resolve(undefined))
    socket.on("data", (data) => {
      const said = data.toString().trim()
      if (said === "up") resolve(socket)
      else reject(new Error(said))
    })
  })

/**
 * Waydroid running, with its UI shown, until this process ends. `keep` leaves
 * it running for some minutes after that.
 */
export const holdWaydroid = async () => {
  let holder: ChildProcess | undefined
  let socket: Socket | undefined
  await waitFor("Waydroid's holder", 180, async () => {
    socket = await connect()
    if (!socket && (!holder || holder.exitCode !== null)) {
      // In a session and a directory of its own: it outlives the check, and
      // maybe the worktree and the TMPDIR the check ran in.
      holder = spawn(process.execPath, [import.meta.path], {
        detached: true,
        stdio: "ignore",
        cwd: "/",
        env: { ...process.env, TMPDIR: "/tmp" },
      })
      holder.unref()
    }
    return !!socket
  })
  return {
    keep: (minutes: number) => new Promise<void>((done) => socket!.end(`${minutes}`, () => done())),
  }
}

/**
 * Whether a compositor answers on the socket. The file alone says nothing:
 * a weston killed outright leaves it behind, and Waydroid cannot start on it.
 */
const westonUp = () =>
  new Promise<boolean>((resolve) => {
    const socket = createConnection(`${process.env.XDG_RUNTIME_DIR}/${DISPLAY}`)
    socket.once("connect", () => (socket.destroy(), resolve(true)))
    socket.once("error", () => resolve(false))
  })

const sessionRunning = () => /Session:\s*RUNNING/.test(Bun.spawnSync(["waydroid", "status"]).stdout.toString())

/** Starts Waydroid, holds it while checks are connected, and stops it. */
const hold = async () => {
  /** What this started, to be stopped on the way out, however that comes. */
  const started: { weston?: Bun.Subprocess; ui?: Bun.Subprocess; session?: boolean } = {}
  process.on("exit", () => {
    started.ui?.kill()
    if (started.session) Bun.spawnSync(["waydroid", "session", "stop"])
    // By pid: a pattern for weston would match more than this one.
    started.weston?.kill()
  })
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"] as const) process.on(signal, () => process.exit(1))

  const checks = new Set<Socket>()
  /** What checks are told: that Waydroid is up, or why it is not. Nothing while it starts. */
  let news = ""
  let ending: ReturnType<typeof setTimeout> | undefined
  const server = createServer((check) => {
    clearTimeout(ending)
    // Stopped by someone else since: the check starts a new holder.
    if (news === "up" && !sessionRunning()) process.exit()
    checks.add(check)
    let keep = 0
    check.on("data", (data) => (keep = Number(data.toString()) || 0))
    check.on("error", () => {})
    check.on("close", () => {
      checks.delete(check)
      if (checks.size) return
      if (!keep) process.exit()
      ending = setTimeout(() => process.exit(), keep * 60_000)
    })
    if (news) check.write(news)
  })
  // Another check's holder was first: that one is used.
  server.on("error", () => process.exit())
  await new Promise<void>((resolve) => server.listen(HOLDER, resolve))

  const spawned = { env: { ...process.env, WAYLAND_DISPLAY: DISPLAY }, stdout: "ignore", stderr: "ignore" } as const
  try {
    if (!(await westonUp())) {
      started.weston = Bun.spawn(
        ["weston", "--backend=headless", "--width=1080", "--height=2000", `--socket=${DISPLAY}`],
        { stdout: "ignore", stderr: "ignore" },
      )
      await waitFor("weston", 20, westonUp)
    }
    if (!sessionRunning()) {
      started.session = true
      // It runs for as long as the session does. Once someone else stopped
      // that, the next session is not this holder's to stop.
      void Bun.spawn(["waydroid", "session", "start"], spawned).exited.then(() => {
        if (sessionRunning()) return
        started.session = false
        if (news === "up" && !checks.size) process.exit()
      })
      await waitFor("the Waydroid session", 120, sessionRunning)
    }
    // Without a window showing, Waydroid freezes the container and adb calls
    // it offline.
    started.ui = Bun.spawn(["waydroid", "show-full-ui"], spawned)
    news = "up"
  } catch (error) {
    news = (error as Error).message
  }
  for (const check of checks) check.write(news)
  if (news === "up") return
  // Time for that to be read, also by a check that has yet to connect.
  await sleep(1000)
  process.exit(1)
}

if (import.meta.main) await hold()
