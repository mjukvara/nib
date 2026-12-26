/**
 * Browser checks for the things a DOM stub cannot see.
 *
 * Widget sizing and coordinate mapping need real layout, and the bugs they
 * produce are silent: clicks land on the wrong line and nothing throws. Runs
 * against dev servers of its own, on copies of `test/vault`, so neither
 * `notes/` nor a dev server already running is touched.
 *
 * The checks are in groups, `test/browser/<group>.ts`, which run side by side,
 * each in a process of its own with its own server, vault and browser. Name
 * groups to run only those.
 *
 *   bun run test/browser.ts            # CHROME_PATH overrides the binary
 *   bun run test/browser.ts tree       # one group, while working on it
 */
import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import { fileURLToPath } from "node:url"

const GROUPS = ["editor", "tree", "notes", "phone", "text"]
const FIRST_PORT = 5175

const asked = process.argv.slice(2)
const unknown = asked.filter((name) => !GROUPS.includes(name))
if (unknown.length) {
  console.error(`no such group: ${unknown.join(", ")}; there are ${GROUPS.join(", ")}`)
  process.exit(2)
}
const groups = GROUPS.filter((name) => !asked.length || asked.includes(name))

const started = Date.now()
const failed: string[] = []
// Pages that hung and were loaded again, see `loadsAgain` in `browser/setup.ts`.
const slow: string[] = []
const children = groups.map((name) => {
  const child = spawn(process.execPath, [fileURLToPath(new URL(`browser/${name}.ts`, import.meta.url))], {
    // Two ports each: `editor` starts a second server on the one after its own.
    env: { ...process.env, NIB_CHECK_PORT: String(FIRST_PORT + 2 * GROUPS.indexOf(name)) },
    stdio: ["ignore", "pipe", "pipe"],
  })
  // What `finish()` in `browser/setup.ts` says last, so a group that threw
  // halfway is told from one that ran to its end.
  let finished = false
  const lines = [child.stdout, child.stderr].map(async (stream) => {
    for await (const line of createInterface({ input: stream })) {
      console.log(`${name.padEnd(7)}  ${line}`)
      if (line.startsWith("FAIL")) failed.push(`${name.padEnd(7)}  ${line}`)
      if (line.startsWith("SLOW")) slow.push(`${name.padEnd(7)}  ${line}`)
      if (/^(all checks passed|\d+ failing)$/.test(line)) finished = true
    }
  })
  const done = new Promise<void>((resolve) =>
    child.on("close", async (code, signal) => {
      await Promise.all(lines)
      console.log(`${name.padEnd(7)}  done in ${Math.round((Date.now() - started) / 1000)} s`)
      if (!finished) failed.push(`${name.padEnd(7)}  ended early, with ${signal ?? code}`)
      resolve()
    }),
  )
  return { child, done }
})
// Each group closes its browser and removes its vault when it is told to stop.
let stopped = 0
for (const [signal, code] of [["SIGINT", 130], ["SIGTERM", 143]] as const)
  process.on(signal, () => {
    stopped = code
    for (const { child } of children) child.kill(signal)
  })

await Promise.all(children.map(({ done }) => done))
// Again at the end, where they are not lost among the other groups' lines.
if (slow.length) console.log(`\n${slow.length} loaded again\n${slow.join("\n")}`)
console.log(failed.length ? `\n${failed.length} failing\n${failed.join("\n")}` : "\nall checks passed")
process.exit(stopped || (failed.length ? 1 : 0))
