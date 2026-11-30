import { fileURLToPath } from "node:url"
import { defineConfig, type Plugin } from "vite"
import { vault } from "./server/vault.ts"

export default defineConfig({
  // The vault is a directory of its own, so notes written in the app do
  // not land in the repository root alongside the source.
  plugins: [vault("notes"), markdownWithoutHtml()],
  server: {
    // Bind IPv4 loopback explicitly. Vite's default `localhost` resolves to
    // ::1 on some hosts, which silently breaks `ssh -L …:127.0.0.1:5173`.
    // Use `--host` on the CLI if you want it on the LAN instead.
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
  },
})

/**
 * Keep lang-html, and the JavaScript and CSS parsers it brings for
 * `<script>` and `<style>`, out of the bundle the window loads first, which
 * they were about a third of. `src/markdown.ts` builds nib's markdown without
 * HTML, but two imports would still pull them in:
 *
 * - `@codemirror/language-data` loads lang-markdown's `markdown()` for a
 *   fenced `markdown` block. Loading the module nib already has keeps the
 *   whole of it, so it gets `src/markdown.ts`'s `markdown` instead.
 * - lang-markdown imports lang-html for `markdown()`, which nothing calls
 *   then. A fenced `html` block still loads lang-html on its own, and the
 *   bundler puts a module in the first chunk when anything there imports it,
 *   used or not. So lang-markdown gets a stand-in that says so if called.
 *
 * Only the build: the dev server bundles its dependencies without plugins.
 * When lang-markdown is updated, check that it still imports only `html` and
 * `htmlCompletionSource` from lang-html, and calls neither at load.
 */
function markdownWithoutHtml(): Plugin {
  const target = fileURLToPath(new URL("./src/markdown.ts", import.meta.url))
  const standIn = "\0nib:lang-html-for-lang-markdown"
  const inside = (importer: string | undefined, name: string) =>
    importer !== undefined && /[\\/]node_modules[\\/]@codemirror[\\/]/.test(importer) && importer.includes(name)
  return {
    name: "nib:markdown-without-html",
    apply: "build",
    enforce: "pre",
    resolveId(id, importer) {
      if (id === "@codemirror/lang-markdown" && inside(importer, "language-data")) return target
      if (id === "@codemirror/lang-html" && inside(importer, "lang-markdown")) return standIn
    },
    load(id) {
      if (id !== standIn) return
      return [
        "const unused = () => { throw new Error(\"lang-markdown's markdown() is left out of nib's build\") }",
        "export const html = unused",
        "export const htmlCompletionSource = unused",
      ].join("\n")
    },
  }
}
