import { execFileSync, spawn } from "node:child_process"
import type { IncomingMessage, ServerResponse } from "node:http"
import { fileURLToPath } from "node:url"
import type { ViteDevServer } from "vite"

/** What an image served to the page may do: draw itself and nothing more. */
export const IMAGE_POLICY = "default-src 'none'; style-src 'unsafe-inline'; sandbox"

const MANIFEST = fileURLToPath(new URL("../src-tauri/vault/Cargo.toml", import.meta.url))
const HELPER = fileURLToPath(new URL("../src-tauri/vault/target/release/nib-vault", import.meta.url))

/** As many hits as the desktop app's `SEARCH_LIMIT`. */
const SEARCH_LIMIT = 200

/** A failure the vault reported, with its kind, as `src/bin/nib-vault.rs` names them. */
class VaultError extends Error {
  constructor(
    readonly kind: string,
    message: string,
  ) {
    super(message)
  }

  /** The HTTP status the page is answered with for this kind of failure. */
  get status(): number {
    const statuses: Record<string, number> = {
      rejected: 400,
      unlisted: 400,
      unlinkable: 400,
      "not-an-image": 400,
      "bad-request": 400,
      "not-found": 404,
      exists: 409,
      conflict: 409,
    }
    return statuses[this.kind] ?? 500
  }
}

/** A field of a request, as the helper's `unescape` reads it back. */
function escape(field: string): string {
  return field.replace(/[\\\t\n\r]/g, (c) => ({ "\\": "\\\\", "\t": "\\t", "\n": "\\n", "\r": "\\r" })[c]!)
}

/**
 * The Rust vault, run as a helper process: one request a line, answered in
 * order, so the answers are matched to the requests by their order alone.
 */
function helper(root: string) {
  // A build with nothing to do is a fraction of a second, and one that has
  // something to do is the point: the helper is the vault as it is now.
  try {
    execFileSync("cargo", ["build", "--release", "--quiet", "--manifest-path", MANIFEST, "--bin", "nib-vault"], {
      stdio: ["ignore", "ignore", "pipe"],
    })
  } catch (err) {
    const stderr = (err as { stderr?: Buffer }).stderr?.toString() ?? ""
    throw new Error(`could not build the Rust vault helper: ${err}\n${stderr}`)
  }

  const child = spawn(HELPER, [root], { stdio: ["pipe", "pipe", "inherit"] })
  const waiting: { resolve: (value: unknown) => void; reject: (err: Error) => void }[] = []
  let gone: Error | null = null
  let partial = ""

  child.stdout.setEncoding("utf8")
  child.stdout.on("data", (chunk: string) => {
    partial += chunk
    let end
    while ((end = partial.indexOf("\n")) >= 0) {
      const line = partial.slice(0, end)
      partial = partial.slice(end + 1)
      const next = waiting.shift()
      let answer: { ok?: unknown; error?: string; message?: string }
      try {
        answer = JSON.parse(line)
      } catch {
        next?.reject(new Error(`the Rust vault helper answered with something other than JSON: ${line}`))
        continue
      }
      if (answer.error !== undefined) next?.reject(new VaultError(answer.error, answer.message ?? ""))
      else next?.resolve(answer.ok)
    }
  })
  const fail = (err: Error) => {
    gone ??= err
    for (const next of waiting.splice(0)) next.reject(gone)
  }
  child.on("error", fail)
  child.on("exit", (code, signal) => fail(new Error(`the Rust vault helper exited (${code ?? signal}); restart the dev server`)))
  child.stdin.on("error", fail)

  return {
    call<T>(...fields: string[]): Promise<T> {
      if (gone) return Promise.reject(gone)
      return new Promise<T>((resolve, reject) => {
        waiting.push({ resolve: resolve as (value: unknown) => void, reject })
        child.stdin.write(fields.map(escape).join("\t") + "\n")
      })
    },
    stop() {
      child.kill()
    },
  }
}

async function bytes(req: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = []
  for await (const chunk of req) chunks.push(chunk as Buffer)
  return Buffer.concat(chunks)
}

const body = async (req: IncomingMessage): Promise<string> => (await bytes(req)).toString("utf8")

/** Answer a failure with its status and its message. */
function failed(res: ServerResponse, err: unknown, json = false) {
  res.statusCode = err instanceof VaultError ? err.status : 500
  const message = err instanceof Error ? err.message : String(err)
  res.end(json ? JSON.stringify({ error: message }) : message)
}

/**
 * The dev server's vault routes, answered by the Rust vault the app ships.
 *
 * The watch and `/api/watch` are `vault.ts`'s.
 */
