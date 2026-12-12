import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { fileURLToPath } from "node:url"
import { build } from "vite"

/**
 * What the window loads before it shows anything: the entry chunk and every
 * chunk it imports statically. Chunks loaded with `import()` are left out.
 */
function startup(dir: string) {
  const files = new Set<string>()
  const add = (file: string) => {
    if (files.has(file)) return
    files.add(file)
    const code = readFileSync(join(dir, "assets", file), "utf8")
    for (const m of code.matchAll(/(?:from|import)\s*["']\.\/([^"']+\.js)["']/g)) add(m[1])
  }
  for (const m of readFileSync(join(dir, "index.html"), "utf8").matchAll(/assets\/([^"]+\.js)"/g)) add(m[1])
  return [...files].map((file) => readFileSync(join(dir, "assets", file), "utf8")).join("\n")
}

const root = fileURLToPath(new URL("../..", import.meta.url))

const dir = mkdtempSync(join(tmpdir(), "nib-bundle-"))
let code = ""

beforeAll(async () => {
  // `bun test` sets this to "test", and Vite then builds with
  // `import.meta.env.DEV` true, which is not the build the app has.
  const was = process.env.NODE_ENV
  process.env.NODE_ENV = "production"
  try {
    await build({ root, configFile: join(root, "vite.config.ts"), logLevel: "silent", build: { outDir: dir, emptyOutDir: true } })
  } finally {
    process.env.NODE_ENV = was
  }
  code = startup(dir)
}, 30_000)

afterAll(() => rmSync(dir, { recursive: true, force: true }))

test("the window starts without lang-html, which only a fenced html block loads", () => {
  // From lang-html's html() and @lezer/javascript's parser.
  expect(code.includes("matchClosingTags")).toBe(false)
  expect(code.includes("TemplateString")).toBe(false)
  // vite.config.ts's stand-in for lang-html throws if it is ever called,
  // so none of it may be left where it could be.
  expect(code.includes("left out of nib's build")).toBe(false)
  // The markdown parser itself is there.
  expect(code.includes("FencedCode")).toBe(true)
})

test("the installed app has the editor's handle for its devtools", () => {
  expect(code.includes("__view")).toBe(true)
})