export function rustRoutes(server: ViteDevServer, root: string) {
  const vault = helper(root)
  server.httpServer?.on("close", () => vault.stop())

  server.middlewares.use("/api/dir", async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").searchParams.get("path") ?? ""
    try {
      if (req.method === "PUT") await vault.call("create-folder", path)
      else if (req.method === "DELETE") await vault.call("delete-folder", path)
      else {
        res.statusCode = 405
        res.end("method not allowed")
        return
      }
      res.statusCode = 204
      res.end()
    } catch (err) {
      failed(res, err)
    }
  })

  for (const [route, op] of [
    ["/api/rename-dir", "rename-folder"],
    ["/api/rename", "rename"],
  ] as const) {
    server.middlewares.use(route, async (req, res) => {
      let from: unknown, to: unknown
      try {
        ;({ from, to } = JSON.parse(await body(req)))
      } catch {
        res.statusCode = 400
        res.end("bad body")
        return
      }
      if (typeof from !== "string" || typeof to !== "string") {
        res.statusCode = 400
        res.end("bad path")
        return
      }
      try {
        await vault.call(op, from, to)
        res.statusCode = 204
        res.end()
      } catch (err) {
        failed(res, err)
      }
    })
  }

  server.middlewares.use("/api/search", async (req, res) => {
    const query = new URL(req.url ?? "/", "http://localhost").searchParams.get("q") ?? ""
    res.setHeader("Content-Type", "application/json")
    try {
      res.end(JSON.stringify(await vault.call("search", query, String(SEARCH_LIMIT))))
    } catch (err) {
      failed(res, err, true)
    }
  })

  server.middlewares.use("/api/links", async (req, res) => {
    let notes: unknown
    try {
      notes = JSON.parse(await body(req)).notes
    } catch {
      notes = undefined
    }
    if (!Array.isArray(notes) || !notes.every((note) => typeof note === "string")) {
      res.statusCode = 400
      res.end("bad body")
      return
    }
    res.setHeader("Content-Type", "application/json")
    try {
      res.end(JSON.stringify(await vault.call("links", ...notes)))
    } catch (err) {
      failed(res, err, true)
    }
  })

  server.middlewares.use("/api/folders", async (_req, res) => {
    res.setHeader("Content-Type", "application/json")
    try {
      res.end(JSON.stringify((await vault.call<{ folders: string[] }>("index")).folders))
    } catch (err) {
      failed(res, err, true)
    }
  })

  server.middlewares.use("/api/index", async (_req, res) => {
    res.setHeader("Content-Type", "application/json")
    try {
      res.end(JSON.stringify(await vault.call("index")))
    } catch (err) {
      failed(res, err, true)
    }
  })

  server.middlewares.use("/api/free-image-path", async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").searchParams.get("path") ?? ""
    try {
      res.end(await vault.call<string>("free-image-path", path))
    } catch (err) {
      failed(res, err)
    }
  })

  server.middlewares.use("/api/image", async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").searchParams.get("path") ?? ""
    try {
      if (req.method === "PUT") {
        await vault.call("add-image", path, (await bytes(req)).toString("base64"))
        res.statusCode = 204
        res.end()
        return
      }
      const image = await vault.call<{ type: string; data: string }>("image", path)
      res.setHeader("Content-Type", image.type)
      res.setHeader("Cache-Control", "no-cache")
      res.setHeader("X-Content-Type-Options", "nosniff")
      // An SVG opened on its own, outside an <img>, runs its scripts in the
      // page's origin, which can write notes. This keeps it inert.
      res.setHeader("Content-Security-Policy", IMAGE_POLICY)
      res.end(Buffer.from(image.data, "base64"))
    } catch (err) {
      failed(res, err)
    }
  })

  server.middlewares.use("/api/file", async (req, res) => {
    const path = new URL(req.url ?? "/", "http://localhost").searchParams.get("path") ?? ""
    try {
      if (req.method === "GET") {
        const note = await vault.call<{ text: string; stamp: string }>("read", path)
        res.setHeader("Content-Type", "text/plain; charset=utf-8")
        res.setHeader("X-Stamp", note.stamp)
        res.end(note.text)
        return
      }
      if (req.method === "PUT") {
        const text = await body(req)
        // `X-Expect-Stamp` is what the writer last saw, or `none`; absent
        // means it is not checking, which copying and link rewriting are not.
        const expected = req.headers["x-expect-stamp"]
        const stamp =
          typeof expected === "string"
            ? await vault.call<string>("write-if", path, expected, text)
            : await vault.call<string>("write", path, text)
        res.setHeader("X-Stamp", stamp)
        res.statusCode = 204
        res.end()
        return
      }
      if (req.method === "DELETE") {
        await vault.call("delete", path)
        res.statusCode = 204
        res.end()
        return
      }
      res.statusCode = 405
      res.end("method not allowed")
    } catch (err) {
      failed(res, err)
    }
  })
}
